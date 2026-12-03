// Logo d'un connecteur de discussion (modules.teams.logo) : lu du fichier du poste, jamais du code, et posé devant
// chaque lien Teams de la page pour le distinguer des liens de PR et de tickets.
import { describe, expect, test } from 'vitest';
import { chatLogo, parseModules } from '../src/modules.ts';
import { pageSource } from './page-source.ts';

const env = { home: 'C:\\Users\\moi', localAppData: 'C:\\Users\\moi\\AppData\\Local', temp: 'C:\\Temp' };
const js = pageSource().replace(/\r\n/g, '\n');
const grab = (name: string): string => {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
};
const logoKind = new Function(grab('logoKind') + '\nreturn logoKind;')() as (v: unknown) => string;

describe('logo d’un connecteur de discussion', () => {
  test('une image https: ou data:image/, ou un texte court ; le reste ne donne rien', () => {
    expect(chatLogo('https://example.com/teams.png')).toBe('https://example.com/teams.png');
    expect(chatLogo('  data:image/png;base64,iVBORw0KGgo=  ')).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(chatLogo('data:image/svg+xml,%3Csvg%3E%3C/svg%3E')).toBe('data:image/svg+xml,%3Csvg%3E%3C/svg%3E');
    expect(chatLogo('💬')).toBe('💬');
    expect(chatLogo('http://example.com/teams.png')).toBe('');
    expect(chatLogo('javascript:alert(1)')).toBe('');
    expect(chatLogo('data:text/html,<b>x</b>')).toBe('');
    expect(chatLogo('data:image/svg+xml,<svg onload="x"></svg>')).toBe('');
    expect(chatLogo('https://exa mple.com/a.png')).toBe('');
    expect(chatLogo(42)).toBe('');
    expect(chatLogo('')).toBe('');
  });
  test('le module Teams allumé porte son logo ; éteint ou sans logo, aucun', () => {
    expect(parseModules({ modules: { teams: { enabled: true, logo: 'https://example.com/t.png' } } }, env).logos).toEqual({ teams: 'https://example.com/t.png' });
    expect(parseModules({ modules: { teams: { enabled: false, logo: 'https://example.com/t.png' } } }, env).logos).toEqual({});
    expect(parseModules({ modules: { teams: { enabled: true } } }, env).logos).toEqual({});
    expect(parseModules({}, env).logos).toEqual({});
  });
  test('la page sait si c’est une image ou un texte', () => {
    expect(logoKind('https://example.com/t.png')).toBe('img');
    expect(logoKind('data:image/png;base64,AA==')).toBe('img');
    expect(logoKind('💬')).toBe('text');
    expect(logoKind('')).toBe('');
    expect(logoKind(undefined)).toBe('');
  });
});
