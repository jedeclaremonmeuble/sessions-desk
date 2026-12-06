// Page : message à une ou plusieurs sessions (✉) — bcRows, les lignes du sélecteur de sessions pour une saisie.
// Fonction PURE extraite d'app.js et exécutée seule, avec le classement de la palette (palRank).
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const grab = (re: RegExp, name: string): string => { const m = re.exec(js); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
const src = grab(/\nfunction palRank\(entries, query, max\) \{[\s\S]*?\n\}\n/, 'palRank') + grab(/\nfunction bcRows\(sessions, query, rank\) \{[\s\S]*?\n\}\n/, 'bcRows');
interface Ses { key: string; label: string; hay: string; ok: boolean; since: number }
const bcRows = new Function(`${src}; return (s, q) => bcRows(s, q, palRank);`)() as (sessions: Ses[], query: string | null) => Ses[];

const S: Ses[] = [
  { key: 'a', label: 'Refonte du panier', hay: 'aaaa1111 C:\\code\\boutique #131 pr 131 feat/panier', ok: true, since: 100 },
  { key: 'b', label: 'Tests du panier', hay: 'bbbb2222 C:\\code\\boutique', ok: false, since: 400 },
  { key: 'c', label: 'Notes de version', hay: 'cccc3333 C:\\code\\docs', ok: true, since: 300 },
  { key: 'd', label: 'Panier : arrondi du total', hay: 'dddd4444 C:\\code\\boutique', ok: false, since: 200 },
  { key: 'e', label: 'Élagage des dépendances', hay: 'eeee5555 C:\\code\\api feat/elagage', ok: true, since: 500 },
];
const keys = (q: string | null): string => bcRows(S, q).map((s) => s.key).join('');

describe('bcRows', () => {
  test('sans saisie : toutes les sessions, celles qui peuvent recevoir d’abord, la plus récemment arrêtée en tête', () => {
    expect(keys('')).toBe('ecabd');
    expect(keys('   ')).toBe('ecabd');
    expect(keys(null)).toBe('ecabd');
  });
  test('une saisie : le classement de la palette, celles qui peuvent recevoir avant les autres', () => {
    expect(keys('panier')).toBe('adb');        // « Panier : … » commence le libellé mais ne peut rien recevoir : après
    expect(keys('boutique')).toBe('abd');
    expect(keys('panier tests')).toBe('b');
    expect(keys('facture')).toBe('');
  });
  test('numéro de PR, début d’identifiant, branche, dossier, accents : comme la palette', () => {
    expect(keys('#131')).toBe('a');
    expect(keys('cccc')).toBe('c');
    expect(keys('feat/elagage')).toBe('e');
    expect(keys('ELAGAGE')).toBe('e');
    expect(keys('docs')).toBe('c');
  });
  test('une session qui ne peut rien recevoir reste dans la liste, et la liste reçue n’est pas réordonnée', () => {
    const before = S.map((s) => s.key).join('');
    expect(bcRows(S, '').filter((s) => !s.ok).map((s) => s.key)).toEqual(['b', 'd']);
    expect(bcRows(S, 'tests')).toEqual([S[1]]);
    expect(S.map((s) => s.key).join('')).toBe(before);
  });
  test('aucune session : aucune ligne', () => {
    expect(bcRows([], 'panier')).toEqual([]);
    expect(bcRows([], '')).toEqual([]);
  });
});

describe('ce qui ouvre le formulaire', () => {
  test('la palette et le sélecteur cherchent dans les mêmes champs d’une session', () => {
    expect(js).toMatch(/\nconst sesHay = it => \[it\.name, it\.sessionId, it\.cwd,/);
    expect(js).toMatch(/hay: sesHay\(it\), go: \(\) => select\(it\.key, true\),/);
    expect(js).toMatch(/\nconst bcSessions = \(\) => allItems\(\)\.filter\(it => isLive\(it\) && !it\.headless && it\.key !== bcFrom\)\.map\(it => \(\{ key: it\.key, label: label\(it\), hay: sesHay\(it\),/);
  });
  test('Tab dans la palette écrit à une session ouverte, d’ici ou d’un autre poste', () => {
    expect(js).toMatch(/write: isLive\(it\) && !it\.headless \? \(\) => openBc\(\{ to: it\.key,/);
  });
  test('l’envoi ne part qu’aux sessions qui peuvent recevoir, même choisies avant de se remettre au travail', () => {
    expect(js).toMatch(/const targets = bcEligible\(\)\.filter\(it => bcPick\.has\(it\.key\)\);/);
  });
});

describe('envoi à des sessions de plusieurs postes', () => {
  const bcPlan = new Function(grab(/\nfunction bcPlan\([^)]*\) \{[\s\S]*?\n\}\n/, 'bcPlan') + '; return bcPlan;')() as (t: unknown) => { here: number[]; far: Record<string, unknown[]> };
  test('un pid d’un autre poste ne va jamais dans l’envoi groupé d’ici', () => {
    const far = { pid: 101, machine: 'portable', key: 'b' }, far2 = { pid: 7, machine: 'portable', key: 'c' }, m = { pid: 101, machine: 'maison', key: 'd' };
    expect(bcPlan([{ pid: 101, key: 'a' }, far, far2, m])).toEqual({ here: [101], far: { portable: [far, far2], maison: [m] } });
    expect(bcPlan([])).toEqual({ here: [], far: {} });
  });
  test('« celles qui peuvent se fermer » ne choisit que des sessions de ce poste', () => {
    expect(js).toContain("bcEligible().filter(it => it.kind === 'open' && closable(it))");
  });
});

describe('« → session » sur une carte de la conversation', () => {
  type Card = { from: string; who: string; at: string; text?: string; relay?: { msgs: { from?: string; at?: string; text: string }[] } | null };
  const cardQuote = new Function('const T = (fr, en) => fr;' + grab(/\nfunction cardQuote\(card, sel\) \{[\s\S]*?\n\}\n/, 'cardQuote') + '; return cardQuote;')() as (c: Card, sel?: string | null) => string;
  test('la carte entière, avec en tête la session, l’auteur et l’heure', () => {
    expect(cardQuote({ from: 'Refonte du panier', who: 'Claude', at: '21:38', text: '  Le total est arrondi.\n' }))
      .toBe('Transmis depuis la session « Refonte du panier » — Claude · 21:38 :\n\nLe total est arrondi.');
    expect(cardQuote({ from: 'Panier', who: 'Toi', at: '', text: 'go' })).toBe('Transmis depuis la session « Panier » — Toi :\n\ngo');
  });
  test('un fil Teams : chaque message avec son auteur et son heure, sans la consigne pour Claude', () => {
    const relay = { msgs: [{ from: 'Alice Martin', at: '30/11 21:34', text: 'Je reviens vers toi' }, { text: 'sans en-tête' }] };
    expect(cardQuote({ from: 'Panier', who: '🔗 Fil Teams « Alice Martin »', at: '21:38', text: '<brut>', relay }))
      .toBe('Transmis depuis la session « Panier » — 🔗 Fil Teams « Alice Martin » · 21:38 :\n\nAlice Martin · 30/11 21:34\nJe reviens vers toi\n\nsans en-tête');
  });
  test('un texte sélectionné dans la carte remplace la carte entière ; une sélection vide ne compte pas', () => {
    const c = { from: 'Panier', who: 'Claude', at: '21:38', text: 'tout le texte' };
    expect(cardQuote(c, ' une phrase ')).toBe('Transmis depuis la session « Panier » — Claude · 21:38 :\n\nune phrase');
    expect(cardQuote(c, '  ')).toBe('Transmis depuis la session « Panier » — Claude · 21:38 :\n\ntout le texte');
  });
  test('le bouton est posé sur les cartes de message, en écriture seulement, et ouvre le formulaire depuis la session lue', () => {
    expect(js).toContain("if (canWrite && conv) cardSend(d, { who: og.who, at: m.at ? convWhen(m.at) : '', text: tx, relay: og.relay || null });");
    expect(js).toContain('openBc({ from: it.key, text: cardQuote(Object.assign({ from: label(it) }, card), part) });');
  });
});

describe('message à plusieurs sessions en mode plan (📋 Plan, Ctrl+Alt+Entrée)', () => {
  test('le message passe par planLine avant la confirmation, et un second essai forcé garde le mode plan', () => {
    expect(js).toContain("const typed = withAttachments('bc', tx.value), text = plan ? planLine(typed) : typed;");
    expect(js).toContain('return sendBc(true, plan); }');
  });
  test('le bouton et le raccourci envoient en mode plan', () => {
    expect(js).toContain("pl.id = 'bc-plan'; pl.onclick = () => sendBc(false, true);");
    expect(js).toContain('sendBc(false, e.altKey);');
  });
});
