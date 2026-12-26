// En-tête du détail d'une demande du lanceur : une seule phrase d'état (le bandeau de livraison et le mot du lanceur ne
// restent que s'ils disent autre chose), et ce qui colle en haut de la zone quand on fait défiler. Fonctions PURES de
// la page, extraites du fichier servi — la page n'est pas un module.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
type Band = { look?: string; kind: string } | null;
type Fns = {
  bandEcho: (g: Record<string, unknown> | null, band: Band, pend?: unknown, kinds?: unknown) => boolean;
  saidEcho: (said: unknown, shown: unknown[] | null) => boolean;
  runStick: (headH: number, viewH: number) => { head: boolean; top: number };
  orderProxy: (btns: unknown) => { i: number; label: string; off: boolean; more: number } | null;
  echoOf: (text: unknown, source: unknown) => boolean;
};
const fns = new Function('const RD_HEAD_MAX = 0.4;\n' + ['bandEcho', 'saidEcho', 'runStick', 'orderProxy', 'echoOf'].map(grab).join('\n') + '\nreturn { bandEcho, saidEcho, runStick, orderProxy, echoOf };')() as Fns;
const todo = (kind: string): Record<string, unknown> => ({ todo: { kind, text: '🚀 à faire' } });

describe('bandEcho : le bandeau de livraison que la phrase « à toi » dit déjà', () => {
  test('PR à valider ou livraison refusée : « PR ouverte, pas encore livrée » est une redite', () => {
    expect(fns.bandEcho(todo('pr'), { kind: 'pr-open' })).toBe(true);
    expect(fns.bandEcho(todo('refused'), { kind: 'pr-open' })).toBe(true);
  });
  test('feu vert, réponse au diagnostic ou cadrage attendus : « aucun correctif prêt » est une redite', () => {
    for (const k of ['go', 'answer', 'scope']) expect(fns.bandEcho(todo(k), { kind: 'no-fix' })).toBe(true);
    // Une carte de question ou une question à envoyer à un collègue ne disent rien du correctif : le bandeau reste.
    for (const k of ['question', 'send', 'other']) expect(fns.bandEcho(todo(k), { kind: 'no-fix' })).toBe(false);
  });
  test('demande à clore sans correctif : redite, sauf quand le bandeau nomme un type que la phrase ne nomme pas', () => {
    expect(fns.bandEcho(todo('close'), { kind: 'nothing-to-fix' }, null, [])).toBe(true);
    expect(fns.bandEcho(todo('close'), { kind: 'nothing-to-fix' }, null, ['none', 'external'])).toBe(true);
    expect(fns.bandEcho(todo('close'), { kind: 'nothing-to-fix' }, null, ['usage'])).toBe(false);
    expect(fns.bandEcho(todo('manual'), { kind: 'manual-fix' }, null, null)).toBe(true);
    expect(fns.bandEcho(todo('manual'), { kind: 'manual-fix' }, null, ['config'])).toBe(false);
  });
  test('ce que le bandeau est seul à dire reste : livraison demandée, en cours, échouée, faite, flags, session', () => {
    expect(fns.bandEcho(todo('pr'), { kind: 'pr-open' }, { at: 1 })).toBe(false);
    for (const kind of ['delivering', 'deploying', 'deploy-failed', 'deploy-unknown', 'rollback', 'in-production', 'merged-outside', 'pr-closed', 'dev-abandoned', 'session-handled', 'handled', 'inconnu'])
      for (const k of ['pr', 'go', 'close', 'manual', 'refused']) expect(fns.bandEcho(todo(k), { kind })).toBe(false);
    // Un bandeau d'une autre étape que le geste attendu n'est pas une redite.
    expect(fns.bandEcho(todo('go'), { kind: 'pr-open' })).toBe(false);
    expect(fns.bandEcho(todo('pr'), { kind: 'no-fix' })).toBe(false);
  });
  test('sans phrase « à toi », le bandeau est seul à dire où en est la livraison', () => {
    expect(fns.bandEcho({ ball: 'launcher' }, { kind: 'pr-open' })).toBe(false);
    expect(fns.bandEcho({ ...todo('pr'), running: true }, { kind: 'pr-open' })).toBe(false);
    expect(fns.bandEcho({ ...todo('pr'), closed: true }, { kind: 'pr-open' })).toBe(false);
    expect(fns.bandEcho({ ...todo('go'), decided: { state: 'pending' } }, { kind: 'no-fix' })).toBe(false);
    expect(fns.bandEcho(todo('pr'), null)).toBe(false);
    expect(fns.bandEcho(null, { kind: 'pr-open' })).toBe(false);
  });
});

