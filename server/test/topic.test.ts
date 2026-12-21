// Sujet actuel d'une session (topic.ts) : ce que la page montre à côté d'un titre que Claude Code n'a pas réécrit.
// Tout est pur : le choix du sujet, la lecture d'un résumé dans une ligne de transcript, le texte de la page.
import { describe, expect, test } from 'vitest';
import { currentTopic, cutWords, isWatcherText, recapHead, recapOfLine, sameSubject, stopgapTitle, STOPGAP_PROMPT_MAX, subjectWords, TOPIC_LONG, TOPIC_MAX } from '../src/topic.ts';
import { prRefreshDue } from '../src/gitpr.ts';
import { parseMeta, packMeta } from '../src/meta-store.ts';
import { pickTitle, type Meta } from '../src/state.ts';
import { pageSource } from './page-source.ts';

const pr = (over: Record<string, unknown> = {}) => ({ n: 12, title: 'feat: export des factures', open: true, later: true, ...over });
const tk = (title: string | null = 'Export des factures en erreur') => ({ ref: 'HD-222222', title });

describe('currentTopic', () => {
  test('rien tant que le titre dit le sujet : une seule pull request, aucun autre ticket, session courte', () => {
    expect(currentTopic({ title: 'Remise parrainage' })).toBeNull();
    expect(currentTopic({ title: 'Remise parrainage', pr: pr({ later: false }), recap: 'On corrige la remise.', prompts: TOPIC_LONG - 1 })).toBeNull();
    expect(currentTopic({ title: 'Suite de HD-222222', ticket: tk(), prompts: 3 })).toBeNull();
  });
  test('pull request ouverte liée après une autre : son titre, avant celui du ticket', () => {
    expect(currentTopic({ title: 'Remise parrainage', pr: pr(), ticket: tk() })).toEqual({ text: 'feat: export des factures', from: 'pr', ref: '#12' });
  });
  test('pull request déjà mergée : le ticket cité passe devant, elle ne sert qu’à défaut', () => {
    expect(currentTopic({ title: 'Remise parrainage', pr: pr({ open: false }), ticket: tk() })).toEqual({ text: 'Export des factures en erreur', from: 'ticket', ref: 'HD-222222' });
    expect(currentTopic({ title: 'Remise parrainage', pr: pr({ open: false }), ticket: tk(null) })).toEqual({ text: 'feat: export des factures', from: 'pr', ref: '#12' });
  });
  test('pull request du même sujet que le titre (un mot de sens en commun) : pas un changement, même session longue sans résumé', () => {
    expect(currentTopic({ title: 'Export des factures', pr: pr({ title: 'feat(factures): lot 2 — colonnes de TVA' }) })).toBeNull();
    expect(currentTopic({ title: 'Export des factures', pr: pr({ title: 'feat(factures): lot 2 — colonnes de TVA' }), recap: 'On ajoute la TVA.', prompts: 3 })).toBeNull();
    expect(currentTopic({ title: 'Export des factures', pr: pr({ title: 'fix(lecteur): rotation des pages' }) })?.ref).toBe('#12');
  });
  test('pull request que plusieurs sessions portent à la fois : elle ne dit rien de celle-ci', () => {
    expect(currentTopic({ title: 'Remise parrainage', pr: pr({ shared: true }) })).toBeNull();
    expect(currentTopic({ title: 'Remise parrainage', pr: pr({ shared: true }), ticket: tk() })?.from).toBe('ticket');
  });
  test('un sujet qui redit le titre n’est pas montré', () => {
    expect(currentTopic({ title: 'Feat : export des factures', pr: pr() })).toBeNull();
    expect(currentTopic({ title: 'Lot 2 — export des factures en erreur, suite', ticket: { ref: 'HD-222222', title: 'Export des factures en erreur' } })).toBeNull();
  });
  test('résumé en repli : un signe sans titre connu, ou une session longue', () => {
    const recap = 'On livre le lecteur de documents. Il reste la rotation.';
    expect(currentTopic({ title: 'Remise parrainage', ticket: tk(null), recap })).toEqual({ text: 'On livre le lecteur de documents', from: 'recap' });
    expect(currentTopic({ title: 'Remise parrainage', pr: pr({ title: null }), recap })).toEqual({ text: 'On livre le lecteur de documents', from: 'recap' });
    expect(currentTopic({ title: 'Remise parrainage', recap, prompts: TOPIC_LONG })).toEqual({ text: 'On livre le lecteur de documents', from: 'recap' });
    expect(currentTopic({ title: 'Remise parrainage', recap, prompts: TOPIC_LONG - 1 })).toBeNull();
    expect(currentTopic({ title: 'Remise parrainage', ticket: tk(null) })).toBeNull();
  });
});

