# Animation

## 1. Faut-il animer ?

| Fréquence | Décision |
|---|---|
| Très fréquent ou déclenché au clavier | Aucune animation |
| Plusieurs dizaines de fois par jour | Quasi imperceptible, ou rien |
| Occasionnel (modale, tiroir, toast) | Animation standard |
| Rare (accueil, réussite) | Place au plaisir |

Nommer le but : retour d'action, provenance, changement d'état, transition moins brutale, explication. Sans but, ne pas animer. Ne jamais bouger pour le style une donnée en cours de lecture.

Page publique : un seul moment orchestré. Pas de fondu montant sur chaque section, ni de survol animé sur chaque carte.

## 2. Comment

L'outil le plus simple qui suffit : transition CSS, `@starting-style`, animation CSS, WAAPI, puis seulement une bibliothèque.

- Animer `transform` et `opacity`. Exceptions mesurées : `clip-path`, hauteur d'un accordéon, flou bref.
- Nommer les propriétés, jamais `transition: all`.
- Entrée depuis `scale(0.95)` et `opacity: 0`, jamais `scale(0)`.
- Popover et menu partent de leur déclencheur ; une modale reste centrée.
- Entrée et sortie en `ease-out`, déplacement à l'écran en `ease-in-out`, continu en `linear`. Pas de `ease-in`.
- Transition plutôt que keyframes pour tout ce qui peut être relancé vite.
- Sortie par le même chemin, un peu plus rapide. Fermé = `visibility: hidden`, sinon l'élément reste atteignable au clavier.

```css
:root {
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
}
```

| Élément | Durée |
|---|---|
| Appui sur bouton | 100-160 ms |
| Infobulle, petit popover | 125-200 ms |
| Menu, liste | 150-250 ms |
| Modale, tiroir | 200-500 ms |

## 3. Toujours livré avec

- Appui : `scale(0.97)` sur `:active`. Survol dans un outil : couleur ou bordure, pas de déplacement.
- Mouvement au survol sous `@media (hover: hover) and (pointer: fine)`.
- `prefers-reduced-motion: reduce` : retirer les déplacements, garder les fondus utiles. Vérifier que la règle gagne en spécificité.
- La fluidité ne se juge pas en lisant le code : regarder au ralenti, ou dire que ce n'est pas vérifié.
