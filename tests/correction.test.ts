import { describe, expect, it } from "vitest";
import { parseCorrectionResponse } from "../src/shared/correction";
import { endpointPermission, hasBuiltInEndpointPermission, isCloudProvider, parseEndpoint } from "../src/shared/settings";
import { correctionSuggestions, suggestionsFromCorrection } from "../src/shared/suggestions";
import { writingContext } from "../src/shared/writing-context";
import { wordsCorrected } from "../src/content/word-count";
import { normalizePreferences } from "../src/shared/writing-preferences";

describe("AI response validation", () => {
  it("accepts the required schema", () => expect(parseCorrectionResponse('{"correctedText":"It works.","summary":"Fixed punctuation."}', "it works")).toEqual({ correctedText: "It works.", summary: "Fixed punctuation." }));
  it("rejects non-JSON", () => expect(() => parseCorrectionResponse("hello", "hello")).toThrow("valid JSON"));
});
describe("provider privacy", () => {
  it("recognizes a local custom endpoint", () => expect(isCloudProvider({ provider:"custom", endpoint:"http://localhost:11434/v1", model:"x", apiKey:"", cloudConsent:false })).toBe(false));
  it("recognizes OpenRouter as cloud", () => expect(isCloudProvider({ provider:"openrouter", endpoint:"https://openrouter.ai/api/v1", model:"x:free", apiKey:"", cloudConsent:false })).toBe(true));
  it("requires consent for a remote endpoint even under a local provider label", () => {
    expect(isCloudProvider({ provider: "omniroute", endpoint: "https://grammar.example/v1", model: "x", apiKey: "", cloudConsent: false })).toBe(true);
  });
  it("scopes a custom grant to the chosen scheme and host", () => {
    const endpoint = parseEndpoint("https://grammar.example:9443/api/v1/");
    expect(endpointPermission(endpoint)).toEqual({ origins: ["https://grammar.example/*"] });
    expect(hasBuiltInEndpointPermission(endpoint)).toBe(false);
    expect(hasBuiltInEndpointPermission(parseEndpoint("http://localhost:20128/v1"))).toBe(true);
  });
  it.each(["file:///tmp/models", "https://name:secret@example.com/v1", "https://example.com/v1?token=123"])(
    "rejects invalid API base URL %s", (value) => expect(() => parseEndpoint(value)).toThrow("HTTP or HTTPS API base URL"),
  );
});
describe("suggestion ranges", () => {
  it("returns a replaceable range for changed text", () => {
    expect(suggestionsFromCorrection("I hav apples.", "I have apples.")).toEqual([{ id: "change-0", start: 2, end: 5, original: "hav", replacement: "have", category: "Correctness", reason: "Correct spelling, grammar, or punctuation." }]);
  });
  it("does not create a suggestion when the text matches", () => expect(suggestionsFromCorrection("No change.", "No change.")).toEqual([]));
});

describe("context-aware checks", () => {
  it("keeps the reported keyword phrase unchanged even if the model title-cases it", () => {
    const phrase = "amazon echo dot gen 1";
    const context = writingContext(phrase, false);
    expect(context).toBe("fragment");
    expect(correctionSuggestions(phrase, { correctedText: "Amazon Echo Dot Gen 1.", summary: "Capitalized names." }, context)).toEqual([]);
  });

  it("treats an identified search field as a query even if its text looks like prose", () => {
    expect(writingContext("where can i buy an amazon echo dot near me?", true)).toBe("query");
  });

  it("keeps real typo fixes in queries while removing forced capitalization and final punctuation", () => {
    const suggestions = correctionSuggestions("teh amazon echo", {
      correctedText: "the Amazon Echo.",
      summary: "Fixed spelling and capitalization.",
    }, "query");
    expect(suggestions.map(({ original, replacement }) => [original, replacement])).toEqual([["teh", "the"]]);
  });

  it("still corrects normal sentence capitalization and grammar in paragraphs", () => {
    const original = "i ordered a speaker.\n\nit work well.";
    expect(writingContext(original, false)).toBe("prose");
    const result = { correctedText: "I ordered a speaker.\n\nIt works well.", summary: "Fixed sentence grammar." };
    const applied = correctionSuggestions(original, result, "prose").reduceRight(
      (text, item) => text.slice(0, item.start) + item.replacement + text.slice(item.end), original);
    expect(applied).toBe(result.correctedText);
  });
});

describe("private correction score", () => {
  it("counts changed words and ignores punctuation-only changes", () => {
    expect(wordsCorrected("teh quick fox", "the quick fox")).toBe(1);
    expect(wordsCorrected("this are", "these were")).toBe(2);
    expect(wordsCorrected("hello", "hello!")).toBe(0);
    expect(wordsCorrected("നമസ്കാരം", "വന്ദനം")).toBe(1);
  });
  it("keeps older preference defaults and accepts multiple writing languages", () => {
    expect(normalizePreferences({}).languages).toEqual(["en-US"]);
    expect(normalizePreferences({ languages: ["en-IN", "ml", "ml", "hi"], detectLanguages: false }))
      .toMatchObject({ languages: ["en-IN", "ml", "hi"], detectLanguages: false, dictionary: false });
  });
});
