import { requestApi } from "./apiClient";
import type { DynamicInstruction, DynamicTransfer } from "./niumDynamicService";
import { validCountryBinding } from "./niumDynamicPreparation";
import type { PreparationCandidate, PreparationInput, PreparationScope } from "./niumDynamicPreparation";

export const verifiedVersion = "nium-dynamic-verified-payment-v2";
export const swiftVerifiedVersion = "nium-dynamic-verified-payment-v3";
export const swiftDisclosure = "SWIFT charges are shared (SHA). Intermediary or correspondent banks may deduct charges from this payout. The final amount credited to the recipient is not guaranteed.";
export const swiftCharge = {
  effective_type: "SHA", wire_mode: "OMIT_PROVIDER_DEFAULT",
  contract_reference: "NIUM_OPENAPI_2026_11_23#/components/schemas/Payout/properties/swiftFeeType",
  snapshot_sha256: "8c300162f0b71426bbb8ee6f03f05353ffb67ee326f47c07d57e26a751a5a084",
} as const;
export type SwiftFinancialFields = {
  financial_semantics_version: "NIUM_SWIFT_SHA_PAYOUT_V1"; quoted_destination_amount: string;
  destination_amount_semantics: "INSTRUCTED_PAYOUT"; recipient_net: null;
  net_amount_guarantee: "NOT_GUARANTEED"; intermediary_deductions: "UNKNOWN_MAY_REDUCE_PAYOUT";
  swift_fee: typeof swiftCharge; disclosure_version: "SWIFT_SHA_NET_UNCERTAIN_V1";
};
export type VerifiedOptions = PreparationScope & {
  contract_version: typeof verifiedVersion | typeof swiftVerifiedVersion; status: "PREPARATION_ONLY"; confirmable: false;
  supported_amount_modes: ("SOURCE_AMOUNT" | "DESTINATION_AMOUNT")[]; input_max_scale: 8;
};
type VerifiedPaymentCommon = PreparationScope & { status: "VERIFIED" | "REVIEWED"; financial_authority: "VERIFIED";
  confirmable: boolean; dispatch: "AUTOMATIC_AFTER_CONFIRMATION"; authority_id: string; authority_fingerprint: string;
  review_fingerprint: string | null; instruction_fingerprint: string; instruction: DynamicInstruction;
  amount_mode: "SOURCE_AMOUNT" | "DESTINATION_AMOUNT"; entered_amount: string; currency_scales: Record<string, number>;
  financial_valid_until: string; fx_requirement: "REQUIRED"; reason_codes: string[];
};
type FinancialValuesCommon = {
  status: "VERIFIED"; principal: string; total_usd_debit: string;
  provider_instruction: { amount: string; currency: string };
  fees: { id: string; type: string; amount: string; currency: string; payer: string; collection: string }[];
  fx: { quote_id: string; rate: string; source_amount: string; destination_amount: string; expires_at: string };
  origin_service_fee_usd: "0"; origin_fx_markup: "0";
};
type PublicFeeProof = { configuration_sha256: string; clarification: "NIUM_SUPPORT_1199310_OPERATOR_SUPPLIED_2026_12_02" };
export type LocalVerifiedPayment = VerifiedPaymentCommon & {
  contract_version: typeof verifiedVersion; payout_rail: "LOCAL";
  financial_values: FinancialValuesCommon & { recipient_gross: string; recipient_net: string;
    fee_absence?: PublicFeeProof & { version: "NIUM_FX_ONLY_NO_SEPARATE_FEE_V1" } };
};
export type SwiftVerifiedPayment = VerifiedPaymentCommon & {
  contract_version: typeof swiftVerifiedVersion; payout_rail: "SWIFT";
  financial_values: FinancialValuesCommon & SwiftFinancialFields & {
    fee_absence: PublicFeeProof & { version: "NIUM_FX_ONLY_WALLET_FEES_V2"; fee_scope: "WALLET_ONLY"; swift_fee: typeof swiftCharge } };
};
export type VerifiedPayment = LocalVerifiedPayment | SwiftVerifiedPayment;
// Retain the nonexecutable candidate comparison path as well as validated V2/V3 terms.
type FinancialValues = VerifiedPayment["financial_values"] | PreparationCandidate["financial_values"];
export function sameFinancialValues(left: FinancialValues, right: FinancialValues): boolean {
  const leftAncestors = new WeakSet<object>();
  const rightAncestors = new WeakSet<object>();
  const equal = (a: unknown, b: unknown): boolean => {
    if (a === null || b === null) return a === b;
    if (typeof a !== typeof b) return false;
    if (typeof a === "string" || typeof a === "boolean") return a === b;
    if (typeof a === "number") return Number.isFinite(a) && Number.isFinite(b) && Object.is(a, b);
    if (typeof a !== "object" || typeof b !== "object") return false;
    const array = Array.isArray(a);
    if (array !== Array.isArray(b)) return false;
    const plain = (value: object) => Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null;
    if (array ? Object.getPrototypeOf(a) !== Array.prototype || Object.getPrototypeOf(b) !== Array.prototype
      || a.length !== (b as unknown[]).length : !plain(a) || !plain(b)) return false;
    if (leftAncestors.has(a) || rightAncestors.has(b)) return false;
    const keys = (value: object) => Reflect.ownKeys(value).filter((key) => !array || key !== "length");
    const aKeys = keys(a), bKeys = keys(b);
    if (aKeys.length !== bKeys.length || (array && aKeys.length !== a.length)) return false;
    leftAncestors.add(a); rightAncestors.add(b);
    try {
      return aKeys.every((key) => {
        if (typeof key !== "string") return false;
        // Arrays must be dense JSON lists, with no additional own properties.
        if (array && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= a.length)) return false;
        const x = Object.getOwnPropertyDescriptor(a, key), y = Object.getOwnPropertyDescriptor(b, key);
        return !!x && !!y && x.enumerable && y.enumerable && "value" in x && "value" in y && equal(x.value, y.value);
      });
    } finally {
      leftAncestors.delete(a); rightAncestors.delete(b);
    }
  };
  // Unsupported objects, accessors, cycles and non-JSON scalars never authorize review.
  try { return equal(left, right); } catch { return false; }
}
export const verifiedDestination = (v: VerifiedPayment): string => v.payout_rail === "SWIFT"
  ? v.financial_values.quoted_destination_amount : v.financial_values.recipient_net;
