---
name: anti-ai-slop
description: Active le mode anti-slop pour créer, refondre ou auditer une interface web sans rendu générique d'IA. Facultatif, uniquement sur commande /anti-ai-slop.
argument-hint: "[explication]"
disable-model-invocation: true
---

# Anti-slop

## Demande

<demande>
$ARGUMENTS
</demande>

- La demande décrit une création, une refonte, une retouche ou un audit : la traiter avec ce qui suit.
- Elle est vide : reprendre l'interface en cours dans la conversation. S'il n'y en a pas, demander en une question quoi créer ou améliorer, puis attendre.
- Le mode reste actif pour le travail d'interface de cette conversation, jusqu'à ce que l'utilisateur demande de l'arrêter.

## Principe

Une seule question derrière chaque décision : **choisi, ou arrivé tout seul ?**
Le slop n'est pas un style, c'est une décision non prise. Interdire le violet ne suffit pas : sans intention précise, on converge juste vers un autre cliché.

## Priorités en cas de conflit

1. La demande de l'utilisateur, y compris si elle réclame du violet, du verre ou un serif.
2. La vérité du contenu, l'accessibilité, le comportement existant.
3. Le système de design déjà présent dans le projet.
4. Les règles de ce skill.

Retouche = garder l'identité, le texte et tout ce qui est hors périmètre. Refonte = garder le contenu et les fonctions, remplacer le visuel. Audit = rapporter, ne rien modifier.
N'installer aucune dépendance sans accord.

## 1. Cadrer

Lire d'abord le projet : tokens, composants, polices, écran voisin, vraies données. Puis fixer :

- **Mode** : *convaincre* (landing, vitrine), *opérer* (dashboard, outil), *lire* (docs, article), *montrer* (portfolio).
- **Public et action principale** : une phrase.
- **Matière réelle** : captures, photos, chiffres, citations disponibles, et ce qui manque.

Une information manquante ne bloque que si elle change le design : poser alors toutes les questions en un seul message. Sinon, déduire et annoncer l'hypothèse en une ligne.

## 2. Choisir une direction

Écrire un plan court avant de coder :

- **Ancrage** : un élément concret tiré du sujet (matériau, objet, geste, vocabulaire du métier).
- **Signature** : la seule chose dont on se souviendra. Toute l'audace va là, le reste se tait.
- **Couleurs** : 4 à 6 valeurs nommées, l'accent venant de la marque ou du sujet.
- **Typo** : une ou deux familles, avec leur rôle.
- **Composition** : une phrase, ou un croquis ASCII.

**Test du miroir** : le même plan irait-il à un concurrent, ou à un tout autre métier ? Si oui, changer la partie interchangeable avant de coder. Attention aux clichés de remplacement : crème + serif + terracotta, noir + accent acide, faux journal à filets fins, brutalisme sans raison.

## 3. Construire

Charger seulement ce qui sert :

- page publique → [references/pages.md](references/pages.md)
- dashboard, formulaire, tableau, outil → [references/app.md](references/app.md)
- animation, survol, transition → [references/motion.md](references/motion.md)

### Garder la structure qui rassure

Refuser le générique ne veut pas dire tout enlever. Repères rapides, choix proposés, étapes, horaires, contact : si le visiteur en a besoin pour se décider, la section reste. C'est sa forme qui doit venir du sujet.

- Relier chaque section à l'ancrage ou à l'action principale : un choix fait en haut se retrouve dans le formulaire, un type de produit se reconnaît à son dessin et se sélectionne.
- Remplacer une grille de cartes par une forme propre au contenu, pas par du vide.
- Ne rien répéter : une information a une seule place, sauf rappel utile au moment d'agir.

### Socle, toujours

- Couleurs, polices, espacements et rayons passent par des tokens.
- Contraste : 4,5:1 pour le texte, 3:1 pour le grand texte et les contours de contrôles utiles.
- Vrais `button`, `a`, `label`. Tout fonctionne au clavier, avec un `:focus-visible` net.
- Cibles tactiles de 44 px. Texte courant de 16 px, 14 px accepté dans une interface dense. Lignes de 65 à 75 caractères.
- Aucun défilement horizontal de la page à 375 px. Largeur plafonnée sur grand écran.
- Espace serré dans un groupe, large entre les groupes, plus grand au-dessus d'un titre qu'en dessous.
- États utiles : survol, focus, actif, désactivé, chargement, vide, erreur. Un changement d'état ne fait pas sauter la mise en page.
- `prefers-reduced-motion` respecté ; contenu visible même sans script.
- **Jamais de chiffre, avis, client, logo ou fonctionnalité inventé.** Mettre `[à fournir]` et le lister à la fin.

### À refuser par défaut

Seul le brief peut les justifier :

- surtitre en capitales espacées au-dessus d'un titre ; numéros 01/02/03 sans vraie séquence ;
- trois cartes identiques icône + titre + texte ; carte dans une carte ; même rayon et même ombre partout ;
- texte en dégradé, dégradé violet-bleu, halos, taches floues, verre décoratif ;
- barre colorée sur un côté d'une boîte arrondie ;
- un mot du titre en italique ou d'une autre couleur ;
- emoji en guise d'icône, « → » collé aux liens, métadonnées reliées par des « · » ;
- monospace pour « faire technique » ; faux graphiques et indicateurs de remplissage.

### Textes

Du point de vue de l'utilisateur, à la voix active, un rôle par texte. Un bouton nomme son effet (« Enregistrer »), et garde ce nom jusqu'à la confirmation. Une erreur dit quoi et comment corriger. Un écran vide propose l'action suivante. Supprimer toute phrase qu'un concurrent pourrait reprendre telle quelle.

## 4. Vérifier

1. `node "${CLAUDE_SKILL_DIR}/scripts/check.mjs" <fichiers ou dossiers>` : corriger les ERREURS, corriger ou justifier les ALERTES.
2. Rendre la page et **regarder** les captures à 375, 768 et 1440 px. Sans navigateur, le dire.
3. Cliquer pour de vrai chaque zone interactive, dessins compris. Tester l'action principale au clavier, puis un état d'erreur ou vide, avec des textes longs.
4. Suivre [references/audit.md](references/audit.md) : corriger le fond avant la forme.
5. Vérifier que rien d'utile au choix du visiteur n'a disparu, puis retirer un élément décoratif. Si rien ne manque, il était de trop.

Une passe de corrections groupées, une de confirmation, puis livrer. Un détecteur propre ne prouve pas que le design est bon.

**Rendu final** : ce qui a changé, la signature retenue, ce qui a été réellement vérifié, ce qui reste `[à fournir]`. Quelques lignes.
