# Crédits : X3 BOOST

Ce module reprend le moteur de **gemini-mcp-bridge**, projet MIT de DaBinBinah.

- Source : https://github.com/DaBinBinah/gemini-mcp-bridge
- Version : 1.3.11
- Commit : `475b9b4`
- Licence : MIT, texte complet dans `LICENSE` (copyright DaBinBinah, 2026)

## Modifications apportées pour EcoLogic

Le moteur est réduit au mode « dom » (pilotage d'un Chrome dédié par CDP).

**Retirés**
- Mode MCP et tunnel Cloudflare (`lib/tunnel.mjs`, `lib/mcp-server.mjs`), port MCP 14329.
- Auto-approbation des outils et détection des demandes de permission MCP.
- Intégration Magpie (`index.mjs`, `opencode.mjs`, `page/`, `panel/`, `lib/options.mjs` hors `readEffort`).
- Interface HTML (`ui/`) et route `/api/internal/retire`.
- Dossiers inbox/outbox et clé MCP.

**Sécurité**
- Écoute sur 127.0.0.1 uniquement. Clé d'API toujours exigée (plus d'option de désactivation).
- Contrôles Host et Origin sur toutes les requêtes. Une origine web est refusée.
- Adresse CDP limitée à la boucle locale (`assertLoopbackCdp`).
- La clé n'est jamais écrite dans les journaux ni dans `/health`.
- Adresse de la page Gemini fixée (plus de réglage libre de l'URL).

**Comportement**
- Arrêt automatique après inactivité (défaut 30 min, 0 = jamais). Il ferme le Chrome dédié seulement si le moteur l'a lancé.
- Statut navigateur servi depuis un cache de 3 s, rafraîchi en arrière-plan : un statut ne bloque plus sur CDP.
- Messages d'erreur visibles traduits en français (`browser-driver.mjs`, `translator.mjs`, `genai.mjs`).
- Boucle d'attente de réponse simplifiée : plus de branche MCP, même cadence qu'avant en mode DOM.

- Fenêtre réduite ou recouverte : la page reste à pleine vitesse (focus émulé et capture minuscule jamais enregistrée). Mesuré le 28/12/2026 sur la même question : 34 s avant, 7 s après.
- Boutons de l'interface française de Gemini reconnus.
- Envoi seulement quand la page est vraiment prête : envoyé trop tôt, un message restait sans réponse.
- Fin de réponse lue dans la page au lieu d'une attente fixe d'environ 3 s, et discussion vide préparée d'avance après 20 s sans demande.
- Demande annulée ou sans réponse après 3 min : la génération est interrompue avec le bouton de la page.
- Changement automatique de modèle et de niveau de réflexion retiré : il retardait la réponse d'une à deux minutes. Seul `gemini-web-auto` est proposé.

**Ajouts EcoLogic (hors de ce module)**
- `scripts/eco-gemini-bridge.mjs` : panneau et CLI.
- `scripts/eco-gemini-bridge-mcp.mjs` : serveur MCP à un outil.
- `tests/gemini-bridge.test.mjs` : tests sans accès à Google.

Les chemins de `modules/gemini-bridge/lib/` gardent le nom et l'API du projet d'origine lorsque c'est possible, pour faciliter les mises à jour.