export type ReferencePayment = PreparationScope & {
  contract_version: typeof verifiedVersion; status: "QUOTE_REFERENCE_ONLY"; financial_authority: "UNVERIFIED";
  confirmable: false; dispatch: "DENIED"; amount_mode: "SOURCE_AMOUNT" | "DESTINATION_AMOUNT"; entered_amount: string;
  instruction: DynamicInstruction; fees: null; total_usd_debit: null; financial_valid_until: null; reason_codes: string[];
  quote: { id: string; source_amount: string; destination_amount: string; rate: string; expires_at: string };
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const decimal = (v: unknown): v is string => typeof v === "string" && /^(0|[1-9]\d{0,11})(\.\d{1,8})?$/.test(v);
const positive = (v: unknown): v is string => decimal(v) && !/^0(\.0+)?$/.test(v);
const digest = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const timestamp = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT.*Z$/.test(v) && Number.isFinite(Date.parse(v));
const scope = (v: Record<string, unknown>) => [v.provider_account_id,v.balance_id,v.beneficiary_id].every((id) => Number.isSafeInteger(id) && Number(id) > 0)
  && validCountryBinding(v) && v.source_currency === "USD" && typeof v.destination_country === "string" && /^[A-Z]{2}$/.test(v.destination_country)
  && typeof v.destination_currency === "string" && /^[A-Z]{3}$/.test(v.destination_currency) && v.destination_currency !== "USD" && ((v.payout_rail === "LOCAL" && v.contract_version === verifiedVersion)
    || (v.payout_rail === "SWIFT" && v.contract_version === swiftVerifiedVersion));
const exactKeys = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).sort().join() === [...keys].sort().join();
export const swiftFieldKeys = ["financial_semantics_version","quoted_destination_amount","destination_amount_semantics","recipient_net",
  "net_amount_guarantee","intermediary_deductions","swift_fee","disclosure_version"];
const swiftOnlyKeys = swiftFieldKeys.filter((key) => key !== "recipient_net");
export const validSwiftCharge = (v: unknown) => object(v) && exactKeys(v, Object.keys(swiftCharge))
  && Object.entries(swiftCharge).every(([k,x]) => v[k] === x);
