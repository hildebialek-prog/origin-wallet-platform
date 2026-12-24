import type { DynamicInstruction, DynamicMode } from "./niumDynamicService";

export const preparationVersion = "nium-dynamic-financial-preparation-v2";
export const snapshotVersion = "nium-financial-snapshot-v2";
export const candidateExplanation = "Verified financial terms are unavailable. This preparation has not reserved or transferred funds. Payment confirmation is blocked.";
export type PreparationScope = {
  provider_account_id: number; balance_id: number; beneficiary_id: number; source_currency: "USD";
  destination_country: string; destination_currency: string; payout_rail: string;
  country_binding_version?: 2; beneficiary_country?: string; bank_country?: string | null;
};
export type PreparationOptions = PreparationScope & {
  contract_version: typeof preparationVersion; status: "CANDIDATE_ONLY";
  financial_authority: "UNVERIFIED"; confirmable: false; dispatch: "DENIED";
  currency_scales: Record<string, number>; supported_amount_modes: DynamicMode[]; reason_codes: string[];
};
export type PreparationInput = Omit<PreparationScope, "source_currency" | "country_binding_version" | "beneficiary_country" | "bank_country"> & {
  amount_mode: DynamicMode; entered_amount: string; instruction: DynamicInstruction;
};
export type PreparationQuoteRequest = PreparationInput & { client_reference: string };
export type PreparationReviewRequest = PreparationInput & {
  financial_snapshot_id: string; snapshot_version: typeof snapshotVersion;
  financial_fingerprint: string; instruction_fingerprint: string;
};
export type PreparationCandidate = PreparationScope & {
  contract_version: typeof preparationVersion; status: "UNAVAILABLE"; candidate_state: "CANDIDATE_ONLY";
  financial_authority: "UNVERIFIED"; confirmable: false; dispatch: "DENIED";
  financial_snapshot_id: string; snapshot_version: typeof snapshotVersion;
  financial_fingerprint: string; instruction_fingerprint: string;
  amount_mode: DynamicMode; entered_amount: string; fx_requirement: "NONE" | "REQUIRED";
  financial_valid_until: string | null;
  financial_values: {
    status: "UNKNOWN" | "ASSERTED_UNVERIFIED";
    principal: string | null; total_usd_debit: string | null; recipient_gross: string | null; recipient_net: string | null;
    fees: null | { type: string; amount: string; currency: string; payer: string; collection: string }[];
    fx: null | { quote_id: string; rate: string; source_amount: string; destination_amount: string; expires_at: string };
    origin_service_fee_usd: "0"; origin_fx_markup: "0";
  };
  reason_codes: string[];
};

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const code = (v: unknown, pattern: RegExp): v is string => typeof v === "string" && pattern.test(v);
// eslint-disable-next-line no-control-regex -- Security validation rejects U+0000-U+001F and U+007F in exact preparation text.
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 255 && v.trim() === v && !/[\u0000-\u001f\u007f]/.test(v);
const id = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const decimal = (v: unknown): v is string => code(v, /^(0|[1-9]\d*)(\.\d+)?$/) && v.length <= 128;
const time = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v));
const reasons = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => code(x, /^[a-z][a-z0-9_]{0,127}$/));
const mode = (v: unknown): v is DynamicMode => v === "SOURCE_AMOUNT" || v === "DESTINATION_AMOUNT";
const refusal = (v: Record<string, unknown>) => v.contract_version === preparationVersion && v.financial_authority === "UNVERIFIED" && v.confirmable === false && v.dispatch === "DENIED";
export const validCountryBinding = (v: Record<string, unknown>): boolean => {
  const keys = ["country_binding_version", "beneficiary_country", "bank_country"];
  if (!keys.some((key) => Object.prototype.hasOwnProperty.call(v, key))) return true; // Historical response.
  return keys.every((key) => Object.prototype.hasOwnProperty.call(v, key)) && v.country_binding_version === 2
    && code(v.beneficiary_country, /^[A-Z]{2}$/) && (v.bank_country === null || code(v.bank_country, /^[A-Z]{2}$/))
    && v.destination_country === (v.bank_country ?? v.beneficiary_country);
};
export const matchesPreparationCountries = (scope: PreparationScope, beneficiary: {
  country_code: string; bank_country_code?: string | null;
}): boolean => scope.country_binding_version === 2
  ? scope.beneficiary_country === beneficiary.country_code && scope.bank_country === (beneficiary.bank_country_code ?? null)
    && scope.destination_country === (beneficiary.bank_country_code ?? beneficiary.country_code)
  : scope.destination_country === beneficiary.country_code && (beneficiary.bank_country_code ?? beneficiary.country_code) === beneficiary.country_code;