describe('sameSubject', () => {
  test('mots de sens : sans accents, pluriels réduits, ni mots vides, ni types de commit, ni nombres', () => {
    expect(subjectWords('feat(Portail-Fiscal): les factures du lot 12')).toEqual(['porta', 'fisca', 'factu']);
    expect(sameSubject('Portail fiscal du bailleur', 'feat(portail-fiscal): lot U1')).toBe(true);
    expect(sameSubject('Rétro-documentation du dépôt', 'docs: retro documentation')).toBe(true);
    expect(sameSubject('PR #12 livraison automatique', 'feat(dp): enregistrer la rotation (lot 3)')).toBe(false);
    expect(sameSubject('Remise', null)).toBe(false); expect(sameSubject('', '')).toBe(false);
  });
});

describe('recapHead', () => {
  test('première phrase, sans son point ; un texte d’une phrase reste entier', () => {
    expect(recapHead('On livre le lecteur.  Il reste la rotation.')).toBe('On livre le lecteur');
    expect(recapHead('PR #12 est mergée ; la suite attend un go')).toBe('PR #12 est mergée ; la suite attend un go');
    expect(recapHead('  ')).toBe(''); expect(recapHead(null)).toBe('');
  });
  test('coupée sur un mot, avec « … »', () => {
    const r = recapHead('mot '.repeat(60));
    expect(r.length).toBeLessThanOrEqual(TOPIC_MAX); expect(r.endsWith('mot…')).toBe(true);
  });
});

describe('recapOfLine', () => {
  const line = (o: Record<string, unknown>): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'system', ...o, uuid: 'u' });
  test('ligne away_summary, sans la mention ajoutée par Claude Code', () => {
    expect(recapOfLine(line({ subtype: 'away_summary', content: 'On livre le lecteur.\nIl reste la rotation. (turn off recaps in /config)' }))).toBe('On livre le lecteur. Il reste la rotation.');
  });
  test('sortie de « /recap », pas celle d’une autre commande', () => {
    expect(recapOfLine(line({ subtype: 'local_command', content: '<local-command-stdout>On livre le lecteur.</local-command-stdout>', commandRun: { command: 'recap', args: '' } }))).toBe('On livre le lecteur.');
    expect(recapOfLine(line({ subtype: 'local_command', content: '<local-command-stdout>Set model</local-command-stdout>', commandRun: { command: 'model', args: '' } }))).toBeNull();
  });
  test('le même texte cité dans un message, une ligne cassée : rien', () => {
    expect(recapOfLine(JSON.stringify({ type: 'user', message: { role: 'user', content: '{"type":"system","subtype":"away_summary","content":"faux"}' } }))).toBeNull();
    expect(recapOfLine('{"type":"system","subtype":"away_summary","content":"coup')).toBeNull();
    expect(recapOfLine('{"type":"ai-title","aiTitle":"x"}')).toBeNull();
  });
});

describe('autour du sujet', () => {
  test('une pull request à l’état définitif est redemandée une fois, pour son titre', () => {
    expect(prRefreshDue({ state: 'MERGED' }, false)).toBe(true);
    expect(prRefreshDue({ state: 'CLOSED', title: 'x' }, false)).toBe(false);
    expect(prRefreshDue({ state: 'MERGED', title: null }, false)).toBe(false);
  });
  test('le résumé d’une session survit au redémarrage (cache des sessions)', () => {
    const m: Meta = { path: 'C:\\t\\a.jsonl', len: 10, title: 'Titre', pr: null, prUrl: null, cwd: null, reply: null, tokens: null, model: null, wt: null, recette: false, queued: [], quiet: null, createdAt: null, recap: 'On livre le lecteur.' };
    expect(parseMeta(packMeta(new Map([['a', m]]), 's'), 's').get('a')?.recap).toBe('On livre le lecteur.');
  });
});

