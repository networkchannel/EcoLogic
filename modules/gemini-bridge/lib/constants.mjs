// Constantes du moteur X3 BOOST (EcoLogic). Adapté de DaBinBinah/gemini-mcp-bridge (MIT), voir CREDITS.md.

export const PROVIDER_ID = "gemini-mcp-bridge"
export const PROVIDER_NAME = "X3 BOOST"
export const ENGINE_NAME = "eco-gemini-bridge"
export const PACKAGE_VERSION = "1.3.11-eco.1"

// Le moteur n'écoute que sur la boucle locale.
export const DEFAULT_LOCAL_HOST = "127.0.0.1"
export const DEFAULT_LOCAL_PORT = 14328
// Port de débogage du Chrome dédié (profil séparé de la navigation habituelle).
export const DEFAULT_CDP_PORT = 29229

// Au-delà, la requête est tronquée côté DOM. Gemini Web accepte de longs textes entiers.
export const DOM_MAX_PROMPT_CHARS = 200_000

export const GEMINI_APP_URL = "https://gemini.google.com/app"

export const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000 // 10 min pour les longues générations
export const SSE_HEARTBEAT_MS = 10_000

export const DEFAULT_MODELS = [
  {
    id: "gemini-web-auto",
    name: "Gemini Web Auto",
    description: "Modèle choisi dans la fenêtre Gemini",
    context: 1_000_000,
    output: 65_536,
    reasoning: true,
    attachment: true,
    tool_call: true,
  },
]

export function stripProviderPrefix(modelId) {
  const s = String(modelId || "").trim()
  if (!s) return DEFAULT_MODELS[0].id
  if (s.startsWith(`${PROVIDER_ID}/`)) return s.slice(PROVIDER_ID.length + 1)
  const slash = s.indexOf("/")
  if (slash > 0 && s.slice(0, slash).includes("gemini")) {
    return s.slice(slash + 1)
  }
  return s
}

export function resolveModelMeta(modelId) {
  const id = stripProviderPrefix(modelId)
  return DEFAULT_MODELS.find((m) => m.id === id) || {
    ...DEFAULT_MODELS[0],
    id,
    name: id,
  }
}
