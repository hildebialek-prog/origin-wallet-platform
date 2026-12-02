import { requestApi } from "./apiClient";
import type { DynamicInstruction, DynamicTransfer } from "./niumDynamicService";
import type { PreparationInput, PreparationScope } from "./niumDynamicPreparation";

export const verifiedVersion = "nium-dynamic-verified-payment-v2";
export type VerifiedOptions = PreparationScope & {
  contract_version: typeof verifiedVersion; status: "PREPARATION_ONLY"; confirmable: false;
  supported_amount_modes: ("SOURCE_AMOUNT" | "DESTINATION_AMOUNT")[]; input_max_scale: 8;
};
export type VerifiedPayment = PreparationScope & {
  contract_version: typeof verifiedVersion; status: "VERIFIED" | "REVIEWED"; financial_authority: "VERIFIED";
  confirmable: boolean; dispatch: "AUTOMATIC_AFTER_CONFIRMATION"; authority_id: string; authority_fingerprint: string;
  review_fingerprint: string | null; instruction_fingerprint: string; instruction: DynamicInstruction;
  amount_mode: "SOURCE_AMOUNT" | "DESTINATION_AMOUNT"; entered_amount: string; currency_scales: Record<string, number>;
  financial_valid_until: string; fx_requirement: "REQUIRED"; reason_codes: string[];
  financial_values: { status: "VERIFIED"; principal: string; total_usd_debit: string; recipient_gross: string; recipient_net: string;
    provider_instruction: { amount: string; currency: string };
    fees: { id: string; type: string; amount: string; currency: string; payer: string; collection: string }[];
    fx: { quote_id: string; rate: string; source_amount: string; destination_amount: string; expires_at: string };
    origin_service_fee_usd: "0"; origin_fx_markup: "0";
    fee_absence?: { version: "NIUM_FX_ONLY_NO_SEPARATE_FEE_V1"; configuration_sha256: string;
      clarification: "NIUM_SUPPORT_1199310_OPERATOR_SUPPLIED_2026_12_02" };
  };
};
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
  && v.source_currency === "USD" && typeof v.destination_country === "string" && /^[A-Z]{2}$/.test(v.destination_country)
  && typeof v.destination_currency === "string" && /^[A-Z]{3}$/.test(v.destination_currency) && v.destination_currency !== "USD" && v.payout_rail === "LOCAL";
