import type { Atom } from '../../core/schema';

/** Träffyta i hjulets lokala koordinater (x längs tiden, y radiellt). */
export interface RenderedHitBox {
  /** Posten i cellen/grafen, eller null för en tom kalendercell. */
  atom: Atom | null;
  /** Alla poster i en kalendercell; används för att visa en väljare vid flera. */
  atoms?: Atom[];
  /** Kalendercellens tidsintervall; sätts även när cellen är tom. */
  cellStartMs?: number;
  cellEndMs?: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
