#!/usr/bin/env node
// EcoLogic : module facultatif X3 BOOST (moteur dans modules/gemini-bridge/).
// Exports pour le panneau + CLI :
//   node eco-gemini-bridge.mjs <start|stop|status|open|usage|test|mcp-on|mcp-off|bridge-key|rotate-key> [--target antigravity|claude|codex|all] [--prompt "..."]
// Ne lance que ses propres processus. Une passerelle déjà présente sur le port est réutilisée, jamais tuée.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_LOCAL_PORT, PROVIDER_ID } from "../modules/gemini-bridge/lib/constants.mjs";
import { StateStore, defaultDataDir, maskSecret, normalizeIdleMinutes } from "../modules/gemini-bridge/lib/store.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = path.resolve(HERE, "..", "modules", "gemini-bridge");
const ENGINE = path.join(ENGINE_DIR, "server.mjs");
const MCP_SCRIPT = path.join(HERE, "eco-gemini-bridge-mcp.mjs");
const MCP_NAME = "eco-gemini-bridge";
const TARGETS = ["antigravity", "claude", "codex"];
const CODEX_BEGIN = "# >>> eco-gemini-bridge (EcoLogic) : géré par eco-gemini-bridge.mjs";
const CODEX_END = "# <<< eco-gemini-bridge";
const HOME = os.homedir();

// Le panneau tourne avec Antigravity.exe en mode Node : ce programme ne convient pas pour lancer l'outil
// depuis un autre client. On cherche donc un vrai Node, puis le lanceur fourni par Antigravity.
export function findNode(exec = process.execPath, env = process.env) {
  if (/^node(\.exe)?$/i.test(path.basename(exec))) return exec;
  const names = process.platform === "win32" ? ["node.exe"] : ["node"];
  const dirs = [...String(env.PATH || env.Path || "").split(path.delimiter), env.ProgramFiles && path.join(env.ProgramFiles, "nodejs")];
  for (const dir of dirs) {
    for (const name of names) {
      const p = dir && path.join(dir.trim(), name);
      if (p && fs.existsSync(p)) return p;
    }
  }
  const shim = env.APPDATA && path.join(env.APPDATA, "Antigravity", "bin", "agy-node.cmd");
  return shim && fs.existsSync(shim) ? shim : null;
}

function nodeForClients() {
  const node = findNode();
  if (!node) throw new Error("Node.js est introuvable : installe-le depuis nodejs.org, puis réessaie.");
  return node;
}

// ---------- lecture de l'état (sans effet de bord) ----------

const dataDir = () => defaultDataDir();
const stateFile = () => path.join(dataDir(), "state.json");
const pidFile = () => path.join(dataDir(), "bridge.pid.json");

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) || null;
  } catch {
    return null;
  }
}

function readState() {
  return readJson(stateFile()) || {};
}

function resolvePort() {
  const fromEnv = Number(process.env.ECO_GEMINI_BRIDGE_PORT);
  if (Number.isInteger(fromEnv) && fromEnv > 0) return fromEnv;
  const fromState = Number(readState().port);
  return Number.isInteger(fromState) && fromState > 0 ? fromState : DEFAULT_LOCAL_PORT;
}

const endpointsFor = (port) => ({
  genai: `http://127.0.0.1:${port}`,
  openai: `http://127.0.0.1:${port}/v1`,
  anthropic: `http://127.0.0.1:${port}`,
});

// ---------- HTTP local ----------

