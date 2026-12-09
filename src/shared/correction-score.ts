export interface CorrectionScore {
  total: number;
  days: Record<string, number>;
}

export const scoreKey = "gramilk:correction-score";
export const emptyScore: CorrectionScore = { total: 0, days: {} };

export function localDay(date = new Date()): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0")).join("-");
}
