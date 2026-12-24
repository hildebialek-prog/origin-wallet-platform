import { requestApi } from "./apiClient";
import type { NiumBeneficiaryRequirements } from "./moneyMovementService";

type Auth = { userId: string; token: string };
export type DynamicBeneficiarySelection = {
  destination_country?: string; destination_currency?: string; payout_method?: string;
  beneficiary_type?: string; country_code?: string;
};
export type DynamicBeneficiaryOptions = Omit<NiumBeneficiaryRequirements, "dimensions"> & {
  dimensions?: Record<string, string>;
  provider_id: number; provider_account_id: number; source_currency: "USD";
  countries: string[]; currencies: string[]; payout_methods: string[];
  selection: { beneficiary_country: string | null; destination_country: string | null;
    destination_currency: string | null; payout_method: string | null; beneficiary_type: string | null };
  status: string; expires_at: string; registration_eligible: boolean; confirmable: false;
  eligibility_scope: "BENEFICIARY_REQUIREMENTS_ONLY";
};

export async function getDynamicBeneficiaryOptions(auth: Auth, selection: DynamicBeneficiarySelection, signal?: AbortSignal) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(selection)) if (value) query.set(key, value);
  const value = await requestApi<DynamicBeneficiaryOptions>(
    `/user/users/${encodeURIComponent(auth.userId)}/beneficiaries/dynamic-options?${query}`, { token: auth.token, signal });
  const lists = [[value?.countries, /^[A-Z]{2}$/], [value?.currencies, /^[A-Z]{3}$/], [value?.payout_methods, /^(LOCAL|SWIFT)$/]] as const;
  if (!value || value.source_currency !== "USD" || value.confirmable !== false
    || value.eligibility_scope !== "BENEFICIARY_REQUIREMENTS_ONLY" || !value.selection
    || !Number.isSafeInteger(value.provider_id) || !Number.isSafeInteger(value.provider_account_id)
    || !lists.every(([list, pattern]) => Array.isArray(list) && list.every((item) => typeof item === "string" && pattern.test(item)))
    || !Number.isFinite(Date.parse(value.expires_at))) throw new Error("Beneficiary options unavailable.");
  const expected = { beneficiary_country: selection.country_code, destination_country: selection.destination_country,
    destination_currency: selection.destination_currency, payout_method: selection.payout_method, beneficiary_type: selection.beneficiary_type };
  if (!Object.entries(expected).every(([key, selected]) => value.selection[key] === (selected || null)))
    throw new Error("Beneficiary selection changed.");
  return value;
}

export type PaymentPipeline = "AUTO" | "STANDARD" | "DYNAMIC_VERIFIED";
type Endpoint = { method: string; url: string; query?: { client_reference: string } };
export type PaymentFlowResolution = {
  contract_version: "nium-unified-payment-flow-v1"; beneficiary_id: number; provider_id: number;
  source_currency: "USD"; destination_currency: string; destination_country: string; payout_method: string;
  payment_flow: "SAME_CURRENCY" | "CROSS_CURRENCY";
  pipeline: "UNSUPPORTED" | "STANDARD" | "STANDARD_SGD_LOCAL" | "DYNAMIC_VERIFIED";
  readiness: string; next_action: string; reason_codes: string[];
  verified_quote_required: boolean; independent_admin_approval_required: boolean;
  payment_authorized: false; confirmable: false; execution_ready: false; financial_authority: "NOT_EVALUATED";
  balance_id?: number; provider_account_id?: number; transfer_id?: number;
  endpoints: Record<string, Endpoint>; contract_version_required?: string;
};

