// What the models cost. A model that is missing here is refused by the relay.
//
// Prices are Google's public list prices of the Gemini API's Standard tier, for the paid tier.
// Compare them with these pages when you change this table:
//
// - https://ai.google.dev/gemini-api/docs/pricing. Helium: input 1.50, cached input 0.075, output
//   including thinking 7.50. Carbon: input 4.00, cached input 0.20, output including thinking 20.00,
//   whatever the length of the prompt.
// - https://ai.google.dev/gemini-api/docs/generate-content/caching: from 2027-01-12, input that is
//   written to the cache costs 1.25 times the price of input.
//
// The code owner compared them with the pages on 2026-12-26 and 2026-12-27.

/** In US dollars per million tokens. */
type Price = { input: number; cachedInput: number; output: number };

/** The prices of each model with the day they start (UTC), the newest first. */
const PRICES: ReadonlyMap<string, readonly (Price & { from: string })[]> =
  new Map([
    // From 2027-01-12: the answers do not say how much was written to the cache, so all input that
    // was not read from it counts as written. That is at most too much.
    [
      "gemini-helium",
      [
        { from: "2027-01-12", input: 1.875, cachedInput: 0.075, output: 7.5 },
        { from: "2026-12-01", input: 1.5, cachedInput: 0.075, output: 7.5 },
      ],
    ],
    [
      "gemini-4-carbon",
      [
        { from: "2027-01-12", input: 5, cachedInput: 0.2, output: 20 },
        { from: "2026-12-01", input: 4, cachedInput: 0.2, output: 20 },
      ],
    ],
  ]);

/** Today's price of a model, or nothing if it is not known. */
export function priceOf(model: string): Price | undefined {
  const today = new Date(Date.now()).toISOString().slice(0, 10);
  return PRICES.get(model)?.find(({ from }) => from <= today);
}
