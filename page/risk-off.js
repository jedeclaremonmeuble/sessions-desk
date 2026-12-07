// RISK ÉTEINT — servi à la place de risk.js quand le module « risk » n'est pas allumé : aucune jauge de risque.
// Ce fichier ne définit que ce que le reste de la page appelle du module, à vide. Un test vérifie que tout symbole de
// risk.js cité ailleurs est défini ici aussi, sous le même nom, et rien d'autre (server/test/page-syntax.test.ts).

// Ligne, fiche et tableau : aucune jauge.
function riskTagEl() { return null; }
