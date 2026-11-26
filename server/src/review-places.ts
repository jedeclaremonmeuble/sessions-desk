// RELECTURE, LIEUX D'UNE SESSION (/api/review/places) — où une session a vraiment travaillé. La relecture s'ouvrait
// sur le seul dossier git de la session ; or une session lancée dans un worktree partagé, ou dans la copie principale,
// écrit souvent dans un worktree qu'elle crée à côté : la vue montrait alors un diff vide, ou celui de la branche
// d'une autre. Deux indices, dans cet ordre :
//  - les worktrees relevés où la session a ÉCRIT des fichiers par ses outils, sur toute sa durée (indicators.ts) :
//    exact et immédiat ;
//  - le worktree dont la branche porte sa pull request (worktrees.ts) : couvre ce qu'une commande shell a commité,
//    mais n'arrive qu'avec le relevé suivant des pull requests.
// Une pull request dont plus aucun worktree ne porte la branche (mergée et nettoyée) reste un lieu, `gone` : elle se
// relit depuis les objets git de son dépôt (review.ts), `dir` étant alors le dossier principal du dépôt.
// Le dossier git de la session reste toujours offert, en dernier. Lieu proposé à l'ouverture : le worktree de la pull
// request s'il est connu, sinon celui de l'écriture la plus récente, sinon la pull request sans worktree, sinon le
// dossier git de la session.
// PURE : aucun accès au disque ici ; `locate` rend la racine du worktree relevé qui tient un fichier (ownerRoot).
import type { FileOut } from './indicators.ts';

export interface Place {
  /** Ce qui désigne le lieu dans la page (choix gardé, lieu proposé) : son dossier, et la PR s'il est `gone`. */
  id: string;
  /** Racine du worktree (ou du dépôt de la session) ; lieu `gone` : dossier principal du dépôt de la PR. */
  dir: string;
  branch: string | null;
  /** Fichiers que la session y a écrits, et date de la dernière écriture. */
  files: number; at: number | null;
  /** Numéro de la pull request de la session, si ce worktree en porte la branche. */
  pr: number | null;
  /** Dossier git de la session (celui que la page relisait jusqu'ici). */
  home: boolean;
  /** Pull request sans worktree : lue dans les objets git du dépôt, périmètres « branche » et « commits ». */
  gone: boolean;
}
export interface Places {
  places: Place[];
  /** Lieu à ouvrir d'abord (son `id`) ; null sans aucun lieu. */
  open: string | null;
  /** Fichiers écrits hors de tout worktree relevé (notes, fichiers temporaires, dépôt inconnu). */
  outside: number;
}
export interface PlacesIn {
  files: Array<Pick<FileOut, 'path' | 'at'>>;
  locate: (abs: string) => string | null;
  /** Dossier git de la session, ou null s'il n'est pas lu. */
  home: string | null;
  /** Worktree de la pull request de la session et son numéro, ou null. */
  prDir: string | null; pr: number | null;
  /** Sa pull request quand aucun worktree n'en porte la branche : dépôt, numéro et branche ; null sinon. */
  prGone?: { dir: string; number: number; branch: string } | null;
  branchOf: (dir: string) => string | null;
}

const key = (p: string): string => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

export function sessionPlaces(i: PlacesIn): Places {
  const by = new Map<string, Place>(); let outside = 0;
  const at = (dir: string): Place => {
    const k = key(dir); let p = by.get(k);
    if (!p) { p = { id: k, dir, branch: i.branchOf(dir), files: 0, at: null, pr: null, home: false, gone: false }; by.set(k, p); }
    return p;
  };
  for (const f of i.files) {
    const d = i.locate(f.path);
    if (!d) { outside++; continue; }
    const p = at(d); p.files++;
    if (f.at !== null && (p.at === null || f.at > p.at)) p.at = f.at;
  }
  // Du plus récemment écrit au plus ancien ; à date égale, le plus écrit, puis le chemin (ordre stable).
  const written = [...by.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || b.files - a.files || (key(a.dir) < key(b.dir) ? -1 : 1));
  if (i.prDir) at(i.prDir).pr = i.pr;
  if (i.home) at(i.home).home = true;
  const rest = [...by.values()].filter((p) => !written.includes(p));          // ni écrit : pull request, puis dossier git
  // Pull request sans worktree : un lieu à part, même si son dépôt est déjà un lieu (la copie principale).
  const g = !i.prDir && i.prGone ? i.prGone : null;
  const gone: Place[] = g ? [{ id: `${key(g.dir)}#pr${g.number}`, dir: g.dir, branch: g.branch, files: 0, at: null, pr: g.number, home: false, gone: true }] : [];
  const places = [...[...written, ...rest].filter((p) => !p.home), ...gone, ...[...written, ...rest].filter((p) => p.home)];
  const open = (i.prDir ? by.get(key(i.prDir))?.id : null) ?? written[0]?.id ?? gone[0]?.id ?? (i.home ? by.get(key(i.home))!.id : null);
  return { places, open, outside };
}
