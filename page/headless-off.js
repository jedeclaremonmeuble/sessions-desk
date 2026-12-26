// HEADLESS ÉTEINT — servi à la place de headless.js quand le module « headless » n'est pas allumé : ni mode « Sans terminal » dans le formulaire, ni écran ⚙, ni case dans la ligne des signaux.
// Ce fichier ne définit que ce que le reste de la page appelle du module, à vide. Un test vérifie que tout symbole de
// headless.js cité ailleurs est défini ici aussi, sous le même nom, et rien d'autre (server/test/page-syntax.test.ts).

// Écran ⚙ : jamais ouvert, aucune tâche lue.
let htMode = false, htData = null, htAsked = false;
const headlessOff = () => true;
async function loadHeadless() {}
function openHeadless() {}
function closeHeadless() { htMode = false; }
function renderHeadless() {}
// Liste : aucune session absorbée par une tâche, aucun identifiant écarté de « Fermées ».
const htGroup = () => ({ items: [], absorbed: new Set(), ids: new Set() });
// Ligne des signaux : pas de case ; bouton ⚙ : pas de compte.
const headlessCell = () => null;
function htBadge() {}
// Détail et notification : aucune tâche à ouvrir.
function openTask() {}
function renderTaskDetail() {}
// Formulaire « Nouvelle session » : toujours dans un terminal, sans choix du mode.
function htNewInit() {}
const htNewOn = () => false;
function htRenderNew() {}
function htModeBar() { return null; }
function htModeSync() {}
async function htLaunch() {}
// Run terminé : sa conversation ne se copie pas dans une tâche.
const htCopyOn = () => false;
function openTaskCopy() {}
async function htSaveDraft() {}
function taskSub() { return ''; }
