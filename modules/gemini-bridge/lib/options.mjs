// Options de requête (extrait du moteur X3 BOOST, MIT).

// Client reasoning effort → "low" | "medium" | "high" (Gemini Web thinking level), or null.
export function readEffort(body = {}) {
  const raw =
    body.reasoning_effort ??
    body.reasoning?.effort ??
    body.output_config?.effort ??
    body.thinking?.effort ??
    body.generationConfig?.thinkingConfig?.thinkingLevel ??
    null
  let v = String(raw ?? "").trim().toLowerCase()
  const budget = body.thinking?.type === "enabled" ? body.thinking.budget_tokens : body.generationConfig?.thinkingConfig?.thinkingBudget
  if (!v && Number(budget) > 0) {
    const b = Number(budget)
    v = b >= 16_000 ? "high" : b >= 4_000 ? "medium" : "low"
  }
  if (!v || v === "none" || v === "auto" || v === "default") return null
  if (v === "minimal" || v === "low") return "low"
  if (v === "medium") return "medium"
  if (v === "high" || v === "xhigh" || v === "max") return "high"
  return null
}
