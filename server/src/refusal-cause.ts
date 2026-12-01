// POURQUOI une livraison a été refusée, quand c'est un contrôle (build, tests) qui a dit non : le lanceur ne publie
// qu'une ligne (« build de TestSuites en échec (code 1) »), qui ne dit pas si la PR est en cause. La réponse est à la
// FIN du journal du contrôle : les lignes d'erreur, et parfois une panne de la MACHINE (disque plein, mémoire, fichier
// verrouillé, réseau) — la PR n'y est pour rien, et la suite est de lever la panne puis de relancer la livraison, pas
// de reprendre la PR. Module pur, sans E/S : launcher.ts lit les fichiers et passe leur texte.

/** Panne de la machine reconnue dans le journal ; null : rien de reconnu (la PR peut être en cause). */
export type MachineCause = 'disk' | 'memory' | 'locked' | 'network';
export type RefusalCause = {
  /** L'étape en échec du journal d'étapes (steps.json), titre et détail tels que le lanceur les écrit. */
  step: string; detail: string | null;
  /** Journal lu (nom de fichier dans le dossier du run) ; null : aucun journal pour cette étape. */
  log: string | null;
  machine: MachineCause | null;
  /** Les lignes d'erreur de la fin du journal, sans doublon, chemins raccourcis — 6 au plus. */
  errors: string[];
};

/** L'étape en échec d'un journal d'étapes, et le journal qui la raconte (`check-backend` → `checks-backend.log`). */
export function failedStep(steps: unknown, files: string[]): { step: string; detail: string | null; log: string | null } | null {
  const list = steps && typeof steps === 'object' && Array.isArray((steps as { steps?: unknown }).steps) ? (steps as { steps: unknown[] }).steps : [];
  const ko = list.find((s): s is Record<string, unknown> => !!s && typeof s === 'object' && (s as Record<string, unknown>).status === 'ko');
  if (!ko) return null;
  const key = typeof ko.key === 'string' ? ko.key : '', step = String(ko.title || key || '?').slice(0, 120);
  const detail = typeof ko.detail === 'string' && ko.detail.trim() ? ko.detail.trim().slice(0, 300) : null;
  const want = key.startsWith('check-') ? ['checks-' + key.slice(6) + '.log', key + '.log'] : [key + '.log'];
  const log = want.find((n) => files.some((f) => f.toLowerCase() === n.toLowerCase())) ?? null;
  return { step, detail, log };
}

// Ordre : la première panne reconnue l'emporte. Disque plein d'abord : il fait aussi échouer les copies (MSB3027) que
// l'on prendrait sinon pour un fichier verrouillé.
const MACHINE: [MachineCause, RegExp][] = [
  ['disk', /espace insuffisant sur le disque|not enough space on the disk|no space left on device|\bENOSPC\b|disk (?:is )?full/i],
  ['memory', /OutOfMemoryException|out of memory|mémoire insuffisante|insufficient memory|\bENOMEM\b|JavaScript heap out of memory/i],
  ['locked', /(?:being used by another process|utilisé par un autre processus|est en cours d'utilisation|\bEBUSY\b|\bEPERM\b.*(?:unlink|rename))/i],
  ['network', /unable to load the service index|\bNU1301\b|\bETIMEDOUT\b|\bECONNRESET\b|\bENOTFOUND\b|could not resolve host|name or service not known|délai d.attente.*dépassé/i],
];
const ERROR = /(?:^|[\s:])error\b|\berreur\b|\bFAILED\b|\bÉCHEC\b|^\s*(?:FAIL|✗|×)\s/i;
// Avertissements, et compteurs de fin de build (« 6 Erreur(s) », « 0 error ») : rien à lire de plus.
const NOT_ERROR = /^\s*\d+ (?:error|erreur)|\bwarning\b|avertissement/i;

/** Ce que dit la fin d'un journal de contrôle : panne de la machine, et ses lignes d'erreur. PURE. */
export function logCause(lines: string[]): { machine: MachineCause | null; errors: string[] } {
  const text = lines.join('\n');
  const machine = MACHINE.find(([, re]) => re.test(text))?.[0] ?? null;
  const seen = new Set<string>(), errors: string[] = [];
  for (const raw of lines) {
    if (!ERROR.test(raw) || NOT_ERROR.test(raw)) continue;
    const line = shorten(raw);
    if (!line || seen.has(line)) continue;
    seen.add(line); errors.push(line);
  }
  return { machine, errors: errors.slice(-6) };
}

/** Une ligne d'erreur lisible : sans le projet entre crochets en fin de ligne, chemins réduits à leur dernier dossier. */
function shorten(line: string): string {
  return line.replace(/\s*\[[^\]]*\.(?:cs|fs|vb|sql)proj\]\s*$/i, '')
    // Fichier en tête de ligne (« C:\Program Files\…\Microsoft.Common.targets(5490,5): ») : son nom seul suffit.
    .replace(/^\s*[A-Za-z]:\\.*\\([^\\\s]+\(\d+,\d+\)):/, '$1:')
    .replace(/(?:[A-Za-z]:)?(?:[\\/][^\\/\s"'«»:]+){3,}[\\/]([^\\/\s"'«»:]+[\\/][^\\/\s"'«»:]+)/g, '…\\$1')
    .replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** La cause d'un refus, à partir du journal d'étapes, des noms de fichiers du run et de la fin du journal en échec. */
export function refusalCause(steps: unknown, files: string[], tail: (log: string) => string[]): RefusalCause | null {
  const f = failedStep(steps, files);
  if (!f) return null;
  const c = f.log ? logCause(tail(f.log)) : { machine: null, errors: [] };
  return { ...f, ...c };
}
