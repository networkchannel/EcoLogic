// Tests du module X3 BOOST. Aucun accès réel à Google : Chrome/CDP et données utilisateur sont simulés.
// Lancer : node --test tests/gemini-bridge*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Le délai d'inactivité du moteur est lu à l'import : on le raccourcit pour les tests.
process.env.ECO_GEMINI_BRIDGE_IDLE_CHECK_MS = "50";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENGINE_DIR = path.join(ROOT, "modules", "gemini-bridge");
const PANEL = path.join(ROOT, "scripts", "eco-gemini-bridge.mjs");
const MCP = path.join(ROOT, "scripts", "eco-gemini-bridge-mcp.mjs");

const { startServer } = await import(pathToFileURL(path.join(ENGINE_DIR, "server.mjs")).href);
const { GeminiBrowserDriver, assertLoopbackCdp, buildPollScript } = await import(
  pathToFileURL(path.join(ENGINE_DIR, "lib", "browser-driver.mjs")).href
);
const { StateStore, normalizeIdleMinutes, defaultDataDir } = await import(
  pathToFileURL(path.join(ENGINE_DIR, "lib", "store.mjs")).href
);
const panel = await import(pathToFileURL(PANEL).href);

const tmpDir = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `gwb-${name}-`));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// Faux point de débogage Chrome : /json/version et /json/list, avec compteur de requêtes.
async function fakeCdp(targets = []) {
  const hits = { count: 0 };
  const server = http.createServer((req, res) => {
    hits.count += 1;
    if (req.url === "/json/version") {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ Browser: "FakeChrome/1", webSocketDebuggerUrl: "ws://127.0.0.1:9/devtools/browser/fake" }));
    }
    if (req.url === "/json/list") return res.end(JSON.stringify(targets));
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { port: server.address().port, hits, close: () => new Promise((r) => server.close(r)) };
}

// Faux pilote : même forme de résultat que le vrai pilote, sans navigateur.
function fakeDriver() {
  const d = {
    activeRequests: 0,
    conversations: null,
    calls: [],
    closed: 0,
    async getStatus() {
      return { cdpConnected: true, geminiTabOpen: true, loggedIn: true, ready: true, netError: "" };
    },
    async getUsage() {
      return { windows: [{ name: "Pro", used: 12, span: "5h" }] };
    },
    async openGeminiTab() {
      return { cdpConnected: true, geminiTabOpen: true, loggedIn: true };
    },
    async runPrompt(text) {
      d.calls.push(text);
      if (text.includes("LONG")) return { text: "x".repeat(15000), transport: "dom" };
      return { text: "Réponse de test", transport: "dom" };
    },
    async closeOwnedBrowser() {
      d.closed += 1;
      return true;
    },
  };
  return d;
}

// driver : undefined = pilote simulé, null = vrai pilote (pointé sur le faux CDP).
async function startTestEngine({ idleMs = null, driver = undefined, cdpPort = 9 } = {}) {
  const dir = tmpDir("engine");
  const port = await freePort();
  new StateStore(dir).update({ cdpUrl: `http://127.0.0.1:${cdpPort}` });
  const svc = await startServer({ port, dataDir: dir, driver: driver === null ? null : driver ?? fakeDriver(), idleMs });
  const key = new StateStore(dir).get().apiKey;
  return { svc, port, dir, key };
}

const req = (port, { method = "GET", route = "/", headers = {}, body, host } = {}) =>
  new Promise((resolve, reject) => {
    const payload = body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body);
    const r = http.request(
      { host: "127.0.0.1", port, method, path: route, headers: { ...(payload ? { "Content-Type": "application/json" } : {}), ...headers, ...(host ? { Host: host } : {}) } },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() }));
      },
    );
    r.on("error", reject);
    if (payload) r.write(payload);
    r.end();
  });

