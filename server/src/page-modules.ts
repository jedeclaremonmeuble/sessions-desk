// MODULES DE LA PAGE — la table des scripts de page qui appartiennent à un module optionnel.
//
// La page est faite de scripts chargés l'un après l'autre par index.html, dans une même portée : le cœur (app.js), un
// script par module de cette table, puis le démarrage (start.js). Le code de page d'un module n'est envoyé que si le
// module est allumé sur le poste ; sinon la même adresse sert son REMPLAÇANT, qui définit à vide les quelques noms que
// le reste de la page appelle (aucune demande, aucun écran) — la page n'a ainsi rien à tester.
//
// Ajouter le script de page d'un module :
//   1. une ligne ici : son nom, son script, son remplaçant, ce qui l'allume ;
//   2. sa balise <script src="/<script>"> dans page/index.html, après app.js et avant start.js, dans l'ordre de la table ;
//   3. le remplaçant : `page-syntax.test.ts` dit quels noms il doit définir, et refuse ceux qui n'y servent pas.
// Rien d'autre : l'adresse, sa lecture par le relais, l'empreinte de la page et les tests de page suivent la table.

/** Les modules allumés, tels que la configuration du poste les donne (`cfg.modules`) : une section absente ou nulle
 *  éteint son module. */
export type ModulesOn = Readonly<Record<string, unknown>>;

export interface PageModule {
  /** Nom du module, celui de sa section dans `modules`. */
  name: string;
  /** Son script dans le dossier de la page, servi à l'adresse `/<script>`. */
  script: string;
  /** Le fichier servi à cette adresse quand le module est éteint. */
  off: string;
  /** Le module est-il allumé ? PURE. */
  on: (m: ModulesOn) => boolean;
}

/** Dans l'ordre de chargement (celui de index.html). */
export const PAGE_MODULES: readonly PageModule[] = [
  { name: 'launcher', script: 'launcher.js', off: 'launcher-off.js', on: (m) => !!m.launcher || !!m.launcherHost },   // ici, ou sur le poste que `host` nomme
  { name: 'teams', script: 'teams.js', off: 'teams-off.js', on: (m) => !!m.teams },
  { name: 'notion', script: 'notion.js', off: 'notion-off.js', on: (m) => !!m.notion },
  { name: 'deployments', script: 'deployments.js', off: 'deployments-off.js', on: (m) => !!m.deployments },
  { name: 'environments', script: 'environments.js', off: 'environments-off.js', on: (m) => !!m.environments },
  { name: 'automations', script: 'automations.js', off: 'automations-off.js', on: (m) => (Array.isArray(m.automations) ? m.automations.length > 0 : !!m.automations) || !!m.peers },   // ici, ou sur un autre poste du propriétaire (`peers`, posé par http.ts)
  { name: 'headless', script: 'headless.js', off: 'headless-off.js', on: (m) => !!m.headless || !!m.peers },   // ici, ou sur un autre poste du propriétaire : on y lance et on y suit des tâches d'ici
  { name: 'risk', script: 'risk.js', off: 'risk-off.js', on: (m) => !!m.risk },
  { name: 'prompts', script: 'prompts.js', off: 'prompts-off.js', on: (m) => !!m.prompts },
  { name: 'datadog', script: 'datadog.js', off: 'datadog-off.js', on: (m) => !!m.datadog },
  { name: 'presence', script: 'presence.js', off: 'presence-off.js', on: (m) => !!m.presence },
];

/** Les scripts de la page dans l'ordre où index.html les charge, tous modules allumés. */
export const PAGE_SCRIPTS: readonly string[] = ['app.js', ...PAGE_MODULES.map((m) => m.script), 'start.js'];

/** Le fichier à servir pour un fichier de la page : le remplaçant d'un script de module éteint, sinon lui-même. PURE. */
export function servedFile(file: string, modules: ModulesOn): string {
  const mod = PAGE_MODULES.find((m) => m.script === file);
  return mod && !mod.on(modules) ? mod.off : file;
}
