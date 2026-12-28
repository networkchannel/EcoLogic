import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { summarizeUsage, toolsRule, EXTERNAL_TOOLS, GROUPS } from "../sidecars/panel/addons-tools.mjs";

const home = mkdtempSync(join(tmpdir(), "eco-catalog-"));
process.env.USERPROFILE = process.env.HOME = home;
process.env.LOCALAPPDATA = join(home, "Local");
process.env.APPDATA = join(home, "Roaming");
process.env.GEMINI_WEB_BRIDGE_DIR = join(home, "bridge");
const plugin = join(home, ".gemini", "config", "plugins", "autocompact");
const mcpFile = join(plugin, "mcp_config.json");
const cfgFile = join(process.env.LOCALAPPDATA, "AutoCompact-AG", "addons.json");
const json = p => JSON.parse(readFileSync(p, "utf8"));
mkdirSync(plugin, { recursive: true });
mkdirSync(join(cfgFile, ".."), { recursive: true });
cpSync("hooks.json", join(plugin, "hooks.json"));
const mine = { command: "node", args: ["C:/moi/server.js"] };
writeFileSync(mcpFile, JSON.stringify({ mcpServers: {
  serena: { command: "serena.exe", args: [] }, repomix: { command: "node", args: ["x/repomix/bin/repomix.cjs"] },
  jcodemunch: { command: "jcodemunch-mcp.exe", args: [] }, memory: { command: "node", args: ["x/@modelcontextprotocol/server-memory/dist/index.js"] }, perso: mine
} }));
const A = await import("../sidecars/panel/addons.mjs");
test.after(() => rmSync(home, { recursive: true, force: true }));

test("retire une seule fois les serveurs en double et garde les autres", () => {
  assert.deepEqual(A.retireRedundantMcp().map(x => x.name).sort(), ["Memory MCP", "Repomix", "jCodeMunch"]);
  assert.deepEqual(Object.keys(json(mcpFile).mcpServers), ["serena", "perso"]);
  assert.equal(A.getAddonsSnapshot().retired.length, 3);
  A.dismissRetired();
  assert.equal(A.getAddonsSnapshot().retired.length, 0);
  const d = json(mcpFile);
  d.mcpServers.repomix = { command: "node", args: ["repomix.cjs"] };
  writeFileSync(mcpFile, JSON.stringify(d));
  assert.equal(A.retireRedundantMcp().length, 0);
  assert.ok(json(mcpFile).mcpServers.repomix);
});

test("ne touche ni à un graphe mémoire rempli, ni à un serveur homonyme", () => {
  const graph = join(cfgFile, "..", "memory-graph.jsonl");
  const cfg = json(cfgFile);
  delete cfg.dedupDone;
  writeFileSync(cfgFile, JSON.stringify(cfg));
  writeFileSync(graph, '{"type":"entity"}\n');
  writeFileSync(mcpFile, JSON.stringify({ mcpServers: { memory: { command: "node", args: ["server-memory/index.js"] }, repomix: mine } }));
  assert.equal(A.retireRedundantMcp().length, 0);
  assert.equal(Object.keys(json(mcpFile).mcpServers).length, 2);
});

test("catalogue cohérent : groupes connus, doublons absents, packs valides", () => {
  const s = A.getAddonsSnapshot();
  const ids = s.addons.map(a => a.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ["jcodemunch", "repomix", "memory-mcp"]) assert.ok(!ids.includes(id));
  for (const a of s.addons) assert.ok(GROUPS.includes(a.group), a.id);
  for (const p of A.INSTALL_PRESETS) for (const id of p.addons) assert.ok(ids.includes(id), `${p.id}:${id}`);
  for (const p of A.INSTALL_PRESETS) assert.ok(!p.addons.includes("gemini-bridge"), "jamais dans un pack");
  assert.equal(s.addons.find(a => a.id === "gemini-bridge").configured, false);
  for (const t of EXTERNAL_TOOLS) assert.ok(t.zip || /[=@]=?\d+\.\d+/.test(t.npm || t.uv), `${t.id} épinglé`);
});

test("un outil s'active seulement s'il est installé, et sa consigne suit", async () => {
  const rule = join(plugin, "rules", "ecologic-tools.md");
  if (!A.getAddonsSnapshot().addons.find(a => a.id === "ctx7").installed) assert.throws(() => A.setupAddon("ctx7", true), /pas installé/);
  mkdirSync(join(process.env.APPDATA, "npm"), { recursive: true });
  writeFileSync(join(process.env.APPDATA, "npm", "ctx7.cmd"), "@echo 0.13.9\r\n");
  A.setupAddon("ctx7", true);
  assert.match(readFileSync(rule, "utf8"), /ctx7 library/);
  assert.equal((await A.testAddon("ctx7")).ok, true);
  A.setupAddon("ctx7", false);
  assert.equal(existsSync(rule), false);
});

test("les réglages existants survivent à une activation", () => {
  writeFileSync(cfgFile, JSON.stringify({ ...json(cfgFile), outputMode: "concis", antiAiSlop: { enabled: true } }));
  A.setupAddon("gemini-bridge", true);
  const c = json(cfgFile);
  assert.deepEqual([c.outputMode, c.antiAiSlop.enabled, c.geminiBridge.enabled], ["concis", true, true]);
  A.setupAddon("gemini-bridge", false);
});

test("résume ccusage et reste muet quand il n'y a rien", () => {
  assert.deepEqual(summarizeUsage({ daily: [{ period: "2026-12-28", totalTokens: 30, totalCost: 1.239, agents: [{ agent: "codex", totalTokens: 10 }, { agent: "antigravity", totalTokens: 20 }] }] }),
    [{ date: "2026-12-28", totalTokens: 30, cost: 1.24, agents: [{ name: "Antigravity", tokens: 20 }, { name: "Codex", tokens: 10 }] }]);
  assert.deepEqual(summarizeUsage(null), []);
  assert.equal(toolsRule(new Set(["ccusage"])), "");
});
