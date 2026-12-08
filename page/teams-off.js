// TEAMS ÉTEINT — servi à la place de teams.js quand le module « teams » n'est pas allumé : rien de la vue par
// conversation ni du récap groupé n'arrive alors dans la page. Ce fichier ne définit que ce que le reste de la page
// appelle du module, à vide : aucune conversation, aucun écran 💬. Un test vérifie que tout symbole de teams.js cité
// ailleurs est défini ici aussi, sous le même nom, et rien d'autre (server/test/page-syntax.test.ts).

// Écran 💬 : jamais ouvert, son bouton reste caché.
let chatsMode = false, chatsData = null;
const chatsOff = () => true;
function chatsBadge() { const b = $('chatsbtn'); if (b) b.hidden = true; }
function openChats() {}
function closeChats() { chatsMode = false; }
function renderChats() {}
// Mosaïque : aucune tuile de conversation.
const CHAT_ICON = {};
// Clavier : aucune réponse en cours de frappe, aucun fil en cours de rattachement.
const chatTyping = () => false;
const chatReplying = new Set();
let chatPicking = null;
function chatPickClose() {}
async function chatLink() {}
async function chatSend() {}
// Fils dédiés : ni emoji sur la ligne d'une session, ni bloc « Fil Teams » dans sa fiche.
function roomChip() {}
function roomHead() {}
function roomsBlock() {}
// Attentes et validations : pas de lien « Teams ↗ ».
function teamsOpenLink() {}
// Carte des questions mises de côté : pas de bloc « Demander au métier ».
function businessAskBox() {}
function businessAskLive() {}
function businessAskPoint() {}
// Carte d'un message remis : pas de captures ni de pièces.
function relayPiecesBox() {}
