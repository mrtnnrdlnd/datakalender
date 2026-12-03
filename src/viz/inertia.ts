/**
 * Trögheten mäts i skärmpixlar per frame i stället för i dagar per millisekund.
 * Då känns momentum lika länge och stoppar mjukt på alla zoomnivåer – med ett
 * fast dagmått blev rörelsen obefintlig vid minut- och sekundkolumner.
 */
export const MIN_INERTIA_PX_PER_FRAME = 0.4;
/** Tak för hur långt en frame får hoppa, oavsett hur snabb gesten var. */
export const MAX_INERTIA_PX_PER_FRAME = 80;
export const NOMINAL_FRAME_MS = 16.7;
/** Dämpning per millisekund; tidskonstanten är ungefär 240 ms. */
export const FRICTION_PER_MS = 0.0042;

/**
 * Gränser för tröghetshastigheten i dagar per millisekund, givna hjulets skala
 * (pixlar per dag). Samma svep i pixlar ger samma känsla oavsett kolumnlängd.
 */
export function inertiaVelocityBounds(pixelsPerDay: number): { min: number; max: number } {
  const scale = NOMINAL_FRAME_MS * Math.max(1e-9, pixelsPerDay);
  return {
    min: MIN_INERTIA_PX_PER_FRAME / scale,
    max: MAX_INERTIA_PX_PER_FRAME / scale,
  };
}

export interface InertiaStep {
  stop: boolean;
  deltaDays: number;
  nextVelocity: number;
}

/**
 * Ett steg i tröghetsloopen. Stoppvillkoret jämförs med ett nominellt frame,
 * inte med `dt`: första rAF-anropet kan ha nästan ingen tid alls, och då får
 * momentum inte avbrytas innan det hunnit röra sig. Själva steget använder
 * den faktiska tiden, så rörelsen följer väggklockan.
 */
export function stepInertia(velocity: number, dtMs: number, pixelsPerDay: number): InertiaStep {
  const scale = Math.max(1e-9, pixelsPerDay);
  if (Math.abs(velocity) * NOMINAL_FRAME_MS * scale < MIN_INERTIA_PX_PER_FRAME) {
    return { stop: true, deltaDays: 0, nextVelocity: 0 };
  }
  const maxDays = MAX_INERTIA_PX_PER_FRAME / scale;
  return {
    stop: false,
    deltaDays: Math.min(maxDays, Math.max(-maxDays, velocity * dtMs)),
    nextVelocity: velocity * Math.exp(-FRICTION_PER_MS * dtMs),
  };
}
