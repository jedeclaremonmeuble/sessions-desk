// AUTOMATIONS ÉTEINT — servi à la place de automations.js quand le module « automations » n'est pas allumé : aucune passe d'automate dans la page.
// Ce fichier ne définit que ce que le reste de la page appelle du module, à vide. Un test vérifie que tout symbole de
// automations.js cité ailleurs est défini ici aussi, sous le même nom, et rien d'autre (server/test/page-syntax.test.ts).

// Aucun automate lu.
let autoData = null, autoAsked = false;
const automationsOff = () => true;
async function loadAutomations() {}
async function automationsSince() { return null; }
// Liste : aucun groupe d'automate, aucune session absorbée par une passe ; les groupes sont ceux du cœur.
const autoGroup = () => ({ groups: [], items: [], absorbed: new Set() });
const groupList = () => GROUPS;
const PASS_FR = {};
function passSub() { return ''; }
function autoGroupTitle() { return ''; }
// Vue d'ensemble : pas de section « Automates du poste ».
function automationSection() { return null; }
// Détail : aucune passe à ouvrir.
function openPass() {}
function renderPassDetail() {}