export const validSwiftFields = (v: unknown): v is SwiftFinancialFields => object(v)
  && v.financial_semantics_version === "NIUM_SWIFT_SHA_PAYOUT_V1" && positive(v.quoted_destination_amount)
  && v.destination_amount_semantics === "INSTRUCTED_PAYOUT" && v.recipient_net === null
  && v.net_amount_guarantee === "NOT_GUARANTEED" && v.intermediary_deductions === "UNKNOWN_MAY_REDUCE_PAYOUT"
  && validSwiftCharge(v.swift_fee) && v.disclosure_version === "SWIFT_SHA_NET_UNCERTAIN_V1"
  && !("recipient_gross" in v);
export function parseReferencePayment(v: unknown): ReferencePayment | null {
  const referenceAmount = (x: unknown): x is string => typeof x === "string" && x.length <= 64
    && /^(0|[1-9]\d*)(\.\d+)?$/.test(x) && !/^0(\.0+)?$/.test(x);
  if (!object(v) || !scope(v) || v.contract_version !== verifiedVersion || v.status !== "QUOTE_REFERENCE_ONLY"
    || v.financial_authority !== "UNVERIFIED" || v.confirmable !== false || v.dispatch !== "DENIED"
    || v.fees !== null || v.total_usd_debit !== null || v.financial_valid_until !== null
    || !["SOURCE_AMOUNT","DESTINATION_AMOUNT"].includes(String(v.amount_mode)) || !positive(v.entered_amount)
    || !object(v.instruction) || Object.keys(v.instruction).sort().join() !== "comment,purpose_code,source_of_funds"
    // eslint-disable-next-line no-control-regex -- Security validation rejects U+0000-U+001F and U+007F in reference-only instructions.
    || !Object.values(v.instruction).every((x) => typeof x === "string" && x.trim() === x && x.length > 0 && new TextEncoder().encode(x).length <= 255 && !/[\u0000-\u001f\u007f]/.test(x))
    || !Array.isArray(v.reason_codes) || !v.reason_codes.length
    || !v.reason_codes.every((r) => typeof r === "string" && /^dynamic_[a-z0-9_]{1,85}$/.test(r)) || !object(v.quote)
    || typeof v.quote.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(v.quote.id)
    || !referenceAmount(v.quote.source_amount) || !referenceAmount(v.quote.destination_amount) || !timestamp(v.quote.expires_at)
    || typeof v.quote.rate !== "string" || v.quote.rate.length > 128 || !/^(0|[1-9]\d*)(\.\d+)?$/.test(v.quote.rate) || /^0(\.0+)?$/.test(v.quote.rate)) return null;
  // Return an audience allowlist; unexpected server evidence is never retained by the UI.
  return { contract_version: verifiedVersion, status: "QUOTE_REFERENCE_ONLY", financial_authority: "UNVERIFIED", confirmable: false, dispatch: "DENIED",
    provider_account_id: v.provider_account_id, balance_id: v.balance_id, beneficiary_id: v.beneficiary_id,
    ...(v.country_binding_version === 2 ? { country_binding_version: 2, beneficiary_country: v.beneficiary_country, bank_country: v.bank_country } : {}),
    source_currency: v.source_currency, destination_country: v.destination_country, destination_currency: v.destination_currency, payout_rail: v.payout_rail,
    amount_mode: v.amount_mode, entered_amount: v.entered_amount, instruction: v.instruction,
    fees: null, total_usd_debit: null, financial_valid_until: null, reason_codes: v.reason_codes,
    quote: { id: v.quote.id, source_amount: v.quote.source_amount, destination_amount: v.quote.destination_amount, rate: v.quote.rate, expires_at: v.quote.expires_at },
  } as ReferencePayment;
}
export function parseVerifiedOptions(v: unknown): VerifiedOptions | null {
  if (!object(v) || ![verifiedVersion, swiftVerifiedVersion].includes(String(v.contract_version)) || v.status !== "PREPARATION_ONLY" || v.confirmable !== false || !scope(v)
    || v.input_max_scale !== 8 || !Array.isArray(v.supported_amount_modes) || !v.supported_amount_modes.length
    || !v.supported_amount_modes.every((m) => ["SOURCE_AMOUNT","DESTINATION_AMOUNT"].includes(String(m)))
    || new Set(v.supported_amount_modes).size !== v.supported_amount_modes.length) return null;
  return v as VerifiedOptions;
}
export function parseVerifiedPayment(v: unknown): VerifiedPayment | null {
  if (!object(v) || !scope(v) || ![verifiedVersion, swiftVerifiedVersion].includes(String(v.contract_version)) || v.financial_authority !== "VERIFIED"
    || !["VERIFIED","REVIEWED"].includes(String(v.status)) || v.confirmable !== (v.status === "REVIEWED")
    || v.dispatch !== "AUTOMATIC_AFTER_CONFIRMATION" || typeof v.authority_id !== "string"
    || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v.authority_id)
    || !digest(v.authority_fingerprint) || !digest(v.instruction_fingerprint)
    || (v.status === "REVIEWED" ? !digest(v.review_fingerprint) : v.review_fingerprint !== null)
    || !["SOURCE_AMOUNT","DESTINATION_AMOUNT"].includes(String(v.amount_mode)) || !positive(v.entered_amount)
    || v.fx_requirement !== "REQUIRED" || !timestamp(v.financial_valid_until) || !object(v.currency_scales)
    || !Object.entries(v.currency_scales).every(([key,n]) => /^[A-Z]{3}$/.test(key) && typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 8)
    || v.currency_scales.USD !== 2 || v.currency_scales[String(v.destination_currency)] === undefined
    || !Array.isArray(v.reason_codes) || v.reason_codes.length || !object(v.instruction)
    || Object.keys(v.instruction).sort().join() !== "comment,purpose_code,source_of_funds"
    // eslint-disable-next-line no-control-regex -- Security validation rejects U+0000-U+001F and U+007F in verified instructions.
    || !Object.values(v.instruction).every((x) => typeof x === "string" && x.trim() === x && x.length > 0 && new TextEncoder().encode(x).length <= 255 && !/[\u0000-\u001f\u007f]/.test(x))
    || !object(v.financial_values)) return null;
  const f = v.financial_values;
  const swift = v.payout_rail === "SWIFT";
  if (swift ? !validSwiftFields(f) : Object.keys(f).some((key) => swiftOnlyKeys.includes(key))) return null;
  const destination = swift ? f.quoted_destination_amount : f.recipient_net;
  const fxOnly = object(f.fee_absence) && f.fee_absence.version === (swift ? "NIUM_FX_ONLY_WALLET_FEES_V2" : "NIUM_FX_ONLY_NO_SEPARATE_FEE_V1")
    && (!swift || (exactKeys(f.fee_absence, ["version","configuration_sha256","clarification","fee_scope","swift_fee"])
      && f.fee_absence.fee_scope === "WALLET_ONLY" && validSwiftCharge(f.fee_absence.swift_fee)))
    && digest(f.fee_absence.configuration_sha256)
    && f.fee_absence.clarification === "NIUM_SUPPORT_1199310_OPERATOR_SUPPLIED_2026_12_02"
    && f.total_usd_debit === f.principal;
  if (swift && (!fxOnly || !exactKeys(f, ["status","principal","total_usd_debit","provider_instruction","fees","fx","origin_service_fee_usd","origin_fx_markup","fee_absence",...swiftFieldKeys]))) return null;
  if (f.fee_absence !== undefined && (!fxOnly || !Array.isArray(f.fees) || f.fees.length !== 0)) return null;
  if (f.status !== "VERIFIED" || ![f.principal,f.total_usd_debit,destination].every(positive) || (!swift && !positive(f.recipient_gross))
    || v.entered_amount !== (v.amount_mode === "SOURCE_AMOUNT" ? f.total_usd_debit : destination)
    || f.origin_service_fee_usd !== "0" || f.origin_fx_markup !== "0" || !object(f.provider_instruction)
    || !positive(f.provider_instruction.amount) || f.provider_instruction.currency !== (v.amount_mode === "SOURCE_AMOUNT" ? "USD" : v.destination_currency)
    || f.provider_instruction.amount !== (v.amount_mode === "SOURCE_AMOUNT" ? f.principal : destination)
    || !Array.isArray(f.fees) || (!f.fees.length && !fxOnly) || !f.fees.every((fee) => object(fee) && typeof fee.id === "string" && !!fee.id
      && ["REMIT_BANK_FEE", "REMIT_BANK_FEE_LOCAL", "REMIT_BANK_FEE_SWIFT"].includes(String(fee.type)) && decimal(fee.amount) && fee.currency === "USD" && fee.payer === "SENDER" && fee.collection === "USD_WALLET_ADDITIONAL")
    || new Set(f.fees.map((fee) => fee.id)).size !== f.fees.length
    || !object(f.fx) || typeof f.fx.quote_id !== "string" || !f.fx.quote_id || !(typeof f.fx.rate === "string" && f.fx.rate.length <= 128 && /^(0|[1-9]\d*)(\.\d+)?$/.test(f.fx.rate) && !/^0(\.0+)?$/.test(f.fx.rate))
    || f.fx.source_amount !== f.principal || f.fx.destination_amount !== destination || !timestamp(f.fx.expires_at)
    || Date.parse(v.financial_valid_until) > Date.parse(f.fx.expires_at)) return null;
  if (swift) {
    const fits = (x: unknown, n: unknown) => typeof x === "string" && typeof n === "number"
      && ((x.split(".")[1] ?? "").replace(/0+$/, "").length <= n);
    if (!exactKeys(f.provider_instruction,["amount","currency"]) || !exactKeys(f.fx,["quote_id","rate","source_amount","destination_amount","expires_at"])
      || !exactKeys(v.currency_scales,["USD",String(v.destination_currency)]) || !/^[A-Za-z0-9_-]{1,100}$/.test(f.fx.quote_id)
      || !fits(f.principal, 2) || !fits(destination, v.currency_scales[String(v.destination_currency)])
      || !fits(f.provider_instruction.amount, 2)) return null;
    // Audience allowlist: never retain extra internal evidence at the trusted-response boundary.
    return Object.fromEntries(["contract_version","status","financial_authority","confirmable","dispatch","authority_id",
      "authority_fingerprint","review_fingerprint","instruction_fingerprint","instruction","amount_mode","entered_amount",
      "currency_scales","financial_valid_until","fx_requirement","reason_codes","financial_values","provider_account_id",
      "balance_id","beneficiary_id",...(v.country_binding_version === 2 ? ["country_binding_version","beneficiary_country","bank_country"] : []),"source_currency","destination_country","destination_currency","payout_rail"].map((k) => [k,v[k]])) as SwiftVerifiedPayment;
  }
  return v as LocalVerifiedPayment;
}
export const isVerifiedPayment = (v: unknown): v is VerifiedPayment => parseVerifiedPayment(v) !== null;
export const sameVerifiedInstruction = (v: VerifiedPayment, input: PreparationInput) =>
  Object.entries(input.instruction).every(([key,value]) => v.instruction[key as keyof DynamicInstruction] === value);