const scoped = (v: Record<string, unknown>) => id(v.provider_account_id) && id(v.balance_id) && id(v.beneficiary_id)
  && validCountryBinding(v) && v.source_currency === "USD" && code(v.destination_country, /^[A-Z]{2}$/)
  && code(v.destination_currency, /^[A-Z]{3}$/) && code(v.payout_rail, /^[A-Z][A-Z0-9_]{0,63}$/);

// Runtime parsing is deliberately limited to the reviewed, nonexecutable contract.
export function parsePreparationOptions(value: unknown): PreparationOptions | null {
  if (!record(value) || !refusal(value) || !scoped(value) || value.status !== "CANDIDATE_ONLY"
    || !record(value.currency_scales) || !Array.isArray(value.supported_amount_modes)
    || !value.supported_amount_modes.length || !value.supported_amount_modes.every(mode)
    || new Set(value.supported_amount_modes).size !== value.supported_amount_modes.length || !reasons(value.reason_codes)
    || !Object.entries(value.currency_scales).every(([key, scale]) => /^[A-Z]{3}$/.test(key)
      && typeof scale === "number" && Number.isInteger(scale) && scale >= 0 && scale <= 8)
    || value.currency_scales.USD === undefined || value.currency_scales[String(value.destination_currency)] === undefined) return null;
  return value as PreparationOptions;
}

export function parsePreparationCandidate(value: unknown): PreparationCandidate | null {
  if (!record(value) || !refusal(value) || !scoped(value) || value.status !== "UNAVAILABLE" || value.candidate_state !== "CANDIDATE_ONLY"
    || value.snapshot_version !== snapshotVersion || !code(value.financial_snapshot_id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i)
    || !code(value.financial_fingerprint, /^[a-f0-9]{64}$/) || !code(value.instruction_fingerprint, /^[a-f0-9]{64}$/)
    || !mode(value.amount_mode) || !decimal(value.entered_amount) || /^0(?:\.0+)?$/.test(value.entered_amount)
    || value.fx_requirement !== (value.destination_currency === "USD" ? "NONE" : "REQUIRED")
    || !(value.financial_valid_until === null || time(value.financial_valid_until)) || !reasons(value.reason_codes)
    || !record(value.financial_values)) return null;
  const f = value.financial_values;
  if (!["UNKNOWN", "ASSERTED_UNVERIFIED"].includes(String(f.status)) || f.origin_service_fee_usd !== "0" || f.origin_fx_markup !== "0"
    || ![f.principal, f.total_usd_debit, f.recipient_gross, f.recipient_net].every((x) => x === null || decimal(x))) return null;
  if (f.fees !== null && (!Array.isArray(f.fees) || !f.fees.every((x) => record(x) && text(x.type)
    && decimal(x.amount) && code(x.currency, /^[A-Z]{3}$/) && text(x.payer) && text(x.collection)))) return null;
  if ((f.status === "UNKNOWN") !== (f.fees === null)) return null;
  if (value.fx_requirement === "NONE" && f.fx !== null) return null;
  if (f.fx !== null && (!record(f.fx) || !text(f.fx.quote_id) || !decimal(f.fx.rate) || /^0(?:\.0+)?$/.test(f.fx.rate)
    || !decimal(f.fx.source_amount) || !decimal(f.fx.destination_amount) || !time(f.fx.expires_at))) return null;
  return value as PreparationCandidate;
}

export function preparationAmountError(amount: string, scale: number | undefined): string {
  if (scale === undefined) return "The authoritative currency precision is unavailable.";
  if (!/^(0|[1-9]\d{0,11})(\.\d{1,8})?$/.test(amount) || /^0(?:\.0+)?$/.test(amount)) return "Enter an exact positive amount, up to 12 integer and 8 decimal digits.";
  const fraction = (amount.split(".")[1] ?? "").replace(/0+$/, "");
  return fraction.length > scale ? `Enter an exact amount with up to ${scale} decimal places.` : "";
}

export const samePreparationInput = (candidate: PreparationCandidate | import("./niumDynamicVerified").VerifiedPayment | import("./niumDynamicVerified").ReferencePayment, input: PreparationInput) => {
  const normalize = (v: string) => v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v;
  return candidate.provider_account_id === input.provider_account_id && candidate.balance_id === input.balance_id
    && candidate.beneficiary_id === input.beneficiary_id && candidate.destination_country === input.destination_country
    && candidate.destination_currency === input.destination_currency && candidate.payout_rail === input.payout_rail
    && candidate.amount_mode === input.amount_mode && candidate.entered_amount === normalize(input.entered_amount);
};
