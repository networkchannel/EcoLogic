import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseCommit, collectAdded, findGitleaks } from "../scripts/eco-secret-guard.mjs";

const SCRIPT = resolve("scripts/eco-secret-guard.mjs");
// Assemblé à l'exécution pour que ce fichier ne contienne pas de faux secret.
const FAKE = ["AKIA", "Z7QXW3ERT5YUIO2P"].join("");

function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), "eco-secret-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => assert.equal(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.test", ...a], { cwd: dir }).status, 0, a.join(" "));
  git("init", "-q");
  writeFileSync(join(dir, "a.txt"), "bonjour\n");
  git("add", ".");
  git("commit", "-qm", "init");
  return { dir, git };
}

function hook(dir, CommandLine, enabled = true) {
  const local = join(dir, ".git", "local");
  mkdirSync(join(local, "AutoCompact-AG"), { recursive: true });
  writeFileSync(join(local, "AutoCompact-AG", "addons.json"), JSON.stringify({ tools: { gitleaks: enabled } }));
  const r = spawnSync(process.execPath, [SCRIPT], { input: JSON.stringify({ toolCall: { args: { CommandLine, Cwd: dir } } }), encoding: "utf8", env: { ...process.env, LOCALAPPDATA: local } });
  return JSON.parse(r.stdout);
}

test("reconnaît les commandes de commit et leurs variantes", () => {
  for (const [cmd, whole] of [
    ["git commit -m x", false], ["git commit -am x", true], ["git add -A && git commit -m x", true], ["git add .; git commit -m x", true],
    ["rtk git commit -m x", false], ["git -c user.name=a commit --all", true], ["git commit -m \"ajout -a\"", false], ["git commit --amend --no-edit", false]
  ]) assert.equal(parseCommit(cmd)?.wholeTree, whole, cmd);
  assert.equal(parseCommit("git -C \"C:/mon projet\" commit -m x").dir, "C:/mon projet");
  for (const cmd of ["git status", "echo commit", "git log --grep commit", "npm run commit", "git show commit"]) assert.equal(parseCommit(cmd), null, cmd);
});

test("rassemble l'index seul, ou tout l'arbre de travail avec les nouveaux fichiers", t => {
  const { dir, git } = repo(t);
  writeFileSync(join(dir, "a.txt"), "bonjour\n++ indexé\n");
  git("add", ".");
  writeFileSync(join(dir, "neuf é.txt"), "nouveau\n");
  assert.deepEqual(collectAdded(dir, false).files, ["a.txt"]);
  assert.match(collectAdded(dir, false).text, /^\+\+ indexé$/m);
  assert.ok(collectAdded(dir, true).files.includes("neuf é.txt"));
});

test("bloque un secret, sans l'afficher, et laisse passer le reste", { skip: !findGitleaks() && "gitleaks absent" }, t => {
  const { dir, git } = repo(t);
  assert.equal(hook(dir, "git commit -m x").decision, "allow");
  writeFileSync(join(dir, "conf.js"), `const k = "${FAKE}"\n`);
  assert.equal(hook(dir, "git status").decision, "allow");
  const combined = hook(dir, "git add -A && git commit -m x");
  assert.equal(combined.decision, "deny");
  assert.match(combined.reason, /conf\.js/);
  assert.ok(!combined.reason.includes(FAKE));
  assert.equal(hook(dir, "git commit -m x").decision, "allow", "non indexé");
  git("add", ".");
  assert.equal(hook(dir, "git commit -m x").decision, "deny");
  assert.equal(hook(dir, "git commit -m x", false).decision, "allow", "module désactivé");
});
