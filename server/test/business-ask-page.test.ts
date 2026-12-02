// Page : la consigne « Demander au métier » (businessAsk) préparée depuis la carte des questions mises de côté.
// Fonction pure, découpée dans le script du module « teams ».
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nfunction businessAsk\(qs, to, work, en\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('businessAsk introuvable dans la page');
const businessAsk = new Function(`${m[0]}; return businessAsk;`)() as (qs: unknown, to: unknown, work: unknown, en?: boolean) => string;

const q1 = { header: 'Délai', question: 'Quel délai de rappel ?', multi: false, options: [{ label: '24 h', description: 'le lendemain' }, { label: '48 h', description: '' }] };
const q2 = { header: '', question: 'Qui est prévenu ?', multi: false, options: [] };

describe('businessAsk', () => {
  test('sans destinataire ou sans question : rien', () => {
    expect(businessAsk([q1], '  ', null)).toBe('');
    expect(businessAsk([], 'Camille Martin', null)).toBe('');
    expect(businessAsk(null, 'Camille Martin', null)).toBe('');
  });
  test('une question : son identifiant, son en-tête, ses options, puis les cinq consignes', () => {
    const t = businessAsk([q1], ' Camille  Martin ', null).split('\n');
    expect(t[0]).toContain('cette question'); expect(t[0]).toContain('Camille Martin.');
    expect(t.slice(1, 5)).toEqual(['', 'Q1 (Délai) : Quel délai de rappel ?', '  - 24 h — le lendemain', '  - 48 h']);
    expect(t.filter((l) => /^\d\. /.test(l))).toHaveLength(5);
    // Un pouce ne vaut validation que si le message le dit : la consigne le fait écrire quand un oui suffit.
    expect(t.find((l) => l.startsWith('2. '))).toContain('« Un 👍 sur ce message vaut validation. »');
    expect(businessAsk([q1], 'Camille Martin', null, true)).toContain('"A 👍 on this message counts as your approval."');
    expect(t.join('\n')).toContain('`validation expect`'); expect(t.join('\n')).toContain('`validation record`');
    expect(t.join('\n')).not.toContain('questionnaire');
  });
  test('plusieurs questions : numérotées dans l’ordre retenu', () => {
    const t = businessAsk([q2, q1], 'Camille Martin', null);
    expect(t).toContain('ces questions'); expect(t).toContain('Q1 : Qui est prévenu ?'); expect(t).toContain('Q2 (Délai) : Quel délai de rappel ?');
  });
  test('session sous AI-DLC : la réponse est reportée dans le questionnaire de l’étape', () => {
    const t = businessAsk([q1], 'Camille Martin', { intent: '261120-rappel', stage: 'requirements-analysis' });
    expect(t).toContain('questionnaire de l’étape en cours (requirements-analysis) du travail 261120-rappel, comme réponse donnée par Camille Martin');
  });
  test('en anglais', () => {
    const t = businessAsk([q1], 'Camille Martin', { intent: '261120-rappel', stage: '' }, true);
    expect(t).toContain('this question'); expect(t).toContain('Q1 (Délai): Quel délai de rappel ?');
    expect(t).toContain('questionnaire of the current stage of the work 261120-rappel');
  });
});

// ── À qui demander : les personnes du ticket, le demandeur d'abord.
const pm = /\nfunction baskPeople\(people, tags\) \{[\s\S]*?\n\}\n/.exec(js);
if (!pm) throw new Error('baskPeople introuvable dans la page');
const baskPeople = new Function(`${pm[0]}; return baskPeople;`)() as (people: unknown, tags: unknown) => Array<{ name: string; role: string }>;

describe('baskPeople — les destinataires proposés', () => {
  test('le demandeur d’abord, puis le référent du domaine, puis ceux qui suivent le ticket', () => {
    expect(baskPeople([{ name: 'DURAND Alex', role: 'follower' }, { name: 'PETIT Sam', role: 'owner' }, { name: 'MARTIN Camille', role: 'requester' }], [])).toEqual([
      { name: 'MARTIN Camille', role: 'requester' }, { name: 'PETIT Sam', role: 'owner' }, { name: 'DURAND Alex', role: 'follower' }]);
  });
  test('sans `people` : le demandeur et le responsable des tags de la session', () => {
    expect(baskPeople(undefined, [{ axis: 'responsable', v: 'DURAND Alex', src: 'hd' }, { axis: 'domaine', v: 'compta', src: 'hd' }, { axis: 'demandeur', v: 'MARTIN Camille', src: 'hd' }])).toEqual([
      { name: 'MARTIN Camille', role: 'requester' }, { name: 'DURAND Alex', role: 'assignee' }]);
  });
  test('une même personne n’est proposée qu’une fois, sous son premier rôle', () => {
    expect(baskPeople([{ name: 'MARTIN  Camille', role: 'requester' }, { name: 'martin camille', role: 'follower' }], [{ axis: 'demandeur', v: 'MARTIN Camille', src: 'hd' }, { axis: 'responsable', v: 'Martin Camille', src: 'hd' }]))
      .toEqual([{ name: 'MARTIN Camille', role: 'requester' }]);
  });
  test('rien de connu : liste vide, le champ libre reste seul', () => {
    expect(baskPeople(null, null)).toEqual([]); expect(baskPeople([{ name: ' ' }, null, 'x'], [null])).toEqual([]);
  });
});
