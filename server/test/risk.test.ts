// Module « risk » : réglage, lecture du niveau de risque dans la description d'une PR (risk.ts), et relecture des PR
// déjà closes quand le module s'allume (gitpr.ts).
import { describe, expect, test } from 'vitest';
import { parseRisk, riskKey, riskOf, type RiskModule } from '../src/risk.ts';
import { prRefreshDue } from '../src/gitpr.ts';
import { configWarnings, parseModules, modulesView } from '../src/modules.ts';
import { PAGE_MODULES, servedFile } from '../src/page-modules.ts';
import { PROTECTED } from '../src/config-edit.ts';

const CFG = { line: '^Risque\\s*:\\s*(.+)$', levels: { low: ['faible'], medium: ['moyen', 'modéré'], high: ['élevé'] } };
const mod = (): RiskModule => parseRisk(CFG)!;
const body = (...l: string[]): string => ['## Résumé', 'Corrige l’export.', '', '## Évaluation du risque', ...l].join('\n');

describe('parseRisk', () => {
  test('réglage complet : allumé, mots rendus comparables', () => {
    const m = mod();
    expect(m.levels).toEqual({ low: ['faible'], medium: ['moyen', 'modere'], high: ['eleve'] });
    expect(m.line.flags).toContain('i');
  });
  test('éteint : absent, sans ligne, ligne illisible ou sans groupe, aucun mot rangé', () => {
    expect(parseRisk(undefined)).toBeNull();
    expect(parseRisk(true)).toBeNull();
    expect(parseRisk({ levels: CFG.levels })).toBeNull();
    expect(parseRisk({ ...CFG, line: '^Risque : (' })).toBeNull();
    expect(parseRisk({ ...CFG, line: '^Risque : \\w+$' })).toBeNull();
    expect(parseRisk({ ...CFG, line: 'x'.repeat(301) + '(a)' })).toBeNull();
    expect(parseRisk({ line: CFG.line })).toBeNull();
    expect(parseRisk({ line: CFG.line, levels: { low: [], high: [42, ''] } })).toBeNull();
  });
  test('un niveau sans mot ne gêne pas les autres', () => {
    expect(parseRisk({ line: CFG.line, levels: { high: ['élevé'] } })!.levels).toEqual({ low: [], medium: [], high: ['eleve'] });
  });
  test('riskKey : sans casse ni accent', () => {
    expect(riskKey('  ÉLEVÉ ')).toBe('eleve');
  });
});

describe('riskOf', () => {
  test('les trois niveaux, la ligne gardée telle qu’écrite', () => {
    expect(riskOf(body('Risque : faible'), mod())).toEqual({ level: 'low', text: 'Risque : faible', criteria: [] });
    expect(riskOf(body('Risque : moyen'), mod())!.level).toBe('medium');
    expect(riskOf(body('Risque : élevé'), mod())!.level).toBe('high');
  });
  test('sans casse ni accent, mise en forme Markdown ignorée', () => {
    expect(riskOf(body('**Risque : ÉLEVÉ**'), mod())!.level).toBe('high');
    expect(riskOf(body('- **Risque** : `eleve`'), mod())!.level).toBe('high');
    expect(riskOf(body('> _Risque_ : Modéré'), mod())!.level).toBe('medium');
    expect(riskOf('Risque : faible\r\nautre', mod())!.level).toBe('low');
  });
  test('le mot commence le groupe : la suite est un commentaire', () => {
    expect(riskOf(body('Risque : élevé (comportement d’un flag déjà allumé en prod)'), mod())).toMatchObject({ level: 'high', text: 'Risque : élevé (comportement d’un flag déjà allumé en prod)' });
    expect(riskOf(body('Risque : faible, rien d’écrit en base'), mod())!.level).toBe('low');
  });
  test('un mot qui n’en commence qu’un autre ne compte pas', () => {
    expect(riskOf(body('Risque : faiblement documenté'), mod())).toBeNull();
  });
  test('la première ligne qui correspond décide, même d’un mot inconnu', () => {
    expect(riskOf(body('Risque : moyen', 'Risque : faible'), mod())!.level).toBe('medium');
    expect(riskOf(body('Risque : à évaluer', 'Risque : faible'), mod())).toBeNull();
  });
  test('rien à dire : pas de description, pas de ligne, ligne qui ne commence pas par le motif', () => {
    expect(riskOf(null, mod())).toBeNull();
    expect(riskOf('', mod())).toBeNull();
    expect(riskOf(body('Qui est touché : un écran rarement utilisé'), mod())).toBeNull();
    expect(riskOf(body('Le risque : élevé selon moi'), mod())).toBeNull();
  });
  test('un mot rangé à deux niveaux se lit au plus haut', () => {
    const m = parseRisk({ line: CFG.line, levels: { low: ['bas'], high: ['bas'] } })!;
    expect(riskOf('Risque : bas', m)!.level).toBe('high');
  });
  test('ligne gardée sur 200 caractères', () => {
    expect(riskOf('Risque : élevé ' + 'x'.repeat(400), mod())!.text).toHaveLength(200);
  });
});

