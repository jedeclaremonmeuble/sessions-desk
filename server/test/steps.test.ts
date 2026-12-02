// Étapes d'une session (steps.ts) : la liste numérotée d'un message, les numéros qu'un prompt cite, l'état replié d'un
// transcript et ce que l'état porte pour la session.
import { afterAll, describe, expect, test } from 'vitest';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyStepLine, newSteps, stepList, stepRefs, stepRefsOf, StepsScan, stepsView } from '../src/steps.ts';
import { McpScan } from '../src/mcp.ts';

const PLAN = 'Deux pistes :\n\n1. **Traduire le renvoi** là où il apparaît.\n2. **Un bloc « Étapes »** dans la colonne : \n   - détail\n\nLaquelle ?';
let clock = Date.parse('2026-11-18T08:00:00.000Z');
const stamp = (): string => new Date(clock += 60_000).toISOString();
const claude = (text: string, more: Record<string, unknown> = {}): string => JSON.stringify({ parentUuid: 'p', isSidechain: false, message: { role: 'assistant', content: [{ type: 'text', text }] }, type: 'assistant', timestamp: stamp(), ...more });
const you = (text: string, more: Record<string, unknown> = {}): string => JSON.stringify({ parentUuid: 'p', isSidechain: false, type: 'user', message: { role: 'user', content: text }, timestamp: stamp(), ...more });
const fold = (lines: string[]) => { const f = newSteps(); for (const l of lines) applyStepLine(f, l); return f; };

describe('stepList', () => {
  test('une liste « 1. 2. », intitulés sans gras, liens ni deux-points final', () => {
    expect(stepList(PLAN)).toEqual([{ n: 1, text: 'Traduire le renvoi là où il apparaît.' }, { n: 2, text: 'Un bloc « Étapes » dans la colonne' }]);
    expect(stepList('1) voir [la page](https://example.com/x)\n2) `npm test`')).toEqual([{ n: 1, text: 'voir la page' }, { n: 2, text: 'npm test' }]);
  });
  test('titres et libellés : « ### 1. », « **2.** », « Lot 1 — », « Point 2 : », « Étape 3. »', () => {
    expect(stepList('### 1. Serveur\ntexte\n### 2. Page')!.map((s) => s.text)).toEqual(['Serveur', 'Page']);
    expect(stepList('**1.** Serveur\n**2.** Page')!.map((s) => s.n)).toEqual([1, 2]);
    expect(stepList('## Lot 1 — Lecture\n…\n## Lot 2 — Affichage\n…\n## Lot 3 – Tests')).toEqual([{ n: 1, text: 'Lecture' }, { n: 2, text: 'Affichage' }, { n: 3, text: 'Tests' }]);
    expect(stepList('**Point 1 : le serveur**\n**Point 2 : la page**')!.map((s) => s.text)).toEqual(['le serveur', 'la page']);
    expect(stepList('- Étape 1. Lire\n- Étape 2. Écrire')!.map((s) => s.text)).toEqual(['Lire', 'Écrire']);
  });
  test('la dernière suite de deux entrées au moins ; une liste qui reprend à 2 compte', () => {
    expect(stepList('1. a\n2. b\n\nPuis :\n\n1. c\n2. d\n3. e')!.map((s) => s.text)).toEqual(['c', 'd', 'e']);
    expect(stepList('1. a\n2. b\n\nEnfin :\n\n1. seul')!.map((s) => s.text)).toEqual(['a', 'b']);
    expect(stepList('Reste :\n2. b\n3. c')!.map((s) => s.n)).toEqual([2, 3]);
  });
  test('ni bloc de code, ni liste imbriquée, ni entrée isolée, ni nombre dans une phrase', () => {
    expect(stepList('```\n1. a\n2. b\n```')).toBeNull();
    expect(stepList('- lot\n   1. a\n   2. b')).toBeNull();
    expect(stepList('1. seule entrée\n\ntexte')).toBeNull();
    expect(stepList('1.5 Go libres\n2026. Année\n2 fichiers')).toBeNull();
    expect(stepList('')).toBeNull();
  });
  test('un lot scindé : « 1, 2a, 2b, 3 » se suivent, la lettre en minuscule', () => {
    expect(stepList('## Lot 1 — Lecture\n## Lot 2a — Mesure\n## Lot 2B — Reprise\n## Lot 3 — Tests')).toEqual([{ n: 1, text: 'Lecture' }, { n: 2, sub: 'a', text: 'Mesure' }, { n: 2, sub: 'b', text: 'Reprise' }, { n: 3, text: 'Tests' }]);
    expect(stepList('1. a\n2a. b\n2b. c')!.map((s) => s.n + (s.sub ?? ''))).toEqual(['1', '2a', '2b']);
    // « 2b » sans « 2a » avant lui ne suit pas le 1 : pas une suite.
    expect(stepList('Lot 1 — a\nLot 2b — c')).toBeNull();
  });
  test('un intitulé long reste entier ; seul un intitulé démesuré est coupé', () => {
    expect(stepList('1. ' + 'x'.repeat(200) + '\n2. b')![0]!.text).toBe('x'.repeat(200));
    expect(stepList('1. ' + 'x'.repeat(700) + '\n2. b')![0]!.text).toBe('x'.repeat(600) + '…');
  });
});

