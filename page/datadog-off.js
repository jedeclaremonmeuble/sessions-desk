// DATADOG ÉTEINT — servi à la place de datadog.js quand le module « datadog » n'est pas allumé : la vue « Postes » n'a que
// sa liste. Ce fichier ne définit que ce que le reste de la page appelle du module, à vide. Un test vérifie que tout
// symbole de datadog.js cité ailleurs est défini ici aussi, sous le même nom, et rien d'autre
// (server/test/page-syntax.test.ts).
const datadogOff = () => true;
const datadogShown = () => false;
function datadogBar() { return ''; }
function renderDatadog() {}
