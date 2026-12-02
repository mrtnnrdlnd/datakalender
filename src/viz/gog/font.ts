const FONT_FAMILY = 'ui-sans-serif, system-ui, sans-serif';

/** CSS-typsnitt för canvas: `font(600, 9)` ger `600 9px ui-sans-serif, system-ui, sans-serif`. */
export function font(weight: 500 | 600 | 700, sizePx: number): string {
  return `${weight} ${sizePx}px ${FONT_FAMILY}`;
}
