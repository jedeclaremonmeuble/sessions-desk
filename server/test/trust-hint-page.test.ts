// Page : avertissement d'approbation sous le dossier du formulaire « Nouvelle session » (trustHintText, extraite de
// app.js et exécutée seule). Une branche neuve n'avertit que si le dépôt principal n'est pas approuvé.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nfunction trustHintText\(branch, untrusted, branchUntrusted\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('trustHintText introuvable dans la page');
const trustHintText = new Function(`const T = (fr) => fr; const untrustedHint = () => 'DOSSIER'; ${m[0]}; return trustHintText;`)() as
  (branch: boolean, untrusted: boolean, branchUntrusted: boolean) => string;

describe('avertissement d’approbation du formulaire', () => {
  test('sans branche : seulement pour un dossier non approuvé', () => {
    expect(trustHintText(false, false, false)).toBe('');
    expect(trustHintText(false, true, true)).toBe('DOSSIER');
    expect(trustHintText(false, false, true)).toBe('');
  });
  test('branche neuve : rien quand le dépôt principal est approuvé', () => {
    expect(trustHintText(true, false, false)).toBe('');
    expect(trustHintText(true, true, false)).toBe('');
  });
  test('branche neuve d’un dépôt non approuvé : l’onglet posera la question', () => {
    expect(trustHintText(true, false, true)).toContain('Branche neuve');
    expect(trustHintText(true, true, true)).toContain('réponds dans l’onglet');
  });
});