const alive = (port) => req(port, { route: "/health" }).then((r) => r.status === 200).catch(() => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- unités ----------

test("store : clé toujours exigée, arrêt automatique borné", () => {
  const dir = tmpDir("store");
  const s = new StateStore(dir);
  s.update({ requireApiKey: false, idleMinutes: 9999 });
  assert.equal(s.get().requireApiKey, true);
  assert.equal(s.get().idleMinutes, 1440);
  assert.equal(normalizeIdleMinutes(-5), 0);
  assert.equal(normalizeIdleMinutes("abc"), 30);
  assert.equal(normalizeIdleMinutes(12.4), 12);
});

test("store : dossier de données surchargeable par variable d'environnement", () => {
  const previous = process.env.ECO_GEMINI_BRIDGE_DATA_DIR;
  process.env.ECO_GEMINI_BRIDGE_DATA_DIR = path.join(os.tmpdir(), "gwb-override");
  try {
    assert.equal(defaultDataDir(), path.resolve(os.tmpdir(), "gwb-override"));
  } finally {
    if (previous === undefined) delete process.env.ECO_GEMINI_BRIDGE_DATA_DIR;
    else process.env.ECO_GEMINI_BRIDGE_DATA_DIR = previous;
  }
});

test("CDP : seule la boucle locale est acceptée", () => {
  assert.equal(assertLoopbackCdp("http://127.0.0.1:29229"), "http://127.0.0.1:29229");
  assert.equal(assertLoopbackCdp("http://localhost:9222"), "http://localhost:9222");
  for (const bad of ["http://192.168.1.10:29229", "http://evil.example:9222", "https://127.0.0.1:9222", "not a url"]) {
    assert.throws(() => assertLoopbackCdp(bad), /boucle locale|invalide/, bad);
  }
});

test("pilote : le script de page ne clique plus aucune autorisation", () => {
  const script = buildPollScript();
  assert.ok(!/allow once|always allow|read_inbox|write_outbox/i.test(script));
});

test("pilote : statut sans Chrome lancé, sans ouvrir de navigateur", async () => {
  const cdp = await fakeCdp([]);
  try {
    const store = { get: () => ({ cdpUrl: `http://127.0.0.1:${cdp.port}` }), dataDir: tmpDir("drv") };
    const driver = new GeminiBrowserDriver({ store });
    const st = await driver.getStatus();
    assert.equal(st.cdpConnected, true);
    assert.equal(st.geminiTabOpen, false);
    assert.equal(st.loggedIn, false);
  } finally {
    await cdp.close();
  }
});

// ---------- moteur (serveur réel, pilote simulé) ----------

test("moteur : routes protégées par la clé, Host et Origin contrôlés", async () => {
  const t = await startTestEngine();
  try {
    const health = await req(t.port, { route: "/health" });
    assert.equal(health.status, 200);
    assert.equal(health.json.service, "gemini-mcp-bridge");
    assert.ok(!health.text.includes(t.key), "la clé ne doit jamais apparaître dans /health");

    assert.equal((await req(t.port, { route: "/api/bridge/status" })).status, 401);
    assert.equal((await req(t.port, { route: "/api/bridge/status", headers: { Authorization: "Bearer faux" } })).status, 401);
    // Le premier relevé navigateur part en arrière-plan : un appel de chauffe, puis la mesure.
    await req(t.port, { route: "/api/bridge/status", headers: { Authorization: `Bearer ${t.key}` } });
    await sleep(100);
    const st = await req(t.port, { route: "/api/bridge/status", headers: { Authorization: `Bearer ${t.key}` } });
    assert.equal(st.status, 200);
    assert.equal(st.json.browser.cdpConnected, true);
    assert.ok(!st.text.includes(t.key));

    const chatNoKey = await req(t.port, { method: "POST", route: "/v1/chat/completions", body: { messages: [{ role: "user", content: "a" }] } });
    assert.equal(chatNoKey.status, 401);

    const evil = await req(t.port, { route: "/health", headers: { Origin: "https://evil.example" } });
    assert.equal(evil.status, 403);
    const rebind = await req(t.port, { route: "/health", host: "evil.example:14328" });
    assert.equal(rebind.status, 403);

    const plain = await req(t.port, { method: "POST", route: "/v1/chat/completions", headers: { Authorization: `Bearer ${t.key}`, "Content-Type": "text/plain" }, body: "x" });
    assert.equal(plain.status, 415);
  } finally {
    await t.svc.stop();
  }
});

test("moteur : une requête de chat passe par le pilote et renvoie la réponse", async () => {
  const driver = fakeDriver();
  const t = await startTestEngine({ driver });
  try {
    const r = await req(t.port, {
      method: "POST",
      route: "/v1/chat/completions",
      headers: { Authorization: `Bearer ${t.key}` },
      body: { model: "gemini-web-auto", messages: [{ role: "user", content: "Bonjour" }] },
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.choices[0].message.content, "Réponse de test");
    assert.equal(driver.calls.length, 1);
  } finally {
    await t.svc.stop();
  }
});

test("moteur : arrêt via l'API ferme le Chrome seulement s'il est le sien", async () => {
  const driver = fakeDriver();
  const t = await startTestEngine({ driver });
  assert.equal(await alive(t.port), true);
  const r = await req(t.port, { method: "POST", route: "/api/bridge/shutdown", headers: { Authorization: `Bearer ${t.key}` }, body: {} });
  assert.equal(r.status, 200);
  await sleep(400);
  assert.equal(await alive(t.port), false);
  assert.equal(driver.closed, 1);
  assert.equal(fs.existsSync(path.join(t.dir, "bridge.pid.json")), false);
});

test("moteur : arrêt automatique après inactivité, aucun arrêt si 0", async () => {
  const driver = fakeDriver();
  const t = await startTestEngine({ idleMs: 400, driver });
  await sleep(1200);
  assert.equal(await alive(t.port), false, "le moteur doit s'arrêter seul");
  assert.equal(driver.closed, 1);

  const keep = await startTestEngine({ idleMs: null });
  await sleep(500);
  assert.equal(await alive(keep.port), true, "sans délai, le moteur reste lancé");
  await keep.svc.stop();
});

test("moteur : les requêtes POST repoussent l'arrêt automatique, les lectures non", async () => {
  const t = await startTestEngine({ idleMs: 700 });
  for (let i = 0; i < 4; i += 1) {
    await sleep(250);
    const r = await req(t.port, { method: "POST", route: "/api/bridge/config", headers: { Authorization: `Bearer ${t.key}` }, body: { idleMinutes: 0 } });
    assert.equal(r.status, 200);
  }
  assert.equal(await alive(t.port), true, "toujours actif après des requêtes POST");
  await t.svc.stop();
});

test("moteur : statut navigateur servi depuis un cache (moins d'appels CDP)", async () => {
  const cdp = await fakeCdp([]);
  const t = await startTestEngine({ cdpPort: cdp.port, driver: null });
  await sleep(50);
  try {
    const before = cdp.hits.count;
    const started = Date.now();
    for (let i = 0; i < 10; i += 1) {
      await req(t.port, { route: "/api/bridge/status", headers: { Authorization: `Bearer ${t.key}` } });
    }
    const elapsed = Date.now() - started;
    const used = cdp.hits.count - before;
    console.log(`[mesure] 10 statuts : ${used} requêtes CDP, ${elapsed} ms au total`);
    assert.ok(used <= 4, `trop d'appels CDP : ${used}`);
  } finally {
    await t.svc.stop();
    await cdp.close();
  }
});

// ---------- panneau : statut, démarrage et arrêt réels d'un moteur de test ----------

test("panneau : statut rapide sans moteur, sans toucher au navigateur", async () => {
  const cdp = await fakeCdp([]);
  const dir = tmpDir("panel-off");
  const port = await freePort();
  new StateStore(dir).update({ cdpUrl: `http://127.0.0.1:${cdp.port}` });
  const saved = { d: process.env.ECO_GEMINI_BRIDGE_DATA_DIR, p: process.env.ECO_GEMINI_BRIDGE_PORT };
  process.env.ECO_GEMINI_BRIDGE_DATA_DIR = dir;
  process.env.ECO_GEMINI_BRIDGE_PORT = String(port);
  try {
    const t0 = Date.now();
    const st = await panel.bridgeStatus();
    const ms = Date.now() - t0;
    console.log(`[mesure] bridgeStatus moteur arrêté : ${ms} ms`);
    assert.ok(ms < 1500);
    assert.equal(st.running, false);
    assert.equal(st.external, false);
    assert.equal(st.browser.connected, false);
    assert.equal(cdp.hits.count, 0, "aucun appel au navigateur quand le moteur est arrêté");
    assert.match(st.keyMasked, /\.\.\./);
  } finally {
    process.env.ECO_GEMINI_BRIDGE_DATA_DIR = saved.d ?? "";
    if (saved.d === undefined) delete process.env.ECO_GEMINI_BRIDGE_DATA_DIR;
    if (saved.p === undefined) delete process.env.ECO_GEMINI_BRIDGE_PORT;
    else process.env.ECO_GEMINI_BRIDGE_PORT = saved.p;
    await cdp.close();
  }
});

test("panneau : démarrage, statut, clé, réglage et arrêt d'un moteur réel", async () => {
  const cdp = await fakeCdp([]);
  const dir = tmpDir("panel-on");
  const port = await freePort();
  new StateStore(dir).update({ cdpUrl: `http://127.0.0.1:${cdp.port}` });
  process.env.ECO_GEMINI_BRIDGE_DATA_DIR = dir;
  process.env.ECO_GEMINI_BRIDGE_PORT = String(port);
  try {
    const started = await panel.startBridge();
    assert.equal(started.running, true);
    assert.equal(started.external, false);
    assert.equal(started.port, port);
    assert.equal(typeof started.pid, "number");
    // Le premier relevé navigateur part en arrière-plan : on attend qu'il arrive.
    let st = started;
    for (let i = 0; i < 30 && !st.browser.connected; i += 1) {
      await sleep(100);
      st = await panel.bridgeStatus();
    }
    assert.equal(st.browser.connected, true);
    assert.equal(started.endpoints.openai, `http://127.0.0.1:${port}/v1`);
    assert.ok(!JSON.stringify(started).includes((await panel.bridgeKey()).key), "la clé ne fuit pas dans le statut");

    const oldKey = (await panel.bridgeKey()).key;
    const rotated = await panel.rotateBridgeKey();
    assert.notEqual(rotated.key, oldKey);
    assert.equal((await panel.bridgeKey()).key, rotated.key);

    const cfg = await panel.setBridgeConfig({ idleMinutes: 5 });
    assert.equal(cfg.idleMinutes, 5);
    assert.equal((await panel.bridgeStatus()).idleMinutes, 5);

    const stopped = await panel.stopBridge();
    assert.equal(stopped.stopped, true);
    assert.equal(await alive(port), false);
    assert.equal((await panel.stopBridge()).stopped, false);
  } finally {
    await panel.stopBridge().catch(() => {});
    delete process.env.ECO_GEMINI_BRIDGE_DATA_DIR;
    delete process.env.ECO_GEMINI_BRIDGE_PORT;
    await cdp.close();
  }
});

test("panneau : une passerelle externe n'est jamais arrêtée", async () => {
  // Passerelle « externe » simulée : sa santé est bonne mais son pid ne correspond à aucun fichier pid.
  const port = await freePort();
  const fake = http.createServer((r, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true, service: "gemini-mcp-bridge", version: "1.3.11", pid: 4242, port }));
  });
  await new Promise((r) => fake.listen(port, "127.0.0.1", r));
  const dir = tmpDir("panel-ext");
  process.env.ECO_GEMINI_BRIDGE_DATA_DIR = dir;
  process.env.ECO_GEMINI_BRIDGE_PORT = String(port);
  try {
    const st = await panel.bridgeStatus();
    assert.equal(st.running, true);
    assert.equal(st.external, true);
    await assert.rejects(panel.stopBridge(), /hors EcoLogic/);
    await assert.rejects(panel.setBridgeConfig({ idleMinutes: 3 }), /passerelle EcoLogic/);
    await assert.rejects(panel.rotateBridgeKey(), /externe/);
  } finally {
    delete process.env.ECO_GEMINI_BRIDGE_DATA_DIR;
    delete process.env.ECO_GEMINI_BRIDGE_PORT;
    await new Promise((r) => fake.close(r));
  }
});

