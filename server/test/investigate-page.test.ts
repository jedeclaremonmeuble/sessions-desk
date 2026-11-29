// Page : enquêter sur une exécution GitHub Actions en échec dans une session neuve — investigateRun (le formulaire
// « Nouvelle session » prérempli). Fonction PURE extraite de app.js et exécutée seule.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nfunction investigateRun\(f\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('investigateRun introuvable dans la page');
interface Form { title: string; prompt: string; tags: unknown[]; note: string }
const load = (lang: 'fr' | 'en') => new Function(`const T = (fr, en) => ${lang === 'fr' ? 'fr' : 'en'};${m[0]}\nreturn investigateRun;`)() as (f: unknown) => Form;
const fr = load('fr'), en = load('en');
const failure = (o: Record<string, unknown> = {}) => ({ repo: 'moi/appli', dir: 'C:\\code\\appli', branch: 'main', workflow: 'tests', id: 501, url: 'https://github.com/moi/appli/actions/runs/501',
  title: 'fix: une chose (#12)', broken: { job: 'windows', step: 'Tests', url: 'https://github.com/moi/appli/actions/runs/501/job/9', more: 2 }, ...o });

describe('investigateRun', () => {
  test('un premier message qui nomme le dépôt, le workflow, l’exécution et ce qui a cassé, et donne la commande des journaux', () => {
    const f = fr(failure());
    expect(f.title).toBe('Échec de « tests » sur appli');
    expect(f.prompt).toContain('Sur la branche `main` du dépôt moi/appli, le workflow GitHub Actions « tests » est en échec.');
    expect(f.prompt).toContain('Exécution n° 501 — fix: une chose (#12)\nhttps://github.com/moi/appli/actions/runs/501');
    expect(f.prompt).toContain('Ce qui a cassé : job « windows », étape « Tests » (+2 autres en échec).');
    expect(f.prompt).toContain('`gh run view 501 --repo moi/appli --log-failed`');
    expect(f.prompt).toContain('Ne pousse rien, ne relance pas l’exécution et ne modifie aucun fichier sans me le demander.');
    expect(f.tags).toEqual([]);
    expect(f.note).toContain('Dossier proposé : le dossier principal de ce dépôt sur ce poste.');
    expect(f.note).toContain('Rien n’est lancé d’ici.');
  });

  test('sans job relevé, sans titre, sans dossier connu : le message tient, la note demande de choisir le dossier', () => {
    const f = fr(failure({ broken: null, title: '', url: '', dir: '' }));
    expect(f.prompt).toContain('Exécution n° 501\n\n1. Lis les journaux');
    expect(f.prompt).not.toContain('Ce qui a cassé');
    expect(f.note).toContain('Aucun dossier de ce dépôt n’est connu sur ce poste : choisis-le.');
    expect(fr(failure({ broken: { job: 'gitleaks', step: '', url: '', more: 1 } })).prompt).toContain('Ce qui a cassé : job « gitleaks » (+1 autre en échec).');
  });

  test('dépôt lu par une commande du poste : ni « GitHub Actions », ni commande gh — les journaux sont à l’adresse de l’exécution', () => {
    const f = fr(failure({ custom: true, url: 'https://ci.example.com/moi/appli/runs/501' }));
    expect(f.prompt).toContain('Sur la branche `main` du dépôt moi/appli, le workflow « tests » est en échec.');
    expect(f.prompt).toContain('1. Lis les journaux de l’échec : à l’adresse ci-dessus.\n');
    expect(f.prompt).not.toMatch(/gh run|GitHub/);
    expect(fr(failure({ custom: true, url: '' })).prompt).toContain('1. Lis les journaux de l’échec : dans l’outil d’intégration continue du dépôt.\n');
    const e = en(failure({ custom: true }));
    expect(e.prompt).toContain('the workflow "tests" is failing.');
    expect(e.prompt).toContain('1. Read the logs of the failure: at the address above.\n');
    expect(e.prompt).not.toMatch(/gh run|GitHub Actions/);
  });

  test('en anglais', () => {
    const f = en(failure());
    expect(f.title).toBe('Failure of "tests" on appli');
    expect(f.prompt).toContain('What broke: job "windows", step "Tests" (+2 more failed).');
    expect(f.prompt).toContain('`gh run view 501 --repo moi/appli --log-failed`');
    expect(f.note).toContain('Nothing is launched from here.');
  });
});