export function parseReferencePayment(v: unknown): ReferencePayment | null {
  const referenceAmount = (x: unknown): x is string => typeof x === "string" && x.length <= 64
    && /^(0|[1-9]\d*)(\.\d+)?$/.test(x) && !/^0(\.0+)?$/.test(x);
  if (!object(v) || !scope(v) || v.contract_version !== verifiedVersion || v.status !== "QUOTE_REFERENCE_ONLY"
    || v.financial_authority !== "UNVERIFIED" || v.confirmable !== false || v.dispatch !== "DENIED"
    || v.fees !== null || v.total_usd_debit !== null || v.financial_valid_until !== null
    || !["SOURCE_AMOUNT","DESTINATION_AMOUNT"].includes(String(v.amount_mode)) || !positive(v.entered_amount)
    || !object(v.instruction) || Object.keys(v.instruction).sort().join() !== "comment,purpose_code,source_of_funds"
    || !Object.values(v.instruction).every((x) => typeof x === "string" && x.trim() === x && x.length > 0 && new TextEncoder().encode(x).length <= 255 && !/[\u0000-\u001f\u007f]/.test(x))
    || !Array.isArray(v.reason_codes) || !v.reason_codes.length
    || !v.reason_codes.every((r) => typeof r === "string" && /^dynamic_[a-z0-9_]{1,85}$/.test(r)) || !object(v.quote)
    || typeof v.quote.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(v.quote.id)
    || !referenceAmount(v.quote.source_amount) || !referenceAmount(v.quote.destination_amount) || !timestamp(v.quote.expires_at)
    || typeof v.quote.rate !== "string" || v.quote.rate.length > 128 || !/^(0|[1-9]\d*)(\.\d+)?$/.test(v.quote.rate) || /^0(\.0+)?$/.test(v.quote.rate)) return null;
  // Return an audience allowlist; unexpected server evidence is never retained by the UI.
  return { contract_version: verifiedVersion, status: "QUOTE_REFERENCE_ONLY", financial_authority: "UNVERIFIED", confirmable: false, dispatch: "DENIED",
    provider_account_id: v.provider_account_id, balance_id: v.balance_id, beneficiary_id: v.beneficiary_id,
    source_currency: v.source_currency, destination_country: v.destination_country, destination_currency: v.destination_currency, payout_rail: v.payout_rail,
    amount_mode: v.amount_mode, entered_amount: v.entered_amount, instruction: v.instruction,
    fees: null, total_usd_debit: null, financial_valid_until: null, reason_codes: v.reason_codes,
    quote: { id: v.quote.id, source_amount: v.quote.source_amount, destination_amount: v.quote.destination_amount, rate: v.quote.rate, expires_at: v.quote.expires_at },
  } as ReferencePayment;
}
export function parseVerifiedOptions(v: unknown): VerifiedOptions | null {
  if (!object(v) || v.contract_version !== verifiedVersion || v.status !== "PREPARATION_ONLY" || v.confirmable !== false || !scope(v)
    || v.input_max_scale !== 8 || !Array.isArray(v.supported_amount_modes) || !v.supported_amount_modes.length
    || !v.supported_amount_modes.every((m) => ["SOURCE_AMOUNT","DESTINATION_AMOUNT"].includes(String(m)))
    || new Set(v.supported_amount_modes).size !== v.supported_amount_modes.length) return null;
  return v as VerifiedOptions;
}
export function parseVerifiedPayment(v: unknown): VerifiedPayment | null {
  if (!object(v) || !scope(v) || v.contract_version !== verifiedVersion || v.financial_authority !== "VERIFIED"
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
    || !Object.values(v.instruction).every((x) => typeof x === "string" && x.trim() === x && x.length > 0 && new TextEncoder().encode(x).length <= 255 && !/[\u0000-\u001f\u007f]/.test(x))
    || !object(v.financial_values)) return null;
  const f = v.financial_values;
  const fxOnly = object(f.fee_absence) && f.fee_absence.version === "NIUM_FX_ONLY_NO_SEPARATE_FEE_V1"
    && digest(f.fee_absence.configuration_sha256)
    && f.fee_absence.clarification === "NIUM_SUPPORT_1199310_OPERATOR_SUPPLIED_2026_12_02"
    && f.total_usd_debit === f.principal;
  if (f.fee_absence !== undefined && (!fxOnly || !Array.isArray(f.fees) || f.fees.length !== 0)) return null;
  if (f.status !== "VERIFIED" || ![f.principal,f.total_usd_debit,f.recipient_gross,f.recipient_net].every(positive)
    || v.entered_amount !== (v.amount_mode === "SOURCE_AMOUNT" ? f.total_usd_debit : f.recipient_net)
    || f.origin_service_fee_usd !== "0" || f.origin_fx_markup !== "0" || !object(f.provider_instruction)
    || !positive(f.provider_instruction.amount) || f.provider_instruction.currency !== (v.amount_mode === "SOURCE_AMOUNT" ? "USD" : v.destination_currency)
    || f.provider_instruction.amount !== (v.amount_mode === "SOURCE_AMOUNT" ? f.principal : f.recipient_net)
    || !Array.isArray(f.fees) || (!f.fees.length && !fxOnly) || !f.fees.every((fee) => object(fee) && typeof fee.id === "string" && !!fee.id
      && ["REMIT_BANK_FEE", "REMIT_BANK_FEE_LOCAL", "REMIT_BANK_FEE_SWIFT"].includes(String(fee.type)) && decimal(fee.amount) && fee.currency === "USD" && fee.payer === "SENDER" && fee.collection === "USD_WALLET_ADDITIONAL")
    || new Set(f.fees.map((fee) => fee.id)).size !== f.fees.length
    || !object(f.fx) || typeof f.fx.quote_id !== "string" || !f.fx.quote_id || !(typeof f.fx.rate === "string" && f.fx.rate.length <= 128 && /^(0|[1-9]\d*)(\.\d+)?$/.test(f.fx.rate) && !/^0(\.0+)?$/.test(f.fx.rate))
    || f.fx.source_amount !== f.principal || f.fx.destination_amount !== f.recipient_net || !timestamp(f.fx.expires_at)
    || Date.parse(v.financial_valid_until) > Date.parse(f.fx.expires_at)) return null;
  return v as VerifiedPayment;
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
