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
  runStick: (headH: number, ordersH: number, viewH: number) => { head: boolean; orders: boolean; top: number };
};
const fns = new Function('const RD_HEAD_MAX = 0.4, RD_STICK_MAX = 0.5;\n' + ['bandEcho', 'saidEcho', 'runStick'].map(grab).join('\n') + '\nreturn { bandEcho, saidEcho, runStick };')() as Fns;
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
  test('en-tête et ordres courts : les deux collent, le contenu commence dessous', () => {
    expect(fns.runStick(200, 110, 720)).toEqual({ head: true, orders: true, top: 310 });
  });
  test('ordres trop hauts (formulaire ouvert, cartes) : l’en-tête colle seul', () => {
    expect(fns.runStick(200, 450, 720)).toEqual({ head: true, orders: false, top: 200 });
    expect(fns.runStick(200, 161, 720)).toEqual({ head: true, orders: false, top: 200 });
    expect(fns.runStick(200, 0, 720)).toEqual({ head: true, orders: false, top: 200 });
  });
  test('en-tête trop haut : rien ne colle, la page défile comme avant', () => {
    expect(fns.runStick(300, 40, 720)).toEqual({ head: false, orders: false, top: 0 });
    expect(fns.runStick(0, 100, 720)).toEqual({ head: false, orders: false, top: 0 });
  });
});
