# Retours automatiques sur les nouveaux posts

Tâche planifiée de Claude, une fois par jour. Pour chaque nouveau post Instagram (Intermarché Cessole et Netto Temple) publié il y a au moins 2 heures, Claude analyse le post et prépare un retour. Il l'envoie à l'appli. Les managers reçoivent une notification, relisent le retour dans une pop-up, le modifient s'ils veulent, puis le publient d'un bouton. Le retour devient alors celui du post de ce jour dans le planning du CM.

Rien n'est publié sans un manager : Claude ne fait que proposer.

## Étapes

1. `node scripts/post-feedback.js list`
   - « Aucun nouveau post à analyser » : c'est fini, ne rien faire d'autre.
   - Erreur sur `/api/drafts` (401, « clé ») : la clé « Accès Claude » ne marche pas. S'arrêter et le dire, sans rien contourner.
   - Sinon, `scripts/out/feedback/new.json` liste les posts. Pour chacun, il donne :
     - les chiffres ;
     - les premiers commentaires ;
     - les fichiers téléchargés : cover, vidéo, ou images du carrousel.
2. Analyser chaque post (voir plus bas).
3. Écrire le retour dans `scripts/out/feedback/<mediaId>.json`, au format `{"mediaId": "…", "text": "…"}`, puis lancer `node scripts/post-feedback.js send scripts/out/feedback/<mediaId>.json`.
4. Terminer par une ligne par post : magasin, format, date, et « envoyé » ou la raison.

## Analyse

- **Vidéo**
  - Durée : `ffprobe`.
  - Planche de 16 images sur toute la durée : `ffmpeg -i video.mp4 -vf "fps=16/<durée>,scale=240:-1,tile=8x2" -frames:v 1 planche.png`.
  - Les 3 premières secondes en détail, à 0 s, 0,5 s, 1 s, 2 s et 3 s : `-ss <t> -frames:v 1`.
  - Le son : `-af volumedetect -f null -`. Un `mean_volume` sous -35 dB est trop faible. Un `max_volume` à 0 dB sature.
  - Regarder les images et juger :
    - l'accroche : ce qui arrive dans la première seconde ;
    - le rythme et les coupes ;
    - le cadrage et la lumière ;
    - les textes à l'écran, et s'il y a des sous-titres quand quelqu'un parle ;
    - la fin et l'appel à l'action ;
    - la cover.
- **Dead zones** : les zones cachées par l'interface Instagram en Reel.
  - environ 14 % en haut ;
  - environ 35 % en bas (légende, boutons) ;
  - environ 15 % sur la droite (icônes).
  - Signaler tout texte important posé dedans.
- **Vidéo non fournie par Meta** : ça arrive avec une musique de la bibliothèque Instagram.
  - Faire le retour sur la cover, la légende, les chiffres et les commentaires.
  - Le dire en une phrase dans le retour, par exemple : « Retour fait sans la vidéo, sur la cover, la légende et les premiers chiffres. »
- **Chiffres** :
  - Comparer aux autres posts du même compte : `data.json`, `stores[].posts`, champs `views`, `watch`, `shares`.
  - Ne citer que des chiffres réels.
  - Préciser qu'ils sont relevés quelques heures après la publication.

## Style du retour (consignes de la direction)

- Pas de smiley, pas d'emoji.
- Pas de prénom, ni pour le CM ni pour les personnes filmées. Écrire « le responsable boulanger », « l'équipe », pas « Julien ».
- Vocabulaire à garder :
  - « dead zone » pour les zones cachées par l'interface ;
  - « les sous-titres sont là » quand c'est bien fait.
- Ton direct, bienveillant et concret.
- Structure :
  1. Ce qui marche, en premier, en 1 ou 2 phrases.
  2. « À améliorer pour la suite : », puis 2 ou 3 tirets courts, chacun avec une action précise. Par exemple : « déplacer le texte du haut sous les 15 % du haut de l'écran », pas « attention au texte ».
- Court : 60 à 110 mots au total, en texte simple, sans markdown à part les tirets. Une idée par phrase, pas de répétition des chiffres déjà affichés dans l'appli (en citer un ou deux au plus).
- Un post très bon peut avoir un retour court. Ne pas inventer de défaut.

## Mise en place (déjà faite, pour mémoire)

- L'appli : `api/drafts.js` reçoit les retours. La pop-up s'ouvre pour les comptes « Manager » (menu → Rôles).
- La clé « Accès Claude » (menu → Accès Claude) est enregistrée comme secret réseau de l'environnement cloud, pour `reseaux-magasins.vercel.app`. Elle ne doit jamais apparaître dans une conversation ni dans le dépôt.
- La tâche planifiée tourne une fois par jour et lance une session neuve qui suit ce fichier.
