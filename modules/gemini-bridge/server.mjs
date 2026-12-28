// Passerelle locale X3 BOOST (EcoLogic). Adapté de DaBinBinah/gemini-mcp-bridge (MIT), voir CREDITS.md.
// Mode unique « dom » : pilote un Chrome dédié connecté à gemini.google.com via CDP.
// Écoute 127.0.0.1 uniquement. Clé d'API obligatoire sur toutes les routes sauf /health.
import crypto from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { DEFAULT_LOCAL_HOST, DEFAULT_LOCAL_PORT, DEFAULT_MODELS, ENGINE_NAME, PACKAGE_VERSION, PROVIDER_ID, PROVIDER_NAME } from "./lib/constants.mjs"
import { StateStore, normalizeIdleMinutes } from "./lib/store.mjs"
import { GeminiBrowserDriver, findChromeBinary } from "./lib/browser-driver.mjs"
import { GENAI_PATH, genaiError, genaiModels, parseGenaiRequest } from "./lib/genai.mjs"
import {
  buildModelsListResponse,
  buildProtocolErrorResponse,
  executeProtocolRequest,
  parseAnthropicRequest,
  parseChatRequest,
  parseResponsesRequest,
} from "./lib/translator.mjs"

const MAX_BODY = 16 * 1024 * 1024
const MAX_LOGS = 50
const BROWSER_REFRESH_MS = 3000 // le statut navigateur est servi depuis un cache rafraîchi en arrière-plan
const IDLE_CHECK_MS = Number(process.env.ECO_GEMINI_BRIDGE_IDLE_CHECK_MS) || 15_000
const PID_FILE = "bridge.pid.json"

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

export function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.has(String(host || "").toLowerCase())
}

function timingSafeEquals(a, b) {
  const ba = Buffer.from(String(a || ""), "utf8")
  const bb = Buffer.from(String(b || ""), "utf8")
  if (ba.length === 0 || ba.length !== bb.length) return false
  return crypto.timingSafeEqual(ba, bb)
}

function readReqBody(req, maxBytes = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on("data", (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        req.destroy()
        reject(new Error("Requête trop volumineuse."))
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", reject)
  })
}

const ownOrigins = (port) => new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`])
const ownHosts = (port) => new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`])

function corsHeaders(req, port) {
  const origin = req?.headers?.origin
  const headers = { Vary: "Origin" }
  if (origin && ownOrigins(port).has(String(origin).toLowerCase())) {
    headers["Access-Control-Allow-Origin"] = origin
    headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type, X-Api-Key, X-Goog-Api-Key, Anthropic-Version"
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
  }
  return headers
}

function sendJson(res, status, obj, extraHeaders = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extraHeaders })
  res.end(JSON.stringify(obj))
}

async function pipeWebResponse(res, webRes, extraHeaders = {}) {
  const headers = { ...extraHeaders }
  webRes.headers.forEach((v, k) => {
    headers[k] = v
  })
  res.writeHead(webRes.status, headers)
  if (!webRes.body) {
    res.end()
    return
  }
  const reader = webRes.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) res.write(Buffer.from(value))
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {}
    res.end()
  }
}

// Fichier pid vérifié par le panneau avant tout arrêt : pid + port + santé doivent concorder.
export function pidFilePath(dataDir) {
  return path.join(dataDir, PID_FILE)
}

