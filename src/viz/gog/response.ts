import type { Atom, GogResponseTransform } from '../../core/schema';
import { MS_PER_DAY, MS_PER_HOUR } from '../../core/datetime';
import { valueForAtom } from './wheelData';

const LN2 = Math.LN2;
const FALLBACK_HALF_LIFE_MS = 5 * MS_PER_HOUR;
const MAX_LAG_HALF_LIVES = 30;

const UNIT_MS: Record<string, number> = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: MS_PER_HOUR,
  d: MS_PER_DAY,
  w: 7 * MS_PER_DAY,
};

/** Tolkning av varaktigheter som "5h", "42d" och "15m". */
export function parseDurationMs(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)$/i);
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  return amount * UNIT_MS[match[2].toLowerCase()];
}

/** En dos vid en tidpunkt; halten räknas ut som summan av alla dosers svansar. */
export interface ResponseDose {
  time: number;
  amount: number;
}

/**
 * Förberäknade konstanter för enkompartmentsmodellen.
 * `ke` är eliminationens hastighetskonstant och `ka` absorptionens.
 */
export interface ResponseModel {
  halfLifeMs: number;
  absorptionHalfLifeMs?: number;
  ke: number;
  ka?: number;
  baseline: number;
}

export function createResponseModel(transform: GogResponseTransform): ResponseModel {
  const halfLifeMs =
    parseDurationMs(transform.halfLife) ??
    (parseDurationMs(transform.timeConstant) ?? FALLBACK_HALF_LIFE_MS / LN2) * LN2;
  const absorptionHalfLifeMs = parseDurationMs(transform.absorption);
  return {
    halfLifeMs,
    absorptionHalfLifeMs,
    ke: LN2 / halfLifeMs,
    ka: absorptionHalfLifeMs ? LN2 / absorptionHalfLifeMs : undefined,
    baseline: transform.baseline ?? 0,
  };
}

/** Doser från spårets atomer, sorterade i tiden. */
export function responseDoses(atoms: Atom[], metric: string | undefined): ResponseDose[] {
  const doses: ResponseDose[] = [];
  for (const atom of atoms) {
    const time = Date.parse(atom.start);
    if (!Number.isFinite(time)) continue;
    const amount = valueForAtom(atom, metric);
    if (!Number.isFinite(amount)) continue;
    doses.push({ time, amount });
  }
  return doses.sort((a, b) => a.time - b.time);
}

/** Tid till toppen för en dos med absorption, eller undefined utan absorption. */
export function responsePeakTimeMs(model: ResponseModel): number | undefined {
  if (!model.ka) return undefined;
  const difference = model.ka - model.ke;
  if (Math.abs(difference) < 1e-12) return 1 / model.ke;
  return Math.log(model.ka / model.ke) / difference;
}

/** Värdet vid en tidpunkt: summan av alla doser som gett effekt ännu. */
export function responseAt(timeMs: number, doses: ResponseDose[], model: ResponseModel): number {
  const maxLag =
    MAX_LAG_HALF_LIVES *
    Math.max(model.halfLifeMs, model.absorptionHalfLifeMs ?? 0);
  let total = model.baseline;

  // Doserna är sorterade; gå bakåt tills svansen är försumbar.
  for (let i = doses.length - 1; i >= 0; i--) {
    const dose = doses[i];
    if (dose.time > timeMs) continue;
    const dt = timeMs - dose.time;
    if (dt > maxLag) break;
    total += dose.amount * kernel(dt, model);
  }

  return total;
}

/** Impulssvaret för en dos: ren eliminering, eller upptag följt av eliminering. */
function kernel(dtMs: number, model: ResponseModel): number {
  const elimination = Math.exp(-model.ke * dtMs);
  if (!model.ka) return elimination;

  const difference = model.ka - model.ke;
  if (Math.abs(difference) < 1e-12) {
    return model.ke * dtMs * elimination;
  }
  return (model.ka / difference) * (elimination - Math.exp(-model.ka * dtMs));
}
