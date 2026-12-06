// Session empêchée (src/blocked.ts) : la dernière réponse du transcript est une erreur de l'API, pas une réponse de
// l'agent. Et côté page : blockedOf, blockedLabel (PURES, extraites de app.js).
import { describe, expect, test } from 'vitest';
import { apiErrorOf } from '../src/blocked.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function cut(name: string, sig: string): string {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
}
const page = new Function(`const T = (fr) => fr;${cut('blockedOf', 'it')}${cut('blockedLabel', 'kind')}; return { blockedOf, blockedLabel };`)() as {
  blockedOf: (it: unknown) => string | null; blockedLabel: (kind: string) => string;
};

describe('apiErrorOf', () => {
  test('réponse écrite par Claude Code à la place de l’agent : la sorte de l’erreur', () => {
    expect(apiErrorOf({ type: 'assistant', isApiErrorMessage: true, error: 'rate_limit' })).toBe('rate_limit');
    expect(apiErrorOf({ type: 'assistant', isApiErrorMessage: true, error: 'authentication_failed' })).toBe('authentication_failed');
  });
  test('sorte absente ou inattendue : « unknown »', () => {
    for (const error of [undefined, null, 3, '', 'Rate Limit', '<b>']) expect(apiErrorOf({ isApiErrorMessage: true, error })).toBe('unknown');
  });
  test('contexte trop long : reconnu à son texte, et la compaction automatique abandonnée à sa suite', () => {
    const line = (text: string, o: object = {}) => ({ type: 'assistant', isApiErrorMessage: true, error: 'invalid_request', message: { content: [{ type: 'text', text }] }, ...o });
    expect(apiErrorOf(line('Prompt is too long'))).toBe('prompt_too_long');
    expect(apiErrorOf(line('Prompt is too long \u00b7 automatic compaction failed: the summary request was refused'))).toBe('compaction_failed');
    expect(apiErrorOf(line('Prompt is too long \u00b7 autre suite'))).toBe('prompt_too_long');
    expect(apiErrorOf(line('API Error: 400 Prompt is too long'))).toBe('invalid_request');                    // le texte doit COMMENCER ainsi
    expect(apiErrorOf(line('Prompt is too long \u00b7 automatic compaction failed: x', { isApiErrorMessage: false }))).toBeNull();   // cité par l'agent
    expect(apiErrorOf({ isApiErrorMessage: true, error: 'invalid_request', message: { content: 'Prompt is too long' } })).toBe('invalid_request');
  });
  test('réponse ordinaire, ou ligne illisible : rien', () => {
    expect(apiErrorOf({ type: 'assistant', message: { content: [] } })).toBeNull();
    expect(apiErrorOf({ isApiErrorMessage: false, error: 'rate_limit' })).toBeNull();
    for (const l of [null, 'texte', 3]) expect(apiErrorOf(l)).toBeNull();
  });
});

describe('page : session empêchée', () => {
  const open = (o: object = {}) => ({ kind: 'open', status: 'idle', apiError: 'rate_limit', ...o });
  test('ouverte, au repos, dernier tour arrêté par une erreur de l’API : oui, ici comme sur un autre poste', () => {
    expect(page.blockedOf(open())).toBe('rate_limit');
    expect(page.blockedOf(open({ kind: 'peer' }))).toBe('rate_limit');
  });
  test('au travail (elle a repris), sans erreur, automate, fermée : non', () => {
    expect(page.blockedOf(open({ status: 'busy' }))).toBeNull();
    expect(page.blockedOf(open({ apiError: null }))).toBeNull();
    expect(page.blockedOf(open({ headless: true }))).toBeNull();
    expect(page.blockedOf({ kind: 'closed', apiError: 'rate_limit' })).toBeNull();
    expect(page.blockedOf(null)).toBeNull();
  });
  test('ce que la ligne en dit', () => {
    expect(page.blockedLabel('rate_limit')).toBe('limite d’usage atteinte');
    expect(page.blockedLabel('authentication_failed')).toBe('connexion à refaire (/login)');
    expect(page.blockedLabel('server_error')).toBe('service en erreur');
    expect(page.blockedLabel('prompt_too_long')).toBe('contexte trop long');
    expect(page.blockedLabel('compaction_failed')).toBe('contexte trop long, compaction automatique abandonnée');
    expect(page.blockedLabel('autre_chose')).toBe('erreur de l’API');
  });
});