async function fetchJson(url, { method = "GET", headers = {}, body, timeoutMs = 1000 } = {}) {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json", ...headers } : headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

// Santé d'une passerelle : seul le service attendu compte.
async function health(port, timeoutMs = 700) {
  try {
    const { ok, data } = await fetchJson(`http://127.0.0.1:${port}/health`, { timeoutMs });
    return ok && data?.service === PROVIDER_ID ? data : null;
  } catch {
    return null;
  }
}

// Vrai seulement si le pid, le port et la santé concordent avec le fichier pid écrit par le moteur.
function ownsRunningEngine(h, port) {
  const info = readJson(pidFile());
  return Boolean(h && info && Number(info.pid) === Number(h.pid) && Number(info.port) === Number(port));
}

// Appel à la passerelle EcoLogic (clé du moteur) ou à une passerelle externe déjà installée (jeton de son interface).
async function callEngine(port, external, method, route, body, timeoutMs = 900) {
  try {
    if (!external) {
      const key = readState().apiKey;
      const { ok, data } = await fetchJson(`http://127.0.0.1:${port}${route}`, {
        method,
        headers: { Authorization: `Bearer ${key}` },
        body,
        timeoutMs,
      });
      return ok ? data : null;
    }
    const token = await externalUiToken(port);
    if (!token) return null;
    const map = {
      "/api/bridge/status": ["GET", "/api/ui/status"],
      "/api/bridge/usage": ["GET", "/api/ui/usage"],
      "/api/bridge/open": ["POST", "/api/ui/browser/open"],
      "/api/bridge/test": ["POST", "/api/ui/test"],
    };
    const mapped = map[route];
    if (!mapped || mapped[0] !== method) return null;
    const { ok, data } = await fetchJson(`http://127.0.0.1:${port}${mapped[1]}`, {
      method,
      headers: { "X-UI-Token": token },
      body: body ?? (method === "POST" ? {} : undefined),
      timeoutMs,
    });
    return ok ? data : null;
  } catch {
    return null;
  }
}

// La passerelle externe installe son jeton dans sa page d'accueil locale (même usage que son interface).
async function externalUiToken(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(900) });
    const html = await res.text();
    return /"([0-9a-f]{48})"/.exec(html)?.[1] || null;
  } catch {
    return null;
  }
}

// ---------- mise en forme ----------

function normalizeBrowser(b = {}) {
  return {
    connected: Boolean(b.cdpConnected ?? b.connected),
    tabOpen: Boolean(b.geminiTabOpen ?? b.tabOpen),
    loggedIn: Boolean(b.loggedIn),
    loading: Boolean(b.loading),
    netError: String(b.netError || ""),
  };
}

const WINDOW_LABELS = { 18000: "5 heures", 86400: "1 jour", 604800: "7 jours" };

function windowLabel(w) {
  const raw = w.label || `${w.name || ""}${w.span ? ` (${w.span})` : ""}`.trim();
  const span = Number(w.span) || Number(/\((\d+)\)/.exec(raw)?.[1]);
  return WINDOW_LABELS[span] || raw;
}

function normalizeUsage(u) {
  if (!u) return { windows: [], error: "Quota non lu (délai dépassé)" };
  return {
    user: u.user,
    windows: (u.windows || []).map((w) => ({
      label: windowLabel(w),
      usedPct: Number(w.usedPct ?? w.used ?? 0),
      resetsAt: w.resetsAt || null,
    })),
    error: u.error || null,
  };
}

// ---------- configuration des clients (MCP) ----------

const scriptRef = (p) => p.replace(/\\/g, "/").toLowerCase();

function antigravityConfigPath() {
  return path.join(HOME, ".gemini", "config", "plugins", "autocompact", "mcp_config.json");
}

function claudeConfigPath() {
  return path.join(HOME, ".claude.json");
}

function codexConfigPath() {
  return path.join(HOME, ".codex", "config.toml");
}

function isOurMcpEntry(entry) {
  return Boolean(entry && Array.isArray(entry.args) && entry.args.some((a) => scriptRef(String(a)) === scriptRef(MCP_SCRIPT)));
}

function mcpRegistered(target) {
  if (target === "antigravity") return isOurMcpEntry(readJson(antigravityConfigPath())?.mcpServers?.[MCP_NAME]);
  if (target === "claude") return isOurMcpEntry(readJson(claudeConfigPath())?.mcpServers?.[MCP_NAME]);
  if (target === "codex") {
    try {
      return fs.readFileSync(codexConfigPath(), "utf8").includes(CODEX_BEGIN);
    } catch {
      return false;
    }
  }
  return false;
}

function mcpStatus() {
  return Object.fromEntries(TARGETS.map((t) => [t, mcpRegistered(t)]));
}

