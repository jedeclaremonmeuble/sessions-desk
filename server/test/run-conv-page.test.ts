// Page : la conversation du run affiché dans le détail d'une demande du lanceur — la hauteur que lui laisse la
// fenêtre (runConvRoom) et l'aiguillage de la molette entre la page et le fil (runConvWheel). Fonctions PURES
// extraites de launcher.js.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const fn = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
interface Page { runConvRoom: (mainH: unknown, stuck: unknown, padBottom: unknown) => number; runConvWheel: (gap: number, dy: number) => number }
const page = new Function(`${fn('runConvRoom')}${fn('runConvWheel')}\nreturn { runConvRoom, runConvWheel };`)() as Page;

describe('runConvRoom', () => {
  test('la hauteur visible, moins l’en-tête collant, la marge du bas et 8 px d’écart', () => {
    expect(page.runConvRoom(660, 0, 40)).toBe(612);
    expect(page.runConvRoom(660, 96, 40)).toBe(516);
    expect(page.runConvRoom(660.6, 95.5, 40)).toBe(517);
  });
  test('en-tête non collant ou mesure absente : compté pour zéro', () => {
    expect(page.runConvRoom(660, undefined, NaN)).toBe(652);
    expect(page.runConvRoom(660, null, '40')).toBe(612);
  });
  test('moins de 240 px : 0, la boîte garde sa hauteur d’avant', () => {
    expect(page.runConvRoom(300, 40, 40)).toBe(0);
    expect(page.runConvRoom(288, 0, 40)).toBe(240);
    expect(page.runConvRoom(0, 0, 0)).toBe(0);
    expect(page.runConvRoom(undefined, 0, 0)).toBe(0);
  });
});

describe('runConvWheel', () => {
  test('vers le bas, boîte pas encore calée : la page défile, sans dépasser sa place', () => {
    expect(page.runConvWheel(400, 100)).toBe(100);
    expect(page.runConvWheel(60, 100)).toBe(60);
  });
  test('boîte calée (à 1 px près) ou plus haut : la molette revient au fil', () => {
    expect(page.runConvWheel(1, 100)).toBe(0);
    expect(page.runConvWheel(0, 100)).toBe(0);
    expect(page.runConvWheel(-30, 100)).toBe(0);
  });
  test('vers le haut ou sans mouvement : jamais ici (le fil, puis le relais de la page)', () => {
    expect(page.runConvWheel(400, -100)).toBe(0);
    expect(page.runConvWheel(400, 0)).toBe(0);
  });
});
