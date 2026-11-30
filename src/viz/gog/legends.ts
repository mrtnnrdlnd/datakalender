import { formatValue } from './text';

export interface LegendEntry {
  label: string;
  color: string;
}

export interface SwatchLegend {
  kind: 'swatch';
  title: string;
  entries: LegendEntry[];
}

export interface HeatLegend {
  kind: 'heat';
  title: string;
  min: number;
  max: number;
  unit?: string;
  colors: string[];
}

export type LegendSpec = SwatchLegend | HeatLegend;

const MAX_ENTRIES = 8;
const WIDTH = 190;
const PADDING = 8;
const LINE = 14;

/**
 * Ritar en liten legend uppe till vänster: färgkodade grupper (color-kanalen)
 * och en färgskala för heatmaps. Legenden ligger ovanpå grafen men med egen
 * bakgrund så att den går att läsa även över bandet.
 */
export function drawLegends(ctx: CanvasRenderingContext2D, legends: LegendSpec[]): void {
  const visible = legends.filter((legend) =>
    legend.kind === 'swatch' ? legend.entries.length > 1 : true
  );
  if (visible.length === 0) return;

  const height =
    PADDING * 2 +
    visible.reduce((sum, legend) => {
      if (legend.kind === 'swatch') {
        return sum + LINE + Math.min(legend.entries.length, MAX_ENTRIES) * LINE + 4;
      }
      return sum + LINE + 20 + 4;
    }, 0);

  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.68)';
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(10, 10, WIDTH, height, 8);
  } else {
    ctx.rect(10, 10, WIDTH, height);
  }
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let y = 10 + PADDING;

  for (const legend of visible) {
    ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(228, 228, 231, 0.95)';
    ctx.fillText(truncate(legend.title, 24), 10 + PADDING, y + LINE / 2);
    y += LINE;

    if (legend.kind === 'swatch') {
      const entries = legend.entries.slice(0, MAX_ENTRIES);
      ctx.font = '500 10px ui-sans-serif, system-ui, sans-serif';
      for (const entry of entries) {
        ctx.fillStyle = entry.color;
        ctx.fillRect(10 + PADDING, y + 2, 9, 9);
        ctx.fillStyle = 'rgba(212, 212, 216, 0.95)';
        ctx.fillText(truncate(entry.label, 24), 10 + PADDING + 14, y + LINE / 2);
        y += LINE;
      }
      if (legend.entries.length > MAX_ENTRIES) {
        ctx.fillStyle = 'rgba(161, 161, 170, 0.9)';
        ctx.fillText('…', 10 + PADDING + 14, y + LINE / 2);
        y += LINE;
      }
    } else {
      const colors = legend.colors.length > 0 ? legend.colors : ['#18181b', '#facc15'];
      const swatchWidth = 18;
      for (let i = 0; i < colors.length; i++) {
        ctx.fillStyle = colors[i];
        ctx.fillRect(10 + PADDING + i * swatchWidth, y + 2, swatchWidth, 10);
      }
      const unit = legend.unit ? ` ${legend.unit}` : '';
      ctx.fillStyle = 'rgba(212, 212, 216, 0.95)';
      ctx.font = '500 10px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(
        `${formatValue(legend.min, 1)} – ${formatValue(legend.max, 1)}${unit}`,
        10 + PADDING,
        y + 22
      );
      y += 20;
    }

    y += 4;
  }

  ctx.restore();
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
