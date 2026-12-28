import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { DEFAULT_CDP_PORT, DEFAULT_LOCAL_PORT, PROVIDER_ID } from "./constants.mjs"

// Dossier des données : même emplacement que la passerelle déjà installée sur le PC,
// pour réutiliser la connexion Google du Chrome dédié. Surchargeable pour les tests.
export function defaultDataDir() {
  const explicit = String(process.env.ECO_GEMINI_BRIDGE_DATA_DIR || "").trim()
  if (explicit) return path.resolve(explicit)
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
    return path.join(local, "Gemini-MCP-Bridge", "data")
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), PROVIDER_ID)
}

export function generateApiKey() {
  return `gwb_${crypto.randomBytes(24).toString("hex")}`
}

export function maskSecret(value, head = 6, tail = 4) {
  const s = String(value || "")
  if (!s) return ""
  if (s.length <= head + tail + 3) return "*".repeat(Math.min(8, s.length))
  return `${s.slice(0, head)}...${s.slice(-tail)}`
}

const DEFAULT_IDLE_MINUTES = 30

export class StateStore {
  constructor(dataDir = defaultDataDir()) {
    this.dataDir = path.resolve(dataDir)
    this.stateFile = path.join(this.dataDir, "state.json")
    this.chromeProfileDir = path.join(this.dataDir, "chrome-profile")
    this._state = this._load()
  }

  _defaults() {
    return {
      port: DEFAULT_LOCAL_PORT,
      cdpUrl: `http://127.0.0.1:${DEFAULT_CDP_PORT}`,
      apiKey: generateApiKey(),
      toolBridge: true,
      timeoutMs: 600_000,
      idleMinutes: DEFAULT_IDLE_MINUTES,
    }
  }

  _load() {
    fs.mkdirSync(this.dataDir, { recursive: true })
    let existing = {}
    try {
      if (fs.existsSync(this.stateFile)) existing = JSON.parse(fs.readFileSync(this.stateFile, "utf8")) || {}
    } catch {
      existing = {}
    }
    const merged = { ...this._defaults(), ...existing }
    if (!merged.apiKey || typeof merged.apiKey !== "string") merged.apiKey = generateApiKey()
    // La clé est toujours exigée : pas de mode sans authentification.
    merged.requireApiKey = true
    merged.idleMinutes = normalizeIdleMinutes(merged.idleMinutes)
    this._save(merged)
    return merged
  }

  _save(next) {
    fs.mkdirSync(this.dataDir, { recursive: true })
    const tmp = `${this.stateFile}.${process.pid}.tmp`
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
    fs.renameSync(tmp, this.stateFile)
  }

  get() {
    return { ...this._state }
  }

  update(patch) {
    const next = { ...this._state, ...patch, requireApiKey: true }
    if ("idleMinutes" in patch) next.idleMinutes = normalizeIdleMinutes(patch.idleMinutes)
    this._state = next
    this._save(next)
    return this.get()
  }

  rotateApiKey() {
    return this.update({ apiKey: generateApiKey() })
  }
}

// 0 = jamais d'arrêt automatique. Valeurs bornées pour éviter les réglages absurdes.
export function normalizeIdleMinutes(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return DEFAULT_IDLE_MINUTES
  return Math.min(1440, Math.max(0, Math.round(n)))
}
