// LANCEUR ÉTEINT — servi à la place de launcher.js quand le module « launcher » n'est pas allumé : rien du lanceur
// n'arrive alors dans la page. Ce fichier ne définit que ce que le cœur (app.js, start.js) appelle du lanceur, à vide :
// aucune demande, aucun run, aucun écran. Un test vérifie que tout symbole de launcher.js
// cité par le cœur est défini ici aussi, sous le même nom (server/test/page-syntax.test.ts).

// Liste : aucun groupe 🤖, aucune session absorbée par un run.
const runGroup = () => ({ items: [], absorbed: new Set(), aside: [] });
function runSub() { return ''; }
function pickRun(it) { return it; }
let pendingRun = null;
async function loadRuns() {}
function followRunOpen() {}
// Écran 🤖 et détail d'une demande.
function openLauncher() {}
function closeLauncher() {}
function renderLauncher() {}
function openRun() {}
function openRunAt() {}
function openRunConversation() {}
function renderRunDetail() {}
function rdConvShow() {}
const takeoverForm = (p) => p;
const launcherHost = () => '';
// Lien ticket d'une session : aucune demande du lanceur ne l'enrichit.
const sessionRequestOf = () => null;
function requestStageLink() {}
// Mosaïque : aucune tuile de demande.
function mosaicUnseen(items) { return items || []; }
const runSeenRead = () => ({});
function mosaicRunReads() {}
function mosaicRunTile() {}
function mosaicRunSig() { return ''; }
// Fenêtres : rien à relire quand une autre parle d'une demande.
function runsHeard() {}
