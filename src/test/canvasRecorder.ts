import { createHash } from 'node:crypto';

/** Tal avrundas så att flyttalsbrus (t.ex. omordnade additioner) inte ger falska skillnader. */
const PRECISION = 1e4;

export interface CanvasRecording {
  ctx: CanvasRenderingContext2D;
  /** Varje anrop och varje tilldelad egenskap, i ordning: `moveTo(1,2)` respektive `font="…"`. */
  log: string[];
}

/**
 * En fejk av CanvasRenderingContext2D som spelar in allt som ritas. Låter tester jämföra exakt vad
 * ett ritanrop gör utan en riktig canvas, t.ex. före och efter en refaktorering.
 */
export function recordCanvas(): CanvasRecording {
  const log: string[] = [];
  const state: Record<string, unknown> = {
    font: '10px sans-serif',
    globalAlpha: 1,
    lineWidth: 1,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    lineJoin: 'miter',
    lineCap: 'butt',
  };
  let gradients = 0;

  const format = (value: unknown): string => {
    if (typeof value === 'number') {
      return Number.isFinite(value)
        ? String(Math.round(value * PRECISION) / PRECISION)
        : String(value);
    }
    if (typeof value === 'string') return JSON.stringify(value);
    if (value && typeof value === 'object' && 'recordedGradient' in value) {
      return `gradient#${String(value.recordedGradient)}`;
    }
    return String(value);
  };
  const record = (name: string, args: unknown[]) =>
    log.push(`${name}(${args.map(format).join(',')})`);

  const createGradient =
    (kind: string) =>
    (...args: number[]) => {
      gradients += 1;
      const id = gradients;
      record(kind, args);
      return {
        recordedGradient: id,
        addColorStop: (offset: number, color: string) =>
          record(`gradient#${id}.addColorStop`, [offset, color]),
      };
    };

  const handler: ProxyHandler<object> = {
    get(_target, property) {
      if (typeof property !== 'string') return undefined;
      if (property in state) return state[property];
      if (property === 'measureText') {
        return (text: string) => {
          record('measureText', [text]);
          const fontSize = Number(/(\d+(?:\.\d+)?)px/.exec(String(state.font))?.[1] ?? 10);
          return { width: text.length * fontSize * 0.5 };
        };
      }
      if (property === 'createLinearGradient') return createGradient('createLinearGradient');
      if (property === 'createRadialGradient') return createGradient('createRadialGradient');
      return (...args: unknown[]) => record(property, args);
    },
    set(_target, property, value) {
      if (typeof property === 'string') {
        state[property] = value;
        log.push(`${property}=${format(value)}`);
      }
      return true;
    },
  };

  return { ctx: new Proxy({}, handler) as unknown as CanvasRenderingContext2D, log };
}

/** Kort sammanfattning av en inspelning: antal anrop per metod och ett fingeravtryck av alltihop. */
export function summarizeRecording(log: string[]): {
  calls: number;
  methods: Record<string, number>;
  sha256: string;
} {
  const counts = new Map<string, number>();
  for (const line of log) {
    const name = /^[^(=]+/.exec(line)?.[0] ?? line;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return {
    calls: log.length,
    methods: Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b))),
    sha256: createHash('sha256').update(log.join('\n')).digest('hex'),
  };
}
