import { requestApi } from "./apiClient";
import { validCountryBinding } from "./niumDynamicPreparation";
import type { PreparationInput, PreparationScope } from "./niumDynamicPreparation";

export type QuoteOnlyInput = Omit<PreparationInput, "instruction">;
export type QuoteOnly = QuoteOnlyInput & PreparationScope & {
  contract_version: "nium-dynamic-quote-only-v1"; status: "QUOTE_ONLY";
  source_currency: "USD"; financial_authority: "UNVERIFIED"; confirmable: false; dispatch: "DENIED";
  source_amount_semantics: "REFERENCE_PRINCIPAL_NOT_TOTAL_DEBIT";
  destination_amount_semantics: "REFERENCE_PAYOUT_NOT_RECIPIENT_NET";
  quote: { id: string; source_amount: string; destination_amount: string; rate: string; expires_at: string };
  principal_usd: null; fees: null; total_usd_debit: null; instructed_payout: null; recipient_net: null;
  financial_valid_until: null; origin_service_fee_usd: "0"; origin_fx_markup: "0";
  net_amount_guarantee: "NOT_GUARANTEED"; reason_codes: ["dynamic_quote_only_not_executable"];
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const positive = (v: unknown): v is string => typeof v === "string" && v.length <= 64
  && /^(0|[1-9]\d*)(\.\d+)?$/.test(v) && !/^0(\.0+)?$/.test(v);
const normalize = (v: string) => v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v;
export function parseQuoteOnly(v: unknown): QuoteOnly | null {
  if (!object(v) || !validCountryBinding(v) || v.contract_version !== "nium-dynamic-quote-only-v1" || v.status !== "QUOTE_ONLY"
    || v.source_currency !== "USD" || v.financial_authority !== "UNVERIFIED" || v.confirmable !== false || v.dispatch !== "DENIED"
    || ![v.provider_account_id, v.balance_id, v.beneficiary_id].every((n) => Number.isSafeInteger(n) && Number(n) > 0)
    || typeof v.destination_country !== "string" || !/^[A-Z]{2}$/.test(v.destination_country)
    || typeof v.destination_currency !== "string" || !/^[A-Z]{3}$/.test(v.destination_currency) || v.destination_currency === "USD"
    || !["LOCAL", "SWIFT"].includes(String(v.payout_rail)) || !["SOURCE_AMOUNT", "DESTINATION_AMOUNT"].includes(String(v.amount_mode))
    || typeof v.entered_amount !== "string" || !/^(0|[1-9]\d{0,11})(\.\d{1,8})?$/.test(v.entered_amount) || !positive(v.entered_amount)
    || v.source_amount_semantics !== "REFERENCE_PRINCIPAL_NOT_TOTAL_DEBIT" || v.destination_amount_semantics !== "REFERENCE_PAYOUT_NOT_RECIPIENT_NET"
    || [v.principal_usd, v.fees, v.total_usd_debit, v.instructed_payout, v.recipient_net, v.financial_valid_until].some((x) => x !== null)
    || v.origin_service_fee_usd !== "0" || v.origin_fx_markup !== "0" || v.net_amount_guarantee !== "NOT_GUARANTEED"
    || !Array.isArray(v.reason_codes) || v.reason_codes.length !== 1 || v.reason_codes[0] !== "dynamic_quote_only_not_executable"
    || !object(v.quote) || typeof v.quote.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(v.quote.id)
    || !positive(v.quote.source_amount) || !positive(v.quote.destination_amount) || !positive(v.quote.rate)
    || typeof v.quote.expires_at !== "string" || !/^\d{4}-\d\d-\d\dT.*Z$/.test(v.quote.expires_at) || !Number.isFinite(Date.parse(v.quote.expires_at))) return null;
  if (normalize(v.entered_amount) !== normalize(v.amount_mode === "SOURCE_AMOUNT" ? v.quote.source_amount : v.quote.destination_amount)) return null;
  // Keep only public quote fields; server evidence/authority selectors are never hydrated.
  return Object.fromEntries(["contract_version", "status", "source_currency", "financial_authority", "confirmable", "dispatch",
    "provider_account_id", "balance_id", "beneficiary_id", ...(v.country_binding_version === 2 ? ["country_binding_version", "beneficiary_country", "bank_country"] : []), "destination_country", "destination_currency", "payout_rail", "amount_mode", "entered_amount",
    "source_amount_semantics", "destination_amount_semantics", "principal_usd", "fees", "total_usd_debit", "instructed_payout", "recipient_net",
    "financial_valid_until", "origin_service_fee_usd", "origin_fx_markup", "net_amount_guarantee", "reason_codes"].map((k) => [k, v[k]])
    .concat([["quote", { id: v.quote.id, source_amount: v.quote.source_amount, destination_amount: v.quote.destination_amount,
      rate: v.quote.rate, expires_at: v.quote.expires_at }]])) as QuoteOnly;
}
export const sameQuoteOnlyInput = (q: QuoteOnly, input: QuoteOnlyInput) =>
  ["provider_account_id", "balance_id", "beneficiary_id", "destination_country", "destination_currency", "payout_rail", "amount_mode"]
    .every((k) => q[k as keyof QuoteOnlyInput] === input[k as keyof QuoteOnlyInput])
  && q.entered_amount === normalize(input.entered_amount);
export async function dynamicQuoteOnly(auth: { userId: string; token: string }, body: QuoteOnlyInput, signal?: AbortSignal): Promise<QuoteOnly> {
  const result = await requestApi<unknown>(`/user/users/${encodeURIComponent(auth.userId)}/nium/dynamic-payouts/quote-only`, {
    method: "POST", token: auth.token, body, signal,
  });
  const parsed = parseQuoteOnly(result);
  if (!parsed || !sameQuoteOnlyInput(parsed, body)) throw new Error("The quote does not match this payment.");
  return parsed;
}