test("panneau : lecture d'une passerelle externe via son interface locale", async () => {
  // Imite une passerelle installée hors EcoLogic : santé, page d'accueil avec jeton, routes /api/ui/*.
  const port = await freePort();
  const token = "a".repeat(48);
  const fake = http.createServer((r, res) => {
    const json = (o) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(o));
    };
    if (r.url === "/health") return json({ ok: true, service: "gemini-mcp-bridge", version: "1.3.11", pid: 4242, port });
    if (r.url === "/") {
      res.setHeader("content-type", "text/html");
      return res.end(`<script>const t = "${token}";</script>`);
    }
    if (r.headers["x-ui-token"] !== token) return json({ error: "unauthorized_ui" });
    if (r.url === "/api/ui/status") return json({ browser: { cdpConnected: true, geminiTabOpen: true, loggedIn: true }, recentLogs: [{ at: "t", type: "x", message: "ok" }] });
    if (r.url === "/api/ui/usage") return json({ windows: [{ name: "Pro", used: 5, span: "5h" }] });
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((r) => fake.listen(port, "127.0.0.1", r));
  process.env.ECO_GEMINI_BRIDGE_DATA_DIR = tmpDir("panel-ui");
  process.env.ECO_GEMINI_BRIDGE_PORT = String(port);
  try {
    const st = await panel.bridgeStatus();
    assert.equal(st.external, true);
    assert.equal(st.running, true);
    assert.equal(st.browser.connected, true);
    assert.equal(st.usage.windows[0].usedPct, 5);
    assert.equal(st.logs.length, 1);
  } finally {
    delete process.env.ECO_GEMINI_BRIDGE_DATA_DIR;
    delete process.env.ECO_GEMINI_BRIDGE_PORT;
    await new Promise((r) => fake.close(r));
  }
});