// Fixed adapters below already implement these URLs. Never dispatch credentials to a URL supplied by a response.
export function resolvedPaymentAction(value: PaymentFlowResolution | null, userId: string): "standard" | "sgd" | "dynamic" | "transfer" | "outcome" | "unavailable" {
  if (!value) return "unavailable";
  const base = `/api/user/users/${encodeURIComponent(userId)}`;
  const has = (key: string, method: string, path: string) => value.endpoints?.[key]?.method === method && value.endpoints[key].url === base + path;
  if (value.readiness === "EXISTING_TRANSFER" && value.next_action === "VIEW_TRANSFER" && Number.isSafeInteger(value.transfer_id)
    && has("details", "GET", `/transfers/${value.transfer_id}`)) return "transfer";
  if (value.pipeline === "DYNAMIC_VERIFIED" && value.readiness === "CONFIRMATION_OUTCOME_REQUIRED" && value.next_action === "GET_CONFIRMATION_OUTCOME"
    && has("confirmation_outcome", "GET", "/nium/dynamic-payouts/financial-v2/verified/confirmation-outcome")
    && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(value.endpoints.confirmation_outcome.query?.client_reference ?? "")) return "outcome";
  if (value.contract_version !== "nium-unified-payment-flow-v1" || value.source_currency !== "USD"
    || value.payment_authorized !== false || value.confirmable !== false || value.execution_ready !== false
    || value.financial_authority !== "NOT_EVALUATED" || !Number.isSafeInteger(value.balance_id) || value.balance_id! <= 0
    || !Number.isSafeInteger(value.provider_account_id) || value.provider_account_id! <= 0) return "unavailable";
  if (value.pipeline === "STANDARD" && value.payment_flow === "SAME_CURRENCY" && value.destination_currency === "USD"
    && value.readiness === "CUSTOMER_SUBMIT_REQUIRED" && value.next_action === "CREATE_STANDARD_TRANSFER"
    && value.payout_method === "SWIFT" && value.independent_admin_approval_required && !value.verified_quote_required
    && has("create", "POST", "/transfers") && has("submit", "POST", "/transfers/{transfer_id}/submit")) return "standard";
  if (value.pipeline === "STANDARD_SGD_LOCAL" && value.payment_flow === "CROSS_CURRENCY"
    && value.readiness === "STANDARD_REVIEW_REQUIRED" && value.next_action === "REVIEW_STANDARD_SGD"
    && value.independent_admin_approval_required && !value.verified_quote_required
    && has("review", "POST", "/transfers/review") && has("create", "POST", "/transfers")) return "sgd";
  if (value.pipeline === "DYNAMIC_VERIFIED" && value.payment_flow === "CROSS_CURRENCY" && value.destination_currency !== "USD"
    && ["LOCAL", "SWIFT"].includes(value.payout_method) && value.readiness === "VERIFIED_QUOTE_REQUIRED" && value.next_action === "REQUEST_VERIFIED_QUOTE"
    && value.verified_quote_required && !value.independent_admin_approval_required
    && value.contract_version_required === (value.payout_method === "SWIFT" ? "nium-dynamic-verified-payment-v3" : "nium-dynamic-verified-payment-v2")
    && [["quote", "quotes"], ["review", "reviews"], ["confirm", "confirm"]].every(([key, path]) =>
      has(key, "POST", `/nium/dynamic-payouts/financial-v2/verified/${path}`))) return "dynamic";
  return "unavailable";
}

export function paymentFlowMessage(value: PaymentFlowResolution): string {
  const messages: Record<string, string> = {
    beneficiary_inactive: "This beneficiary is not currently eligible for payments.",
    beneficiary_registration_required: "This beneficiary must be registered before making a payment. Open Beneficiaries to complete registration.",
    source_wallet_binding_unavailable: "Your USD wallet could not be verified. Refresh your balances before continuing.",
    customer_or_wallet_unavailable: "Your payment account or USD wallet is currently unavailable. Please retry or contact support.",
    standard_payment_admission_unavailable: "This USD SWIFT payment could not be admitted. Refresh the beneficiary details and retry. If it remains unavailable, ask support to check payment permission and provider requirements.",
    standard_admin_approval_unavailable: "Independent Admin approval is currently unavailable. Contact support before submitting this payment.",
    standard_currency_or_corridor_unsupported: "Standard payments require a supported USD SWIFT receiving account. Check the selected currency and payment method.",
    same_currency_dynamic_unsupported: "Use Standard for USD to USD SWIFT payments. Dynamic requires different source and destination currencies.",
    beneficiary_requirements_unavailable: "Beneficiary requirements could not be verified. Please retry before continuing.",
    beneficiary_corridor_unsupported: "This country, currency and payment method combination is not supported.",
    dynamic_split_country_unsupported: "Dynamic payments are unavailable when beneficiary residence and bank destination countries differ.",
    dynamic_customer_capability_evidence_expired: "Payment availability information expired. Select the beneficiary again to refresh it.",
    dynamic_customer_corridors_unavailable: "Supported payment destinations are temporarily unavailable. Please try again later.",
    dynamic_client_corridor_pagination_incomplete: "Supported payment destinations could not be fully verified. Please retry later.",
    dynamic_wallet_has_unresolved_payout: "A previous payment still needs review. Check its original reference before sending another payment.",
    payment_selection_changed: "Your payment details changed. Select the beneficiary again before continuing.",
  };
  return value.reason_codes.map((code) => Object.prototype.hasOwnProperty.call(messages, code) ? messages[code] : undefined).find(Boolean)
    ?? "This payment is currently unavailable. Check the beneficiary details or try again later.";
}

export async function resolveNiumPaymentFlow(auth: Auth, input: { beneficiary_id: number; balance_id?: number; pipeline?: PaymentPipeline;
  transfer_id?: number; client_reference?: string }, signal?: AbortSignal) {
  const query = new URLSearchParams({ source_currency: "USD", pipeline: "AUTO" });
  for (const [key, value] of Object.entries(input)) if (value !== undefined) query.set(key, String(value));
  const result = await requestApi<PaymentFlowResolution>(`/user/users/${encodeURIComponent(auth.userId)}/nium/payment-flow?${query}`,
    { token: auth.token, signal });
  if (!result || result.contract_version !== "nium-unified-payment-flow-v1" || result.beneficiary_id !== input.beneficiary_id
    || result.source_currency !== "USD" || result.payment_authorized !== false || result.confirmable !== false || result.execution_ready !== false
    || result.financial_authority !== "NOT_EVALUATED" || !Array.isArray(result.reason_codes)
    || !result.reason_codes.every((code) => typeof code === "string")) throw new Error("Payment routing unavailable.");
  return result;
}
