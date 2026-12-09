// ENVIRONMENTS ÉTEINT — servi à la place de environments.js quand le module « environments » n'est pas allumé : ni écran 🧪, ni case dans la ligne de signaux.
// Ce fichier ne définit que ce que le reste de la page appelle du module, à vide. Un test vérifie que tout symbole de
// environments.js cité ailleurs est défini ici aussi, sous le même nom, et rien d'autre (server/test/page-syntax.test.ts).

// Écran 🧪 : jamais ouvert.
let envsMode = false;
const envsOff = () => true;
function openEnvs() {}
function closeEnvs() { envsMode = false; }
function renderEnvs() {}
// Ligne de signaux : aucune case.
function envSignal() { return null; }
