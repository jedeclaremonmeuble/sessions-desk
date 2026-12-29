// Étiqueteur des sessions : règles pures, puis une passe sur un profil factice. Règles : fixtures/tagger-config.json.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { ticketPeople } from '../src/tickets.ts';
import { classify, decide, featureSlug, feedLine, hdPeople, isFeatureSlug, launchKind, llmPrompt, LLM_VERSION, newAcc, parseLlm, parseThemes, relPath, runPass, taggerConfigFrom, themePrompt, topDirs, useConfig, weeklyQuotaPct, worktreeOf, type Acc, type TaggerConfig } from '../src/tagger.ts';

const cfg = taggerConfigFrom(JSON.parse(readFileSync(new URL('./fixtures/tagger-config.json', import.meta.url), 'utf8')));
useConfig(cfg);
const W = 'D:\\work\\acme\\.claude\\worktrees\\pdial-rdv\\Acme_App\\backend\\';
const user = (text: string, extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'user', cwd: 'D:\\work\\acme\\Acme_App\\backend', entrypoint: 'cli', gitBranch: 'HEAD', message: { role: 'user', content: text }, ...extra });
const tool = (name: string, input: Record<string, unknown>) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
const feed = (lines: string[], acc: Acc = newAcc()): Acc => { for (const l of lines) feedLine(acc, l); return acc; };
const vals = (tags: { axis: string; v: string }[], axis: string) => tags.filter((t) => t.axis === axis).map((t) => t.v);

describe('chemins', () => {
  test('relatif à la racine du dépôt, worktree compris ; mémoire et %TEMP% ignorés', () => {
    expect(relPath(W + 'Application\\Twilio\\X.cs')).toBe('acme_app/backend/application/twilio/x.cs');
    expect(relPath('D:\\work\\acme\\Acme_App\\frontend\\src\\a.tsx')).toBe('acme_app/frontend/src/a.tsx');
    expect(relPath('D:/work/wt-sessions-tags/Acme_App/backend/docs/claude/Telephony.md')).toBe('acme_app/backend/docs/claude/telephony.md');
    expect(relPath('D:\\work\\acme\\twilio-contact-center\\src\\a.ts')).toBe('twilio-contact-center/src/a.ts');
    expect(relPath('D:\\work\\acme\\sessions-desk-tags\\server\\src\\state.ts')).toBe('sessions-desk-tags/server/src/state.ts');
    expect(relPath('C:\\Users\\x\\.claude\\scripts\\sessions-dashboard.ps1')).toBe('claude-scripts/sessions-dashboard.ps1');
    expect(relPath('C:\\Users\\x\\.claude\\projects\\p\\memory\\MEMORY.md')).toBeNull();
    expect(relPath('D:\\work\\acme\\.claude\\settings.json')).toBeNull();
    expect(relPath('C:\\Users\\x\\AppData\\Local\\Temp\\a.txt')).toBeNull();
  });
  test('worktree et fonctionnalité', () => {
    expect(worktreeOf(W + 'a.cs')).toBe('pdial-rdv');
    expect(worktreeOf('D:/work/wt-fil-delais/x')).toBe('fil-delais');
    expect(worktreeOf('D:\\work\\acme\\Acme_App\\backend\\a.cs')).toBeNull();
    expect(featureSlug('hd555555-rdv-hors-salve-cadrage')).toBe('rdv-hors-salve');
    expect(featureSlug('sessions-desk-lot2-cadrage')).toBe('sessions-desk');
    expect(featureSlug('fix')).toBeNull(); expect(featureSlug('auto-dev')).toBeNull(); expect(featureSlug('master')).toBeNull();
  });
  test('classement : un chemin = un outil ; domaine par motifs, par la mémoire de domaine, jamais pour l\'outillage', () => {
    expect(classify('acme_app/backend/application/twilio/x.cs', cfg)).toEqual({ outils: ['webapp'], domaines: ['Téléphonie'] });
    expect(classify('acme_app/backend/partnerapi/a.cs', cfg)).toEqual({ outils: ['portail-partenaires'], domaines: ['Partenaires'] });
    expect(classify('acme_app/backend/docs/claude/telephony.md', cfg).domaines).toEqual(['Téléphonie']);
    expect(classify('acme_app/backend/docs/claude/platform.md', cfg).domaines).toEqual([]);
    expect(classify('acme_app/backend/scripts/robots/hd_tickets.py', cfg)).toEqual({ outils: ['lanceur'], domaines: [] });
    expect(classify('twilio-contact-center/src/calls/a.ts', cfg)).toEqual({ outils: ['contact-center'], domaines: ['Téléphonie'] });
  });
});

