# Dashboards, formulaires, outils

L'ambition se voit ici dans la précision. Les conventions connues sont un avantage.

## Avant la mise en page
Nommer la décision que l'écran aide à prendre : comparer, trier, modifier, enquêter. Beaucoup d'éléments à comparer → tableau aligné, pas des cartes. Un seul élément à examiner → vue détaillée.

## Règles
- Commencer dans la tâche. Pas de hero, de slogan, ni de rangée de quatre KPI par réflexe.
- Un graphique répond à une question écrite dans son titre. Pas de sens porté par la couleur seule ; unités et légende visibles.
- Nombres alignés à droite, en `tabular-nums`. Les totaux restent justes après filtrage (« 2 sur 8 »).
- Carte uniquement pour un objet répété ou un outil réellement délimité. Sinon espace, alignement ou filet.
- Aucune information en double. Couleur vive réservée aux statuts et à l'action principale.

## Valeurs de repli (si le projet ne dit rien)
Espacements 4/8/12/16/24/32. Rayons 6 à 10 px. Bordure 1 px. Ombre légère, seulement sur ce qui flotte. Barre latérale 240 à 260 px, fond uni. Icônes 16 à 20 px, un seul style.

## Formulaires
- Libellé visible au-dessus du champ ; un placeholder n'est pas un libellé.
- Erreur près du champ, reliée par `aria-describedby`, saisie conservée.
- Montrer les conséquences avant une action sensible. Préférer l'annulation à une confirmation quand c'est possible.
- Modale seulement si la tâche exige une interruption ou un focus protégé.

## États
- Chargement, vide, erreur, résultat filtré vide, droits insuffisants : chacun garde les dimensions de l'écran.
- Brancher sur l'état réel. Une simulation est signalée comme telle.
- Conserver filtres, sélection et position au retour.
- Tester avec 0, 1 et beaucoup d'éléments, des libellés très longs et des valeurs manquantes.
