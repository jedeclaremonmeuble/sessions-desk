// Garde-fous de sécurité du serveur Node, testés sans serveur : Host admis par le relais, corps plafonné, options de
// lancement de claude, dossier dont le chemin contient « ; ». Ce qui se compare au .ps1 est dans test/parity.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, describe, expect, test } from 'vitest';
import { accountLoginScript, Actions, SEMICOLON_REFUSED } from '../src/actions.ts';
import { parseArgs } from '../src/config.ts';
import { ACTIONS, CONFIG_ROUTES, DATADOG_ROUTES, ENVIRONMENT_ROUTES, HEADLESS_ROUTES, MAX_BODY, peerRelayed, PROMPT_ROUTES, PROMPTS_DRAFT, PUSH_ROUTES, readBody, relayHostOk, REMOTE_NEVER, REMOTE_OK, TASK_CLASS, vendorFile } from '../src/http.ts';
import { PEER_DEEP, peerRoute } from '../src/peers.ts';
import { byHandOf, NEW_SESSION_ROUTES, rebootGate } from '../src/reboot-planned.ts';
import { claudeArgsOk, loadSettings, parseClaudeArgs } from '../src/modules.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-securite-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('relais : Host d\'origine', () => {
  const origin = 'https://poste.example.ts.net';
  test('le nom du poste sur le tailnet, sans la casse ni le port', () => {
    for (const h of ['poste.example.ts.net', 'POSTE.Example.TS.net', 'poste.example.ts.net:443', 'poste.example.ts.net:8766']) expect(relayHostOk(h, 1, origin), h).toBe(true);
    expect(relayHostOk('poste.example.ts.net', 1, 'HTTPS://Poste.Example.ts.net')).toBe(true);
  });
  test('tout autre nom : refusé (DNS rebinding), comme un Host absent ou répété', () => {
    for (const h of ['evil.example', 'poste.example.ts.net.evil.example', 'evil.poste.example.ts.net', 'localhost', 'localhost:8766', '127.0.0.1:8766', '[::1]:8766',
      'poste.example.ts.net.', 'poste.example.ts.net:abc', 'poste.example.ts.net:443:443x', ' ', '']) expect(relayHostOk(h, 1, origin), h).toBe(false);
    expect(relayHostOk(null, 0, origin)).toBe(false);
    expect(relayHostOk('poste.example.ts.net', 2, origin)).toBe(false);
  });
  test('identité Tailscale inconnue au démarrage : tout est refusé', () => {
    for (const h of ['poste.example.ts.net', 'localhost', '']) expect(relayHostOk(h, 1, null), h).toBe(false);
  });
});

describe('module teams sur plusieurs postes', () => {
  test('ce que ses sessions ont écrit se lit à distance (propriétaire) ; les lectures Teams ne sont ni une action ni une lecture ordinaire', () => {
    expect(REMOTE_OK.has('/api/teams-share')).toBe(true);
    expect(ACTIONS.has('/api/teams-share')).toBe(false);
    expect(REMOTE_OK.has('/api/teams-graph')).toBe(false);
    expect(ACTIONS.has('/api/teams-graph')).toBe(false);   // POST traité hors de la file, avec ses propres contrôles d'origine (http.ts)
    // Fil dédié créé pour une session d'un autre poste : même traitement, il attend Microsoft lui aussi.
    expect(REMOTE_OK.has('/api/teams-room')).toBe(false);
    expect(ACTIONS.has('/api/teams-room')).toBe(false);
    // Pièces d'un message lues pour une session d'un autre poste : pareil.
    expect(REMOTE_OK.has('/api/teams-attachment')).toBe(false);
    expect(ACTIONS.has('/api/teams-attachment')).toBe(false);
    // Pièces d'un message montrées sur sa carte : la liste se lit à distance (et se relaie) ; les faire lire au veilleur
    // attend Microsoft, hors de la file, avec les contrôles d'origine des lectures Teams.
    expect(REMOTE_OK.has('/api/teams-pieces')).toBe(true);
    expect(ACTIONS.has('/api/teams-pieces')).toBe(false);
    expect(REMOTE_OK.has('/api/teams-pieces-read')).toBe(false);
    expect(ACTIONS.has('/api/teams-pieces-read')).toBe(false);
  });
});

