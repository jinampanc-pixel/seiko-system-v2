export const LABEL_ALIGNMENT_KEY = "seiko:label-print-offset-x-mm:v1";
export const DEFAULT_LABEL_PRINT_OFFSET = -2;
export function normalizeLabelOffset(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(-5, Math.min(5, Math.round(number * 4) / 4)) : 0;
}
export function readLabelPrintOffset(): number {
  try { return normalizeLabelOffset(localStorage.getItem(LABEL_ALIGNMENT_KEY) ?? DEFAULT_LABEL_PRINT_OFFSET); } catch { return DEFAULT_LABEL_PRINT_OFFSET; }
}
export function saveLabelPrintOffset(value: number): void {
  localStorage.setItem(LABEL_ALIGNMENT_KEY, String(normalizeLabelOffset(value)));
  window.dispatchEvent(new Event("seiko:label-print-alignment"));
}
