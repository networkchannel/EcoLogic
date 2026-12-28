#!/usr/bin/env node
// EcoLogic : serveur MCP stdio (sans dépendance) exposant un seul outil : ask_gemini_web.
// Délègue recherche, relecture ou brouillon volumineux au quota de l'app web Gemini.
// La clé du moteur est lue dans les données locales à chaque appel, jamais écrite dans une config MCP.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { PACKAGE_VERSION, DEFAULT_LOCAL_PORT, DEFAULT_MODELS } from "../modules/gemini-bridge/lib/constants.mjs";
import { defaultDataDir } from "../modules/gemini-bridge/lib/store.mjs";
import { bridgeStatus, startBridge } from "./eco-gemini-bridge.mjs";

const SERVER_NAME = "eco-gemini-bridge";
const MAX_REPLY_CHARS = 12_000; // au-delà, la réponse complète est gardée dans un fichier local
const MAX_FILES = 5;
const MAX_FILE_BYTES = 200 * 1024;
const MAX_FILES_BYTES = 400 * 1024;
const REQUEST_TIMEOUT_MS = 600_000;

const TOOL = {
  name: "ask_gemini_web",
  description: "Délègue à Gemini Web (quota séparé) : recherche, relecture, brouillon long.",
  inputSchema: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "Consigne complète." },
      files: { type: "array", items: { type: "string" }, description: "Chemins absolus de fichiers texte." },
    },
    required: ["prompt"],
  },
};

// Fichiers qu'on n'envoie jamais, même si on les demande.
const DENY_NAME = [
  /^\.env(\..*)?$/i,
  /\.(pem|key|p12|pfx|kdbx|keystore|jks|ppk)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^\.(npmrc|pypirc|netrc|git-credentials|pgpass|dockercfg)$/i,
  /^(authorized_keys|known_hosts)$/i,
  /credential|secret|password|passwd|token/i,
  /^(Login Data|Cookies|Local State|Web Data)$/i,
];
const DENY_SEGMENT = [".ssh", ".aws", ".gnupg", ".kube", ".azure", "chrome-profile", "Google/Chrome", "Google\\Chrome"];
// Motifs d'identifiants : on refuse le fichier plutôt que de l'envoyer à Google.
const SECRET_CONTENT = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bsk-[A-Za-z0-9_-]{32,}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
];

function log(...args) {
  // stdout est réservé au protocole MCP : les journaux vont sur stderr.
  console.error(`[${SERVER_NAME}]`, ...args);
}

function fail(message) {
  const err = new Error(message);
  err.userFacing = true;
  return err;
}

// Lit les fichiers demandés : chemins absolus, texte, taille bornée, aucun secret connu.
export function readRequestedFiles(list, dataDir = defaultDataDir()) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw fail("files doit être une liste de chemins absolus.");
  if (list.length > MAX_FILES) throw fail(`Au plus ${MAX_FILES} fichiers par appel.`);
  const root = path.resolve(dataDir).toLowerCase();
  let total = 0;
  const out = [];
  for (const raw of list) {
    const p = String(raw || "").trim();
    if (!path.isAbsolute(p)) throw fail(`Chemin refusé (il doit être absolu) : ${p}`);
    // Chemin réel : un lien au nom anodin ne doit pas mener à un fichier protégé.
    let normalized;
    try {
      normalized = fs.realpathSync(p);
    } catch {
      throw fail(`Fichier introuvable : ${path.basename(p)}`);
    }
    const lower = normalized.replace(/\\/g, "/").toLowerCase();
    if (path.resolve(normalized).toLowerCase().startsWith(root + path.sep) || lower === root.replace(/\\/g, "/")) {
      throw fail("Fichier refusé : il appartient aux données internes de la passerelle.");
    }
    const padded = `/${lower}/`;
    if (DENY_SEGMENT.some((seg) => padded.includes(`/${seg.replace(/\\/g, "/").toLowerCase()}/`))) {
      throw fail(`Fichier refusé (dossier sensible) : ${path.basename(normalized)}`);
    }
    const name = path.basename(normalized);
    if (DENY_NAME.some((re) => re.test(name))) throw fail(`Fichier refusé (secret probable) : ${name}`);
    let st;
    try {
      st = fs.statSync(normalized);
    } catch {
      throw fail(`Fichier introuvable : ${name}`);
    }
    if (!st.isFile()) throw fail(`Pas un fichier : ${name}`);
    if (st.size > MAX_FILE_BYTES) throw fail(`Fichier trop gros (max 200 Ko) : ${name}`);
    total += st.size;
    if (total > MAX_FILES_BYTES) throw fail("Les fichiers joints dépassent 400 Ko au total.");
    const buf = fs.readFileSync(normalized);
    if (buf.subarray(0, 8000).includes(0)) throw fail(`Fichier binaire refusé : ${name}`);
    const text = buf.toString("utf8");
    if (SECRET_CONTENT.some((re) => re.test(text))) throw fail(`Fichier refusé (contenu ressemblant à une clé ou un jeton) : ${name}`);
    out.push({ name, text });
  }
  return out;
}