describe('stepRefs', () => {
  test('renvois courants', () => {
    expect(stepRefs('commence par la 1')).toEqual([1]);
    expect(stepRefs('continue avec la 2')).toEqual([2]);
    expect(stepRefs('go pour le 3, on verra le reste après')).toEqual([3]);
    expect(stepRefs('l’option 2 me va')).toEqual([2]);
    expect(stepRefs('Enchaîne sur le lot 3')).toEqual([3]);
    expect(stepRefs('point n°2')).toEqual([2]);
    expect(stepRefs('2')).toEqual([2]);
    expect(stepRefs('do step 2 first')).toEqual([2]);
    expect(stepRefs('the 2 please')).toEqual([2]);
    expect(stepRefs('start with 1')).toEqual([1]);
    expect(stepRefs('commence par 1, puis on verra')).toEqual([1]);
    expect(stepRefs('number 2')).toEqual([2]);
  });
  test('plusieurs numéros', () => {
    expect(stepRefs('la 1 puis la 3')).toEqual([1, 3]);
    expect(stepRefs('lots 2 et 3')).toEqual([2, 3]);
    expect(stepRefs('1 et 2')).toEqual([1, 2]);
    expect(stepRefs('Fais les points 1 à 4')).toEqual([1, 2, 3, 4]);
    expect(stepRefs('steps 1-3, then stop')).toEqual([1, 2, 3]);
    expect(stepRefs('lots 1 to 2 et 5')).toEqual([1, 2, 5]);
    expect(stepRefs('prends la 2 à gauche')).toEqual([]);
    expect(stepRefs('fais la 2, à toi')).toEqual([2]);
  });
  test('la lettre d’un lot scindé', () => {
    expect(stepRefsOf('enchaîne sur le lot 2a')).toEqual([{ n: 2, sub: 'a' }]);
    expect(stepRefsOf('lots 2a et 2B, puis le lot 3')).toEqual([{ n: 2, sub: 'a' }, { n: 2, sub: 'b' }, { n: 3 }]);
    expect(stepRefsOf('lots 2a à 2b')).toEqual([{ n: 2, sub: 'a' }, { n: 2, sub: 'b' }]);
    expect(stepRefsOf('continue avec la 2b')).toEqual([{ n: 2, sub: 'b' }]);
    expect(stepRefs('lots 2a et 2b')).toEqual([2]);
    // Une lettre qui commence un mot n'en est pas une : « lot 2 avant le 3 ».
    expect(stepRefsOf('fais le lot 2 avant')).toEqual([{ n: 2 }]);
  });
  test('ordinaux', () => {
    expect(stepRefs('la deuxième')).toEqual([2]);
    expect(stepRefs('prends la première option')).toEqual([1]);
    expect(stepRefs('the second one')).toEqual([2]);
    expect(stepRefs('la première fois que ça arrive')).toEqual([]);
  });
  test('un nombre qui n’est pas un renvoi', () => {
    for (const t of ['le 2 décembre', 'les 2 fichiers sont là', 'relance les 3 tests', 'la 2e fois', 'il est 12:30', 'version 2.1', 'la PR 12 est mergée', 'oui', '', 'attends 5 min', 'le 25/12', 'avec 2 fichiers de plus', 'split it with 2 workers'])
      expect(stepRefs(t), t).toEqual([]);
    expect(stepRefs('la 2 ' + 'x'.repeat(300))).toEqual([]);
  });
});