describe('lecture et décision', () => {
  test('nature d\'une session lancée par un script', () => {
    expect(launchKind('Session de DÉVELOPPEMENT automatique, SANS personne devant, lancée par\n`scripts/Robots/robot_dev.py`')).toBe('dev');
    expect(launchKind('Session de RELECTURE automatique, SANS personne')).toBe('relecture');
    expect(launchKind('Session de RÉSOLUTION DE CONFLIT automatique, SANS personne devant, lancée par\n`scripts/Robots/robot_conflict.py`')).toBe('conflit');
    expect(launchKind('Session de REPRISE automatique, SANS personne')).toBe('reprise');
    expect(launchKind('Session SANS personne devant, lancée par scripts/DatadogStatus/datadog_status.py.')).toBe('automate:datadog-status');
    expect(launchKind('Corrige le bug HD-444444')).toBeNull();
    // Sans `tagger.launchKinds`, un script nommé n'est qu'un automate ; la table du poste le traduit.
    expect(launchKind('Session SANS personne devant, lancée par scripts/Robots/robot_conflict.py.')).toBe('automate:robot-conflict');
    const robots = taggerConfigFrom({ tagger: { launchKinds: { 'Robots/robot_conflict': 'conflit', 'robots/*': 'diag' } } });
    expect(launchKind('Session SANS personne devant, lancée par scripts/Robots/robot_conflict.py.', robots)).toBe('conflit');
    expect(launchKind('Session SANS personne devant, lancée par scripts/Robots/robot_triage.py. Applique', robots)).toBe('diag');
    expect(launchKind('Session SANS personne devant, lancée par scripts/DatadogStatus/datadog_status.py.', robots)).toBe('automate:datadog-status');
  });
  test('session interactive : 1er message (pas /model ni les messages méta), fichiers écrits d\'abord', () => {
    const acc = feed([
      user('<command-name>/model</command-name>\n<command-args></command-args>'),
      user('Caveat : HD-111111', { isMeta: true }),
      user('Regarde HD-555555 et HD-555555, puis HD-444444'),
      tool('Read', { file_path: W + 'Application\\Ticket\\T.cs' }),
      tool('Read', { file_path: W + 'Application\\Ticket\\U.cs' }),
      tool('Edit', { file_path: W + 'Application\\Twilio\\Calls.cs' }),
      tool('Write', { file_path: 'C:\\Users\\x\\.claude\\projects\\p\\memory\\m.md' }),
      user('et aussi HD-222222'),
    ]);
    expect(acc.hd).toEqual(['HD-555555', 'HD-444444']);
    const tags = decide(acc, null, cfg);
    expect(vals(tags, 'origine')).toEqual(['interactive']);
    expect(vals(tags, 'domaine')).toEqual(['Téléphonie']);      // écrit l'emporte sur lu
    expect(vals(tags, 'outil')).toEqual(['webapp']);
    expect(vals(tags, 'fonction')).toEqual(['pdial-rdv']);
    expect(vals(tags, 'hd')).toEqual(['HD-555555', 'HD-444444']);
  });
  test('un premier message envoyé par une autre session ne donne aucun ticket : ce sont ceux de l\'expéditrice', () => {
    const acc = feed([user('📨 Session « Tableau HD-111111 » (abcd1234) : cadre ce sujet, voisin de HD-222222')]);
    expect(acc.hd).toEqual([]); expect(acc.firstText).toContain('cadre ce sujet');
    expect(feed([user('<pasted_content id="x">\n📨 Session (unknown) : HD-333333')]).hd).toEqual([]);
    expect(feed([user('Reprends le message 📨 Session « a » de HD-444444')]).hd).toEqual(['HD-444444']);   // cité au milieu : compte
  });
  test('le domaine de la demande HD prime ; « Autre » et un domaine hors liste ne comptent pas', () => {
    const acc = feed([user('HD-555555'), tool('Edit', { file_path: W + 'Application\\Twilio\\A.cs' })]);
    // Un seul fichier de téléphonie écrit : pas assez pour un 2e domaine (au moins 2 fichiers).
    expect(decide(acc, 'RDV & agendas', cfg).filter((t) => t.axis === 'domaine')).toEqual([{ axis: 'domaine', v: 'RDV & agendas', src: 'hd' }]);
    expect(vals(decide(acc, 'Autre', cfg), 'domaine')).toEqual(['Téléphonie']);
    expect(vals(decide(acc, 'Inconnu', cfg), 'domaine')).toEqual(['Téléphonie']);
  });
  test('tâche sans terminal lancée à la demande : une origine à elle, ni automate ni lanceur ; son ticket reste son sujet', () => {
    expect(launchKind('Tâche SANS terminal, lancée à la demande depuis Sessions Desk : personne n\'est devant.\n\n---')).toBe('demande');
    expect(launchKind('Task WITHOUT a terminal, started on request from Sessions Desk: nobody is watching.')).toBe('demande');
    expect(launchKind('Parle-moi de la tâche SANS terminal, lancée à la demande')).toBeNull();   // la marque est en tête, pas dans le texte
    const t = feed([user('Tâche SANS terminal, lancée à la demande depuis Sessions Desk : personne n\'est devant.\n\n---\nConsigne :\n\nCrée un ticket, voisin de HD-333333', { entrypoint: 'sdk-cli' })]);
    expect(vals(decide(t, 'Compta', cfg), 'origine')).toEqual(['demande']);
    expect(vals(decide(t, 'Compta', cfg), 'domaine')).toEqual(['Compta']);
  });
  test('lanceur : origine par le prompt ; un automate ne garde ni ses HD d\'exemple ni le domaine', () => {
    const dev = feed([user('Session de DÉVELOPPEMENT automatique, lancée par `scripts/Robots/robot_dev.py`. Demande HD-333333', { entrypoint: 'sdk-cli', gitBranch: 'auto-dev/hd-333333' })]);
    expect(vals(decide(dev, 'Compta', cfg), 'origine')).toEqual(['lanceur-dev']);
    expect(vals(decide(dev, 'Compta', cfg), 'domaine')).toEqual(['Compta']);
    expect(vals(decide(dev, 'Compta', cfg), 'fonction')).toEqual([]);       // auto-dev/hd-… : rien de parlant
    const dd = feed([user('<command-name>/datadog-error-status</command-name>\n<command-args>Session SANS personne devant, lancée par scripts/DatadogStatus/datadog_status.py. Ex. HD-123456</command-args>', { entrypoint: 'sdk-cli' })]);
    const t = decide(dd, 'Compta', cfg);
    expect(vals(t, 'origine')).toEqual(['automate']); expect(vals(t, 'fonction')).toEqual(['datadog-status']);
    expect(vals(t, 'hd')).toEqual([]); expect(vals(t, 'domaine')).toEqual([]);
  });
  test('lectures seules : un domaine à partir de 2 fichiers, un outil à partir de 3', () => {
    const one = feed([user('x'), tool('Read', { file_path: W + 'Application\\Twilio\\A.cs' })]);
    expect(vals(decide(one, null, cfg), 'domaine')).toEqual([]); expect(vals(decide(one, null, cfg), 'outil')).toEqual([]);
    const three = feed([user('x'), ...['A', 'B', 'C'].map((n) => tool('Grep', { path: W + `Application\\Twilio\\${n}.cs` }))]);
    expect(vals(decide(three, null, cfg), 'domaine')).toEqual(['Téléphonie']); expect(vals(decide(three, null, cfg), 'outil')).toEqual(['webapp']);
  });
});

