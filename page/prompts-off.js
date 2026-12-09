// PROMPTS ÉTEINT — servi à la place de prompts.js quand le module « prompts » n'est pas allumé : ni bouton ⚡, ni boîte
// « Prompt rapide ». Ce fichier ne définit que ce que le reste de la page appelle du module, à vide. Un test vérifie que
// tout symbole de prompts.js cité ailleurs est défini ici aussi, sous le même nom, et rien d'autre
// (server/test/page-syntax.test.ts).

// Bouton ⚡ : il reste caché, la boîte ne s'ouvre jamais.
const promptsOff = () => true;
async function openPrompts() {}