describe('état replié et vue', () => {
  test('une liste que personne ne cite ne montre rien', () => {
    expect(stepsView(fold([claude(PLAN)]))).toBeNull();
    expect(stepsView(fold([claude(PLAN), you('pars sur les deux')]))).toBeNull();
    expect(stepsView(null, 'la 2')).toBeNull();
  });
  test('la proposition cite un numéro : la liste, et le numéro visé', () => {
    const v = stepsView(fold([claude(PLAN)]), 'commence par la 1')!;
    expect(v.items.map((s) => s.n)).toEqual([1, 2]);
    expect(v.cur).toEqual([1]);
    expect(v.for).toBe('commence par la 1');
    expect(stepsView(fold([claude(PLAN)]), 'commence par la 7')).toBeNull();
  });
  test('un prompt cite un numéro : la liste est engagée, le numéro lancé, daté du prompt', () => {
    const lines = [claude(PLAN), you('commence par la 1')], at = Date.parse(JSON.parse(lines[1]!).timestamp);
    const f = fold([...lines, claude('C’est en service.\n\n- un détail\n- un autre')]);
    expect(stepsView(f)).toEqual({ at: Date.parse(JSON.parse(lines[0]!).timestamp), items: [{ n: 1, text: 'Traduire le renvoi là où il apparaît.', at }, { n: 2, text: 'Un bloc « Étapes » dans la colonne' }] });
    expect(stepsView(f, 'continue avec la 2')!.cur).toEqual([2]);
  });
  test('un prompt pris en cours de tour (pièce « queued_command ») cite un numéro comme un autre', () => {
    const taken = (text: string, origin: Record<string, unknown> = { kind: 'human' }): string => JSON.stringify({ parentUuid: 'p', isSidechain: false, type: 'attachment', attachment: { type: 'queued_command', prompt: text, origin, timestamp: stamp() } });
    const line = taken('commence par la 1'), at = Date.parse(JSON.parse(line).attachment.timestamp);
    expect(stepsView(fold([claude(PLAN), line]))!.items[0]).toEqual({ n: 1, text: 'Traduire le renvoi là où il apparaît.', at });
    expect(stepsView(fold([claude(PLAN), taken('commence par la 1', { kind: 'task-notification' })]))).toBeNull();
    const scan = new StepsScan(), feed = (l: string): void => { const b = Buffer.from(l, 'utf8'); scan.line('t', b, 0, b.length); };
    scan.reset('t'); feed(claude(PLAN)); feed(line);
    expect(stepsView(scan.peek('t'))!.items[0]!.at).toBe(at);
  });
  test('« continue avec la 2 » vise la liste engagée, même après une autre liste numérotée', () => {
    const f = fold([claude(PLAN), you('commence par la 1'), claude('Fait. Pour vérifier :\n1. ouvre la page\n2. regarde la ligne\n3. recharge')]);
    expect(stepsView(f, 'continue avec la 2')!.items[1]!.text).toBe('Un bloc « Étapes » dans la colonne');
    // Sans mot de suite : un choix dans la dernière liste écrite.
    expect(stepsView(f, 'la 2')!.items[1]!.text).toBe('regarde la ligne');
    applyStepLine(f, you('continue avec la 2'));
    expect(stepsView(f)!.items.map((s) => Boolean(s.at))).toEqual([true, true]);
  });
  test('une nouvelle liste citée remplace la liste engagée ; réécrite à l’identique, elle garde ce qui est lancé', () => {
    const f = fold([claude(PLAN), you('la 1'), claude('Autre question :\n1. option courte\n2. option longue'), you('la 2')]);
    expect(stepsView(f)!.items).toEqual([{ n: 1, text: 'option courte' }, { n: 2, text: 'option longue', at: expect.any(Number) }]);
    const g = fold([claude(PLAN), you('la 1'), claude('Point d’étape :\n1. **Traduire le renvoi** : fait.\n2. **Un bloc « Étapes »** : à faire.'), you('la 2')]);
    expect(stepsView(g)!.items.map((s) => Boolean(s.at))).toEqual([true, true]);
  });
  test('« lot 2a », puis « lot 2b », sur une liste qui ne scinde pas le 2 : deux lignes, chacune à sa date', () => {
    const LOTS = '## Lot 1 — Lecture\n## Lot 2 — Reprise\n## Lot 3 — Tests';
    const f = fold([claude(LOTS), you('lance le lot 1'), you('enchaîne sur le lot 2a')]);
    expect(stepsView(f)!.items.map((s) => s.n + (s.sub ?? '') + (s.at ? ' ✓' : ''))).toEqual(['1 ✓', '2a ✓', '3']);
    // La proposition vise le 2b : il apparaît, pas encore lancé.
    const v = stepsView(f, 'enchaîne sur le lot 2b')!;
    expect(v.items.map((s) => s.n + (s.sub ?? '') + (s.at ? ' ✓' : ''))).toEqual(['1 ✓', '2a ✓', '2b', '3']);
    expect(v.cur).toEqual(['2b']);
    applyStepLine(f, you('enchaîne sur le lot 2b'));
    expect(stepsView(f)!.items.map((s) => s.n + (s.sub ?? '') + (s.at ? ' ✓' : ''))).toEqual(['1 ✓', '2a ✓', '2b ✓', '3']);
    expect(new Set(stepsView(f)!.items.map((s) => s.at)).size).toBe(4);
  });
  test('une liste qui scinde le 2 : « lot 2 » lance ses deux lettres, « lot 2b » la sienne', () => {
    const LOTS = '## Lot 1 — Lecture\n## Lot 2a — Mesure\n## Lot 2b — Reprise';
    expect(stepsView(fold([claude(LOTS), you('lance le lot 2b')]))!.items.map((s) => Boolean(s.at))).toEqual([false, false, true]);
    expect(stepsView(fold([claude(LOTS), you('lance le lot 2')]))!.items.map((s) => Boolean(s.at))).toEqual([false, true, true]);
    expect(stepsView(fold([claude(LOTS)]), 'continue avec le lot 2')!.cur).toEqual(['2a', '2b']);
  });
  test('une question sur une entrée ne la lance pas ; une demande polie, si', () => {
    const LOTS = '## Lot 1 — Lecture\n## Lot 2 — Reprise\n## Lot 3 — Tests\n## Lot 4 — Invariant\n## Lot 5 — Pannes';
    const f = fold([claude(LOTS), you('lance le lot 1'), you('merge la PR, puis enchaîne sur le lot 2b; peux-tu m’expliquer pourquoi on revient au 2b alors qu’on avait fini le point 4, et quid du point 5 ?')]);
    expect(stepsView(f)!.items.filter((s) => s.at).map((s) => s.n + (s.sub ?? ''))).toEqual(['1', '2b']);
    // Une question seule n'engage pas la liste.
    expect(stepsView(fold([claude(LOTS), you('c’est quoi le point 5 ?')]))).toBeNull();
    expect(stepsView(fold([claude(LOTS), you('tu peux lancer le lot 3 ?')]))!.items.filter((s) => s.at).map((s) => s.n)).toEqual([3]);
    expect(stepsView(fold([claude(LOTS), you('on continue avec le lot 2 ?')]))!.items.filter((s) => s.at).map((s) => s.n)).toEqual([2]);
  });
  test('la liste engagée s’efface après six prompts sans renvoi ; tout avoir lancé ne l’efface pas', () => {
    const f = fold([claude(PLAN), you('la 1'), you('la 2')]);
    expect(stepsView(f)).not.toBeNull();
    applyStepLine(f, you('merci'));
    expect(stepsView(f)!.items.map((s) => Boolean(s.at))).toEqual([true, true]);
    const g = fold([claude(PLAN), you('la 1'), ...[1, 2, 3, 4, 5].map(() => you('oui'))]);
    expect(stepsView(g)).not.toBeNull();
    applyStepLine(g, you('autre sujet'));
    expect(stepsView(g)).toBeNull();
  });
  test('ne comptent ni les sous-agents, ni ce que Claude Code injecte, ni un résultat d’outil', () => {
    const f = fold([
      claude(PLAN, { isSidechain: true }),
      claude(PLAN),
      you('la 1', { isSidechain: true }),
      you('la 1', { isMeta: true }),
      you('la 1', { origin: { kind: 'task-notification' } }),
      you('la 1', { promptSource: 'sdk' }),
      you('<command-name>/la 1</command-name>'),
      JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'la 1' }] }, timestamp: stamp() }),
      'ligne cassée {',
    ]);
    expect(f.plan).toBeNull();
    applyStepLine(f, JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'la 1' }] }, timestamp: stamp() }));
    expect(f.plan).not.toBeNull();
  });
});

