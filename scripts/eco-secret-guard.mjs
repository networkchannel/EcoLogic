#!/usr/bin/env node
// EcoLogic — eco-secret-guard.mjs
// Hook PreToolUse (run_command) : analyse avec gitleaks ce qu'un `git commit` va enregistrer.
// Secret trouvé -> commande refusée. Outil absent, délai dépassé ou erreur -> on laisse passer.

import { readFileSync, existsSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve, delimiter } from "node:path";
import { pathToFileURL } from "node:url";

const LOCAL = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_FILE = 512 * 1024;
const VALUE = String.raw`(?:"[^"]*"|'[^']*'|[^\s;&|]+)`;
const GIT = String.raw`(?:^|[;&|(]\s*|\brtk(?:\.exe)?\s+)git(?:\.exe)?((?:\s+-(?:C|c)\s+${VALUE}|\s+--?[\w-]+(?:=${VALUE})?)*)\s+`;

export function parseCommit(cmd) {
  const m = new RegExp(GIT + String.raw`commit\b([^;&|]*)`, "i").exec(cmd);
  if (!m) return null;
  const c = new RegExp(String.raw`\s-C\s+(${VALUE})`).exec(m[1]);
  // Les messages entre guillemets ne doivent pas être lus comme des options.
  const flags = m[2].replace(/"[^"]*"|'[^']*'/g, "");
  return {
    dir: c ? c[1].replace(/^["']|["']$/g, "") : "",
    // `git add` dans la même commande ou `commit -a` : l'index n'est pas encore à jour.
    wholeTree: new RegExp(GIT + String.raw`(?:add|stage)\b`, "i").test(cmd.slice(0, m.index + 1)) || /\s(?:-[b-zA-Z]*a[a-zA-Z]*|--all)\b/.test(flags)
  };
}

export function findGitleaks() {
  const dirs = [join(homedir(), ".local", "bin"), join(LOCAL, "Microsoft", "WinGet", "Links"), ...(process.env.PATH || "").split(delimiter)];
  for (const d of dirs) {
    for (const n of ["gitleaks.exe", "gitleaks"]) {
      const p = d && join(d.trim(), n);
      if (p && existsSync(p)) return p;
    }
  }
  return null;
}

function git(cwd, args) {
  const r = spawnSync("git", ["-c", "core.quotepath=off", ...args], { cwd, encoding: "utf8", timeout: 3000, windowsHide: true, maxBuffer: MAX_BYTES });
  return r.status === 0 ? r.stdout : "";
}

export function collectAdded(cwd, wholeTree) {
  const lines = [];
  const files = [];
  const push = (file, text) => { lines.push(text); files.push(file); };
  const base = wholeTree ? (git(cwd, ["rev-parse", "--verify", "-q", "HEAD"]) ? ["HEAD"] : ["--cached"]) : ["--cached"];
  let file = "";
  let inHunk = false;
  for (const l of git(cwd, ["diff", ...base, "-U0", "--no-color", "--no-ext-diff"]).split("\n")) {
    if (l.startsWith("diff --git ")) inHunk = false;
    else if (l.startsWith("@@")) inHunk = true;
    else if (!inHunk && l.startsWith("+++ ")) file = l.slice(4).trim().replace(/^"?b\//, "").replace(/"$/, "");
    else if (inHunk && l.startsWith("+")) push(file, l.slice(1));
  }
  if (wholeTree) {
    const root = git(cwd, ["rev-parse", "--show-toplevel"]).trim() || cwd;
    let bytes = 0;
    for (const f of git(root, ["ls-files", "-o", "--exclude-standard", "-z"]).split("\0").filter(Boolean).slice(0, 500)) {
      try {
        const p = join(root, f);
        const size = statSync(p).size;
        if (size > MAX_FILE || (bytes += size) > MAX_BYTES) continue;
        const buf = readFileSync(p);
        if (buf.includes(0)) continue;
        for (const l of buf.toString("utf8").split("\n")) push(f, l);
      } catch { }
    }
  }
  return { text: lines.join("\n"), files };
}

export function scan(bin, added) {
  if (!added.text.trim()) return [];
  const r = spawnSync(bin, ["stdin", "--no-banner", "--redact", "--log-level", "error", "-f", "json", "-r", "-"], {
    input: added.text, encoding: "utf8", timeout: 8000, windowsHide: true, maxBuffer: MAX_BYTES
  });
  if (r.status !== 1) return [];
  try {
    return JSON.parse(r.stdout).map(f => ({ rule: f.RuleID, file: added.files[f.StartLine - 1] || "?" }));
  } catch {
    return [];
  }
}

export function check(payload) {
  const input = payload?.tool_input || payload?.toolInput || payload?.toolCall?.args || payload?.args || payload?.arguments || payload || {};
  const cmd = input.CommandLine || input.commandLine || input.command || "";
  if (typeof cmd !== "string") return null;
  const commit = parseCommit(cmd);
  if (!commit) return null;
  const bin = findGitleaks();
  if (!bin) return null;
  const base = input.Cwd || input.cwd || payload.cwd || payload.workspacePaths?.[0] || process.cwd();
  const found = scan(bin, collectAdded(resolve(base, commit.dir || "."), commit.wholeTree));
  if (!found.length) return null;
  const list = [...new Set(found.map(f => `${f.file} (${f.rule})`))];
  return `Commit bloqué par EcoLogic : ${found.length} secret(s) probable(s) dans ${list.slice(0, 5).join(", ")}${list.length > 5 ? "…" : ""}. ` +
    "Retire-les du code (variable d'environnement, fichier ignoré par Git). Si c'est un faux positif, demande à l'utilisateur avant d'ajouter le commentaire gitleaks:allow sur la ligne.";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let reason = null;
  try {
    const cfg = JSON.parse(readFileSync(join(LOCAL, "AutoCompact-AG", "addons.json"), "utf8"));
    if (cfg?.tools?.gitleaks) reason = check(JSON.parse(readFileSync(0, "utf8")));
  } catch { }
  process.stdout.write(JSON.stringify(reason ? { decision: "deny", reason } : { decision: "allow" }));
}
