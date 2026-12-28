// Outils externes facultatifs : versions épinglées, sans serveur MCP (aucun coût fixe en contexte).
// `rule` est la seule ligne ajoutée aux consignes de l'agent, et seulement si l'outil est actif.

export const GROUPS = ["Économiser le contexte", "Fiabiliser l'agent", "Mémoire et reprise", "Outils pour l'agent", "Modèles et interface"];

export const EXTERNAL_TOOLS = [
  {
    id: "ccusage",
    name: "ccusage",
    repo: "ccusage/ccusage",
    license: "MIT",
    group: "Économiser le contexte",
    gain: "Consommation réelle",
    desc: "Mesure les jetons vraiment consommés par Antigravity, Claude Code et Codex, d'après leurs journaux locaux. Affiché sur l'Accueil.",
    bin: "ccusage",
    npm: "ccusage@20.1.4"
  },
  {
    id: "gitleaks",
    name: "Gitleaks",
    repo: "gitleaks/gitleaks",
    license: "MIT",
    group: "Fiabiliser l'agent",
    gain: "Anti-fuite de clés",
    desc: "Bloque un commit de l'agent s'il contient une clé d'API, un jeton ou un mot de passe. L'analyse reste sur ton PC.",
    bin: "gitleaks",
    versionArgs: ["version"],
    zip: {
      url: "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_windows_x64.zip",
      sha256: "d29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e",
      exe: "gitleaks.exe"
    }
  },
  {
    id: "agent-browser",
    name: "Agent Browser",
    repo: "vercel-labs/agent-browser",
    license: "Apache-2.0",
    group: "Outils pour l'agent",
    gain: "Vrai navigateur",
    desc: "L'agent ouvre la page qu'il vient de coder, clique et prend des captures pour la vérifier. Utilise ton Chrome installé, avec un profil séparé.",
    bin: "agent-browser",
    npm: "agent-browser@0.45.1",
    rule: "**Agent Browser** : pour vérifier une page web, lire d'abord `agent-browser skills get core`, puis `agent-browser close` à la fin."
  },
  {
    id: "ctx7",
    name: "Context7",
    repo: "upstash/context7",
    license: "MIT",
    group: "Outils pour l'agent",
    gain: "Docs à jour",
    desc: "Donne à l'agent la documentation actuelle des bibliothèques au lieu de sa mémoire. Les questions partent vers context7.com.",
    bin: "ctx7",
    npm: "ctx7@0.13.9",
    rule: "**Context7** : en cas de doute sur une API de bibliothèque, `ctx7 library <nom> \"<question>\"` puis `ctx7 docs <id> \"<question>\"`. Service externe : jamais de code privé ni de secret dans la question."
  },
  {
    id: "ast-grep",
    name: "ast-grep",
    repo: "ast-grep/ast-grep",
    license: "MIT",
    group: "Outils pour l'agent",
    gain: "Refactor sûr",
    desc: "Cherche et remplace selon la structure du code, pas selon le texte. Idéal pour modifier le même motif dans beaucoup de fichiers.",
    bin: "ast-grep",
    npm: "@ast-grep/cli@0.51.4",
    npmArgs: ["--allow-scripts=@ast-grep/cli"],
    rule: "**ast-grep** : pour un motif de code répété, `ast-grep run -p 'foo($A)' -l ts` ; ajouter `-r 'bar($A)' -U` pour remplacer partout, après avoir relu les résultats."
  },
  {
    id: "markitdown",
    name: "MarkItDown",
    repo: "microsoft/markitdown",
    license: "MIT",
    group: "Outils pour l'agent",
    gain: "Documents en texte",
    desc: "Convertit PDF, Word, PowerPoint et Excel en Markdown léger avant lecture par l'agent.",
    bin: "markitdown",
    uv: "markitdown[pdf,docx,pptx,xlsx]==0.1.10",
    rule: "**MarkItDown** : pour lire un PDF, DOCX, PPTX ou XLSX, `markitdown \"<fichier>\" -o <sortie>.md` puis lire le Markdown par plages."
  }
].map(t => ({ category: "code", optional: true, homepage: `https://github.com/${t.repo}`, ...t }));

export const toolById = id => EXTERNAL_TOOLS.find(t => t.id === id) || null;

export function toolsRule(activeIds) {
  const lines = EXTERNAL_TOOLS.filter(t => t.rule && activeIds.has(t.id)).map(t => `- ${t.rule}`);
  return lines.length ? `# EcoLogic : outils disponibles en ligne de commande\n\n${lines.join("\n")}\n` : "";
}

// Résume la sortie de `ccusage daily --json --by-agent`.
export function summarizeUsage(json) {
  const names = { antigravity: "Antigravity", claude: "Claude Code", codex: "Codex", opencode: "OpenCode", gemini: "Gemini CLI" };
  return (Array.isArray(json?.daily) ? json.daily : []).map(d => ({
    date: String(d.period || ""),
    totalTokens: Number(d.totalTokens) || 0,
    cost: Math.round((Number(d.totalCost) || 0) * 100) / 100,
    agents: (Array.isArray(d.agents) ? d.agents : [])
      .map(a => ({ name: names[a.agent] || String(a.agent || "?"), tokens: Number(a.totalTokens) || 0 }))
      .sort((a, b) => b.tokens - a.tokens)
  }));
}