describe('passe', () => {
  let root = '';
  afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); });
  const setup = () => {
    root = mkdtempSync(join(tmpdir(), 'sd-tagger-'));
    const proj = join(root, 'projects', 'C--x'); mkdirSync(proj, { recursive: true });
    return { proj, out: join(root, 'tags') };
  };
  const ID = '11111111-2222-3333-4444-555555555555';
  const read = (out: string, id = ID) => JSON.parse(readFileSync(join(out, id + '.json'), 'utf8'));

  test('incrémentale : relit depuis le dernier octet, ignore une ligne inachevée, ne relit pas un transcript inchangé', () => {
    const { proj, out } = setup();
    const f = join(proj, ID + '.jsonl');
    writeFileSync(f, user('HD-555555') + '\n' + tool('Edit', { file_path: W + 'Application\\Twilio\\A.cs' }).slice(0, 30));
    const look: string[] = [];
    const hdLookup = (id: string) => { look.push(id); return { domain: 'RDV & agendas', title: 'Prochaine action et RDV' }; };
    let r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup });
    expect(r.updated).toBe(1);
    expect(vals(read(out).tags, 'domaine')).toEqual(['RDV & agendas']);
    expect(vals(read(out).tags, 'outil')).toEqual([]);                    // ligne inachevée : pas encore lue
    appendFileSync(f, tool('Edit', { file_path: W + 'Application\\Twilio\\A.cs' }).slice(30) + '\n');
    r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup });
    expect(r.updated).toBe(1);
    expect(vals(read(out).tags, 'outil')).toEqual(['webapp']);
    expect(look).toEqual(['555555']);                                     // domaine HD en cache
    r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup });
    expect(r).toMatchObject({ updated: 0, skipped: 1 });
  });

  test('demandeur : celui du ticket de la session, relu pour une entrée de cache qui ne le connaît pas ; jamais pour un automate', () => {
    const { proj, out } = setup();
    writeFileSync(join(proj, ID + '.jsonl'), user('HD-555555') + '\n');
    const P = { projectsDir: join(root, 'projects'), outDir: out, cfg };
    // Cache d'une version antérieure : ni le titre ni le domaine ne manquent, le demandeur si.
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, '_hd-domains.json'), JSON.stringify({ 555555: { domain: 'Compta', title: 'Export', at: Date.now() } }));
    let r = runPass({ ...P, hdLookup: () => ({ domain: 'Compta', title: 'Export', requester: '  MARTIN   Camille ' }) });
    expect(r.hdLookups).toBe(1);
    expect(read(out).tags.filter((t: { axis: string }) => t.axis === 'demandeur')).toEqual([{ axis: 'demandeur', v: 'MARTIN Camille', src: 'hd' }]);
    // En cache ensuite : plus de lecture, le tag reste.
    r = runPass({ ...P, hdLookup: () => { throw new Error('relu'); } });
    expect(r).toMatchObject({ skipped: 1, hdLookups: 0 }); expect(vals(read(out).tags, 'demandeur')).toEqual(['MARTIN Camille']);
    const acc = feed([user('Regarde HD-555555')]);
    expect(vals(decide(acc, null, cfg, null, 'DURAND Alex'), 'demandeur')).toEqual(['DURAND Alex']);
    expect(vals(decide(acc, null, cfg), 'demandeur')).toEqual([]);                                   // demandeur inconnu
    expect(vals(decide(feed([user('Bonjour')]), null, cfg, null, 'DURAND Alex'), 'demandeur')).toEqual([]);   // aucun ticket cité
    expect(vals(decide({ ...acc, entrypoint: 'sdk-cli' }, null, cfg, null, 'DURAND Alex'), 'demandeur')).toEqual([]);   // automate : ses tickets sont des exemples
  });

  test('personnes du ticket : écrites dans le fichier de la session, relues pour une entrée de cache qui ne les connaît pas', () => {
    const { proj, out } = setup();
    writeFileSync(join(proj, ID + '.jsonl'), user('HD-555555') + '\n');
    const P = { projectsDir: join(root, 'projects'), outDir: out, cfg };
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, '_hd-domains.json'), JSON.stringify({ 555555: { domain: 'Compta', title: 'Export', requester: 'MARTIN Camille', assignee: null, at: Date.now() } }));
    const people = [{ name: 'MARTIN Camille', role: 'requester' as const }, { name: 'PETIT Sam', role: 'owner' as const }];
    let r = runPass({ ...P, hdLookup: () => ({ domain: 'Compta', title: 'Export', requester: 'MARTIN Camille', assignee: null, people }) });
    expect(r.hdLookups).toBe(1); expect(read(out).people).toEqual(people);
    r = runPass({ ...P, hdLookup: () => { throw new Error('relu'); } });
    expect(r).toMatchObject({ skipped: 1, hdLookups: 0 }); expect(read(out).people).toEqual(people);
  });

  test('responsable : à qui le ticket est confié, relu pour une entrée de cache qui ne le connaît pas ; jamais pour un automate', () => {
    const { proj, out } = setup();
    writeFileSync(join(proj, ID + '.jsonl'), user('HD-555555') + '\n');
    const P = { projectsDir: join(root, 'projects'), outDir: out, cfg };
    // Cache d'avant cet axe : le demandeur y est, pas le responsable.
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, '_hd-domains.json'), JSON.stringify({ 555555: { domain: 'Compta', title: 'Export', requester: 'MARTIN Camille', at: Date.now() } }));
    let r = runPass({ ...P, hdLookup: () => ({ domain: 'Compta', title: 'Export', requester: 'MARTIN Camille', assignee: ' DURAND  Alex ' }) });
    expect(r.hdLookups).toBe(1);
    expect(read(out).tags.filter((t: { axis: string }) => t.axis === 'responsable')).toEqual([{ axis: 'responsable', v: 'DURAND Alex', src: 'hd' }]);
    expect(vals(read(out).tags, 'demandeur')).toEqual(['MARTIN Camille']);
    r = runPass({ ...P, hdLookup: () => { throw new Error('relu'); } });
    expect(r).toMatchObject({ skipped: 1, hdLookups: 0 }); expect(vals(read(out).tags, 'responsable')).toEqual(['DURAND Alex']);
    expect(read(out).people).toBeUndefined();
    expect(hdPeople([{ name: '  MARTIN   Camille ', role: 'requester' }, { name: 'martin camille', role: 'owner' }, { name: 'PETIT Sam', role: 'inconnu' }, { name: '' }, null, 'x']))
      .toEqual(ticketPeople([{ name: 'MARTIN Camille', role: 'requester' }, { name: 'PETIT Sam' }]));
    expect(hdPeople(undefined)).toBeNull(); expect(ticketPeople([])).toBeNull();
    const acc = feed([user('Regarde HD-555555')]);
    expect(vals(decide(acc, null, cfg, null, null, 'DURAND Alex'), 'responsable')).toEqual(['DURAND Alex']);
    expect(vals(decide(acc, null, cfg, null, 'MARTIN Camille'), 'responsable')).toEqual([]);                      // ticket confié à personne
    expect(vals(decide(feed([user('Bonjour')]), null, cfg, null, null, 'DURAND Alex'), 'responsable')).toEqual([]);   // aucun ticket cité
    expect(vals(decide({ ...acc, entrypoint: 'sdk-cli' }, null, cfg, null, null, 'DURAND Alex'), 'responsable')).toEqual([]);
  });

  test('budget de recherches HD épuisé ⇒ en attente, complété à la passe suivante ; rétention : purge', () => {
    const { proj, out } = setup();
    writeFileSync(join(proj, ID + '.jsonl'), user('HD-555555') + '\n');
    const tight = { ...cfg, maxHdLookupsPerPass: 0 };
    let r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg: tight, hdLookup: () => ({ domain: 'Compta', title: null }) });
    expect(r.pending).toBe(1); expect(read(out).hdPending).toBe(true); expect(vals(read(out).tags, 'domaine')).toEqual([]);
    r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup: () => ({ domain: 'Compta', title: null }) });
    expect(read(out).hdPending).toBe(false); expect(vals(read(out).tags, 'domaine')).toEqual(['Compta']);
    const OLD = '99999999-2222-3333-4444-555555555555';
    writeFileSync(join(out, OLD + '.json'), '{}');
    r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup: () => ({ domain: 'Compta', title: null }) });
    expect(r.purged).toBe(1); expect(existsSync(join(out, OLD + '.json'))).toBe(false); expect(existsSync(join(out, '_hd-domains.json'))).toBe(true);
  });

  test('budget d\'octets : la lecture reprend où elle s\'est arrêtée ; changer les règles recalcule sans relire', () => {
    const { proj, out } = setup();
    const lines = [user('x'), ...Array.from({ length: 50 }, (_, i) => tool('Edit', { file_path: W + `Application\\Twilio\\F${i}.cs` }))];
    writeFileSync(join(proj, ID + '.jsonl'), lines.join('\n') + '\n');
    const small = { ...cfg, maxBytesPerPass: 2000 };
    let r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg: small, hdLookup: () => null });
    expect(r.budgetHit).toBe(true); expect(read(out).transcriptLen).toBe(-1);
    for (let i = 0; i < 20 && read(out).transcriptLen === -1; i++) runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg: small, hdLookup: () => null });
    expect(Object.keys(read(out).acc.files)).toHaveLength(50);
    r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg: { ...cfg, rulesVersion: cfg.rulesVersion + 1 }, hdLookup: () => null });
    expect(r).toMatchObject({ updated: 1, bytes: 0 });
  });
});