export function buildPrompt(prompt, files) {
  const parts = [String(prompt || "").trim()];
  for (const f of files) {
    parts.push(`--- Fichier : ${f.name} ---\n${f.text}\n--- Fin du fichier : ${f.name} ---`);
  }
  return parts.join("\n\n");
}

async function askGemini(args, { dataDir = defaultDataDir() } = {}) {
  if (!args || typeof args.prompt !== "string" || !args.prompt.trim()) throw fail("prompt est requis.");
  const files = readRequestedFiles(args.files, dataDir);
  const content = buildPrompt(args.prompt, files);

  let status = await bridgeStatus();
  if (!status.running) {
    if (status.external) throw fail("Une passerelle Gemini externe occupe le port, sans clé utilisable par EcoLogic.");
    await startBridge();
    status = await bridgeStatus();
  }
  const keyFile = JSON.parse(fs.readFileSync(path.join(dataDir, "state.json"), "utf8"));
  const port = Number(status.port || keyFile.port || DEFAULT_LOCAL_PORT);
  const body = { model: DEFAULT_MODELS[0].id, messages: [{ role: "user", content }], stream: false };

  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${keyFile.apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw fail(`Passerelle injoignable : ${err?.name === "TimeoutError" ? "délai dépassé" : err?.message || "erreur réseau"}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw fail(data?.error?.message || `Erreur de la passerelle (HTTP ${res.status}).`);
  const answer = String(data?.choices?.[0]?.message?.content || "").trim();
  if (!answer) throw fail("Gemini Web n'a pas renvoyé de texte.");
  if (answer.length <= MAX_REPLY_CHARS) return answer;

  const dir = path.join(dataDir, "answers");
  fs.mkdirSync(dir, { recursive: true });
  // On ne garde que les dernières réponses longues.
  for (const old of fs.readdirSync(dir).filter((f) => f.startsWith("answer-")).sort().slice(0, -9)) fs.rmSync(path.join(dir, old), { force: true });
  const file = path.join(dir, `answer-${Date.now().toString(36)}.md`);
  fs.writeFileSync(file, answer, { mode: 0o600 });
  return `${answer.slice(0, MAX_REPLY_CHARS)}\n\n[Réponse tronquée : ${answer.length} caractères. Suite complète dans ${file}]`;
}

function ok(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export async function handleMessage(msg, deps = {}) {
  const { id, method, params } = msg || {};
  const isNotification = id === undefined;
  switch (method) {
    case "initialize":
      return ok(id, {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: PACKAGE_VERSION },
      });
    case "notifications/initialized":
    case "notifications/cancelled":
      return null;
    case "ping":
      return isNotification ? null : ok(id, {});
    case "tools/list":
      return ok(id, { tools: [TOOL] });
    case "tools/call": {
      if (params?.name !== TOOL.name) return rpcError(id, -32602, `Outil inconnu : ${params?.name}`);
      try {
        const text = await askGemini(params.arguments || {}, deps);
        return ok(id, { content: [{ type: "text", text }] });
      } catch (err) {
        if (!err?.userFacing) log("erreur", err?.message || err);
        return ok(id, { content: [{ type: "text", text: err?.userFacing ? err.message : "Erreur interne de la passerelle Gemini." }], isError: true });
      }
    }
    default:
      if (isNotification) return null;
      return rpcError(id, -32601, `Méthode non prise en charge : ${method}`);
  }
}

function main() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (obj) => {
    if (obj) process.stdout.write(`${JSON.stringify(obj)}\n`);
  };
  rl.on("line", (line) => {
    const text = line.trim();
    if (!text) return;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      send(rpcError(null, -32700, "JSON invalide"));
      return;
    }
    handleMessage(msg).then(send, (err) => log("erreur interne", err?.message || err));
  });
  rl.on("close", () => process.exit(0));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