export type VerifiedReviewRequest = PreparationInput & { authority_id: string; authority_fingerprint: string };
export type VerifiedConfirmation = VerifiedReviewRequest & { client_reference: string; review_fingerprint: string; accepted: true };
type Auth = { userId: string; token: string };
const base = (auth: Auth) => `/user/users/${encodeURIComponent(auth.userId)}/nium/dynamic-payouts/financial-v2/verified`;
async function prepare(auth: Auth, operation: "quotes" | "reviews", body: PreparationInput & { authority_id?: string; authority_fingerprint?: string; client_reference?: string }, signal?: AbortSignal) {
  const result = await requestApi<unknown>(`${base(auth)}/${operation}`, { method: "POST", token: auth.token, body, signal });
  const parsed = parseVerifiedPayment(result);
  if (!parsed || parsed.status !== (operation === "quotes" ? "VERIFIED" : "REVIEWED")) throw new Error("Unsupported verified payment response.");
  return parsed;
}
export const verifiedQuote = async (auth: Auth, body: PreparationInput & { client_reference: string }, signal?: AbortSignal): Promise<VerifiedPayment | ReferencePayment> => {
  const result = await requestApi<unknown>(`${base(auth)}/quotes`, { method: "POST", token: auth.token, body, signal });
  const parsed = parseVerifiedPayment(result) ?? parseReferencePayment(result);
  if (!parsed || (parsed.status !== "VERIFIED" && parsed.status !== "QUOTE_REFERENCE_ONLY")) throw new Error("Unsupported verified payment response.");
  return parsed;
};
export const verifiedReview = (auth: Auth, body: VerifiedReviewRequest, signal?: AbortSignal) => prepare(auth,"reviews",body,signal);
export const verifiedConfirm = (auth: Auth, body: VerifiedConfirmation) => requestApi<DynamicTransfer>(`${base(auth)}/confirm`, { method: "POST", token: auth.token, body });