describe('petit modèle', () => {
  let root = '';
  afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); });
  const ID = '11111111-2222-3333-4444-555555555555', AUTO = '22222222-2222-3333-4444-555555555555', NEW = '33333333-2222-3333-4444-555555555555';
  const title = (t: string) => JSON.stringify({ type: 'ai-title', aiTitle: t });

  test('titre, 1er message et messages tapés relevés ; les résultats d\'outils ne comptent pas', () => {
    const acc = feed([user('Ajoute un bouton HD-555555'), title('Bouton rappel'), JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } }), user('et le test'), title('Bouton de rappel')]);
    expect(acc.title).toBe('Bouton de rappel'); expect(acc.firstText).toBe('Ajoute un bouton HD-555555'); expect(acc.users).toBe(2);
  });
  test('un message pris en cours de tour (pièce « queued_command ») est compté, pas une fin de tâche de fond', () => {
    const taken = (kind: string, more: Record<string, unknown> = {}) => JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'et aussi ça', origin: { kind } }, ...more });
    const acc = feed([taken('human'), user('Ajoute un bouton'), taken('human'), taken('task-notification'), taken('human', { isSidechain: true })]);
    expect(acc.firstText).toBe('Ajoute un bouton'); expect(acc.users).toBe(2);
  });
  test('titre posé à la main (/rename, --name) : un ai-title réécrit après lui ne le remplace pas', () => {
    const custom = (t: string) => JSON.stringify({ type: 'custom-title', customTitle: t });
    expect(feed([user('x'), title('Titre généré'), custom('Mon sujet'), title('Titre généré')]).title).toBe('Mon sujet');
    expect(feed([user('x'), custom('Mon sujet'), title('Autre'), custom('Renommé')]).title).toBe('Renommé');
  });
  test('réponse filtrée : identifiants kebab-case, domaine de la liste, session absente ignorée', () => {
    const raw = 'Voici : {"a": {"fonction": ["power-dial", "Power Dial", "hd-555555-x", "bdc-relance", "x"], "domaine": "Téléphonie"}, "b": {"fonction": "tags-sessions", "domaine": "Inventé"}}';
    const got = parseLlm(raw, ['a', 'b', 'c'], cfg, 5, new Map([['a', 'T']]));
    expect(got.get('a')).toEqual({ at: 5, title: 'T', fonction: ['power-dial', 'hd-555555-x'], domaine: 'Téléphonie', v: LLM_VERSION });
    expect(got.get('b')).toEqual({ at: 5, title: null, fonction: ['tags-sessions'], domaine: null, v: LLM_VERSION });
    expect(got.has('c')).toBe(false);
    expect(parseLlm('pas de json', ['a'], cfg, 5, new Map()).size).toBe(0);
    expect(isFeatureSlug('a-b-c-d-e')).toBe(true); expect(isFeatureSlug('a-b-c-d-e-f')).toBe(false);
  });
  test('décision : la fonction de l\'IA d\'abord, le domaine de l\'IA seulement sans autre domaine', () => {
    const acc = feed([user('x'), tool('Edit', { file_path: W + 'Application/Twilio/A.cs' })]);
    const llm = { at: 1, title: null, fonction: ['power-dial', 'pdial-rdv'], domaine: 'Compta' };
    const t = decide(acc, null, cfg, llm);
    expect(t.filter((x) => x.axis === 'fonction')).toEqual([{ axis: 'fonction', v: 'power-dial', src: 'ia' }, { axis: 'fonction', v: 'pdial-rdv', src: 'ia' }]);
    expect(vals(t, 'domaine')).toEqual(['Téléphonie']);
    const bare = feed([user('x')]);
    expect(decide(bare, null, cfg, llm).filter((x) => x.axis === 'domaine')).toEqual([{ axis: 'domaine', v: 'Compta', src: 'ia' }]);
    expect(topDirs(acc)).toEqual(['acme_app/backend/application/twilio']);
  });
  test('passe : par lots, une seule fois par titre, jamais pour un automate ni une session sans tête encore active', () => {
    root = mkdtempSync(join(tmpdir(), 'sd-tagger-'));
    const proj = join(root, 'projects', 'C--x'); mkdirSync(proj, { recursive: true }); const out = join(root, 'tags');
    writeFileSync(join(proj, ID + '.jsonl'), [user('Bouton de rappel HD-555555'), title('Bouton rappel')].join('\n') + '\n');
    writeFileSync(join(proj, AUTO + '.jsonl'), user('<command-name>/datadog-error-status</command-name><command-args>Session SANS personne devant, lancée par scripts/DatadogStatus/datadog_status.py.</command-args>', { entrypoint: 'sdk-cli' }) + '\n');
    writeFileSync(join(proj, NEW + '.jsonl'), user('Session de RELECTURE automatique, lancée par `scripts/Robots/robot_review.py` HD-333333', { entrypoint: 'sdk-cli' }) + '\n');
    const prompts: string[] = [];
    const llm = (p: string) => { prompts.push(p); return JSON.stringify({ s1: { fonction: ['bouton-rappel'], domaine: null } }); };
    const hdLookup = () => ({ domain: 'RDV & agendas', title: 'Prochaine action et RDV' });
    let r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup, llm });
    expect(r).toMatchObject({ llmCalls: 1, llmTagged: 1, llmWaiting: 1 });          // la relecture vient d'écrire : on attend
    expect(prompts[0]).toContain('HD-555555 — Prochaine action et RDV');
    const tf = JSON.parse(readFileSync(join(out, ID + '.json'), 'utf8'));
    expect(tf.tags.filter((t: any) => t.axis === 'fonction')).toEqual([{ axis: 'fonction', v: 'bouton-rappel', src: 'ia' }]);
    r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup, llm });
    expect(r.llmCalls).toBe(0);                                                           // même titre : pas de nouvelle question
    appendFileSync(join(proj, ID + '.jsonl'), title('Bouton de rappel planifié') + '\n');
    r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup, llm, now: Date.now() + 3600000 });
    expect(r).toMatchObject({ llmCalls: 1, llmWaiting: 2 });                              // titre changé + relecture finie
    expect(prompts[1]).not.toContain('datadog');
    // Échec du modèle : rien de noté, redemandé à la passe suivante.
    appendFileSync(join(proj, ID + '.jsonl'), title('Encore un titre') + '\n');
    r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup, llm: () => undefined });
    expect(r.llmFailed).toBe(1);
    expect(JSON.parse(readFileSync(join(out, ID + '.json'), 'utf8')).llm.title).toBe('Bouton de rappel planifié');
  });
  test('session du lanceur : « auto-… » écarté (l’origine le dit déjà) ; une réponse d’une version antérieure est redemandée', () => {
    const dev = feed([user('Session de DÉVELOPPEMENT automatique, lancée par `scripts/Robots/robot_dev.py`. HD-333333', { entrypoint: 'sdk-cli' })]);
    const llm = { at: 1, title: null, fonction: ['auto-diag-correctif', 'bdc-relance'], domaine: null, v: 2 };
    expect(decide(dev, null, cfg, llm).filter((t) => t.axis === 'fonction')).toEqual([{ axis: 'fonction', v: 'bdc-relance', src: 'ia' }]);
    const inter = feed([user('Travaille sur le lanceur')]);
    expect(vals(decide(inter, null, cfg, llm), 'fonction')).toEqual(['auto-diag-correctif', 'bdc-relance']);
    root = mkdtempSync(join(tmpdir(), 'sd-tagger-'));
    const proj = join(root, 'projects', 'C--x'); mkdirSync(proj, { recursive: true }); const out = join(root, 'tags');
    writeFileSync(join(proj, ID + '.jsonl'), [user('Bouton de rappel'), title('Bouton rappel')].join('\n') + '\n');
    const ask = (p: string) => { void p; return JSON.stringify({ s1: { fonction: ['bouton-rappel'] } }); };
    runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup: () => null, llm: ask });
    const f = join(out, ID + '.json'); const tf = JSON.parse(readFileSync(f, 'utf8'));
    tf.llm.v = 1; writeFileSync(f, JSON.stringify(tf));                       // réponse v1 : à redemander
    expect(runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup: () => null, llm: ask }).llmCalls).toBe(1);
    expect(runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup: () => null, llm: ask }).llmCalls).toBe(0);
  });
  test('v3 : bouche-trous refusés ; la demande sans titre en cache est relue et retient la question ; vocabulaire sans singletons', () => {
    for (const v of ['demande-sans-titre', 'demande-non-renseignee', 'inconnu', 'divers']) expect(isFeatureSlug(v)).toBe(false);
    root = mkdtempSync(join(tmpdir(), 'sd-tagger-'));
    const proj = join(root, 'projects', 'C--x'); mkdirSync(proj, { recursive: true }); const out = join(root, 'tags');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(proj, ID + '.jsonl'), [user('Session de DÉVELOPPEMENT automatique, lancée par `scripts/Robots/robot_dev.py`. HD-333333', { entrypoint: 'sdk-cli' }), title('Correctif')].join('\n') + '\n');
    writeFileSync(join(out, '_hd-domains.json'), JSON.stringify({ '333333': { domain: 'Partenaires', at: Date.now() } }));   // entrée de l’ancien format : sans titre
    const prompts: string[] = [];
    const llm = (p: string) => { prompts.push(p); return JSON.stringify({ s1: { fonction: ['lien-suivi-partenaire'] } }); };
    const tight = { ...cfg, maxHdLookupsPerPass: 0 };
    let r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg: tight, hdLookup: () => ({ domain: 'Partenaires', title: 'Lien grisé' }), llm });
    expect(r.llmWaiting).toBe(0);                                         // titre inconnu, budget épuisé : on attend
    r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg, hdLookup: () => ({ domain: 'Partenaires', title: 'Lien grisé' }), llm });
    expect(r).toMatchObject({ skipped: 1, hdLookups: 1, llmCalls: 1, llmTagged: 1 });
    expect(prompts[0]).toContain('HD-333333 — Lien grisé');
    expect(prompts[0]).toContain('Fonctionnalités déjà connues (les plus fréquentes d\'abord) : []');   // l'unique valeur n'est pas du vocabulaire
  });
  test('quota : le plus haut des comptes mesurés, null si inconnu', () => {
    root = mkdtempSync(join(tmpdir(), 'sd-quota-'));
    const p = join(root, 'u.json');
    writeFileSync(p, JSON.stringify({ a: { weeklyPct: 64 }, b: { weeklyPct: null }, c: { weeklyPct: 91.5 } }));
    expect(weeklyQuotaPct(p)).toBe(91.5);
    writeFileSync(p, JSON.stringify({ a: { weeklyPct: null } })); expect(weeklyQuotaPct(p)).toBeNull();
    expect(weeklyQuotaPct(join(root, 'absent.json'))).toBeNull();
    // Limite propre à un modèle : comptée seulement pour ce modèle ; limitsJson illisible ignoré.
    const limitsJson = JSON.stringify([{ kind: 'weekly_all', percent: 64, scope: null }, { kind: 'weekly_scoped', percent: 93, scope: { model: { display_name: 'Fable' } } }]);
    writeFileSync(p, JSON.stringify({ a: { weeklyPct: 64, limitsJson }, b: { weeklyPct: null, limitsJson: 'None' } }));
    expect(weeklyQuotaPct(p)).toBe(64);
    expect(weeklyQuotaPct(p, 'claude-haiku-5-5')).toBe(64);
    expect(weeklyQuotaPct(p, 'claude-fable-5-2')).toBe(93);
  });
});

