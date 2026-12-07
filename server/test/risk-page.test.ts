// Page : la jauge du niveau de risque d'une PR (riskGauge, module « risk »), extraite de page/risk.js et exécutée seule.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as (...a: unknown[]) => any;
}
const riskGauge = extract('riskGauge', 'it');

const session = (risk: unknown, o: Record<string, unknown> = {}) => ({ pr: 42, prUrl: 'https://github.com/exemple/produit/pull/42', prInfo: { state: 'OPEN', draft: false, risk, ...o } });

describe('riskGauge', () => {
  test('trois niveaux, trois jauges', () => {
    expect(riskGauge(session({ level: 'low', text: 'Risque : faible' }))).toMatchObject({ level: 'low', bars: '▰▱▱', text: 'risque faible' });
    expect(riskGauge(session({ level: 'medium', text: 'Risque : moyen' }))).toMatchObject({ level: 'medium', bars: '▰▰▱', text: 'risque moyen' });
    expect(riskGauge(session({ level: 'high', text: 'Risque : élevé' }))).toMatchObject({ level: 'high', bars: '▰▰▰', text: 'risque élevé' });
  });
  test('l’infobulle cite la ligne lue, et prévient d’un brouillon', () => {
    const g = riskGauge(session({ level: 'high', text: 'Risque : élevé (flag déjà allumé)' }));
    expect(g.tip).toContain('PR #42');
    expect(g.tip).toContain('« Risque : élevé (flag déjà allumé) »');
    expect(g.tip).not.toContain('brouillon');
    expect(riskGauge(session({ level: 'low', text: '' }, { draft: true })).tip).toContain('brouillon');
  });
  test('PR mergée : la jauge reste, l’infobulle dit qu’elle est partie à ce niveau', () => {
    const g = riskGauge(session({ level: 'high', text: 'Risque : élevé' }, { state: 'MERGED' }));
    expect(g).toMatchObject({ level: 'high', bars: '▰▰▰' });
    expect(g.tip).toContain('PR mergée avec ce niveau');
    expect(riskGauge(session({ level: 'low', text: '' }, { state: 'MERGED', draft: true })).tip).not.toContain('brouillon');
  });
  test('rien : PR fermée sans merge, pas de PR, pas de niveau, niveau inconnu', () => {
    expect(riskGauge(session({ level: 'high', text: '' }, { state: 'CLOSED' }))).toBeNull();
    expect(riskGauge({ ...session({ level: 'high', text: '' }), pr: null })).toBeNull();
    expect(riskGauge({ pr: 42, prInfo: null })).toBeNull();
    expect(riskGauge(session(null))).toBeNull();
    expect(riskGauge(session(undefined))).toBeNull();
    expect(riskGauge(session({ level: 'énorme', text: '' }))).toBeNull();
    expect(riskGauge(null)).toBeNull();
  });
});