describe('saidEcho : le mot du lanceur qui redit ce qui est déjà affiché', () => {
  test('les mêmes mots que la pastille et le bandeau, à un mot près : redite', () => {
    expect(fns.saidEcho('diagnostic posé', ['diagnostic posé', '👉 À toi — Feu vert attendu'])).toBe(true);
    expect(fns.saidEcho('diagnostic posé, aucun correctif lancé', ['diagnostic posé', '👉 À toi — Feu vert attendu', '⏳ Pas encore en production — aucun correctif prêt'])).toBe(true);
    expect(fns.saidEcho('portée par une session interactive : le lanceur n\'attend rien', ['diagnostic posé', '🏁 Terminée', '🧑‍💻 Portée par une session — le lanceur n’attend rien'])).toBe(true);
    // Accents et casse ne comptent pas ; un texte vide n'apprend rien.
    expect(fns.saidEcho('DIAGNOSTIC POSE', ['diagnostic posé'])).toBe(true);
    expect(fns.saidEcho('', ['diagnostic posé'])).toBe(true);
  });
  test('ce que le lanceur est seul à dire reste affiché', () => {
    const shown = ['PR en attente de validation', '👉 À toi — PR à valider', 'Valide la PR #42 : « Livrer » la mène jusqu’à la production sans autre intervention ; sinon fais-la relire ou reprendre.', null];
    expect(fns.saidEcho('relecture ✅ prête à livrer', shown)).toBe(false);
    expect(fns.saidEcho('contrôle rouge : tests', shown)).toBe(false);
    expect(fns.saidEcho('en production : api, worker', ['en production', 'Rien n’est attendu de toi', '🚀 En production — livrée et déployée'])).toBe(false);
    // Une phrase courte ne passe pas avec un mot nouveau : il peut être tout ce qu'elle apprend.
    expect(fns.saidEcho('diagnostic posé, correctif refusé', ['diagnostic posé', 'mettre le correctif en file'])).toBe(false);
    // La même phrase sous un bandeau qui ne parle pas de session : elle apprend qui porte la demande.
    expect(fns.saidEcho('portée par une session interactive : le lanceur n\'attend rien', ['diagnostic posé', 'Rien n’est attendu de toi', '🚀 Livrée hors du lanceur — PR #42 mergée'])).toBe(false);
    expect(fns.saidEcho('diagnostic posé', null)).toBe(false);
  });
});

describe('runStick : ce qui colle en haut du détail, sans manger la fenêtre', () => {
  test('en-tête court : il colle seul, le contenu commence dessous', () => {
    expect(fns.runStick(200, 720)).toEqual({ head: true, top: 200 });
    expect(fns.runStick(288, 720)).toEqual({ head: true, top: 288 });
  });
  test('en-tête trop haut : rien ne colle, la page défile comme avant', () => {
    expect(fns.runStick(300, 720)).toEqual({ head: false, top: 0 });
    expect(fns.runStick(0, 720)).toEqual({ head: false, top: 0 });
  });
});

describe('orderProxy : le raccourci de l’en-tête vers les ordres', () => {
  const b = (label: string, more: Record<string, boolean> = {}) => ({ label, lead: false, open: false, off: false, ...more });
  test('l’ordre attendu ressort, les autres sont comptés', () => {
    expect(fns.orderProxy([b('Relire la PR'), b('Livrer la PR', { lead: true }), b('Reprendre la PR')])).toEqual({ i: 1, label: 'Livrer la PR', off: false, more: 2 });
  });
  test('un formulaire ouvert passe devant l’ordre attendu : c’est lui qu’on est en train de remplir', () => {
    expect(fns.orderProxy([b('Livrer la PR', { lead: true }), b('Reprendre la PR', { open: true })])).toEqual({ i: 1, label: 'Reprendre la PR', off: false, more: 1 });
  });
  test('ordre en cours d’envoi : le raccourci est grisé comme le bouton', () => {
    expect(fns.orderProxy([b('Feu vert', { lead: true, off: true })])).toEqual({ i: 0, label: 'Feu vert', off: true, more: 0 });
  });
  test('aucun ordre ne ressort : seulement le chemin vers les ordres ; sans ordre, rien', () => {
    expect(fns.orderProxy([b('Abandonner'), b('Clore')])).toEqual({ i: -1, label: '', off: false, more: 2 });
    expect(fns.orderProxy([])).toBeNull();
    expect(fns.orderProxy(null)).toBeNull();
  });
});

describe('echoOf : le dernier échange qui redit le diagnostic', () => {
  const note = '## TL;DR\n\n- **Cause** : l’export envoie le libellé de l’adresse, alors que le service attend un code d’une lettre.\n- **Correctif** : un seul endroit du code pose cette valeur ; le remplacer par le code suffit.\n- **Risque** : faible, les tests couvrent les trois valeurs.';
  test('la note du diagnostic postée dans le ticket : même texte, à la mise en forme près', () => {
    const posted = 'Bonjour,\n\nTL;DR\n\nCause : l’export envoie le LIBELLE de l’adresse, alors que le service attend un code d’une lettre.\nCorrectif : un seul endroit du code pose cette valeur ; le remplacer par le code suffit.\nRisque : faible, les tests couvrent les trois valeurs.';
    expect(fns.echoOf(posted, note)).toBe(true);
  });
  test('une réponse du demandeur, un autre texte, un texte trop court : ce n’est pas un écho', () => {
    expect(fns.echoOf('Merci, mais le dossier de ce matin est encore refusé avec le même message, je vous joins la capture et le numéro du dossier concerné pour que vous puissiez regarder.', note)).toBe(false);
    expect(fns.echoOf('Cause : l’export envoie le libellé.', note)).toBe(false);
    expect(fns.echoOf('', note)).toBe(false);
    expect(fns.echoOf(note, '')).toBe(false);
    expect(fns.echoOf(null, null)).toBe(false);
  });
});
