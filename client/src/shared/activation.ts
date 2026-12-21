export const MIN_THRESHOLD_DB = -60;
export const MAX_THRESHOLD_DB = -10;
export const DEFAULT_THRESHOLD_DB = -38;

export function normalizeThresholdDb(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_THRESHOLD_DB;
  return Math.min(MAX_THRESHOLD_DB, Math.max(MIN_THRESHOLD_DB, Math.round(value)));
}
