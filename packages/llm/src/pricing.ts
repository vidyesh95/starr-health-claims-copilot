export const MODELS = {
  fast: "gemini-3.5-flash-lite",
  escalation: "gemini-3.8-flash",
  backup: "gemini-helium",
} as const;

/** USD per 1M tokens. */
const PRICES: Record<string, { input: number; output: number }> = {
  [MODELS.fast]: { input: 0.3, output: 2.5 },
  [MODELS.escalation]: { input: 0.75, output: 3.75 },
  [MODELS.backup]: { input: 1.5, output: 7.5 },
};

export function costInr(model: string, inputTokens: number, outputTokens: number, usdInr: number): number {
  // An unknown model is priced like the dearest one, so spend is never understated.
  const price = PRICES[model] ?? PRICES[MODELS.backup]!;
  return ((inputTokens * price.input + outputTokens * price.output) / 1_000_000) * usdInr;
}
