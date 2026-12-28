# X3 BOOST (module facultatif)

Passerelle locale qui envoie des requêtes à l'app web Gemini via un Chrome dédié.
Elle permet de déléguer une tâche volumineuse (recherche, relecture, brouillon) au quota de Gemini Web.

## Fonctionnement

- Le moteur écoute sur `127.0.0.1:14328` uniquement.
- Il pilote un Chrome dédié (profil séparé, port de débogage 29229) connecté à gemini.google.com.
- Toutes les routes exigent la clé d'API du moteur (`gwb_...`).
- Après inactivité (30 min par défaut), il s'arrête. Il ferme aussi le Chrome dédié s'il l'a lancé lui-même.

## Utilisation

```
node scripts/eco-gemini-bridge.mjs start
node scripts/eco-gemini-bridge.mjs open          # ouvre Gemini dans le Chrome dédié, à se connecter une fois
node scripts/eco-gemini-bridge.mjs test --prompt "Réponds OK"
node scripts/eco-gemini-bridge.mjs status
node scripts/eco-gemini-bridge.mjs stop
node scripts/eco-gemini-bridge.mjs mcp-on --target claude   # antigravity | claude | codex | all
```

Le serveur MCP (`scripts/eco-gemini-bridge-mcp.mjs`) expose un seul outil, `ask_gemini_web`.
La clé n'est jamais écrite dans la configuration MCP : elle est lue dans les données locales à chaque appel.

## Modèle et niveau de réflexion

Choisis-les toi-même, une fois, dans la fenêtre Gemini dédiée : X3 BOOST les utilise tels quels.
Il ne clique pas dans ce menu : quand il le faisait, la réponse arrivait après une à deux minutes au lieu d'une dizaine de secondes.

## Données

Par défaut : `%LOCALAPPDATA%\Gemini-MCP-Bridge\data` (Windows), ce qui réutilise la connexion Google déjà faite.
Variable `ECO_GEMINI_BRIDGE_DATA_DIR` pour un autre dossier, `ECO_GEMINI_BRIDGE_PORT` pour un autre port.

## Limites

- Ce n'est pas une API officielle : le moteur pilote une page web. Un changement de Gemini peut le casser.
- Le quota et les conditions sont ceux de votre compte Google et de l'app Gemini.
- Une passerelle déjà lancée hors EcoLogic sur le même port est réutilisée, jamais arrêtée.

Crédits et modifications : voir `CREDITS.md`.
