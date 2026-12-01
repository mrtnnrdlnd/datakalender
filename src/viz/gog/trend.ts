import type { Atom, GogTrendTransform } from '../../core/schema';
import { MS_PER_DAY } from '../../core/datetime';
import { parseDurationMs } from './response';
import { valueForAtom } from './wheelData';

const DEFAULT_WINDOW_MS = 7 * MS_PER_DAY;
const DEFAULT_BANDWIDTH = 0.35;

/** Ett råvärde i tiden; x är millisekunder. */
export interface TrendPoint {
  x: number;
  y: number;
}

export type TrendFn = (x: number) => number;

/** Råvärden inom ett tidsintervall, sorterade på tid. */
export function trendPoints(
  atoms: Atom[],
  metric: string | undefined,
  start: number,
  end: number
): TrendPoint[] {
  const points: TrendPoint[] = [];
  for (const atom of atoms) {
    const time = Date.parse(atom.start);
    if (!Number.isFinite(time) || time < start || time > end) continue;
    const value = valueForAtom(atom, metric);
    if (!Number.isFinite(value)) continue;
    points.push({ x: time, y: value });
  }
  return points.sort((a, b) => a.x - b.x);
}

export function createTrendFit(
  points: TrendPoint[],
  transform: GogTrendTransform
): TrendFn | null {
  switch (transform.method) {
    case 'polynomial':
      return polynomialFit(points, transform.degree ?? 2);
    case 'loess':
      return loessFit(points, transform.bandwidth ?? DEFAULT_BANDWIDTH);
    case 'movingAverage':
      return movingAverageFit(
        points,
        parseDurationMs(transform.window ?? '7d') ?? DEFAULT_WINDOW_MS,
        transform.anchor ?? 'middle'
      );
    case 'linear':
    default:
      return polynomialFit(points, 1);
  }
}

/**
 * Minsta kvadraters polynomanpassning. x centreras och skalas för att
 * normalekvationerna ska vara stabila även med epoch-millisekunder.
 */
export function polynomialFit(points: TrendPoint[], degree: number): TrendFn | null {
  if (degree < 1 || points.length < degree + 1) return null;

  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  let scale = 0;
  for (const point of points) scale = Math.max(scale, Math.abs(point.x - meanX));
  if (!(scale > 0)) return null;

  const rows = points.map((point) => {
    const xs = (point.x - meanX) / scale;
    const powers = new Array<number>(degree * 2 + 1);
    powers[0] = 1;
    for (let k = 1; k < powers.length; k++) powers[k] = powers[k - 1] * xs;
    return { powers, y: point.y };
  });

  const size = degree + 1;
  const matrix = Array.from({ length: size }, () => new Array<number>(size + 1).fill(0));
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      let sum = 0;
      for (const row of rows) sum += row.powers[i + j];
      matrix[i][j] = sum;
    }
    let rhs = 0;
    for (const row of rows) rhs += row.powers[i] * row.y;
    matrix[i][size] = rhs;
  }

  const coefficients = solveLinearSystem(matrix);
  if (!coefficients) return null;

  return (x) => {
    const xs = (x - meanX) / scale;
    let value = 0;
    for (let k = size - 1; k >= 0; k--) value = value * xs + coefficients[k];
    return value;
  };
}

/** Lokal linjär regression med tricube-vikter (LOESS). */
export function loessFit(points: TrendPoint[], bandwidth = DEFAULT_BANDWIDTH): TrendFn | null {
  if (points.length < 3) return null;

  const sorted = [...points].sort((a, b) => a.x - b.x);
  const neighbors = Math.max(
    3,
    Math.min(
      sorted.length,
      Math.ceil(Math.max(0.05, Math.min(1, bandwidth)) * sorted.length)
    )
  );

  return (x0) => {
    let lo = upperBound(sorted, x0) - 1;
    let hi = lo + 1;
    const chosen: number[] = [];

    // Utvidga från x0 och ta de närmaste grannarna, utan att sortera om allt.
    while (chosen.length < neighbors && (lo >= 0 || hi < sorted.length)) {
      if (lo < 0) chosen.push(hi++);
      else if (hi >= sorted.length) chosen.push(lo--);
      else if (Math.abs(sorted[lo].x - x0) <= Math.abs(sorted[hi].x - x0)) {
        chosen.push(lo--);
      } else {
        chosen.push(hi++);
      }
    }
    if (chosen.length === 0) return NaN;

    let maxDistance = 0;
    for (const index of chosen) {
      maxDistance = Math.max(maxDistance, Math.abs(sorted[index].x - x0));
    }
    if (maxDistance <= 0) {
      let sum = 0;
      for (const index of chosen) sum += sorted[index].y;
      return sum / chosen.length;
    }

    let sw = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (const index of chosen) {
      const point = sorted[index];
      const dx = point.x - x0;
      const ratio = Math.abs(dx) / maxDistance;
      if (ratio >= 1) continue;
      const weight = Math.pow(1 - ratio ** 3, 3);
      if (weight <= 0) continue;
      sw += weight;
      sx += weight * dx;
      sy += weight * point.y;
      sxx += weight * dx * dx;
      sxy += weight * dx * point.y;
    }
    if (sw <= 0) return NaN;

    const denominator = sw * sxx - sx * sx;
    if (Math.abs(denominator) < 1e-9) return sy / sw;
    const slope = (sw * sxy - sx * sy) / denominator;
    return (sy - slope * sx) / sw;
  };
}

/** Rullande medelvärde över ett tidsfönster, centrerat eller släpande. */
export function movingAverageFit(
  points: TrendPoint[],
  windowMs: number,
  anchor: 'middle' | 'trailing' = 'middle'
): TrendFn | null {
  if (points.length === 0 || !(windowMs > 0)) return null;

  const sorted = [...points].sort((a, b) => a.x - b.x);
  return (x0) => {
    const from = anchor === 'trailing' ? x0 - windowMs : x0 - windowMs / 2;
    const to = anchor === 'trailing' ? x0 : x0 + windowMs / 2;
    const first = lowerBound(sorted, from);
    const last = upperBound(sorted, to);
    if (last <= first) return NaN;

    let sum = 0;
    for (let i = first; i < last; i++) sum += sorted[i].y;
    return sum / (last - first);
  };
}

function solveLinearSystem(matrix: number[][]): number[] | null {
  const size = matrix.length;
  for (let col = 0; col < size; col++) {
    let pivot = col;
    for (let row = col + 1; row < size; row++) {
      if (Math.abs(matrix[row][col]) > Math.abs(matrix[pivot][col])) pivot = row;
    }
    if (Math.abs(matrix[pivot][col]) < 1e-12) return null;
    if (pivot !== col) {
      [matrix[pivot], matrix[col]] = [matrix[col], matrix[pivot]];
    }

    const diagonal = matrix[col][col];
    for (let j = col; j <= size; j++) matrix[col][j] /= diagonal;
    for (let row = 0; row < size; row++) {
      if (row === col) continue;
      const factor = matrix[row][col];
      if (factor === 0) continue;
      for (let j = col; j <= size; j++) matrix[row][j] -= factor * matrix[col][j];
    }
  }
  return matrix.map((row) => row[size]);
}

function lowerBound(points: TrendPoint[], x: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].x < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBound(points: TrendPoint[], x: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].x <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