describe('StepsScan : dans la lecture partagée des transcripts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-steps-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  test('lu au fil de l’eau, avec de grosses lignes entre le plan et la suite', () => {
    const steps = new StepsScan(), scan = new McpScan(undefined, [steps]), p = join(dir, 'a.jsonl');
    const big = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'la 2 ' + 'x'.repeat(600_000) }] } });
    writeFileSync(p, [claude('## Lot 1 — Lecture\n\n…\n\n## Lot 2 — Affichage\n'), you('commence par le lot 1'), big, big].join('\n') + '\n');
    expect(steps.peek(p)).toBeNull();
    scan.fold(p);
    expect(stepsView(steps.peek(p))!.items).toEqual([{ n: 1, text: 'Lecture', at: expect.any(Number) }, { n: 2, text: 'Affichage' }]);
    appendFileSync(p, [claude('Lot 1 livré.'), ''].join('\n'));
    scan.fold(p);
    expect(stepsView(steps.peek(p), 'continue avec le lot 2')!.cur).toEqual([2]);
  });
  test('les formes de liste passent le filtre de lecture', () => {
    const steps = new StepsScan(), scan = new McpScan(undefined, [steps]);
    for (const [i, t] of ['1. a\n2. b', '**1.** a\n**2.** b', '### 1. a\n### 2. b', '**Point 1 : a**\n**Point 2 : b**', '- Étape 1. a\n- Étape 2. b', 'Lot 1 – a\nLot 2 – b', '1) a\n2) b', 'Lot 1 — a\nLot 2a — b', '1. a\n2A. b'].entries()) {
      const p = join(dir, `f${i}.jsonl`);
      writeFileSync(p, claude('Voici :\n\n' + t) + '\n');
      scan.fold(p);
      expect(steps.peek(p)!.last?.items.length, t).toBe(2);
    }
  });
  test('un transcript oublié par la lecture l’est ici aussi', () => {
    const steps = new StepsScan(), scan = new McpScan(0, [steps]), p = join(dir, 'b.jsonl'), q = join(dir, 'c.jsonl');
    writeFileSync(p, claude(PLAN) + '\n'); writeFileSync(q, claude(PLAN) + '\n');
    scan.fold(p);
    expect(steps.peek(p)).not.toBeNull();
    const until = Date.now() + 5; while (Date.now() < until) { /* l'oubli compare des millisecondes */ }
    scan.fold(q);
    expect(steps.peek(p)).toBeNull();
  });
});