function setAntigravity(enabled) {
  const file = antigravityConfigPath();
  const cfg = readJson(file) || {};
  cfg.mcpServers ||= {};
  const current = cfg.mcpServers[MCP_NAME];
  if (enabled) {
    if (current && !isOurMcpEntry(current)) throw new Error(`Une entrée « ${MCP_NAME} » étrangère existe déjà dans Antigravity : elle n'a pas été modifiée.`);
    if (isOurMcpEntry(current)) return false;
    cfg.mcpServers[MCP_NAME] = { command: nodeForClients(), args: [MCP_SCRIPT] };
  } else {
    if (!current) return false;
    if (!isOurMcpEntry(current)) throw new Error(`L'entrée « ${MCP_NAME} » d'Antigravity n'est pas la nôtre : elle n'a pas été retirée.`);
    delete cfg.mcpServers[MCP_NAME];
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return true;
}

// Claude Code : passe par sa CLI (son fichier ~/.claude.json est le sien, écrit pendant qu'il tourne).
function quoteWin(arg) {
  return /[\s"&()^]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
}

function runClaude(args) {
  const line = ["claude", ...args].map(quoteWin).join(" ");
  return spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", line], { windowsVerbatimArguments: true, encoding: "utf8", windowsHide: true, timeout: 30_000 });
}

function setClaude(enabled) {
  const current = readJson(claudeConfigPath())?.mcpServers?.[MCP_NAME];
  if (enabled) {
    if (current && !isOurMcpEntry(current)) throw new Error(`Une entrée « ${MCP_NAME} » étrangère existe déjà dans Claude Code : elle n'a pas été modifiée.`);
    if (isOurMcpEntry(current)) return false;
    const r = runClaude(["mcp", "add", "--scope", "user", MCP_NAME, "--", nodeForClients(), MCP_SCRIPT]);
    if (r.status !== 0) throw new Error(`Ajout MCP Claude Code échoué : ${(r.stderr || r.stdout || "commande claude indisponible").trim()}`);
    return true;
  }
  if (!current) return false;
  if (!isOurMcpEntry(current)) throw new Error(`L'entrée « ${MCP_NAME} » de Claude Code n'est pas la nôtre : elle n'a pas été retirée.`);
  const r = runClaude(["mcp", "remove", "--scope", "user", MCP_NAME]);
  if (r.status !== 0) throw new Error(`Retrait MCP Claude Code échoué : ${(r.stderr || r.stdout || "").trim()}`);
  return true;
}

const tomlString = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

function setCodex(enabled) {
  const file = codexConfigPath();
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {}
  const hasOurs = text.includes(CODEX_BEGIN);
  const foreign = text.includes("[mcp_servers.eco-gemini-bridge]") && !hasOurs;
  if (enabled) {
    if (foreign) throw new Error("Une section [mcp_servers.eco-gemini-bridge] étrangère existe déjà dans Codex : elle n'a pas été modifiée.");
    if (hasOurs) return false;
    const block = [
      CODEX_BEGIN,
      "[mcp_servers.eco-gemini-bridge]",
      `command = ${tomlString(nodeForClients())}`,
      `args = [${tomlString(MCP_SCRIPT)}]`,
      CODEX_END,
      "",
    ].join("\n");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${text && !text.endsWith("\n") ? `${text}\n` : text}${block}`);
    return true;
  }
  if (!hasOurs) return false;
  const start = text.indexOf(CODEX_BEGIN);
  const endIdx = text.indexOf(CODEX_END, start);
  if (endIdx < 0) throw new Error("Bloc Codex incomplet : retrait annulé pour ne pas abîmer config.toml.");
  const after = text.indexOf("\n", endIdx);
  const next = text.slice(0, start) + (after < 0 ? "" : text.slice(after + 1));
  fs.writeFileSync(file, next);
  return true;
}

// ---------- API publique du panneau ----------

// Lecture seule : ne lance jamais le navigateur, répond vite même si le moteur est arrêté.
export async function bridgeStatus() {
  const port = resolvePort();
  const state = readState();
  const base = {
    running: false,
    external: false,
    version: null,
    port,
    pid: null,
    startedAt: null,
    browser: normalizeBrowser({}),
    usage: { windows: [], error: "Passerelle arrêtée" },
    endpoints: endpointsFor(port),
    keyMasked: maskSecret(state.apiKey),
    activeRequests: 0,
    idleMinutes: normalizeIdleMinutes(state.idleMinutes ?? 30),
    mcp: mcpStatus(),
    logs: [],
  };
  let timer;
  const guard = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ ...base, usage: { windows: [], error: "Délai de lecture dépassé" } }), 1300);
    timer.unref();
  });
  const collect = (async () => {
    const h = await health(port, 700);
    if (!h) return base;
    const own = ownsRunningEngine(h, port);
    const out = { ...base, running: true, external: !own, version: h.version || null, pid: h.pid ?? null, startedAt: h.startedAt || null };
    const [st, us] = await Promise.all([
      callEngine(port, !own, "GET", "/api/bridge/status", undefined, 900),
      callEngine(port, !own, "GET", "/api/bridge/usage", undefined, 900),
    ]);
    if (st) {
      const logs = st.logs ?? st.recentLogs;
      out.browser = normalizeBrowser(st.browser);
      out.activeRequests = Number(st.activeRequests || 0);
      out.logs = Array.isArray(logs) ? logs.slice(0, 50) : [];
      if (own) out.idleMinutes = normalizeIdleMinutes(st.idleMinutes);
    }
    if (us?.error && !out.browser.connected) us.error = "La fenêtre Gemini dédiée est fermée";
    out.usage = st || us ? normalizeUsage(us) : { windows: [], error: "Passerelle non joignable" };
    return out;
  })().catch(() => base);
  try {
    return await Promise.race([collect, guard]);
  } finally {
    clearTimeout(timer);
  }
}

export async function startBridge() {
  const port = resolvePort();
  if (await health(port, 1000)) return bridgeStatus();
  const store = new StateStore(dataDir());
  const node = findNode();
  const direct = node && !/\.cmd$/i.test(node);
  const child = spawn(direct ? node : process.execPath, [ENGINE], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    cwd: ENGINE_DIR,
    env: { ...process.env, ECO_GEMINI_BRIDGE_PORT: String(port), ECO_GEMINI_BRIDGE_DATA_DIR: store.dataDir, ...(direct ? {} : { ELECTRON_RUN_AS_NODE: "1" }) },
  });
  let exited = false;
  child.on("exit", () => {
    exited = true;
  });
  child.on("error", () => {
    exited = true;
  });
  child.unref();
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (await health(port, 500)) return bridgeStatus();
    if (exited) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Impossible de démarrer la passerelle sur le port ${port} : le port est peut-être utilisé par une autre application.`);
}

export async function stopBridge() {
  const port = resolvePort();
  const h = await health(port, 1000);
  if (!h) return { ok: true, stopped: false, message: "La passerelle est déjà arrêtée." };
  if (!ownsRunningEngine(h, port)) {
    throw new Error(`Une passerelle Gemini tourne déjà sur le port ${port}, lancée hors EcoLogic. Elle n'a pas été arrêtée : fermez-la depuis son propre module.`);
  }
  await callEngine(port, false, "POST", "/api/bridge/shutdown", {}, 2000);
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline && (await health(port, 300))) {
    await new Promise((r) => setTimeout(r, 200));
  }
  // Dernier recours : uniquement le pid que le moteur a écrit et qui répond bien sur ce port.
  const again = await health(port, 300);
  if (again && ownsRunningEngine(again, port)) process.kill(again.pid);
  const info = readJson(pidFile());
  if (info && Number(info.pid) === Number(h.pid)) fs.rmSync(pidFile(), { force: true });
  return { ok: true, stopped: true };
}

export async function openGemini() {
  const port = resolvePort();
  let h = await health(port, 1000);
  if (!h) {
    await startBridge();
    h = await health(port, 1000);
  }
  const external = !ownsRunningEngine(h, port);
  const res = await callEngine(port, external, "POST", "/api/bridge/open", {}, 60_000);
  if (!res) throw new Error("La page Gemini n'a pas pu être ouverte dans le navigateur dédié.");
  return normalizeBrowser(res.browser);
}

export async function testBridge({ prompt = "Réponds exactement : OK", model = "gemini-web-auto" } = {}) {
  const port = resolvePort();
  let h = await health(port, 1000);
  if (!h) {
    await startBridge();
    h = await health(port, 1000);
  }
  const external = !ownsRunningEngine(h, port);
  const res = await callEngine(port, external, "POST", "/api/bridge/test", { prompt, model }, 190_000);
  if (!res) return { ok: false, error: "Le test n'a pas abouti (délai dépassé ou passerelle injoignable)." };
  if (external) {
    const text = res.data?.choices?.[0]?.message?.content || "";
    return res.ok && res.data ? { ok: true, elapsedMs: res.elapsedMs, text } : { ok: false, error: res.data?.error?.message || "Échec du test" };
  }
  return res;
}

export async function bridgeKey() {
  return { key: readState().apiKey || null };
}

export async function rotateBridgeKey() {
  const port = resolvePort();
  const h = await health(port, 700);
  if (h && !ownsRunningEngine(h, port)) {
    throw new Error("Une passerelle externe tourne : sa clé se renouvelle depuis son propre module.");
  }
  if (h) {
    const res = await callEngine(port, false, "POST", "/api/bridge/rotate-key", {}, 3000);
    if (!res?.key) throw new Error("Renouvellement de la clé impossible.");
    return { key: res.key };
  }
  const store = new StateStore(dataDir());
  return { key: store.rotateApiKey().apiKey };
}

export async function setBridgeConfig({ idleMinutes } = {}) {
  if (idleMinutes === undefined) throw new Error("Aucun réglage fourni.");
  const minutes = normalizeIdleMinutes(idleMinutes);
  const port = resolvePort();
  const h = await health(port, 700);
  if (h && !ownsRunningEngine(h, port)) {
    throw new Error("Ce réglage ne s'applique qu'à la passerelle EcoLogic.");
  }
  if (h) {
    const res = await callEngine(port, false, "POST", "/api/bridge/config", { idleMinutes: minutes }, 3000);
    if (!res?.ok) throw new Error("Réglage non appliqué.");
    return { idleMinutes: res.idleMinutes };
  }
  const store = new StateStore(dataDir());
  return { idleMinutes: store.update({ idleMinutes: minutes }).idleMinutes };
}

export async function setBridgeMcp(target, enabled) {
  const list = target === "all" ? TARGETS : [target];
  if (!list.every((t) => TARGETS.includes(t))) throw new Error(`Cible inconnue : ${target}`);
  const results = [];
  for (const t of list) {
    try {
      const changed = t === "antigravity" ? setAntigravity(Boolean(enabled)) : t === "claude" ? setClaude(Boolean(enabled)) : setCodex(Boolean(enabled));
      results.push({ target: t, enabled: Boolean(enabled), changed, error: null });
    } catch (err) {
      results.push({ target: t, enabled: Boolean(enabled), changed: false, error: err.message });
    }
  }
  return { ok: results.every((r) => !r.error), results };
}

// ---------- CLI ----------

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function cli() {
  const cmd = process.argv[2];
  const target = argValue("--target") || "all";
  const out = (x) => console.log(typeof x === "string" ? x : JSON.stringify(x, null, 2));
  switch (cmd) {
    case "start":
      return out(await startBridge());
    case "stop":
      return out(await stopBridge());
    case "status":
      return out(await bridgeStatus());
    case "open":
      return out(await openGemini());
    case "usage":
      return out((await bridgeStatus()).usage);
    case "test": {
      const prompt = argValue("--prompt");
      return out(await testBridge(prompt ? { prompt } : {}));
    }
    case "mcp-on":
      return out(await setBridgeMcp(target, true));
    case "mcp-off":
      return out(await setBridgeMcp(target, false));
    case "bridge-key":
      return out(await bridgeKey());
    case "rotate-key":
      return out(await rotateBridgeKey());
    default:
      console.error("Usage : node eco-gemini-bridge.mjs <start|stop|status|open|usage|test|mcp-on|mcp-off|bridge-key|rotate-key> [--target antigravity|claude|codex|all] [--prompt \"...\"]");
      process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli().catch((err) => {
    console.error(`Erreur : ${err?.message || err}`);
    process.exitCode = 1;
  });
}
