// What the licences of assets allow and ask for.

/** The licences for third-party assets, with or without a version. */
const THIRD_PARTY = /^(CC0|CC BY|CC BY-NC-SA)( \d\.\d)?$/;

export const isAllowedForThirdParty = (licence: string) =>
  THIRD_PARTY.test(licence);

/** All CC BY licences do, also those that need an exception. */
export const asksForCredit = (licence: string) => /^CC BY\b/.test(licence);
