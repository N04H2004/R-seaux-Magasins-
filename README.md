# Mes Réseaux

Tableau de bord des statistiques Instagram des magasins (Netto Temple, Intermarché Cessole), 30 derniers jours.

Site statique, sans build : `index.html` contient la page et les données. `data.json` est la copie brute des mêmes données (source : Instagram Insights via Supermetrics).

L'appli demande une connexion (prénom + code personnel). Pour créer un compte, on choisit « Première connexion » et on entre un code d'invitation : il fixe le rôle, direction ou community manager. Une fois connecté, on le reste sur le téléphone (cookie de session d'un an).

- **Statistiques** : chargées depuis `/api/data` (fichier `data.json`, non accessible publiquement), mises à jour chaque lundi par la tâche planifiée (voir `MISE_A_JOUR.md`).
- **Planning** : chaque jour a deux zones, bleue « À faire » (prévu) et verte « Fait » (timesheet). La liste « À faire » du community manager (`api/tasks.js` : tâches prévues, par lui ou par la direction) et sa timesheet, qui ne contient que du temps réellement passé (pas de shift dans le futur ; « Noter du temps » sur une tâche y rattache le shift). Il peut la modifier jusqu'au dimanche 23 h 59 ; la direction consulte, modifie tout, propose des shifts que le CM accepte ou refuse et peut rouvrir une semaine passée ou passer tout le « Fait » d'une semaine en « À faire » (timesheet remplie à l'avance). Rappels (`api/_reminders.js`, crons de `vercel.json`) : semaine vide rouverte automatiquement le lundi, et notification vers 18 h si rien n'est noté du jour alors que des tâches sont en cours (sauf les jours off que le CM choisit dans son menu, « Mes jours off » : par défaut dimanche, lundi et mardi ; ces jours sont grisés dans le planning mais les posts restent cochables).
- **Réunion** : la semaine complète (lundi → dimanche) qui précède la réunion, comparée à la précédente, l'historique semaine par semaine (`weeks` dans `data.json`), le travail du CM, les objectifs du mois, les actions décidées en réunion et les rapports mensuels (`reports`, exportables en PDF). Le bouton « Télécharger la présentation » génère le PowerPoint de la réunion dans le navigateur, pour les 2 magasins ou un seul au choix (l'essentiel en 3 messages, chiffres de la semaine, vues par jour, podium des posts, formats, abonnés, audience, objectifs, travail du CM prévu et réalisé, recommandations, actions) (`assets/meeting.js`, `assets/vendor/pptxgen.bundle.js`) ; la première réunion du mois y ajoute le rapport du mois écoulé. La direction planifie chaque réunion (« Planifier la réunion » : date, heure, 45 min par défaut) : l'appli ouvre Google Agenda prérempli avec les adresses e-mail que chacun a saisies dans son profil (menu → Mon adresse e-mail), la direction d'office et le CM pour la première réunion du mois ; la date planifiée devient la référence de l'onglet (sinon, le jour habituel).
- **Retours automatiques** : chaque jour, une tâche planifiée de Claude analyse les nouveaux posts publiés depuis au moins 2 h et prépare un retour (`RETOURS_POSTS.md`, `scripts/post-feedback.js`, `api/drafts.js`) ; les comptes « Manager » (rôle qui a tous les droits de la direction et écrit seul les retours sur les posts) reçoivent une notification et publient le retour d'un bouton.
- **Stockage** : Upstash Redis branché sur le projet Vercel (comptes, sessions, shifts, abonnements aux notifications).

## Déploiement Vercel

1. Sur [vercel.com/new](https://vercel.com/new), importer le dépôt GitHub `N04H2004/R-seaux-Magasins-`.
2. Framework Preset : **Other**. Laisser Build Command et Output Directory vides.
3. Ajouter le stockage Upstash Redis et la variable `VAPID_PRIVATE_KEY`, puis déployer. Chaque push sur la branche de production redéploie le site.
