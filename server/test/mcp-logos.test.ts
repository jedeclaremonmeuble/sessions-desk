// Logos des serveurs MCP (`ui.mcpLogos`) : le réglage lu par le serveur (parseMcpLogos), et les fonctions PURES de la
// page qui choisissent le logo d'un serveur (mcpLogoOf) ou, à défaut, son initiale (mcpInitial).
import { describe, expect, test } from 'vitest';
import { parseMcpLogos, parseUi } from '../src/modules.ts';
import { pageSource } from './page-source.ts';

describe('parseMcpLogos', () => {
  test('motif → logo, dans l’ordre du fichier', () => {
    expect(parseMcpLogos({ 'crm-*': '📇', Notion: 'https://www.example.com/favicon.ico', 'claude.ai Agenda': 'data:image/png;base64,iVBORw0KGgo=' })).toEqual([
      { match: 'crm-*', logo: '📇' },
      { match: 'Notion', logo: 'https://www.example.com/favicon.ico' },
      { match: 'claude.ai Agenda', logo: 'data:image/png;base64,iVBORw0KGgo=' },
    ]);
  });
  test('une entrée invalide ou en double est ignorée sans éteindre les autres', () => {
    expect(parseMcpLogos({ a: 'http://www.example.com/x.png', b: 'javascript:alert(1)', c: '', d: 42, ' ': '📇', e: '📇', E: '🗂', f: 'https://www.example.com/a b.png' }))
      .toEqual([{ match: 'e', logo: '📇' }]);
    expect(parseMcpLogos({ ['x'.repeat(101)]: '📇' })).toEqual([]);
  });
  test('un texte trop long est coupé, pas refusé', () => {
    expect(parseMcpLogos({ a: 'abcdefghijkl' })).toEqual([{ match: 'a', logo: 'abcdefgh' }]);
  });
  test('50 entrées au plus ; autre chose qu’un objet : aucune', () => {
    expect(parseMcpLogos(Object.fromEntries(Array.from({ length: 60 }, (_, i) => ['s' + i, '📇'])))).toHaveLength(50);
    expect(parseMcpLogos(['📇'])).toEqual([]);
    expect(parseMcpLogos('📇')).toEqual([]);
    expect(parseMcpLogos(undefined)).toEqual([]);
  });
  test('lu dans ui', () => {
    expect(parseUi({ ui: { mcpLogos: { notion: '🗒' } } }, { home: 'C:\\Users\\moi', localAppData: '', temp: '' }).mcpLogos).toEqual([{ match: 'notion', logo: '🗒' }]);
  });
});

describe('mcpLogoOf, mcpInitial (page)', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cut = (name: string): string => { const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n')); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
  const mcpLogoOf = new Function(cut('mcpLogoOf') + '\nreturn mcpLogoOf;')() as (name: string, list: unknown) => string;
  const mcpInitial = new Function(cut('mcpInitial') + '\nreturn mcpInitial;')() as (name: string) => string;
  const list = [{ match: 'crm-*', logo: '📇' }, { match: 'notion', logo: 'https://www.example.com/n.ico' }, { match: '*', logo: '🔌' }];
  test('le premier motif qui correspond, sans égard à la casse', () => {
    expect(mcpLogoOf('CRM-demo', list)).toBe('📇');
    expect(mcpLogoOf('crm-demo-prod', list)).toBe('📇');
    expect(mcpLogoOf('autre', list)).toBe('🔌');
  });
  test('le nom affiché ou son nom court, sans « claude.ai »', () => {
    expect(mcpLogoOf('claude.ai Notion', list)).toBe('https://www.example.com/n.ico');
    expect(mcpLogoOf('claude.ai Notion', [{ match: 'claude.ai notion', logo: '🗒' }])).toBe('🗒');
  });
  test('un motif ne vaut que pour le nom entier ; les caractères spéciaux sont pris à la lettre', () => {
    expect(mcpLogoOf('crm', [{ match: 'crm-*', logo: '📇' }])).toBe('');
    expect(mcpLogoOf('plugin:demo:a.b', [{ match: 'plugin:demo:a.b', logo: '📇' }])).toBe('📇');
    expect(mcpLogoOf('plugin:demo:axb', [{ match: 'plugin:demo:a.b', logo: '📇' }])).toBe('');
  });
  test('sans réglage, ou entrée mal formée : pas de logo', () => {
    expect(mcpLogoOf('notion', undefined)).toBe('');
    expect(mcpLogoOf('notion', [null, { match: 'notion' }, { match: '', logo: '📇' }, { match: 'notion', logo: '  ' }])).toBe('');
  });
  test('l’initiale : première lettre ou chiffre du nom court, sans « plugin:<x>: »', () => {
    expect(mcpInitial('notion')).toBe('N');
    expect(mcpInitial('claude.ai Claude Docs')).toBe('C');
    expect(mcpInitial('plugin:datadog:mcp')).toBe('M');
    expect(mcpInitial('_écrits')).toBe('É');
    expect(mcpInitial('')).toBe('?');
  });
});
