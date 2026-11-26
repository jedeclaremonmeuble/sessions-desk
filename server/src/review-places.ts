// RELECTURE, LIEUX D'UNE SESSION (/api/review/places) — où une session a vraiment travaillé. La relecture s'ouvrait
// sur le seul dossier git de la session ; or une session lancée dans un worktree partagé, ou dans la copie principale,
// écrit souvent dans un worktree qu'elle crée à côté : la vue montrait alors un diff vide, ou celui de la branche
// d'une autre. Deux indices, dans cet ordre :
//  - les worktrees relevés où la session a ÉCRIT des fichiers par ses outils, sur toute sa durée (indicators.ts) :
//    exact et immédiat ;
//  - le worktree dont la branche porte sa pull request (worktrees.ts) : couvre ce qu'une commande shell a commité,
//    mais n'arrive qu'avec le relevé suivant des pull requests.
// Le dossier git de la session reste toujours offert, en dernier. Lieu proposé à l'ouverture : celui de la pull
// request s'il est connu, sinon celui de l'écriture la plus récente, sinon le dossier git de la session.
// PURE : aucun accès au disque ici ; `locate` rend la racine du worktree relevé qui tient un fichier (ownerRoot).
import type { FileOut } from './indicators.ts';

export interface Place {
  /** Racine du worktree (ou du dépôt de la session). */
  dir: string;
  branch: string | null;
  /** Fichiers que la session y a écrits, et date de la dernière écriture. */
  files: number; at: number | null;
  /** Numéro de la pull request de la session, si ce worktree en porte la branche. */
  pr: number | null;
  /** Dossier git de la session (celui que la page relisait jusqu'ici). */
  home: boolean;
}
export interface Places {
  places: Place[];
  /** Lieu à ouvrir d'abord ; null sans aucun lieu. */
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
  branchOf: (dir: string) => string | null;
}

const key = (p: string): string => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();

export function sessionPlaces(i: PlacesIn): Places {
  const by = new Map<string, Place>(); let outside = 0;
  const at = (dir: string): Place => {
    const k = key(dir); let p = by.get(k);
    if (!p) { p = { dir, branch: i.branchOf(dir), files: 0, at: null, pr: null, home: false }; by.set(k, p); }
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
  const places = [...written, ...rest].sort((a, b) => Number(a.home) - Number(b.home));
  const open = (i.prDir ? by.get(key(i.prDir))?.dir : null) ?? written[0]?.dir ?? (i.home ? by.get(key(i.home))!.dir : null);
  return { places, open, outside };
}