describe('topicText (page)', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const fn = js.match(/\nfunction topicText\([^)]*\) \{[\s\S]*?\n\}\n/), hd = js.match(/\nconst driftHd = [^\n]*;\n/);
  if (!fn || !hd) throw new Error('topicText introuvable dans la page');
  const topicText = new Function(hd[0] + fn[0] + '\nreturn topicText;')() as (it: unknown, max: number) => { short: string; full: string; from: string } | null;
  test('sans sujet du serveur : le ticket cité seul, comme avant ; rien si le titre le cite', () => {
    expect(topicText({ title: 'Remise', topicHd: 'HD-222222' }, 48)).toEqual({ short: 'HD-222222', full: 'HD-222222', from: 'hd' });
    expect(topicText({ title: 'Suite hd-222222', topicHd: 'HD-222222' }, 48)).toBeNull();
    expect(topicText({ title: 'Remise' }, 48)).toBeNull();
  });
  test('référence puis texte, coupé à la longueur demandée ; un résumé garde le ticket cité devant', () => {
    expect(topicText({ title: 'Remise', topic: { text: 'feat: export', from: 'pr', ref: '#12' } }, 48)).toEqual({ short: '#12 · feat: export', full: '#12 · feat: export', from: 'pr' });
    const long = topicText({ title: 'Remise', topic: { text: 'x'.repeat(80), from: 'ticket', ref: 'HD-222222' } }, 30)!;
    expect(long.short).toHaveLength(30); expect(long.short.endsWith('…')).toBe(true); expect(long.full).toHaveLength(92);
    expect(topicText({ title: 'Remise', topicHd: 'HD-222222', topic: { text: 'On livre le lecteur', from: 'recap' } }, 48)!.full).toBe('HD-222222 · On livre le lecteur');
  });
});

describe('titre tiré d’un message de veilleur', () => {
  const bad = '🧵 La fiche de fonctionnalité « HD-111111 — Lecteur » de ton ticket a été (Branch)';
  test('reconnu à l’emoji et aux mots ; un titre choisi avec le même emoji est gardé', () => {
    for (const v of [bad, '💬 Réponse Teams de Alex Martin', '🔔 Relance Teams 1/2', '📥 Demande Teams de Alex Martin', '🔗 Fil Teams confié par Alex', '📄 La page Notion « Une »']) expect(isWatcherText(v)).toBe(true);
    for (const v of ['🧵 Couture', '🔔 Alertes de prod', 'La fiche de paie', '', null]) expect(isWatcherText(v)).toBe(false);
  });
  test('il ne remplace aucun titre, posé à la main ou généré', () => {
    expect(pickTitle(null, { customTitle: bad })).toEqual({ custom: null, title: null });
    expect(pickTitle(null, { aiTitle: bad })).toEqual({ custom: null, title: null });
    expect(pickTitle('Lecteur', { customTitle: bad })).toEqual({ custom: 'Lecteur', title: 'Lecteur' });
  });
});

describe('stopgapTitle', () => {
  test('pull request courante d’abord, sauf celle que plusieurs sessions portent', () => {
    expect(stopgapTitle({ pr: { n: 12, title: 'feat: export des factures' }, ticket: tk(), recap: 'On corrige.', firstPrompt: 'Regarde ça' })).toBe('feat: export des factures');
    expect(stopgapTitle({ pr: { n: 12, title: 'feat: export des factures', shared: true }, ticket: tk() })).toBe('HD-222222 — Export des factures en erreur');
    expect(stopgapTitle({ pr: { n: 12, title: 'x '.repeat(80) } })!.length).toBeLessThanOrEqual(TOPIC_MAX);
  });
  test('ticket : sa référence, et son titre s’il est connu', () => {
    expect(stopgapTitle({ ticket: tk(null), recap: 'On corrige la remise.' })).toBe('HD-222222');
  });
  test('à défaut, la première phrase du dernier résumé, puis le début du premier message', () => {
    expect(stopgapTitle({ recap: 'On corrige la remise du parrainage. Ensuite les tests.', firstPrompt: 'Bonjour' })).toBe('On corrige la remise du parrainage');
    expect(stopgapTitle({ firstPrompt: 'Pourquoi le tableau des réponses ne montre plus rien ?' })).toBe('Pourquoi le tableau des réponses ne montre plus rien ?');
    expect(stopgapTitle({ firstPrompt: 'mot '.repeat(40) })!.length).toBeLessThanOrEqual(STOPGAP_PROMPT_MAX);
  });
  test('un premier message fait d’une adresse ou de balises seules ne nomme rien', () => {
    expect(stopgapTitle({ firstPrompt: 'https://example.com/question#eyJjb2xsZWN0aW9uX2lkIjoxMDg5' })).toBeNull();
    expect(stopgapTitle({ firstPrompt: '<command-name>/clear</command-name>' })).toBeNull();
    expect(stopgapTitle({ firstPrompt: 'Explique https://example.com/q/12 stp' })).toBe('Explique stp');
    expect(stopgapTitle({})).toBeNull();
  });
  test('cutWords coupe sur un mot et marque la coupe', () => {
    expect(cutWords('court', 10)).toBe('court');
    expect(cutWords('un deux trois quatre cinq', 12)).toBe('un deux…');
  });
});
