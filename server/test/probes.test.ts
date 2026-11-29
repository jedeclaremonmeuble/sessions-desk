// Le registre des sondes nommées (probes.ts) : les noms que la configuration accepte sont ceux du registre, une sonde
// sans fonction dans ce serveur est « non prise en charge », et connections.ts n'en nomme aucune.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { ConnectionsProbe, parseConnections } from '../src/connections.ts';
import { namedProbes, PROBE_NAMES, PROBES } from '../src/probes.ts';

const NOW = 1_800_000_000_000;
const res = { code: 0, missing: false, timeout: false, stdout: '', stderr: '' };

describe('sondes nommées', () => {
  test('le schéma de la configuration accepte les noms du registre, et eux seuls', () => {
    const schema = JSON.parse(readFileSync(fileURLToPath(new URL('../src/config.schema.json', import.meta.url)), 'utf8'));
    const names = schema.properties.modules.properties.connections.items.properties.probe.enum;
    expect([...names].sort()).toEqual([...PROBE_NAMES].sort());
    expect(Object.keys(namedProbes()).sort()).toEqual([...PROBE_NAMES].sort());
    expect(Object.keys(PROBES)).toContain('chrome');
  });

  test('réglage : un nom du registre est gardé, un autre ignoré ; les noms connus se donnent', () => {
    expect(parseConnections([{ id: 'a', probe: 'chrome' }, { id: 'b', probe: 'inconnue' }, { id: 'c', probe: 3 }]).map((d) => [d.id, d.probe])).toEqual([['a', 'chrome']]);
    expect(parseConnections([{ id: 'a', probe: 'chrome' }, { id: 'b', probe: 'horloge', everyMinutes: 3 }], ['horloge']))
      .toEqual([{ id: 'b', label: 'b', icon: '', check: [], login: '', everyMinutes: 3, probe: 'horloge' }]);
  });

  test('une sonde est lancée par son nom ; sans fonction pour ce nom : « non pris en charge », rien de lancé', async () => {
    const defs = parseConnections([{ id: 'h', probe: 'horloge' }, { id: 'x', probe: 'absente' }], ['horloge', 'absente']); const ran: string[] = [];
    const p = new ConnectionsProbe(() => undefined, async (c) => { ran.push(c.join(' ')); return res; }, { horloge: async () => ({ state: 'ok', detail: 'à l’heure' }) });
    await p.pass(defs, NOW, () => NOW);
    expect(p.view(defs).list.map((v) => [v.id, v.kind, v.state, v.detail])).toEqual([['h', 'horloge', 'ok', 'à l’heure'], ['x', 'absente', 'unsupported', '']]);
    expect(ran).toEqual([]);
  });
});
