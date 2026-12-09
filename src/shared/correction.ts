import type { CorrectionResult } from "./types";

export function parseCorrectionResponse(content: string, originalText: string): CorrectionResult {
  let value: unknown;
  try { value = JSON.parse(content); } catch { throw new Error("The AI response was not valid JSON."); }
  if (!value || typeof value !== "object") throw new Error("The AI response has an invalid shape.");
  const record = value as Record<string, unknown>;
  if (typeof record.correctedText !== "string" || typeof record.summary !== "string") {
    throw new Error("The AI response is missing correctedText or summary.");
  }
  if (record.correctedText.length > Math.max(originalText.length * 3, 50000)) {
    throw new Error("The correction is unexpectedly large and was rejected.");
  }
  return { correctedText: record.correctedText, summary: record.summary };
}
