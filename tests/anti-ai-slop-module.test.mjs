import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const PLUGIN = [".gemini", "config", "plugins", "autocompact"];

// Faux dossier utilisateur : la vraie configuration n'est jamais touchée.
function sandbox(t, platforms = ["antigravity", "claude", "codex"]) {
  const home = mkdtempSync(join(tmpdir(), "eco-slop-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const plugin = join(home, ...PLUGIN);
  if (platforms.includes("antigravity")) {
    for (const d of ["scripts", "modules", "sidecars", "plugin.json", "hooks.json"]) cpSync(join(REPO, d), join(plugin, d), { recursive: true });
  }
  for (const p of ["claude", "codex"]) if (platforms.includes(p)) mkdirSync(join(home, `.${p}`, "ecologic"), { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: join(home, "Local"), APPDATA: join(home, "Roaming") };
  const node = (args) => spawnSync(process.execPath, args, { encoding: "utf8", env });
  return {
    home, plugin, env,
    cli: (...a) => node([join(REPO, "scripts", "eco-anti-ai-slop.mjs"), ...a]),
    panel: (code) => {
      const r = node(["--input-type=module", "-e", `const p = await import(${JSON.stringify(pathToFileURL(join(plugin, "sidecars/panel/addons.mjs")).href)}); console.log(JSON.stringify(await (async () => { ${code} })()));`]);
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout.trim().split("\n").pop());
    },
    skill: (p) => join(p === "antigravity" ? plugin : join(home, `.${p}`), "skills", "anti-ai-slop")
  };
}
const state = "return p.getAddonsSnapshot().addons.find(a => a.id === 'anti-ai-slop').configured";

test("panneau : désactivé par défaut, activé partout, puis retiré partout", (t) => {
  const s = sandbox(t);
  assert.equal(s.panel(state), false);
  assert.ok(!existsSync(s.skill("antigravity")));
  const on = s.panel("return p.setupAddon('anti-ai-slop', true)");
  assert.equal(on.reloadRequired, false);
  assert.match(on.notice, /nouvelle discussion/);
  assert.equal(s.panel(state), true);
  assert.equal(s.panel("return p.testAddon('anti-ai-slop')").ok, true);
  for (const p of ["antigravity", "claude", "codex"]) assert.ok(existsSync(join(s.skill(p), "scripts", "check.mjs")), p);
  s.panel("return p.setupAddon('anti-ai-slop', false)");
  assert.equal(s.panel(state), false);
  for (const p of ["antigravity", "claude", "codex"]) assert.ok(!existsSync(s.skill(p)), p);
});

test("panneau : activer un autre module conserve le réglage", (t) => {
  const s = sandbox(t);
  s.panel("p.setupAddon('anti-ai-slop', true); return p.setupAddon('auto-verify', true)");
  assert.equal(s.panel(state), true);
});

test("démarrage du panneau : remet à jour une ancienne version", (t) => {
  const s = sandbox(t);
  s.panel("return p.setupAddon('anti-ai-slop', true)");
  const f = join(s.skill("antigravity"), "references", "app.md");
  writeFileSync(f, "ancien");
  s.panel("p.syncAntiAiSlop(); return 1");
  assert.notEqual(readFileSync(f, "utf8"), "ancien");
});

test("consignes adaptées à chaque plateforme", (t) => {
  const s = sandbox(t);
  assert.equal(s.cli("on").status, 0);
  const read = (p) => readFileSync(join(s.skill(p), "SKILL.md"), "utf8");
  assert.match(read("claude"), /^disable-model-invocation: true\r?$/m);
  assert.match(read("claude"), /\$ARGUMENTS/);
  for (const p of ["antigravity", "codex"]) {
    assert.doesNotMatch(read(p), /\$ARGUMENTS|CLAUDE_SKILL_DIR|disable-model-invocation|argument-hint/);
    const script = read(p).match(/node "([^"]+check\.mjs)"/)[1];
    assert.ok(existsSync(script), script);
  }
  assert.match(readFileSync(join(s.skill("codex"), "agents", "openai.yaml"), "utf8"), /allow_implicit_invocation: false/);
});

test("une seule plateforme, et rien là où EcoLogic est absent", (t) => {
  const s = sandbox(t, ["claude"]);
  assert.equal(s.cli("on", "--target", "claude").status, 0);
  assert.equal(s.cli("on", "--target", "codex").status, 1);
  assert.ok(!existsSync(join(s.home, ".codex")));
  assert.equal(s.cli("refresh").status, 0);
  assert.equal(s.cli("off", "--target", "claude").status, 0);
  assert.ok(!existsSync(s.skill("claude")));
});

test("un dossier étranger du même nom reste intact", (t) => {
  const s = sandbox(t);
  mkdirSync(s.skill("claude"), { recursive: true });
  const note = join(s.skill("claude"), "note.txt");
  writeFileSync(note, "x");
  assert.equal(s.cli("on", "--target", "claude").status, 1);
  assert.equal(s.cli("off", "--target", "claude").status, 0);
  assert.match(s.panel("return p.setupAddon('anti-ai-slop', true)").notice, /non appliqué : claude/);
  assert.equal(readFileSync(note, "utf8"), "x");
});

test("options invalides refusées", (t) => {
  const s = sandbox(t);
  for (const a of [[], ["oui"], ["on", "--target"], ["on", "--target", "vscode"], ["on", "claude"]]) assert.equal(s.cli(...a).status, 2, a.join(" "));
});
