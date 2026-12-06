// NOTION ÉTEINT — servi à la place de notion.js quand le module « notion » n'est pas allumé : rien de l'écran des
// tâches Notion n'arrive alors dans la page. Ce fichier ne définit que ce que le reste de la page appelle du module,
// à vide : aucune tâche, aucun écran, aucune page sur une session. Un test vérifie que tout symbole de notion.js cité
// ailleurs est défini ici aussi, sous le même nom, et rien d'autre (server/test/page-syntax.test.ts).

// Écran des tâches : jamais ouvert, son bouton reste caché.
let notionMode = false;
const notionOff = () => true;
function notionBadge() { const b = $('notionbtn'); if (b) b.hidden = true; }
function openNotion() {}
function closeNotion() { notionMode = false; }
function renderNotion() {}
// Page d'une session : ni puce sur sa ligne, ni rappel dans l'en-tête, ni bloc « Page Notion » dans sa fiche.
function notionChip() {}
function notionHead() {}
function notionBlock() {}
