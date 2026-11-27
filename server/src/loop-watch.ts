// GUET DE LA BOUCLE D'ÉTAT : ce qu'elle attend quand elle ne bat plus.
//
// stall.ts voit un gel de la boucle d'ÉVÉNEMENTS (rien ne tourne). Il ne voit pas l'autre panne : la boucle d'état
// (Server.loop, http.ts) qui attend une promesse — une action de la file, une passe de veille — pendant que le reste
// du serveur tourne. Passé 90 s, /api/ping répond 503 et le chien de garde arrête le serveur, sans une ligne dans la
// trace de performance pour dire ce qui était attendu. La boucle annonce donc chaque étape avant de l'attendre ; un
// minuteur relit l'âge du dernier battement et écrit l'étape en cours quand il dépasse le seuil, puis la reprise.
export interface LoopWatchOptions {
  now: () => number;
  /** Une ligne dans la trace de performance (perfNote de stall.ts). */
  log: (line: string) => void;
  /** Âge du battement à partir duquel la boucle est dite en attente. Une fermeture de session attend déjà jusqu'à 15 s. */
  lateMs?: number;
  /** Écart entre deux lignes tant que l'attente dure. */
  repeatMs?: number;
}

const secs = (ms: number): string => `${Math.round(ms / 1000)} s`;

export class LoopWatch {
  readonly #o: Required<LoopWatchOptions>;
  #step = 'démarrage';
  #stepAt: number;
  #beatAt: number;
  #late: string | null = null;   // l'étape annoncée en retard, tant que la boucle n'a pas rebattu
  #told = 0;

  constructor(o: LoopWatchOptions) {
    this.#o = { lateMs: 15_000, repeatMs: 30_000, ...o };
    this.#stepAt = this.#beatAt = o.now();
  }

  /** L'étape que la boucle va attendre (« état », « veille », « requête POST /api/send »…). */
  step(name: string): void { this.#step = name; this.#stepAt = this.#o.now(); }
  /** L'étape en cours, pour la réponse 503 de /api/ping. */
  get current(): string { return this.#step; }

  /** La boucle a fini un tour. */
  beat(): void {
    const now = this.#o.now();
    if (this.#late !== null) { this.#o.log(`boucle d'état repartie après ${secs(now - this.#beatAt)} : elle attendait ${this.#late}`); this.#late = null; }
    this.#beatAt = now;
  }

  /** Appelé par un minuteur : écrit l'étape attendue quand le battement est trop vieux, puis à intervalles. */
  check(): void {
    const now = this.#o.now(), age = now - this.#beatAt;
    if (age < this.#o.lateMs) return;
    if (this.#late !== null && now - this.#told < this.#o.repeatMs) return;
    this.#o.log(`boucle d'état ${this.#late !== null ? 'toujours ' : ''}en attente depuis ${secs(age)} : ${this.#step} (étape commencée il y a ${secs(now - this.#stepAt)})`);
    this.#late = this.#step; this.#told = now;
  }
}
