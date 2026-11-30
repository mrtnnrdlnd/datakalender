import React, { useEffect, useRef } from 'react';
import * as Plot from '@observablehq/plot';
import { PlotMarkSpec, PlotSpec } from '../core/schema';

type PlotMarkFactory = (data?: unknown[], options?: Record<string, unknown>) => Plot.Markish;

const MARK_FACTORIES = Plot as unknown as Record<string, PlotMarkFactory | unknown>;

function createMark(spec: PlotMarkSpec, fallbackData: unknown[] | undefined): Plot.Markish {
  const factory = MARK_FACTORIES[spec.type];
  if (typeof factory !== 'function') {
    throw new Error(`Okänd Plot-mark: ${spec.type}`);
  }
  return factory(spec.data ?? fallbackData ?? [], spec.options);
}

export const PlotChart: React.FC<{ spec: PlotSpec }> = ({ spec }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const renderPlot = () => {
      const width = Math.max(240, el.clientWidth || 320);

      try {
        const options: Plot.PlotOptions = {
          height: 210,
          style: {
            background: 'transparent',
            color: '#e4e4e7',
            fontSize: '11px',
          },
          ...(spec.options as Plot.PlotOptions),
          width: (spec.options.width as number | undefined) ?? width,
          marks: spec.marks.map((mark) => createMark(mark, spec.data)),
        };

        el.replaceChildren(Plot.plot(options));
      } catch (err) {
        el.textContent = err instanceof Error ? err.message : 'Kunde inte rita grafen';
      }
    };

    renderPlot();
    const observer = new ResizeObserver(renderPlot);
    observer.observe(el);

    return () => {
      observer.disconnect();
      el.replaceChildren();
    };
  }, [spec]);

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/90 p-3 my-2">
      <div ref={containerRef} className="w-full overflow-x-auto" />
    </div>
  );
};