export async function startServer({
  host = DEFAULT_LOCAL_HOST,
  port = null,
  dataDir = null,
  driver = null,
  silentOnBusy = false,
  idleMs = null, // tests seulement : seuil d'inactivité en ms (sinon le réglage idleMinutes)
} = {}) {
  if (!isLoopbackHost(host)) throw new Error("Le moteur n'écoute que sur 127.0.0.1.")
  const store = new StateStore(dataDir || undefined)
  const cfg = store.get()
  const listenPort = Number(port ?? process.env.ECO_GEMINI_BRIDGE_PORT ?? cfg.port ?? DEFAULT_LOCAL_PORT)
  const activeDriver = driver || new GeminiBrowserDriver({ store })
  const startedAt = new Date().toISOString()
  const recentLogs = []
  let lastActivity = Date.now()
  let actualPort = listenPort
  let listening = false
  let stopping = null

  const pushLog = (entry) => {
    recentLogs.unshift({ at: new Date().toISOString(), ...entry })
    if (recentLogs.length > MAX_LOGS) recentLogs.length = MAX_LOGS
  }
  const touch = () => {
    lastActivity = Date.now()
  }

  // Statut navigateur servi depuis un cache : une requête de l'interface ne bloque jamais sur CDP.
  let browserCache = { at: 0, value: { cdpConnected: false, pending: true }, inFlight: null }
  const refreshBrowser = () => {
    if (browserCache.inFlight) return browserCache.inFlight
    browserCache.inFlight = Promise.resolve()
      .then(() => activeDriver.getStatus())
      .then((value) => {
        browserCache = { at: Date.now(), value, inFlight: null }
        return value
      })
      .catch((err) => {
        browserCache = { at: Date.now(), value: { cdpConnected: false, error: err?.message || String(err) }, inFlight: null }
        return browserCache.value
      })
    return browserCache.inFlight
  }
  const cachedBrowser = () => {
    if (Date.now() - browserCache.at > BROWSER_REFRESH_MS) refreshBrowser()
    return browserCache.value
  }

  const checkApiAuth = (req) => {
    const auth = String(req.headers.authorization || "")
    const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : ""
    const token = bearer || String(req.headers["x-api-key"] || "").trim() || String(req.headers["x-goog-api-key"] || "").trim()
    return timingSafeEquals(token, store.get().apiKey)
  }

  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url || "/", `http://${DEFAULT_LOCAL_HOST}:${actualPort}`).pathname
    const origin = req.headers.origin

    // Protection contre le DNS rebinding : seul le nom de la boucle locale est accepté.
    const reqHost = String(req.headers.host || "").toLowerCase()
    if (reqHost && !ownHosts(actualPort).has(reqHost)) {
      return sendJson(res, 403, { error: { message: "Hôte refusé.", type: "forbidden_host" } })
    }
    // Une page web ne peut pas appeler le moteur : seule une origine locale est acceptée.
    if (origin && !ownOrigins(actualPort).has(String(origin).toLowerCase())) {
      return sendJson(res, 403, { error: { message: "Origine refusée.", type: "forbidden_origin" } })
    }

    const cors = corsHeaders(req, actualPort)
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors)
      return res.end()
    }

    if (req.method === "GET" && pathname === "/health") {
      return sendJson(res, 200, {
        ok: true,
        service: PROVIDER_ID,
        engine: ENGINE_NAME,
        name: PROVIDER_NAME,
        version: PACKAGE_VERSION,
        port: actualPort,
        pid: process.pid,
        startedAt,
      }, cors)
    }

    if (req.method === "POST" && req.headers["content-type"] !== undefined && !String(req.headers["content-type"]).toLowerCase().includes("application/json")) {
      return sendJson(res, 415, { error: { message: "Content-Type doit être application/json.", type: "invalid_request_error" } }, cors)
    }

    // Routes de contrôle utilisées par le panneau et le serveur MCP : clé obligatoire.
    if (pathname.startsWith("/api/bridge/")) {
      if (!checkApiAuth(req)) return sendJson(res, 401, { error: { message: "Clé d'API invalide.", type: "authentication_error" } }, cors)
      if (req.method === "POST") touch() // les interrogations du panneau ne repoussent pas l'arrêt automatique
      try {
        if (req.method === "GET" && pathname === "/api/bridge/status") {
          return sendJson(res, 200, {
            ok: true,
            version: PACKAGE_VERSION,
            pid: process.pid,
            startedAt,
            activeRequests: activeDriver.activeRequests || 0,
            idleMinutes: normalizeIdleMinutes(store.get().idleMinutes),
            browser: cachedBrowser(),
            logs: recentLogs,
          }, cors)
        }
        if (req.method === "GET" && pathname === "/api/bridge/usage") {
          const usage = typeof activeDriver.getUsage === "function"
            ? await activeDriver.getUsage().catch((err) => ({ error: err?.message || String(err), windows: [] }))
            : { error: "Quota non disponible", windows: [] }
          return sendJson(res, 200, usage, cors)
        }
        if (req.method === "POST" && pathname === "/api/bridge/open") {
          const browser = await activeDriver.openGeminiTab()
          browserCache = { at: Date.now(), value: browser, inFlight: null }
          pushLog({ type: "browser", message: "Page Gemini ouverte dans le navigateur dédié." })
          return sendJson(res, 200, { ok: true, browser }, cors)
        }
        if (req.method === "POST" && pathname === "/api/bridge/config") {
          const body = JSON.parse((await readReqBody(req)) || "{}")
          const patch = {}
          if (body.idleMinutes !== undefined) patch.idleMinutes = normalizeIdleMinutes(body.idleMinutes)
          const updated = store.update(patch)
          pushLog({ type: "settings", message: `Arrêt automatique : ${updated.idleMinutes ? `${updated.idleMinutes} min d'inactivité` : "jamais"}.` })
          return sendJson(res, 200, { ok: true, idleMinutes: updated.idleMinutes }, cors)
        }
        if (req.method === "POST" && pathname === "/api/bridge/rotate-key") {
          const updated = store.rotateApiKey()
          pushLog({ type: "security", message: "Clé d'API renouvelée." })
          return sendJson(res, 200, { ok: true, key: updated.apiKey }, cors)
        }
        if (req.method === "POST" && pathname === "/api/bridge/test") {
          const body = JSON.parse((await readReqBody(req)) || "{}")
          const prompt = String(body.prompt || "Réponds exactement : OK").trim().slice(0, 20_000)
          const model = String(body.model || DEFAULT_MODELS[0].id)
          const parsed = parseChatRequest({ model, messages: [{ role: "user", content: prompt }] })
          const started = Date.now()
          const ac = new AbortController()
          res.on("close", () => {
            if (!res.writableEnded) ac.abort()
          })
          const webRes = await executeProtocolRequest(parsed, activeDriver, {
            mode: "dom",
            toolBridge: false,
            timeoutMs: Math.min(store.get().timeoutMs || 180_000, 180_000),
            signal: ac.signal,
          })
          const data = await webRes.json().catch(() => ({}))
          const elapsedMs = Date.now() - started
          const text = data?.choices?.[0]?.message?.content || ""
          pushLog({ type: "test", ok: webRes.ok, elapsedMs, message: webRes.ok ? `Test réussi (${elapsedMs} ms)` : data?.error?.message || "Test échoué" })
          return sendJson(res, 200, webRes.ok ? { ok: true, elapsedMs, text } : { ok: false, elapsedMs, error: data?.error?.message || "Échec du test" }, cors)
        }
        if (req.method === "POST" && pathname === "/api/bridge/shutdown") {
          sendJson(res, 200, { ok: true }, cors)
          setTimeout(() => stop().catch(() => {}), 50)
          return
        }
        return sendJson(res, 404, { error: { message: "Route inconnue.", type: "not_found" } }, cors)
      } catch (err) {
        return sendJson(res, err?.httpStatus || 500, { ok: false, error: err?.message || String(err) }, cors)
      }
    }

    // Passerelle compatible Gemini / OpenAI / Anthropic.
    const genai = GENAI_PATH.exec(pathname)
    const catalog = pathname === "/v1beta/models" && req.method === "GET"
    if (genai || catalog) {
      if (!checkApiAuth(req)) return sendJson(res, 401, genaiError(401, "Clé d'API invalide"), cors)
      if (catalog) return sendJson(res, 200, genaiModels(), cors)
    }
    if ((pathname === "/v1/models" || pathname === "/models") && req.method === "GET") {
      if (!checkApiAuth(req)) return sendJson(res, 401, { error: { message: "Clé d'API invalide", type: "authentication_error" } }, cors)
      return sendJson(res, 200, buildModelsListResponse(), cors)
    }

    const isChatPath = pathname === "/v1/chat/completions" || pathname === "/chat/completions"
    const isResponsesPath = pathname === "/v1/responses" || pathname === "/responses"
    const isMessagesPath = pathname === "/v1/messages" || pathname === "/messages"
    if (req.method === "POST" && (genai || isChatPath || isResponsesPath || isMessagesPath)) {
      if (!genai && !checkApiAuth(req)) {
        return sendJson(res, 401, { error: { message: "Clé d'API invalide", type: "authentication_error" } }, cors)
      }
      touch()
      let parsed
      try {
        const body = JSON.parse((await readReqBody(req)) || "{}")
        if (genai) parsed = parseGenaiRequest(body, decodeURIComponent(genai[1]), genai[2] === "streamGenerateContent")
        else if (isMessagesPath) parsed = parseAnthropicRequest(body)
        else if (isResponsesPath) parsed = parseResponsesRequest(body)
        else parsed = parseChatRequest(body)
      } catch {
        if (genai) return sendJson(res, 400, genaiError(400, "Contenu Gemini attendu : parts texte ou fonction"), cors)
        return sendJson(res, 400, { error: { message: "Corps JSON invalide", type: "invalid_request_error" } }, cors)
      }

      const ac = new AbortController()
      res.on("close", () => {
        if (!res.writableEnded) ac.abort()
      })
      const started = Date.now()
      try {
        const webRes = await executeProtocolRequest(parsed, activeDriver, {
          mode: "dom",
          toolBridge: store.get().toolBridge !== false,
          timeoutMs: store.get().timeoutMs,
          signal: ac.signal,
          onComplete({ model, transport, usage }) {
            pushLog({
              type: "request",
              protocol: parsed.protocol,
              model,
              transport,
              elapsedMs: Date.now() - started,
              tokens: (usage?.inputTokens || 0) + (usage?.outputTokens || 0),
            })
          },
        })
        await pipeWebResponse(res, webRes, cors)
      } catch (err) {
        await pipeWebResponse(res, buildProtocolErrorResponse(parsed.protocol, err), cors)
      } finally {
        touch()
      }
      return
    }

    return sendJson(res, 404, { error: { message: `Route inconnue : ${pathname}`, type: "not_found" } }, cors)
  })

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject)
      server.listen(listenPort, DEFAULT_LOCAL_HOST, () => {
        server.removeListener("error", reject)
        const addr = server.address()
        if (addr && typeof addr === "object") actualPort = addr.port
        listening = true
        resolve()
      })
    })
  } catch (err) {
    if (silentOnBusy && err?.code === "EADDRINUSE") return { listening: false, port: listenPort, stop: async () => {} }
    throw err
  }

  // Le fichier pid n'est écrit qu'une fois le port obtenu : le panneau s'y fie pour arrêter ce processus.
  fs.mkdirSync(store.dataDir, { recursive: true })
  fs.writeFileSync(pidFilePath(store.dataDir), `${JSON.stringify({ pid: process.pid, port: actualPort, startedAt, version: PACKAGE_VERSION })}\n`, { mode: 0o600 })

  const idleTimer = setInterval(() => {
    const minutes = normalizeIdleMinutes(store.get().idleMinutes)
    const limitMs = idleMs ?? minutes * 60_000
    if (!limitMs || (activeDriver.activeRequests || 0) > 0) return
    if (Date.now() - lastActivity >= limitMs) {
      pushLog({ type: "idle", message: `Arrêt automatique après inactivité (${Math.round(limitMs / 1000)} s).` })
      stop().catch(() => {})
    }
  }, IDLE_CHECK_MS)
  idleTimer.unref()

  async function stop() {
    if (stopping) return stopping
    stopping = (async () => {
      clearInterval(idleTimer)
      // Ferme le Chrome dédié seulement si ce moteur l'a lancé (le port de débogage donne accès à la session Google).
      await activeDriver.closeOwnedBrowser?.().catch(() => {})
      if (listening) {
        listening = false
        server.closeIdleConnections?.()
        await new Promise((resolve) => server.close(() => resolve()))
      }
      const pidFile = pidFilePath(store.dataDir)
      try {
        const info = JSON.parse(fs.readFileSync(pidFile, "utf8"))
        if (info?.pid === process.pid) fs.rmSync(pidFile, { force: true })
      } catch {}
    })()
    return stopping
  }

  return { listening, port: actualPort, pid: process.pid, store, driver: activeDriver, stop }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  startServer()
    .then((svc) => {
      console.log(`[${ENGINE_NAME}] Passerelle sur http://${DEFAULT_LOCAL_HOST}:${svc.port} (Chrome : ${findChromeBinary() || "introuvable"})`)
      const shutdown = () => svc.stop().finally(() => process.exit(0))
      process.on("SIGINT", shutdown)
      process.on("SIGTERM", shutdown)
    })
    .catch((err) => {
      console.error(`[${ENGINE_NAME}] Démarrage impossible : ${err?.message || err}`)
      process.exit(1)
    })
}
