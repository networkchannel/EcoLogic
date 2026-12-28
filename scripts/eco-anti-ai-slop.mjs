#!/usr/bin/env node
// EcoLogic — eco-anti-ai-slop.mjs
// Module facultatif : ajoute ou retire la commande /anti-ai-slop sur chaque plateforme.
// node eco-anti-ai-slop.mjs <on|off|refresh|status> [--target antigravity|claude|codex|all]
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "anti-ai-slop";
const SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "modules", NAME);
const HOME = homedir();
const PLUGIN = join(HOME, ".gemini", "config", "plugins", "autocompact");

// `present` : EcoLogic est installé sur cette plateforme.
const TARGETS = {
  antigravity: { label: "Antigravity", present: join(PLUGIN, "plugin.json"), skills: join(PLUGIN, "skills") },
  claude: { label: "Claude Code", present: join(HOME, ".claude", "ecologic"), skills: join(HOME, ".claude", "skills") },
  codex: { label: "OpenAI Codex", present: join(HOME, ".codex", "ecologic"), skills: join(HOME, ".codex", "skills") }
};
export const SLOP_TARGETS = Object.keys(TARGETS);

const dirOf = (id) => join(TARGETS[id].skills, NAME);

function listFiles(dir, prefix = "") {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]);
}

// Seul Claude Code remplace $ARGUMENTS et ${CLAUDE_SKILL_DIR} : ailleurs, on écrit la consigne et le chemin en clair.
function render(id, rel, text) {
  if (rel !== "SKILL.md" || id === "claude") return text;
  return text
    .replace(/\r\n/g, "\n")
    .replace(/^(argument-hint|disable-model-invocation):.*\n/gm, "")
    .replace(/<demande>\n\$ARGUMENTS\n<\/demande>/, () => `La demande est le texte qui suit \`/${NAME}\` (ou \`$${NAME}\`) dans le message de l'utilisateur.`)
    .replaceAll("${CLAUDE_SKILL_DIR}", () => dirOf(id).replaceAll("\\", "/"));
}

function isOurs(dir) {
  try { return /^name: anti-ai-slop\r?$/m.test(readFileSync(join(dir, "SKILL.md"), "utf8")); } catch { return false; }
}

export function slopInstalled(id) { return isOurs(dirOf(id)); }
export function slopAvailable(id) { return existsSync(TARGETS[id].present); }
export function slopSourceReady() { return isOurs(SOURCE); }

export function installSlop(id) {
  if (!slopSourceReady()) throw new Error(`Fichiers du module introuvables : ${SOURCE}`);
  const dir = dirOf(id);
  if (existsSync(dir) && !isOurs(dir)) throw new Error(`${dir} existe déjà et n'appartient pas à EcoLogic.`);
  const files = listFiles(SOURCE).map((rel) => [rel, render(id, rel, readFileSync(join(SOURCE, rel), "utf8"))]);
  const same = existsSync(dir) && listFiles(dir).length === files.length
    && files.every(([rel, text]) => existsSync(join(dir, rel)) && readFileSync(join(dir, rel), "utf8") === text);
  if (same) return false;
  rmSync(dir, { recursive: true, force: true });
  for (const [rel, text] of files) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text, "utf8");
  }
  return true;
}

// Un dossier du même nom qui n'est pas le nôtre n'est jamais supprimé.
export function removeSlop(id) {
  if (!slopInstalled(id)) return false;
  rmSync(dirOf(id), { recursive: true, force: true });
  return true;
}

function main(argv) {
  const [action, flag, value = "all"] = argv;
  if (!["on", "off", "refresh", "status"].includes(action) || (flag && flag !== "--target")
    || (value !== "all" && !TARGETS[value]) || argv.length > 3 || (flag && argv.length < 3)) {
    console.error("Usage : node eco-anti-ai-slop.mjs <on|off|refresh|status> [--target antigravity|claude|codex|all]");
    return 2;
  }
  let code = 0;
  for (const id of value === "all" ? SLOP_TARGETS : [value]) {
    const { label } = TARGETS[id];
    try {
      if (action === "on" && !slopAvailable(id)) {
        console.log(`${label} : EcoLogic n'y est pas installé, module ignoré.`);
        if (value !== "all") code = 1;
        continue;
      }
      if (action === "on") installSlop(id);
      if (action === "off") removeSlop(id);
      if (action === "refresh" && slopInstalled(id)) installSlop(id);
      const on = slopInstalled(id);
      if (action === "refresh" && !on) continue;
      console.log(`${label} : ${on ? `module anti-ai-slop actif (${id === "codex" ? "$" : "/"}${NAME} [explication])` : "module anti-ai-slop désactivé"}.`);
    } catch (e) {
      console.error(`${label} : ${e.message}`);
      code = 1;
    }
  }
  return code;
}

const invoked = process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (invoked) process.exitCode = main(process.argv.slice(2));
