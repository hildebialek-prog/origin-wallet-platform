import type { PaymentFlowResolution } from "@/services/niumCustomerFlow";
import type { Beneficiary } from "@/services/moneyMovementService";
import type { PreparationInput } from "@/services/niumDynamicPreparation";
import { swiftCharge, type VerifiedPayment } from "@/services/niumDynamicVerified";

export const paymentBeneficiary: Beneficiary = { id: 4, provider_id: 10, beneficiary_type: "individual", full_name: "Test recipient",
  country_code: "GB", bank_country_code: "GB", currency: "GBP", payout_method: "LOCAL", status: "active" };
export function standardSwiftBeneficiary(destination: string): Beneficiary {
  return { ...paymentBeneficiary, country_code: "HK", bank_country_code: destination, currency: "USD", payout_method: "SWIFT", beneficiary_type: "business", is_registered: true,
    ...(destination === "BH" ? { standard_usd_swift_admission: { allowed: true, reason: null, expires_at: new Date(Date.now() + 60000).toISOString(),
      beneficiary_id: 4, provider_id: 10, company_country: "HK", destination_country: "BH", source_currency: "USD", destination_currency: "USD", payout_method: "SWIFT" } } : {}) };
}
export function paymentResolution(payee = paymentBeneficiary, pipeline: PaymentFlowResolution["pipeline"] = "DYNAMIC_VERIFIED"): PaymentFlowResolution {
  const base = "/api/user/users/12";
  const verified = base + "/nium/dynamic-payouts/financial-v2/verified";
  const dynamic = pipeline === "DYNAMIC_VERIFIED", sgd = pipeline === "STANDARD_SGD_LOCAL";
  return { contract_version: "nium-unified-payment-flow-v1", beneficiary_id: payee.id, provider_id: payee.provider_id,
    source_currency: "USD", destination_currency: payee.currency, destination_country: payee.bank_country_code || payee.country_code,
    payout_method: payee.payout_method, payment_flow: payee.currency === "USD" ? "SAME_CURRENCY" : "CROSS_CURRENCY",
    pipeline, readiness: dynamic ? "VERIFIED_QUOTE_REQUIRED" : sgd ? "STANDARD_REVIEW_REQUIRED" : "CUSTOMER_SUBMIT_REQUIRED",
    next_action: dynamic ? "REQUEST_VERIFIED_QUOTE" : sgd ? "REVIEW_STANDARD_SGD" : "CREATE_STANDARD_TRANSFER",
    reason_codes: [], verified_quote_required: dynamic, independent_admin_approval_required: !dynamic,
    payment_authorized: false, confirmable: false, execution_ready: false, financial_authority: "NOT_EVALUATED",
    balance_id: 3, provider_account_id: 2,
    ...(dynamic ? { contract_version_required: payee.payout_method === "SWIFT" ? "nium-dynamic-verified-payment-v3" : "nium-dynamic-verified-payment-v2" } : {}),
    endpoints: dynamic ? { quote: { method: "POST", url: verified + "/quotes" }, review: { method: "POST", url: verified + "/reviews" },
      confirm: { method: "POST", url: verified + "/confirm" }, confirmation_outcome: { method: "GET", url: verified + "/confirmation-outcome" } }
      : { create: { method: "POST", url: base + "/transfers" }, ...(sgd ? { review: { method: "POST", url: base + "/transfers/review" } }
        : { submit: { method: "POST", url: base + "/transfers/{transfer_id}/submit" } }) } };
}
export const verifiedInput: PreparationInput = { provider_account_id: 2, balance_id: 3, beneficiary_id: 4,
  destination_country: "GB", destination_currency: "GBP", payout_rail: "LOCAL", amount_mode: "SOURCE_AMOUNT", entered_amount: "10",
  instruction: { purpose_code: "IR005", source_of_funds: "Salary", comment: "Invoice" } };
export function verifiedPayment(input = verifiedInput, reviewed = false, expires = new Date(Date.now() + 300000).toISOString()): VerifiedPayment {
  const swift = input.payout_rail === "SWIFT";
  return { ...input, source_currency: "USD", contract_version: swift ? "nium-dynamic-verified-payment-v3" : "nium-dynamic-verified-payment-v2",
    status: reviewed ? "REVIEWED" : "VERIFIED", financial_authority: "VERIFIED", confirmable: reviewed, dispatch: "AUTOMATIC_AFTER_CONFIRMATION",
    authority_id: "11111111-1111-4111-8111-111111111111", authority_fingerprint: "a".repeat(64), instruction_fingerprint: "b".repeat(64),
    review_fingerprint: reviewed ? "c".repeat(64) : null, financial_valid_until: expires, fx_requirement: "REQUIRED", reason_codes: [],
    currency_scales: { USD: 2, GBP: 2 }, financial_values: {
      status: "VERIFIED", principal: "10", total_usd_debit: "10", provider_instruction: {
        amount: input.amount_mode === "SOURCE_AMOUNT" ? "10" : "8", currency: input.amount_mode === "SOURCE_AMOUNT" ? "USD" : "GBP" },
      fees: [], fx: { quote_id: "test-fx", rate: "0.8", source_amount: "10", destination_amount: "8", expires_at: expires },
      origin_service_fee_usd: "0", origin_fx_markup: "0", fee_absence: {
        version: swift ? "NIUM_FX_ONLY_WALLET_FEES_V2" : "NIUM_FX_ONLY_NO_SEPARATE_FEE_V1", configuration_sha256: "d".repeat(64),
        clarification: "NIUM_SUPPORT_1199310_OPERATOR_SUPPLIED_2026_12_02", ...(swift ? { fee_scope: "WALLET_ONLY", swift_fee: swiftCharge } : {}) },
      ...(swift ? { financial_semantics_version: "NIUM_SWIFT_SHA_PAYOUT_V1", quoted_destination_amount: "8", destination_amount_semantics: "INSTRUCTED_PAYOUT",
        recipient_net: null, net_amount_guarantee: "NOT_GUARANTEED", intermediary_deductions: "UNKNOWN_MAY_REDUCE_PAYOUT", swift_fee: swiftCharge,
        disclosure_version: "SWIFT_SHA_NET_UNCERTAIN_V1" } : { recipient_gross: "8", recipient_net: "8" }) } } as VerifiedPayment;
}