describe('critères de la grille (riskOf)', () => {
  const full = [
    '## Résumé', 'Corrige l’export des factures.', '',
    '## Évaluation du risque', '',
    'Risque : élevé', '',
    '1. **Qui est touché si ça casse** : un parcours quotidien des agents (moyen).',
    '2. **Retour arrière** : `git revert` rend l’état d’avant (faible).',
    '3. **Effets de bord** : aucun appel nouveau ; rien de faiblement couvert.',
    '4. **Zones sensibles** : un flag déjà allumé en prod : élevé d’office.',
    '', '```plan', '{"gesture": "merge"}', '```', '',
    'Refs HD-111111', '',
    '## Recette', 'Pas d’effet à l’écran (faible).',
  ].join('\n');
  test('les lignes de la section, mise en forme effacée, chacune avec le niveau qu’elle dit', () => {
    expect(riskOf(full, mod())!.criteria).toEqual([
      { text: '1. Qui est touché si ça casse : un parcours quotidien des agents (moyen).', level: 'medium' },
      { text: '2. Retour arrière : git revert rend l’état d’avant (faible).', level: 'low' },
      { text: '3. Effets de bord : aucun appel nouveau ; rien de faiblement couvert.', level: null },
      { text: '4. Zones sensibles : un flag déjà allumé en prod : élevé d’office.', level: 'high' },
    ]);
  });
  test('un trait horizontal après la ligne du niveau clôt aussi la liste', () => {
    expect(riskOf(body('Risque : faible', 'Retour arrière : revert', '---', 'Signature'), mod())!.criteria.map((c) => c.text)).toEqual(['Retour arrière : revert']);
  });
  test('le dernier mot rangé d’une ligne l’emporte', () => {
    expect(riskOf(body('Risque : moyen', 'Effets de bord : élevé hors flag, faible sous flag éteint'), mod())!.criteria[0]!.level).toBe('low');
  });
  test('les lignes avant celle du niveau, dans la même section, en sont aussi', () => {
    const r = riskOf(['## Évaluation du risque', 'Qui est touché : personne (faible)', 'Risque : faible'].join('\n'), mod())!;
    expect(r.criteria).toEqual([{ text: 'Qui est touché : personne (faible)', level: 'low' }]);
  });
  test('sans titre : toute la description jusqu’au premier titre ; 10 critères au plus, 200 caractères chacun', () => {
    const r = riskOf(['Risque : moyen', ...Array.from({ length: 15 }, (_, i) => `critère ${i} ` + 'x'.repeat(300))].join('\n'), mod())!;
    expect(r.criteria).toHaveLength(10);
    expect(r.criteria[0]!.text).toHaveLength(200);
  });
});

describe('module « risk » dans la configuration et la page', () => {
  const env = { home: 'C:\\Users\\test', localAppData: 'C:\\Users\\test\\AppData\\Local', temp: 'C:\\Temp' };
  test('éteint par défaut, allumé par une section valide', () => {
    expect(modulesView(parseModules({ modules: {} }, env)).risk).toBe(false);
    expect(modulesView(parseModules({ modules: { risk: CFG } }, env)).risk).toBe(true);
    expect(modulesView(parseModules({ modules: { risk: { line: '(' } } }, env)).risk).toBe(false);
  });
  test('la section d’exemple passe le schéma, une section incomplète non', () => {
    expect(configWarnings({ modules: { risk: CFG } })).toEqual([]);
    expect(configWarnings({ modules: { risk: { line: CFG.line } } }).length).toBeGreaterThan(0);
  });
  test('script de page servi seulement module allumé', () => {
    expect(PAGE_MODULES.some((m) => m.name === 'risk')).toBe(true);
    expect(servedFile('risk.js', {})).toBe('risk-off.js');
    expect(servedFile('risk.js', { risk: mod() })).toBe('risk.js');
  });
  test('ne lance rien, n’élargit aucun accès : pas protégé', () => {
    expect([...PROTECTED].some((k) => String(k).includes('risk'))).toBe(false);
  });
});

describe('prRefreshDue avec le module « risk »', () => {
  const closed = { state: 'MERGED', title: 't', mergedAt: 1 };
  test('PR close jamais lue avec le module : relue une fois', () => {
    expect(prRefreshDue(closed, false, true)).toBe(true);
    expect(prRefreshDue({ ...closed, risk: null }, false, true)).toBe(false);
    expect(prRefreshDue({ ...closed, state: 'CLOSED' }, false, true)).toBe(true);
  });
  test('niveau lu sans ses critères (relevé d’avant ce champ) : relu une fois', () => {
    expect(prRefreshDue({ ...closed, risk: { level: 'high', text: 'Risque : élevé' } }, false, true)).toBe(true);
    expect(prRefreshDue({ ...closed, risk: { level: 'high', text: 'Risque : élevé', criteria: [] } }, false, true)).toBe(false);
  });
  test('module éteint : rien ne change', () => {
    expect(prRefreshDue({ ...closed, risk: { level: 'high', text: '' } }, false, false)).toBe(false);
    expect(prRefreshDue(closed, false, false)).toBe(false);
    expect(prRefreshDue(closed, false)).toBe(false);
  });
});
