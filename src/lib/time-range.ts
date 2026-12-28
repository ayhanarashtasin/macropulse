export const TIME_RANGES = ["6M", "1Y", "3Y", "5Y", "10Y", "MAX"] as const;
export type TimeRangeKey = (typeof TIME_RANGES)[number];

export function parseTimeRange(value?: string | null): TimeRangeKey {
  const normalized = value?.toUpperCase();
  return TIME_RANGES.find((range) => range === normalized) ?? "10Y";
}
