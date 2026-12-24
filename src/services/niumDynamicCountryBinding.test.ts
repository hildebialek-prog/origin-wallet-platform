import { describe, expect, it } from "vitest";
import { verifiedInput, verifiedPayment } from "@/test/niumCustomerFlowFixtures";
import { matchesPreparationCountries, validCountryBinding } from "./niumDynamicPreparation";
import { parseVerifiedOptions, parseVerifiedPayment, type VerifiedOptions } from "./niumDynamicVerified";

const countries = { country_binding_version: 2 as const, beneficiary_country: "HK", bank_country: "SG" };
const options = (rail: "LOCAL" | "SWIFT" = "LOCAL"): VerifiedOptions => ({
  provider_account_id: 2, balance_id: 3, beneficiary_id: 4, source_currency: "USD",
  destination_country: "SG", destination_currency: "SGD", payout_rail: rail, ...countries,
  contract_version: rail === "LOCAL" ? "nium-dynamic-verified-payment-v2" : "nium-dynamic-verified-payment-v3",
  status: "PREPARATION_ONLY", confirmable: false, supported_amount_modes: ["SOURCE_AMOUNT"], input_max_scale: 8,
});

describe("Dynamic country bindings", () => {
  it.each(["LOCAL", "SWIFT"] as const)("retains both countries in %s options and verified terms", (rail) => {
    expect(parseVerifiedOptions(options(rail))).toMatchObject(countries);
    const input = { ...verifiedInput, destination_country: "SG", destination_currency: "SGD", payout_rail: rail };
    const terms = { ...verifiedPayment(input), ...countries, currency_scales: { USD: 2, SGD: 2 } };
    expect(parseVerifiedPayment(terms)).toMatchObject(countries);
    expect(matchesPreparationCountries(options(rail), { country_code: "HK", bank_country_code: "SG" })).toBe(true);
  });

  it.each([
    { country_code: "DE", bank_country_code: "SG" },
    { country_code: "HK", bank_country_code: "NZ" },
    { country_code: "HK", bank_country_code: null },
  ])("rejects a changed country fact: %j", (payee) => {
    expect(matchesPreparationCountries(options(), payee)).toBe(false);
  });

  it.each([
    { country_binding_version: 99 }, { country_binding_version: "2" },
    { beneficiary_country: null }, { bank_country: "" }, { destination_country: "HK" },
  ])("rejects a malformed extension: %j", (change) => {
    expect(parseVerifiedOptions({ ...options(), ...change })).toBeNull();
  });

  it("rejects partial extensions and preserves historical same-country responses", () => {
    const partial = { ...options() };
    delete partial.bank_country;
    expect(parseVerifiedOptions(partial)).toBeNull();
    const historical = verifiedPayment();
    expect(parseVerifiedPayment(historical)).not.toBeNull();
    expect(matchesPreparationCountries(historical, { country_code: "GB", bank_country_code: null })).toBe(true);
    expect(matchesPreparationCountries(historical, { country_code: "HK", bank_country_code: "GB" })).toBe(false);
  });

  it("binds null fallback separately from an explicit same-country bank", () => {
    const fallback = { ...options(), bank_country: null, destination_country: "HK" };
    expect(validCountryBinding(fallback)).toBe(true);
    expect(matchesPreparationCountries(fallback, { country_code: "HK", bank_country_code: null })).toBe(true);
    expect(matchesPreparationCountries(fallback, { country_code: "HK", bank_country_code: "HK" })).toBe(false);
  });
});