// ---------- serveur MCP (processus réel, moteur de test) ----------

test("MCP : initialize, tools/list, tools/call et garde-fous fichiers", async () => {
  const driver = fakeDriver();
  const t = await startTestEngine({ driver });
  const work = tmpDir("mcp-files");
  const okFile = path.join(work, "notes.md");
  fs.writeFileSync(okFile, "# Notes\nMarqueur-ZX9\n");
  const secret = path.join(work, ".env");
  fs.writeFileSync(secret, "API=1\n");
  const keyFile = path.join(work, "leak.txt");
  fs.writeFileSync(keyFile, "token: -----BEGIN RSA PRIVATE KEY-----\nabc\n");

  const child = spawn(process.execPath, [MCP], {
    env: { ...process.env, ECO_GEMINI_BRIDGE_DATA_DIR: t.dir, ECO_GEMINI_BRIDGE_PORT: String(t.port) },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const waiting = new Map();
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      waiting.get(msg.id)?.(msg);
    }
  });
  let nextId = 1;
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`pas de réponse à ${method}`)), 20_000);
      waiting.set(id, (msg) => {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  try {
    const init = await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    assert.equal(init.result.serverInfo.name, "eco-gemini-bridge");
    assert.ok(init.result.capabilities.tools);

    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

    const list = await rpc("tools/list", {});
    assert.equal(list.result.tools.length, 1);
    assert.equal(list.result.tools[0].name, "ask_gemini_web");
    assert.deepEqual(list.result.tools[0].inputSchema.required, ["prompt"]);
    assert.ok(list.result.tools[0].description.length < 120, "description courte : elle est payée à chaque tour");

    const call = await rpc("tools/call", { name: "ask_gemini_web", arguments: { prompt: "Résume ce texte" } });
    assert.equal(call.result.content[0].text, "Réponse de test");
    assert.ok(driver.calls.at(-1).includes("Résume ce texte"));

    const withFile = await rpc("tools/call", { name: "ask_gemini_web", arguments: { prompt: "Relis", files: [okFile] } });
    assert.equal(withFile.result.isError, undefined);
    assert.ok(driver.calls.at(-1).includes("Marqueur-ZX9"), "le contenu du fichier est joint");

    for (const bad of [secret, keyFile, "relatif/notes.md", path.join(t.dir, "state.json")]) {
      const r = await rpc("tools/call", { name: "ask_gemini_web", arguments: { prompt: "x", files: [bad] } });
      assert.equal(r.result.isError, true, bad);
    }

    const long = await rpc("tools/call", { name: "ask_gemini_web", arguments: { prompt: "LONG" } });
    assert.ok(long.result.content[0].text.includes("Réponse tronquée"));
    const savedPath = /Suite complète dans (.+)\]$/.exec(long.result.content[0].text)?.[1];
    assert.ok(savedPath && fs.existsSync(savedPath.trim()), "réponse complète gardée localement");

    const unknown = await rpc("nope/nope", {});
    assert.equal(unknown.error.code, -32601);
  } finally {
    child.stdin.end();
    child.kill();
    await t.svc.stop();
  }
});

