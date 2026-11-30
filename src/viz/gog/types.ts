import type { Atom } from '../../core/schema';

/** Träffyta i hjulets lokala koordinater (x längs tiden, y radiellt). */
export interface RenderedHitBox {
  atom: Atom;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
