// DEPLOYMENTS ÉTEINT — servi à la place de deployments.js quand le module « deployments » n'est pas allumé : ni écran 🚀, ni étiquette de déploiement.
// Ce fichier ne définit que ce que le reste de la page appelle du module, à vide. Un test vérifie que tout symbole de
// deployments.js cité ailleurs est défini ici aussi, sous le même nom, et rien d'autre (server/test/page-syntax.test.ts).

// Écran 🚀 : jamais ouvert, aucun relevé lu.
let deployMode = false, deployData = null, deployAsked = false;
const deploysOff = () => true;
async function loadDeploys() {}
function openDeploys() {}
function closeDeploys() { deployMode = false; }
function renderDeploys() {}
// Fiche et tuile d'une session : aucune étiquette de déploiement, bloc « Déploiement » jamais rempli (il reste masqué).
function deployTag() { return null; }
function deployDraw() {}