describe('points d’une session (points.ts)', () => {
  test('cocher, abandonner, marquer vu ou déclarer un point : une action, donc une écriture réservée au propriétaire', () => {
    expect(ACTIONS.has('/api/point')).toBe(true);
    expect(ACTIONS.has('/api/copy-follow')).toBe(true); expect(REMOTE_OK.has('/api/copy-follow')).toBe(false);   // déplace ce qui tient à une session : une action
    expect(REMOTE_OK.has('/api/point')).toBe(false);
    // Remettre une session à plus tard : même règle.
    expect(ACTIONS.has('/api/owed-off')).toBe(true); expect(REMOTE_OK.has('/api/owed-off')).toBe(false); expect(REMOTE_NEVER.has('/api/owed-off')).toBe(false); expect(peerRelayed('POST', 'owed-off')).toBe(true);   // dit d'un poste à l'autre, par le propriétaire
    expect(ACTIONS.has('/api/snooze')).toBe(true);
    expect(ACTIONS.has('/api/reboot-planned')).toBe(true); expect(REMOTE_NEVER.has('/api/reboot-planned')).toBe(false);   // posé aussi depuis un autre poste
    expect(ACTIONS.has('/api/new-subject')).toBe(true); expect(REMOTE_OK.has('/api/new-subject')).toBe(false); expect(REMOTE_NEVER.has('/api/new-subject')).toBe(true);   // `sd detach` : une session en ouvre une autre, de ce poste seulement
    expect(ACTIONS.has('/api/detach')).toBe(true); expect(REMOTE_OK.has('/api/detach')).toBe(false);   // ouvre une session : une action
    // Note d'une fusion entre deux postes : de serveur à serveur, jamais relayée pour une page.
    expect(ACTIONS.has('/api/merge-note')).toBe(true); expect(REMOTE_OK.has('/api/merge-note')).toBe(false); expect(REMOTE_NEVER.has('/api/merge-note')).toBe(false); expect(peerRelayed('POST', 'merge-note')).toBe(false);
    expect(ACTIONS.has('/api/merge')).toBe(true); expect(REMOTE_OK.has('/api/merge')).toBe(false); expect(peerRelayed('POST', 'merge')).toBe(true);   // ferme une session : une action
    expect(REMOTE_OK.has('/api/detach-options')).toBe(true); expect(ACTIONS.has('/api/detach-options')).toBe(false);   // lecture : les fils d'une session
    expect(REMOTE_OK.has('/api/snooze')).toBe(false);
    expect(ACTIONS.has('/api/auto-launch/hold')).toBe(true); expect(REMOTE_OK.has('/api/auto-launch/hold')).toBe(false);
  });
});

describe('mandat de délégation (delegation.ts)', () => {
  test('poser ou retirer le mandat : une action (écriture), pas une lecture distante', () => {
    expect(ACTIONS.has('/api/delegation')).toBe(true);
    expect(REMOTE_OK.has('/api/delegation')).toBe(false);
  });
});

describe('module notion (notion-http.ts)', () => {
  test('la liste des tâches se lit à distance ; pointer « Vu » et confier une page sont des actions', () => {
    expect(REMOTE_OK.has('/api/notion-tasks')).toBe(true);
    expect(ACTIONS.has('/api/notion-tasks')).toBe(false);
    for (const p of ['/api/notion-seen', '/api/notion-link', '/api/notion-followup']) {
      expect(ACTIONS.has(p), p).toBe(true);
      expect(REMOTE_OK.has(p), p).toBe(false);
    }
  });
});

describe('connexion d’un outil (connections.ts)', () => {
  test('ouvrir un terminal sur la commande de connexion : une action, jamais à distance', () => {
    expect(ACTIONS.has('/api/connections/login')).toBe(true);
    expect(REMOTE_NEVER.has('/api/connections/login')).toBe(true);
    expect(REMOTE_OK.has('/api/connections/login')).toBe(false);
  });
});

describe('environnements de test (environments.ts)', () => {
  test('libérer lance une commande du poste qui démonte l’environnement : une action, jamais à distance ; relire : une action', () => {
    expect(ACTIONS.has('/api/environments/release')).toBe(true);
    expect(REMOTE_NEVER.has('/api/environments/release')).toBe(true);
    expect(ACTIONS.has('/api/environments/refresh')).toBe(true);
    for (const r of ENVIRONMENT_ROUTES) expect(REMOTE_OK.has(r), r).toBe(false);
  });
});

describe('fichier cité ouvert dans l’éditeur du poste (files.ts)', () => {
  test('lancer un programme du poste : une action, jamais à distance', () => {
    for (const p of ['/api/edit', '/api/reveal']) {
      expect(ACTIONS.has(p), p).toBe(true);
      expect(REMOTE_NEVER.has(p), p).toBe(true);
      expect(REMOTE_OK.has(p), p).toBe(false);
    }
  });
});