describe('ticket pris par un outil (modules.tickets.fromTools)', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/tagger-config.json', import.meta.url), 'utf8'));
  const withTools = taggerConfigFrom({ ...raw, modules: { tickets: { pattern: 'HD-\\d{6}', fromTools: [{ tool: 'mcp__tk__creer', field: 'reference' }, { tool: 'mcp__tk__prendre', field: 'id' }] } } });
  afterEach(() => useConfig(cfg));
  const call = (name: string, id: string, extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: { titre: 'x' } }] }, ...extra });
  const result = (id: string, body: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: JSON.stringify(body) }], ...extra }] } });

  test('le ticket créé par la session devient un tag hd, après ceux de son 1er message', () => {
    useConfig(withTools);
    const acc = feed([
      user('Regarde HD-555555'),
      call('mcp__tk__creer', 'toolu_a'), result('toolu_a', { ok: true, dryRun: true, wouldCreate: { title: 'x' }, duplicates: ['HD-444444'] }),
      call('mcp__tk__creer', 'toolu_b'), result('toolu_b', { ok: true, dryRun: false, id: 777777, reference: 'HD-777777' }),
      call('mcp__tk__prendre', 'toolu_c'), result('toolu_c', { id: 888888 }),
    ]);
    expect(acc.hdTools).toEqual(['HD-777777', 'HD-888888']);          // la simulation n'a rien créé ; un identifiant seul est complété
    expect(acc.hdWait).toBeUndefined();
    expect(decide(acc, null, withTools).filter((t) => t.axis === 'hd')).toEqual([
      { axis: 'hd', v: 'HD-555555', src: 'prompt' }, { axis: 'hd', v: 'HD-777777', src: 'outil' }, { axis: 'hd', v: 'HD-888888', src: 'outil' }]);
  });
  test('ni erreur, ni sous-agent, ni outil non déclaré, ni valeur qui n’est pas une référence', () => {
    useConfig(withTools);
    const acc = feed([
      user('x'),
      call('mcp__tk__creer', 'toolu_a'), result('toolu_a', { reference: 'HD-777777' }, { is_error: true }),
      call('mcp__tk__creer', 'toolu_b', { isSidechain: true }), result('toolu_b', { reference: 'HD-777777' }),
      call('mcp__tk__noter', 'toolu_c'), result('toolu_c', { reference: 'HD-777777' }),
      call('mcp__tk__creer', 'toolu_d'), result('toolu_d', { reference: 'ABC-12' }),
      call('mcp__tk__creer', 'toolu_e'), JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_e', content: 'pas du JSON' }] } }),
    ]);
    expect(acc.hdTools).toBeUndefined();
    expect(vals(decide(acc, null, withTools), 'hd')).toEqual([]);
  });
  test('sans fromTools : rien n’est relevé', () => {
    const acc = feed([user('x'), call('mcp__tk__creer', 'toolu_a'), result('toolu_a', { reference: 'HD-777777' })]);
    expect(acc.hdTools).toBeUndefined(); expect(acc.hdWait).toBeUndefined();
  });
  test('passe : le ticket créé donne le domaine ; déclarer l’outil après coup relit le transcript', () => {
    const root = mkdtempSync(join(tmpdir(), 'sd-tagger-'));
    try {
      const proj = join(root, 'projects', 'C--x'); mkdirSync(proj, { recursive: true });
      const ID = '11111111-2222-3333-4444-555555555555', out = join(root, 'tags');
      writeFileSync(join(proj, ID + '.jsonl'), [user('Erreurs du formulaire de RDV'), call('mcp__tk__creer', 'toolu_b'), result('toolu_b', { reference: 'HD-777777' })].join('\n') + '\n');
      const look: string[] = [];
      const P = { projectsDir: join(root, 'projects'), outDir: out, hdLookup: (id: string) => { look.push(id); return { domain: 'RDV & agendas', title: 'Formulaire de RDV' }; } };
      runPass({ ...P, cfg });
      const read = () => JSON.parse(readFileSync(join(out, ID + '.json'), 'utf8'));
      expect(vals(read().tags, 'hd')).toEqual([]);
      runPass({ ...P, cfg: withTools });
      expect(vals(read().tags, 'hd')).toEqual(['HD-777777']);
      expect(vals(read().tags, 'domaine')).toEqual(['RDV & agendas']);
      expect(look).toEqual(['777777']);
      expect(runPass({ ...P, cfg: withTools })).toMatchObject({ updated: 0, skipped: 1 });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('configuration (section tagger du fichier du poste)', () => {
  test('sans section : aucune règle, seuls les worktrees de Claude Code, aucune référence de ticket', () => {
    const c = taggerConfigFrom({});
    expect(c.outils).toEqual([]); expect(c.ticketPattern).toBe('');
    expect(relPath('D:/x/.claude/worktrees/wt1/src/a.ts', c)).toBe('src/a.ts');
    expect(relPath('D:/x/autre/src/a.ts', c)).toBeNull();
    expect(worktreeOf('D:/x/.claude/worktrees/wt1/src/a.ts', c)).toBe('wt1');
  });
  test('relevé du quota tiré du module lanceur, %VAR% compris ; son ancien script de tickets n’est plus lu', () => {
    const c = taggerConfigFrom({ modules: { launcher: { root: '%LOCALAPPDATA%\orch', ticketApi: '%LOCALAPPDATA%\orch\t.py' } } }, { LOCALAPPDATA: 'D:\lad' });
    expect(c.tickets).toBeNull();
    expect(c.usageFile).toBe(join('D:\lad\orch', 'claude-usage.json'));
  });
  test('expression invalide : erreur qui nomme la clé', () => {
    expect(() => taggerConfigFrom({ tagger: { roots: [{ re: '(' }] } })).toThrow(/tagger\.roots/);
    expect(() => taggerConfigFrom({ tagger: { tools: [{ v: 'x', re: ['['] }] } })).toThrow(/tagger\.tools/);
  });
  test('empreinte : change avec les règles ou le motif des tickets, stable sinon', () => {
    const raw = JSON.parse(readFileSync(new URL('./fixtures/tagger-config.json', import.meta.url), 'utf8'));
    expect(taggerConfigFrom(raw).rulesVersion).toBe(cfg.rulesVersion);
    expect(taggerConfigFrom({ ...raw, tagger: { ...raw.tagger, genericWords: ['x'] } }).rulesVersion).not.toBe(cfg.rulesVersion);
    expect(taggerConfigFrom({ ...raw, modules: { tickets: { pattern: 'ABC-\d{4}' } } }).rulesVersion).not.toBe(cfg.rulesVersion);
  });
});
describe('thèmes (tagger.themes) : le grand sujet d’une session, un seul, dans une liste fermée', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/tagger-config.json', import.meta.url), 'utf8'));
  const withThemes = (themes: unknown) => taggerConfigFrom({ ...raw, tagger: { ...raw.tagger, themes } });
  const themed = withThemes(['Téléphonie', { v: 'Offre premium', desc: 'ce qui est vendu aux clients premium', re: ['\\bpremium\\b'] }, 'Sessions Desk', 'téléphonie', '', 3]);
  const ID = '11111111-2222-3333-4444-555555555555';
  const title = (t: string) => JSON.stringify({ type: 'ai-title', aiTitle: t });
  const theme = (tags: { axis: string }[]) => tags.filter((t) => t.axis === 'theme');
  let root = '';
  afterEach(() => { useConfig(cfg); if (root) rmSync(root, { recursive: true, force: true }); });

  test('liste : noms ou { v, desc, re }, sans doublon ni vide ; empreinte seulement s’il y a des thèmes', () => {
    expect(themed.themes.map((t) => t.v)).toEqual(['Téléphonie', 'Offre premium', 'Sessions Desk']);
    expect(themed.themes[1]).toEqual({ v: 'Offre premium', desc: 'ce qui est vendu aux clients premium', re: ['\\bpremium\\b'] });
    expect(cfg.themes).toEqual([]); expect(cfg.themesKey).toBe(''); expect(themed.themesKey).toMatch(/^[0-9a-f]{12}$/);
    expect(withThemes(['Téléphonie']).themesKey).not.toBe(themed.themesKey);
    expect(themed.rulesVersion).not.toBe(cfg.rulesVersion);
    expect(() => withThemes([{ v: 'X', re: ['('] }])).toThrow(/tagger\.themes/);
  });
  test('décision : l’expression du thème, puis le petit modèle, puis un domaine ou un outil du même nom', () => {
    const bare = feed([user('Corrige le libellé')]);
    expect(theme(decide(bare, null, themed))).toEqual([]);
    expect(theme(decide(bare, null, cfg, { at: 1, title: null, fonction: [], domaine: null, theme: 'Téléphonie' }))).toEqual([]);   // poste sans thèmes
    // L'expression, sans casse, dans le 1er message, le titre de la session ou celui du ticket : elle passe devant le modèle.
    const llm = { at: 1, title: null, fonction: [], domaine: null, theme: 'sessions desk' };
    expect(decide(feed([user('Relance des clients Premium')]), null, themed, llm)[1]).toEqual({ axis: 'theme', v: 'Offre premium', src: 'regle' });
    expect(theme(decide(feed([user('x'), title('Tarifs premium')]), null, themed))).toEqual([{ axis: 'theme', v: 'Offre premium', src: 'regle' }]);
    expect(theme(decide(bare, null, themed, null, null, null, 'Export Premium en erreur'))).toEqual([{ axis: 'theme', v: 'Offre premium', src: 'regle' }]);
    // Le modèle : le nom de la liste, à la casse près ; un nom hors liste ne donne rien.
    expect(theme(decide(bare, null, themed, llm))).toEqual([{ axis: 'theme', v: 'Sessions Desk', src: 'ia' }]);
    expect(theme(decide(bare, null, themed, { ...llm, theme: 'Inventé' }))).toEqual([]);
    // Sans l'un ni l'autre : le domaine, puis l'outil, qui portent le nom d'un thème.
    expect(theme(decide(feed([user('x'), tool('Edit', { file_path: W + 'Application/Twilio/A.cs' })]), null, themed))).toEqual([{ axis: 'theme', v: 'Téléphonie', src: 'fichiers' }]);
    expect(theme(decide(bare, 'Téléphonie', themed))).toEqual([{ axis: 'theme', v: 'Téléphonie', src: 'hd' }]);
    expect(theme(decide(feed([user('x'), tool('Edit', { file_path: 'D:\\work\\acme\\sessions-desk-tags\\server\\src\\state.ts' })]), null, themed))).toEqual([{ axis: 'theme', v: 'Sessions Desk', src: 'fichiers' }]);
    // Un automate cite des exemples dans son prompt : ni expression ni modèle, seulement ce qu'il a touché.
    const auto = feed([user('Session SANS personne devant, lancée par `scripts/DatadogStatus/datadog_status.py`. Exemple : offre premium', { entrypoint: 'sdk-cli' })]);
    expect(theme(decide(auto, null, themed, llm))).toEqual([]);
  });
  test('petit modèle : le thème n’est demandé que si le poste a une liste ; réponse ramenée au nom de la liste', () => {
    const items = [{ id: 's1', origine: 'interactive', titre: 'T', demande: null, message: 'm', dossiers: [], worktree: null }];
    expect(llmPrompt(items, [], cfg)).not.toContain('"theme"');
    const p = llmPrompt(items, [], themed);
    expect(p).toContain('"theme"'); expect(p).toContain('Offre premium (ce qui est vendu aux clients premium)'); expect(p).toContain('"fonction"');
    const got = parseLlm('{"a": {"fonction": ["power-dial"], "domaine": null, "theme": "offre premium (ce qui est vendu aux clients premium)"}, "b": {"fonction": [], "domaine": null, "theme": "Autre chose"}}', ['a', 'b'], themed, 5, new Map());
    expect(got.get('a')).toMatchObject({ theme: 'Offre premium', themesKey: themed.themesKey }); expect(got.get('b')).toMatchObject({ theme: null, themesKey: themed.themesKey });
    const only = themePrompt([{ ...items[0]!, tags: ['outil:webapp'] }], themed);
    expect(only).toContain('"theme"'); expect(only).not.toContain('"fonction"'); expect(only).toContain('outil:webapp');
    expect([...parseThemes('ok {"s1": {"theme": "TÉLÉPHONIE"}, "s2": {"theme": null}, "s3": 4}', ['s1', 's2', 's3', 's4'], themed)]).toEqual([['s1', 'Téléphonie'], ['s2', null]]);
  });
  test('passe : poser ou changer la liste redemande le thème seul à toutes les sessions déjà classées', () => {
    root = mkdtempSync(join(tmpdir(), 'sd-tagger-'));
    const proj = join(root, 'projects', 'C--x'); mkdirSync(proj, { recursive: true }); const out = join(root, 'tags');
    writeFileSync(join(proj, ID + '.jsonl'), [user('Bouton de rappel'), title('Bouton rappel')].join('\n') + '\n');
    const read = () => JSON.parse(readFileSync(join(out, ID + '.json'), 'utf8'));
    const prompts: string[] = []; let answer: unknown = { s1: { fonction: ['bouton-rappel'], domaine: null } };
    const llm = (p: string) => { prompts.push(p); return JSON.stringify(answer); };
    const pass = (c: TaggerConfig) => runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg: c, hdLookup: () => undefined, llm });
    // Poste sans thèmes : la question d'avant, aucun thème.
    expect(pass(cfg)).toMatchObject({ llmCalls: 1, llmTagged: 1 });
    expect(theme(read().tags)).toEqual([]); expect(JSON.parse(readFileSync(join(out, '_vocab.json'), 'utf8')).themes).toEqual([]);
    // La liste est posée : le thème seul est demandé, la fonctionnalité déjà trouvée reste.
    answer = { s1: { theme: 'Téléphonie' } };
    expect(pass(themed)).toMatchObject({ llmCalls: 1, llmTagged: 1, llmWaiting: 1 });
    expect(prompts[1]).not.toContain('"fonction"');
    expect(read().tags.slice(0, 2)).toEqual([{ axis: 'origine', v: 'interactive', src: 'entrypoint' }, { axis: 'theme', v: 'Téléphonie', src: 'ia' }]);
    expect(read().tags.filter((t: any) => t.axis === 'fonction')).toEqual([{ axis: 'fonction', v: 'bouton-rappel', src: 'ia' }]);
    expect(JSON.parse(readFileSync(join(out, '_vocab.json'), 'utf8')).themes).toEqual(['Téléphonie', 'Offre premium', 'Sessions Desk']);
    expect(pass(themed).llmCalls).toBe(0);                                              // même liste : pas de nouvelle question
    // La liste change : redemandé ; sans réponse pour elle, « aucun thème » est noté et on n'y revient pas.
    const other = withThemes(['Sessions Desk', 'Compta']); answer = {};
    expect(pass(other)).toMatchObject({ llmCalls: 1, llmFailed: 1 });
    expect(theme(read().tags)).toEqual([]); expect(read().llm).toMatchObject({ theme: null, themesKey: other.themesKey, fonction: ['bouton-rappel'] });
    expect(pass(other).llmCalls).toBe(0);
    // Modèle en échec : rien de noté, redemandé à la passe suivante.
    const r = runPass({ projectsDir: join(root, 'projects'), outDir: out, cfg: themed, hdLookup: () => undefined, llm: () => undefined });
    expect(r).toMatchObject({ llmCalls: 1, llmFailed: 1 }); expect(read().llm.themesKey).toBe(other.themesKey);
    // Une session neuve reçoit thème et fonctionnalité dans la même question.
    appendFileSync(join(proj, ID + '.jsonl'), title('Bouton de rappel planifié') + '\n');
    answer = { s1: { fonction: ['bouton-rappel'], domaine: null, theme: 'Sessions Desk' } };
    expect(pass(themed)).toMatchObject({ llmCalls: 1, llmTagged: 1 });
    expect(prompts[prompts.length - 1]).toContain('"fonction"'); expect(theme(read().tags)).toEqual([{ axis: 'theme', v: 'Sessions Desk', src: 'ia' }]);
  });
});