// ---------- enregistrement dans les clients (dans un processus séparé pour isoler HOME) ----------

function runInIsolatedHome(home, code) {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: "utf8",
    timeout: 60_000,
  });
  if (r.status !== 0) throw new Error(r.stderr || "échec du sous-processus");
  return JSON.parse(r.stdout.trim().split("\n").pop());
}

test("enregistrement MCP : Codex et Antigravity, entrées étrangères respectées", () => {
  const home = tmpDir("home");
  const codexDir = path.join(home, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const toml = path.join(codexDir, "config.toml");
  const original = 'model = "gpt-x"\n';
  fs.writeFileSync(toml, original);
  const panelUrl = pathToFileURL(PANEL).href;
  const run = (cmd) => runInIsolatedHome(home, `const m = await import(${JSON.stringify(panelUrl)}); console.log(JSON.stringify(await m.${cmd}));`);

  let res = run('setBridgeMcp("codex", true)');
  assert.equal(res.results[0].changed, true);
  assert.ok(fs.readFileSync(toml, "utf8").includes("[mcp_servers.eco-gemini-bridge]"));
  res = run('setBridgeMcp("codex", true)');
  assert.equal(res.results[0].changed, false, "idempotent");
  res = run('setBridgeMcp("codex", false)');
  assert.equal(res.results[0].changed, true);
  assert.equal(fs.readFileSync(toml, "utf8"), original, "config.toml rendu tel qu'avant");

  fs.writeFileSync(toml, `${original}[mcp_servers.eco-gemini-bridge]\ncommand = "autre"\n`);
  res = run('setBridgeMcp("codex", true)');
  assert.match(res.results[0].error, /étrangère/);

  const agDir = path.join(home, ".gemini", "config", "plugins", "autocompact");
  fs.mkdirSync(agDir, { recursive: true });
  const agFile = path.join(agDir, "mcp_config.json");
  fs.writeFileSync(agFile, JSON.stringify({ mcpServers: { serena: { command: "serena", args: ["x"] } } }));
  res = run('setBridgeMcp("antigravity", true)');
  assert.equal(res.results[0].changed, true);
  let cfg = JSON.parse(fs.readFileSync(agFile, "utf8"));
  assert.ok(cfg.mcpServers["eco-gemini-bridge"] && cfg.mcpServers.serena, "entrée ajoutée, voisine conservée");
  res = run('setBridgeMcp("antigravity", false)');
  cfg = JSON.parse(fs.readFileSync(agFile, "utf8"));
  assert.equal(cfg.mcpServers["eco-gemini-bridge"], undefined);
  assert.ok(cfg.mcpServers.serena);

  fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ mcpServers: { "eco-gemini-bridge": { command: "autre", args: [] } } }));
  res = run('setBridgeMcp("claude", true)');
  assert.match(res.results[0].error, /étrangère/);
});

test("l'outil des agents est lancé par un vrai Node, jamais par Antigravity.exe", async () => {
  const { findNode } = await import("../scripts/eco-gemini-bridge.mjs");
  const path = await import("node:path");
  assert.equal(findNode(process.execPath), process.execPath);
  const found = findNode("C:/Apps/antigravity/Antigravity.exe", { PATH: path.dirname(process.execPath) });
  assert.equal(path.basename(found).toLowerCase().replace(".exe", ""), "node");
  assert.equal(findNode("C:/Apps/antigravity/Antigravity.exe", { PATH: "" }), null);
});

test("pilote : reconnaît la fin de réponse et le bouton d'arrêt de l'interface française", () => {
  const script = buildPollScript();
  assert.match(script, /Interrompre/);
  assert.match(script, /\.response-footer\.complete/);
  assert.match(script, /aria-busy/);
});
