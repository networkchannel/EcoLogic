import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const home = mkdtempSync(join(tmpdir(), "eco-hooks-"));
const data = join(home, "Local", "AutoCompact-AG");
const bin = join(home, "bin");
mkdirSync(data, { recursive: true });
mkdirSync(bin);
writeFileSync(join(bin, "rtk.exe"), "");
writeFileSync(join(data, "addons.json"), JSON.stringify({ shellGuard: { enabled: true }, readGuard: { enabled: true, maxLines: 180 } }));
const big = join(home, "gros.txt");
writeFileSync(big, Array.from({ length: 3000 }, (_, i) => `ligne ${i} de texte assez longue pour dépasser le plafond`).join("\n"));
test.after(() => rmSync(home, { recursive: true, force: true }));

const run = (script, payload) => JSON.parse(spawnSync(process.execPath, [resolve("scripts", script)], {
  input: JSON.stringify(payload), encoding: "utf8",
  env: { ...process.env, USERPROFILE: home, HOME: home, LOCALAPPDATA: join(home, "Local"), PATH: bin }
}).stdout);

// Antigravity envoie { toolCall: { name, args } } ; les autres plateformes tool_input.
for (const [label, wrap] of [["toolCall.args", args => ({ toolCall: { args } })], ["tool_input", args => ({ tool_input: args })]]) {
  test(`garde terminal actif avec ${label}`, () => {
    assert.equal(run("eco-shell-guard.mjs", wrap({ CommandLine: "git status" })).overwrite?.CommandLine, "rtk git status");
  });
  test(`garde de lecture actif avec ${label}`, () => {
    assert.ok(run("eco-read-guard.mjs", wrap({ Path: big })).overwrite, "lecture bornée");
    assert.ok(run("eco-read-guard.mjs", wrap({ AbsolutePath: big })).overwrite, "AbsolutePath borné");
    assert.equal(run("eco-read-guard.mjs", wrap({ Path: join(home, "package-lock.json") })).decision, "deny");
  });
}
