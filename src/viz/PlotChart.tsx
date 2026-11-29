import { useEffect, useMemo, useRef, useState } from 'react';
import * as Plot from '@observablehq/plot';
import {
  PlotChartSpecSchema,
  PlotRowsSchema,
  type PlotChartSpec,
  type PlotRow,
} from './gog/schema';

export interface PlotChartProps {
  spec: PlotChartSpec;
  data: readonly PlotRow[];
  className?: string;
  emptyLabel?: string;
}

function buildOptions(
  spec: PlotChartSpec,
  data: PlotRow[],
  width: number,
): Plot.PlotOptions {
  const color = spec.color ?? '#22d3ee';
  const marks: Plot.Markish[] = [];

  switch (spec.kind) {
    case 'bar':
      marks.push(
        Plot.barY(data, {
          x: spec.x,
          y: spec.y,
          fill: color,
          rx1: 2,
        }),
      );
      break;
    case 'line':
      marks.push(
        Plot.lineY(data, {
          x: spec.x,
          y: spec.y,
          stroke: color,
          strokeWidth: 2,
          curve: 'catmull-rom',
        }),
      );
      marks.push(Plot.dot(data, { x: spec.x, y: spec.y, fill: color, r: 2.4 }));
      break;
    case 'area':
      marks.push(
        Plot.areaY(data, {
          x: spec.x,
          y: spec.y,
          fill: color,
          fillOpacity: 0.16,
        }),
      );
      marks.push(
        Plot.lineY(data, {
          x: spec.x,
          y: spec.y,
          stroke: color,
          strokeWidth: 2,
          curve: 'catmull-rom',
        }),
      );
      break;
    case 'dot':
      marks.push(
        Plot.dot(data, {
          x: spec.x,
          y: spec.y,
          fill: color,
          r: 3,
          stroke: 'rgba(15, 23, 42, 0.6)',
        }),
      );
      break;
  }

  return {
    width: Math.max(width, 120),
    height: spec.height,
    marginLeft: 38,
    marginRight: 10,
    marginTop: spec.title ? 30 : 12,
    marginBottom: 28,
    title: spec.title,
    style: {
      background: 'transparent',
      color: '#94a3b8',
      fontSize: '10px',
      fontFamily: 'inherit',
      overflow: 'visible',
    },
    x: {
      label: spec.xLabel ?? null,
      tickSize: 0,
      tickPadding: 6,
    },
    y: {
      label: spec.yLabel ?? null,
      grid: true,
      tickSize: 0,
      tickPadding: 6,
    },
    marks,
  };
}

/**
 * React wrapper around @observablehq/plot. The SVG is rebuilt when the data,
 * the spec or the container width changes, and removed on unmount.
 */
export function PlotChart({ spec, data, className, emptyLabel }: PlotChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const specKey = JSON.stringify(spec);
  const parsedSpec = useMemo(
    () => PlotChartSpecSchema.parse(JSON.parse(specKey)),
    [specKey],
  );
  const parsedData = useMemo(() => PlotRowsSchema.parse(data), [data]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    if (width < 40) return;
    if (parsedData.length === 0) {
      const note = document.createElement('p');
      note.className = 'py-5 text-center text-[11px] text-slate-500';
      note.textContent = emptyLabel ?? 'Ingen data i vyn.';
      element.replaceChildren(note);
      return () => {
        element.replaceChildren();
      };
    }
    try {
      const svg = Plot.plot(buildOptions(parsedSpec, parsedData, width));
      element.replaceChildren(svg);
    } catch {
      element.textContent = emptyLabel ?? 'Kunde inte rita grafen.';
    }
    return () => {
      element.replaceChildren();
    };
  }, [width, parsedSpec, parsedData, emptyLabel]);

  return (
    <div
      ref={containerRef}
      className={`plot-chart w-full ${className ?? ''}`}
      data-plot-kind={parsedSpec.kind}
    />
  );
}
