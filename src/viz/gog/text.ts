/** Datavärde som kort text: 4.2, 12, 0.35 … */
export function formatValue(value: number, decimals: number): string {
  return String(Number(value.toFixed(decimals)));
}