describe('changer de compte Claude (claude auth login)', () => {
  test('ouvrir le terminal de connexion : une action, jamais à distance', () => {
    expect(ACTIONS.has('/api/account/login')).toBe(true);
    expect(REMOTE_NEVER.has('/api/account/login')).toBe(true);
    expect(REMOTE_OK.has('/api/account/login')).toBe(false);
  });
  test('nommer le ticket d’une décision métier : une action (écriture), jamais une lecture', () => {
    expect(ACTIONS.has('/api/teams-validation-ticket')).toBe(true);
    expect(REMOTE_OK.has('/api/teams-validation-ticket')).toBe(false);
  });
  test('retenir une question posée dans l’outil de tickets : une action (écriture), jamais une lecture', () => {
    expect(ACTIONS.has('/api/teams-validation-hold')).toBe(true);
    expect(REMOTE_OK.has('/api/teams-validation-hold')).toBe(false);
  });
  test('poser ou retirer le mandat d’un ticket : une action (écriture), jamais une lecture', () => {
    expect(ACTIONS.has('/api/teams-mandate')).toBe(true);
    expect(REMOTE_OK.has('/api/teams-mandate')).toBe(false);
    // Le suivi des mandats se lit, il ne commande rien.
    expect(REMOTE_OK.has('/api/teams-mandates')).toBe(true);
    expect(ACTIONS.has('/api/teams-mandates')).toBe(false);
    // Retenir ou envoyer une réponse en file : pareil.
    expect(ACTIONS.has('/api/teams-reply-queue')).toBe(true);
    expect(REMOTE_OK.has('/api/teams-reply-queue')).toBe(false);
  });
  test('passages entre comptes sans question : lus et écrits depuis le poste seulement', () => {
    expect(ACTIONS.has('/api/account/moves/save')).toBe(true);
    expect(REMOTE_NEVER.has('/api/account/moves/save')).toBe(true);
    for (const p of ['/api/account/moves', '/api/account/moves/save']) expect(REMOTE_OK.has(p), p).toBe(false);
    expect(ACTIONS.has('/api/account/moves')).toBe(false);
  });
  test('la connexion menée depuis la page : des actions permises à distance (au propriétaire), son état lisible', () => {
    for (const p of ['/api/account/remote-login', '/api/account/remote-code', '/api/account/remote-cancel']) {
      expect(ACTIONS.has(p), p).toBe(true);
      expect(REMOTE_NEVER.has(p), p).toBe(false);
    }
    expect(ACTIONS.has('/api/account/remote-state')).toBe(false);
    // Session consultée : une écriture d'état, permise à distance au propriétaire comme le favori.
    expect(REMOTE_OK.has('/api/page-doc')).toBe(true); expect(ACTIONS.has('/api/page-doc')).toBe(false);   // lecture d'un document de la page
    for (const p of ['/api/fav', '/api/session-folder', '/api/recent', '/api/page-memory', '/api/page-doc/save']) { expect(ACTIONS.has(p), p).toBe(true); expect(REMOTE_NEVER.has(p), p).toBe(false); expect(REMOTE_OK.has(p), p).toBe(false); }
    // Consommation par compte : une lecture, comme la liste des sessions fermées.
    expect(REMOTE_OK.has('/api/consumption')).toBe(true);
    expect(ACTIONS.has('/api/consumption')).toBe(false);
    // Notes de version de Claude Code : une lecture.
    expect(REMOTE_OK.has('/api/claude-changelog')).toBe(true); expect(ACTIONS.has('/api/claude-changelog')).toBe(false); expect(REMOTE_NEVER.has('/api/claude-changelog')).toBe(false);
    expect(REMOTE_OK.has('/api/account/remote-state')).toBe(true);
  });
  test('remesurer le quota tout de suite : une action (lance la sonde), permise au propriétaire à distance', () => {
    expect(ACTIONS.has('/api/quota-refresh')).toBe(true);
    expect(REMOTE_NEVER.has('/api/quota-refresh')).toBe(false);
    expect(REMOTE_OK.has('/api/quota-refresh')).toBe(false);
  });
  test('la commande : l’adresse entre apostrophes, rien d’autre qu’une adresse', () => {
    expect(accountLoginScript('', true)).toBe('claude auth login');
    expect(accountLoginScript('alex@example.com', true)).toBe("claude auth login --email 'alex@example.com'");
    expect(accountLoginScript('alex.b+test@mail.example.com', false)).toBe("claude auth login --email 'alex.b+test@mail.example.com'; if ($? -and -not $LASTEXITCODE) { exit }");
    for (const bad of ["a'b@example.com", 'a@example.com; calc', 'a b@example.com', 'a@b', '--sso', 'a@example.com\n', '$(x)@example.com', 'a`b@example.com', 'a@exa"mple.com', 'x'.repeat(65) + '@example.com'])
      expect(accountLoginScript(bad, false), bad).toBeNull();
  });
  test('adresse refusée : aucun onglet ne part', async () => {
    const calls: unknown[] = [];
    const a = new Actions({ cfg: { home: 'C:\\Users\\alex', claudeArgs: '' }, sf: (n: string) => n, driver: { call: async (...x: unknown[]) => { calls.push(x); return 0; } } } as never); a.posix = false;
    expect(await a.accountLogin('a@example.com; calc')).toBe('adresse de compte invalide');
    expect(calls).toEqual([]);
    expect(await a.accountLogin('alex@example.com')).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe('éditeur embarqué (page/vendor/monaco)', () => {
  test('scripts et feuilles de style sous vs/, rien d’autre', () => {
    expect(vendorFile('/vendor/monaco/vs/loader.js')).toEqual(['vendor/monaco/vs/loader.js', 'text/javascript; charset=utf-8']);
    expect(vendorFile('/vendor/monaco/vs/editor/editor.main.css')).toEqual(['vendor/monaco/vs/editor/editor.main.css', 'text/css; charset=utf-8']);
    expect(vendorFile('/vendor/monaco/vs/assets/json.worker-BJDtq78O.js')?.[0]).toBe('vendor/monaco/vs/assets/json.worker-BJDtq78O.js');
    for (const p of ['/vendor/monaco/LICENSE', '/vendor/monaco/vs/', '/vendor/monaco/vs/../../app.js', '/vendor/monaco/vs/.git/x.js', '/vendor/monaco/vs/a\\b.js',
      '/vendor/monaco/vs//x.js', '/vendor/monaco/vs/x.json', '/vendor/other/vs/x.js', '/vendor/monaco/vs/x.js/', '/vendor/monaco/vs/%2e%2e/x.js']) expect(vendorFile(p), p).toBeNull();
  });
  test('éditeur de configuration : à distance pour le propriétaire (lecture par REMOTE_OK, écriture hors de REMOTE_NEVER)', () => {
    expect([...REMOTE_OK].some((p) => p.startsWith('/vendor'))).toBe(false);   // Monaco : admis à part (vendorFile)
    for (const p of ['/api/config', '/api/config/claude', '/config.schema.json']) expect(REMOTE_OK.has(p), p).toBe(true);
    expect(CONFIG_ROUTES.has('/api/config/claude/set')).toBe(true);
    for (const p of CONFIG_ROUTES) { expect(REMOTE_NEVER.has(p), p).toBe(false); expect(ACTIONS.has(p), p).toBe(false); }
    expect(CONFIG_ROUTES.has('/api/config/folders')).toBe(true);
    // Canaux Teams suivis : lus et choisis par le propriétaire, à distance aussi ; jamais une action de la file.
    expect(CONFIG_ROUTES.has('/api/config/channels')).toBe(true);
    expect(REMOTE_OK.has('/api/config/channels')).toBe(true);
  });
});

describe('routes des automates (automations.ts)', () => {
  test('passes, historique, fichiers et compte rendu se lisent à distance ; un ordre est une action, jamais à distance', () => {
    for (const p of ['/api/automations', '/api/automations/file', '/api/automations/details', '/api/automations/history']) { expect(REMOTE_OK.has(p), p).toBe(true); expect(ACTIONS.has(p), p).toBe(false); }
    expect(ACTIONS.has('/api/automations/order')).toBe(true);
    expect(REMOTE_OK.has('/api/automations/order')).toBe(false);
  });
  test('marquer « vu » ce qu’un automate signale est une action, jamais à distance', () => {
    expect(ACTIONS.has('/api/automations/seen')).toBe(true);
    expect(REMOTE_OK.has('/api/automations/seen')).toBe(false);
  });
  test('arrêter la passe en cours d’un automate « prompt » est une action, jamais relayée vers un autre poste', () => {
    expect(ACTIONS.has('/api/automations/stop')).toBe(true);
    expect(REMOTE_OK.has('/api/automations/stop')).toBe(false);
    // Les ordres d'un automate restent sur son poste : la route n'est pas dans la liste fermée du relais.
    expect(PEER_DEEP.has('automations/stop')).toBe(false);
    expect(peerRoute('/api/peer/poste/automations/stop')).toBeNull();
    // Arrêter passe pendant un redémarrage prévu, comme l'arrêt d'une tâche.
    expect(rebootGate('/api/automations/stop', false)).toBeNull();
  });
  test('ouvrir une session sur un geste proposé est une action, jamais à distance', () => {
    expect(ACTIONS.has('/api/automations/propose')).toBe(true);
    expect(REMOTE_OK.has('/api/automations/propose')).toBe(false);
  });
});

describe('routes des tâches sans terminal (headless.ts)', () => {
  test('la liste et un fichier se lisent à distance ; lancer, arrêter, marquer vue, reprendre, répondre, annuler une tâche programmée et la lancer sans attendre sont des actions', () => {
    for (const p of ['/api/headless', '/api/headless/file']) { expect(REMOTE_OK.has(p), p).toBe(true); expect(ACTIONS.has(p), p).toBe(false); }
    for (const p of ['/api/headless/new', '/api/headless/stop', '/api/headless/seen', '/api/headless/resume', '/api/headless/answer', '/api/headless/cancel', '/api/headless/launch']) {
      expect(ACTIONS.has(p), p).toBe(true); expect(REMOTE_OK.has(p), p).toBe(false);
      expect(REMOTE_NEVER.has(p), p).toBe(false);                          // le propriétaire, par le relais, comme /api/new
    }
    // Toutes derrière le module : éteint, aucune n'existe (404, vérifié sur un serveur dans headless-http.test.ts).
    expect([...HEADLESS_ROUTES].sort()).toEqual(['/api/headless', '/api/headless/answer', '/api/headless/cancel', '/api/headless/file', '/api/headless/launch', '/api/headless/new', '/api/headless/resume', '/api/headless/seen', '/api/headless/stop']);
  });
  test('redémarrage prévu : ni tâche neuve, ni reprise dans un terminal, ni réponse, ni « lancer maintenant » (ils lancent un process) ; arrêter, « Vu » et annuler passent', () => {
    for (const p of ['/api/headless/new', '/api/headless/resume', '/api/headless/answer', '/api/headless/launch']) { expect(NEW_SESSION_ROUTES.has(p), p).toBe(true); expect(rebootGate(p, true), p).not.toBeNull(); }
    for (const p of ['/api/headless/stop', '/api/headless/seen', '/api/headless/cancel']) { expect(NEW_SESSION_ROUTES.has(p), p).toBe(false); expect(rebootGate(p, false), p).toBeNull(); }
  });
  test('la commande `sd` des sessions ne lance pas de tâche : une session ne se donne pas les droits d\'un autre type', () => {
    expect(readFileSync(new URL('../src/sd.ts', import.meta.url), 'utf8')).not.toContain('/api/headless');
  });
  test('relayées vers un autre poste du propriétaire : une tâche est une session qu’il lance, comme /api/new', () => {
    expect(peerRelayed('GET', 'headless')).toBe(true);
    expect(peerRoute('/api/peer/poste/headless/file')).toEqual({ name: 'poste', op: 'headless/file' });
    expect(peerRelayed('GET', 'headless/file')).toBe(true);
    for (const p of ['headless/new', 'headless/stop', 'headless/seen', 'headless/resume', 'headless/answer', 'headless/cancel', 'headless/launch']) {
      expect(peerRoute(`/api/peer/poste/${p}`), p).toEqual({ name: 'poste', op: p });
      expect(peerRelayed('POST', p), p).toBe(true); expect(peerRelayed('GET', p), p).toBe(false);
      expect(PEER_DEEP.has(p), p).toBe(true);
    }
    // Comme /api/new et /api/reopen, déjà relayées : lancer là-bas, y rouvrir une conversation dans un onglet.
    for (const p of ['new', 'reopen', 'close']) expect(peerRelayed('POST', p), p).toBe(true);
    // Rien d'autre sous `headless/` ; les ordres d'un automate, eux, restent sur leur poste.
    for (const p of ['headless/kinds', 'headless/args', 'headless/new/x', 'headless/answer/x', 'headless/answers', 'headless/cancel/x', 'headless/schedule', 'headless/now', 'automations/order', 'automations/seen']) expect(peerRoute(`/api/peer/poste/${p}`), p).toBeNull();
    // Le poste qui REÇOIT garde ses refus : ni tâche neuve, ni reprise, ni réponse pendant un redémarrage prévu, d'où qu'elles viennent.
    for (const p of ['/api/headless/new', '/api/headless/resume', '/api/headless/answer', '/api/headless/launch']) expect(rebootGate(p, byHandOf({ peer: true, hand: '1' })), p).not.toBeNull();
  });
});

describe('routes des worktrees (worktrees.ts)', () => {
  test('la liste se lit à distance ; supprimer est une action, jamais à distance', () => {
    expect(REMOTE_OK.has('/api/worktrees')).toBe(true);
    expect(ACTIONS.has('/api/worktrees')).toBe(false);
    expect(ACTIONS.has('/api/worktree-remove')).toBe(true);
    expect(REMOTE_NEVER.has('/api/worktree-remove')).toBe(true);
    expect(REMOTE_OK.has('/api/worktree-remove')).toBe(false);
  });
});

describe('routes des mémoires du poste (memories.ts)', () => {
  test('deux lectures, admises à distance et relayées vers un autre poste ; jamais une action', () => {
    for (const r of ['/api/memories', '/api/memory-file']) {
      expect(REMOTE_OK.has(r)).toBe(true);
      expect(ACTIONS.has(r)).toBe(false);
      expect(REMOTE_NEVER.has(r)).toBe(false);
      expect(peerRelayed('GET', r.slice(5))).toBe(true);
    }
  });
});

describe('route du tableau des sessions (session-table.ts)', () => {
  test('une lecture, admise à distance ; jamais une action', () => {
    expect(REMOTE_OK.has('/api/sessions-table')).toBe(true);
    expect(ACTIONS.has('/api/sessions-table')).toBe(false);
    expect(REMOTE_NEVER.has('/api/sessions-table')).toBe(false);
  });
});

describe('réglages d’enchaînement du lanceur', () => {
  test('changer ce qui part seul est une action, jamais à distance — même pour le propriétaire', () => {
    expect(ACTIONS.has('/api/launcher/mode')).toBe(true);
    expect(REMOTE_NEVER.has('/api/launcher/mode')).toBe(true);
    expect(REMOTE_OK.has('/api/launcher/mode')).toBe(false);
    // Les ordres sur UNE demande, eux, restent permis au propriétaire à distance — la consigne de livraison d'une
    // demande en est un (elle ne fait que taper « livrer » pour lui, plus tard).
    expect(ACTIONS.has('/api/launcher/standing')).toBe(true);
    expect(REMOTE_NEVER.has('/api/launcher/standing')).toBe(false);
    expect(REMOTE_OK.has('/api/launcher/standing')).toBe(false);
    expect(ACTIONS.has('/api/launcher/order')).toBe(true);
    // Le motif tiré du diagnostic dépense du quota (un appel au modèle) : une action, permise au propriétaire à distance.
    expect(ACTIONS.has('/api/launcher/abandon-reason')).toBe(true);
    expect(REMOTE_NEVER.has('/api/launcher/abandon-reason')).toBe(false);
    expect(REMOTE_OK.has('/api/launcher/abandon-reason')).toBe(false);
    expect(REMOTE_NEVER.has('/api/launcher/order')).toBe(false);
    // Une question complémentaire à un run terminé dépense du quota et ne change pas l'étape : une action, comme un ordre.
    expect(ACTIONS.has('/api/launcher/ask')).toBe(true);
    expect(REMOTE_NEVER.has('/api/launcher/ask')).toBe(false);
    expect(REMOTE_OK.has('/api/launcher/ask')).toBe(false);
  });
});

describe('notifications poussées (push.ts)', () => {
  test('la clé publique se lit à distance ; s’abonner est une action, permise au propriétaire à distance (le téléphone s’abonne)', () => {
    expect(REMOTE_OK.has('/api/push')).toBe(true);
    expect(REMOTE_OK.has('/sw.js')).toBe(true);
    expect(ACTIONS.has('/api/push')).toBe(false);
    for (const r of ['/api/push/subscribe', '/api/push/unsubscribe', '/api/push/test']) {
      expect(ACTIONS.has(r)).toBe(true);
      expect(REMOTE_OK.has(r)).toBe(false);
      expect(REMOTE_NEVER.has(r)).toBe(false);
      expect(PUSH_ROUTES.has(r)).toBe(true);
    }
    expect(PUSH_ROUTES.has('/api/push')).toBe(true);
  });
});

describe('module « datadog » (datadog.ts)', () => {
  test('l’adresse du tableau se lit à distance ; ni action, ni relais vers un autre poste', () => {
    expect([...DATADOG_ROUTES]).toEqual(['/api/datadog/embed']);
    expect(REMOTE_OK.has('/api/datadog/embed')).toBe(true);
    expect(ACTIONS.has('/api/datadog/embed')).toBe(false);
    expect(peerRoute('/api/peer/portable/datadog/embed')).toBeNull();
  });
});

describe('prompts rapides (prompts.ts) et message direct Teams', () => {
  test('les recettes se lisent à distance ; la rédaction attend le modèle hors de la file, avec ses propres contrôles', () => {
    expect([...PROMPT_ROUTES].sort()).toEqual(['/api/prompts', '/api/prompts-draft']);
    expect(PROMPTS_DRAFT).toBe('/api/prompts-draft');
    expect(REMOTE_OK.has('/api/prompts')).toBe(true);
    expect(ACTIONS.has('/api/prompts')).toBe(false);
    // Ni lecture distante (un GET ne rédige rien) ni action de la file : POST de la page, serveur qui écrit.
    expect(REMOTE_OK.has(PROMPTS_DRAFT)).toBe(false);
    expect(ACTIONS.has(PROMPTS_DRAFT)).toBe(false);
    expect(REMOTE_NEVER.has(PROMPTS_DRAFT)).toBe(false);
  });
  test('la classe d’une tâche attend le modèle hors de la file, avec les contrôles de la rédaction', () => {
    expect(TASK_CLASS).toBe('/api/task-class');
    // Ni lecture distante (un GET ne classe rien) ni action de la file : POST de la page, serveur qui écrit.
    expect(REMOTE_OK.has(TASK_CLASS)).toBe(false);
    expect(ACTIONS.has(TASK_CLASS)).toBe(false);
    expect(REMOTE_NEVER.has(TASK_CLASS)).toBe(false);
  });
  test('le message direct part du poste qui lit Teams : relayé comme la réponse d’une conversation, jamais lu par un GET', () => {
    expect(REMOTE_OK.has('/api/teams-direct')).toBe(false);
    expect(ACTIONS.has('/api/teams-direct')).toBe(false);
    expect(REMOTE_NEVER.has('/api/teams-direct')).toBe(false);
    expect(peerRelayed('POST', 'teams-direct')).toBe(true);
    expect(peerRelayed('GET', 'teams-direct')).toBe(false);
    expect(peerRelayed('POST', 'teams-reply')).toBe(true);
  });
  test('la présence des interlocuteurs se lit sur le poste qui lit Teams : un POST de la page, relayé, jamais un GET', () => {
    expect(REMOTE_OK.has('/api/teams-presence')).toBe(false);
    expect(ACTIONS.has('/api/teams-presence')).toBe(false);
    expect(REMOTE_NEVER.has('/api/teams-presence')).toBe(false);
    expect(peerRelayed('POST', 'teams-presence')).toBe(true);
    expect(peerRelayed('GET', 'teams-presence')).toBe(false);
  });
  test('une attente d’appel se pose dans la file, aussi à distance ; jamais relayée d’un autre poste, l’appel s’ouvrirait sur le mauvais écran', () => {
    expect(ACTIONS.has('/api/teams-call-wait')).toBe(true);
    expect(REMOTE_OK.has('/api/teams-call-wait')).toBe(false);
    expect(REMOTE_NEVER.has('/api/teams-call-wait')).toBe(false);
    expect(peerRelayed('POST', 'teams-call-wait')).toBe(false);
  });
  test('l’annuaire de l’organisation se lit sur le poste qui lit Teams : un POST de la page, relayé, jamais un GET', () => {
    expect(REMOTE_OK.has('/api/teams-people')).toBe(false);
    expect(ACTIONS.has('/api/teams-people')).toBe(false);
    expect(REMOTE_NEVER.has('/api/teams-people')).toBe(false);
    expect(peerRelayed('POST', 'teams-people')).toBe(true);
    expect(peerRelayed('GET', 'teams-people')).toBe(false);
  });
});

describe('explication du statut (explain.ts)', () => {
  test('lecture seule : lisible à distance comme l’écran, jamais une action', () => {
    expect(REMOTE_OK.has('/api/explain')).toBe(true);
    expect(ACTIONS.has('/api/explain')).toBe(false);
    expect(REMOTE_NEVER.has('/api/explain')).toBe(false);
  });
});

describe('relecture du diff (review.ts)', () => {
  test('lecture seule : lisible à distance comme les fichiers d’une session, jamais une action', () => {
    for (const r of ['/api/review', '/api/review/file', '/api/review/places', '/api/pr-feedback', '/api/followup']) {
      expect(REMOTE_OK.has(r)).toBe(true);
      expect(ACTIONS.has(r)).toBe(false);
      expect(REMOTE_NEVER.has(r)).toBe(false);
    }
  });
});

describe('corps de requête', () => {
  const req = (chunks: Buffer[]): IncomingMessage => Readable.from(chunks) as unknown as IncomingMessage;
  test('lu en entier jusqu\'à la limite', async () => {
    expect(await readBody(req([Buffer.from('{"a":'), Buffer.from('"é"}')]))).toBe('{"a":"é"}');
    expect(await readBody(req([]))).toBe('');
    expect((await readBody(req([Buffer.alloc(MAX_BODY, 0x61)])))!.length).toBe(MAX_BODY);
    expect(await readBody(req([Buffer.from('abcdef')]), 3)).toBe('abc');
  });
  test('au-delà : null dès le dépassement, sans attendre la fin du flux', async () => {
    expect(await readBody(req([Buffer.alloc(MAX_BODY, 0x61), Buffer.from('b')]))).toBeNull();
    expect(await readBody(req([Buffer.from('abcd')]), Infinity, 3)).toBeNull();
    // Flux sans fin : la réponse n'attend pas « end ».
    const endless = new Readable({ read() { setImmediate(() => this.push(Buffer.alloc(65536))); } });
    expect(await readBody(endless as unknown as IncomingMessage)).toBeNull();
    endless.destroy();
  });
});

describe('options de lancement de claude', () => {
  const cfgFile = (name: string, o: unknown): string => { const f = join(dir, name); writeFileSync(f, JSON.stringify(o)); return f; };
  const env = { USERPROFILE: dir, LOCALAPPDATA: join(dir, 'lad'), TEMP: dir };
  test('validation : une ligne de 200 caractères au plus, sans « ; »', () => {
    expect(claudeArgsOk('--model opus')).toBe('--model opus');
    expect(claudeArgsOk('  --verbose ')).toBe('--verbose');
    expect(claudeArgsOk('')).toBe('');
    expect(claudeArgsOk('a'.repeat(200))).toBe('a'.repeat(200));
    for (const v of ['a'.repeat(201), '--x ; calc', '--x\ncalc', '--x\rcalc', 12, null, undefined, ['--x'], {}]) expect(claudeArgsOk(v), String(v)).toBeNull();
  });
  test('fichier de configuration : clé de premier niveau, refusée ⇒ aucune option', () => {
    expect(parseClaudeArgs({ claudeArgs: '--model opus' })).toBe('--model opus');
    for (const raw of [null, {}, [], { claudeArgs: 3 }, { claudeArgs: 'x; calc' }, { modules: { claudeArgs: '--x' } }]) expect(parseClaudeArgs(raw)).toBe('');
    const pe = { home: dir, localAppData: dir, temp: dir };
    expect(loadSettings(cfgFile('args.json', { claudeArgs: '--model opus' }), pe).claudeArgs).toBe('--model opus');
    expect(loadSettings(join(dir, 'absent.json'), pe).claudeArgs).toBe('');
  });
  test('défaut vide ; le fichier ; --claude-args prioritaire ; --claude-args invalide ⇒ erreur au démarrage', () => {
    expect(parseArgs(['--config', join(dir, 'absent.json')], env).claudeArgs).toBe('');
    expect(parseArgs([], env).claudeArgs).toBe('');
    const f = cfgFile('poste.json', { claudeArgs: '--du-fichier' });
    expect(parseArgs(['--config', f], env).claudeArgs).toBe('--du-fichier');
    expect(parseArgs(['--config', f, '--claude-args', '--de-la-ligne'], env).claudeArgs).toBe('--de-la-ligne');
    expect(parseArgs(['--config', f, '--claude-args', ''], env).claudeArgs).toBe('');
    expect(parseArgs(['--config', cfgFile('refuse.json', { claudeArgs: '--x ; calc' })], env).claudeArgs).toBe('');
    expect(() => parseArgs(['--claude-args', '--x ; calc'], env)).toThrow(/--claude-args/);
  });
});

describe('dossier dont le chemin contient « ; »', () => {
  const ID = 'aaaaaaaa-0000-4000-8000-000000000001';
  const semi = join(dir, 'pi;ege'); const sain = join(dir, 'sain');
  mkdirSync(semi); mkdirSync(sain); mkdirSync(join(dir, 'state'));
  /** Tableau de bord réduit à ce que lisent ces actions ; chaque appel au pilote est noté. */
  const make = (cwd: string, open: Record<string, unknown>[] = []): { a: Actions; calls: [string, any][] } => {
    const calls: [string, any][] = [];
    const d = {
      cfg: { claudeArgs: '' }, sessionsDir: join(dir, 'sessions'), openSeen: new Map(),
      openSessions: async () => open, meta: () => ({ path: join(dir, 'x.jsonl'), cwd }), newFolders: async () => [{ path: cwd, last: 0, count: 1 }],
      sf: (n: string) => join(dir, 'state', n), setTag: () => null, setSeen: () => undefined, tagVocab: () => ({}),
      driver: { call: async (op: string, args: unknown) => { calls.push([op, args]); return 0; } },
    };
    return { a: new Actions(d as never), calls };
  };
  test('rouvrir : refusé, Windows Terminal jamais appelé', async () => {
    const { a, calls } = make(semi);
    expect(await a.reopen(ID)).toBe(SEMICOLON_REFUSED);
    expect(await a.reopenMany([ID])).toEqual({ error: 'aucune session à rouvrir', opened: 0, skipped: 1 });
    expect(calls).toEqual([]);
  });
  test('relancer : refusé AVANT de fermer la session (ni /exit, ni arrêt)', async () => {
    const { a, calls } = make(semi, [{ pid: process.pid, sessionId: ID, status: 'idle' }]);
    expect(await a.relaunch(process.pid)).toBe(SEMICOLON_REFUSED);
    expect(calls).toEqual([]);
  });
  test('nouvelle session : refusée, ni onglet ni fichier de message', async () => {
    const { a, calls } = make(semi);
    expect(await a.newSession(semi, 'bonjour le monde', '', '')).toBe(SEMICOLON_REFUSED);
    expect(calls).toEqual([]);
  });
  test('dossier sain : onglet ouvert, sans option par défaut', async () => {
    const { a, calls } = make(sain);
    expect(await a.reopen(ID)).toBeNull();
    expect(calls).toEqual([['wt', { args: `-w 0 nt -d "${sain}" pwsh -NoExit -Command "claude  --resume ${ID}"` }]]);
  });
});

describe('passation : session neuve dans le dossier d’une session ouverte', () => {
  const SID = 'bbbbbbbb-0000-4000-8000-000000000002';
  const semi = join(dir, 'pass;ation'); const sain = join(dir, 'passation');
  mkdirSync(semi); mkdirSync(sain); mkdirSync(join(dir, 'state2'));
  const make = (): { a: Actions; calls: [string, any][] } => {
    const calls: [string, any][] = [];
    const d = { cfg: { claudeArgs: '' }, sf: (n: string) => join(dir, 'state2', n), driver: { call: async (op: string, args: unknown) => { calls.push([op, args]); return 0; } } };
    return { a: new Actions(d as never), calls };
  };
  test('dossier avec « ; », dossier absent, identifiant invalide : refusé, aucun onglet', async () => {
    const { a, calls } = make();
    expect(await a.startFresh(semi, 'reprends', SID)).toBe(SEMICOLON_REFUSED);
    expect(await a.startFresh(join(dir, 'absent'), 'reprends', SID)).toBe('dossier de lancement introuvable');
    expect(await a.startFresh(sain, 'reprends', 'pas-un-guid; calc')).toBe('identifiant de session invalide');
    expect(calls).toEqual([]);
  });
  test('dossier sain : un onglet, identifiant fixé d’avance, premier message lu d’un fichier', async () => {
    const { a, calls } = make();
    expect(await a.startFresh(sain, 'Lis la note et reprends', SID)).toBeNull();
    expect(calls).toHaveLength(1);
    const [op, args] = calls[0]!; expect(op).toBe('wt');
    const m = /^-w 0 nt -d "(.*)" pwsh -NoExit -EncodedCommand (\S+)$/.exec(args.args)!;
    expect(m[1]).toBe(sain);
    const script = Buffer.from(m[2]!, 'base64').toString('utf16le');
    expect(script.endsWith(`; claude  --session-id ${SID} $p`)).toBe(true);
    expect(script).toContain('ReadAllText');
  });
  test('nom de la session (passation) : --name entre apostrophes, apostrophes doublées ; nom invalide refusé', async () => {
    const { a, calls } = make();
    expect(await a.startFresh(sain, 'reprends', SID, 'L’audit d\'Anne')).toBeNull();
    const m = /-EncodedCommand (\S+)$/.exec(calls[0]![1].args)!;
    const script = Buffer.from(m[1]!, 'base64').toString('utf16le');
    expect(script.endsWith(`; claude  --session-id ${SID} --name 'L’’audit d''Anne' $p`)).toBe(true);
    expect(await a.startFresh(sain, 'reprends', SID, 'a"; calc')).toBe('nom de session invalide');
    expect(await a.startFresh(sain, 'reprends', SID, 'a\nb')).toBe('nom de session invalide');
    expect(await a.startFresh(sain, 'reprends', SID, '  ')).toBe('nom de session invalide');
    expect(calls).toHaveLength(1);
  });
  test('modèle de la session (passation) : --model repris ; modèle invalide refusé, aucun onglet', async () => {
    const { a, calls } = make();
    expect(await a.startFresh(sain, 'reprends', SID, null, 'claude-fable-5-2[1m]')).toBeNull();
    const m = /-EncodedCommand (\S+)$/.exec(calls[0]![1].args)!;
    const script = Buffer.from(m[1]!, 'base64').toString('utf16le');
    expect(script.endsWith(`; claude  --session-id ${SID} --model claude-fable-5-2[1m] $p`)).toBe(true);
    expect(await a.startFresh(sain, 'reprends', SID, null, 'opus; calc')).toBe('modèle invalide');
    expect(await a.startFresh(sain, 'reprends', SID, null, '-x')).toBe('modèle invalide');
    expect(calls).toHaveLength(1);
  });
  test('copie d’une conversation (sujet détaché d’une session au travail) : --resume … --fork-session ; source invalide refusée', async () => {
    const { a, calls } = make();
    const SRC = '33333333-3333-4333-8333-333333333333';
    expect(await a.startFresh(sain, 'reprends', SID, null, null, SRC)).toBeNull();
    const m = /-EncodedCommand (\S+)$/.exec(calls[0]![1].args)!;
    const script = Buffer.from(m[1]!, 'base64').toString('utf16le');
    expect(script.endsWith(`; claude  --session-id ${SID} --resume ${SRC} --fork-session $p`)).toBe(true);
    expect(await a.startFresh(sain, 'reprends', SID, null, null, 'x; calc')).toBe('session source : identifiant invalide');
    expect(calls).toHaveLength(1);
  });
});

describe('rappel des prompts (recall.ts)', () => {
  test('la liste que ↑ rappelle dans la zone de réponse : une lecture, permise à distance au propriétaire, jamais une action', () => {
    expect(REMOTE_OK.has('/api/prompt-history')).toBe(true);
    expect(ACTIONS.has('/api/prompt-history')).toBe(false);
    expect(REMOTE_NEVER.has('/api/prompt-history')).toBe(false);
  });
});

describe('mentions « @fichier » (mention.ts)', () => {
  test('les fichiers proposés après « @ » : une lecture, permise à distance au propriétaire, jamais une action', () => {
    expect(REMOTE_OK.has('/api/mention-files')).toBe(true);
    expect(ACTIONS.has('/api/mention-files')).toBe(false);
    expect(REMOTE_NEVER.has('/api/mention-files')).toBe(false);
  });
});

describe('mode de permission (Maj+Tab, perm-mode.ts)', () => {
  test('taper Maj+Tab dans une session : une action, jamais lue à distance', () => {
    expect(ACTIONS.has('/api/mode')).toBe(true);
    expect(REMOTE_OK.has('/api/mode')).toBe(false);
  });
  test('sortir du mode plan : une action, jamais lue à distance', () => {
    expect(ACTIONS.has('/api/plan-leave')).toBe(true);
    expect(REMOTE_OK.has('/api/plan-leave')).toBe(false);
    expect(REMOTE_NEVER.has('/api/plan-leave')).toBe(false);   // relayée vers un autre poste du propriétaire, comme /api/mode
  });
});
