import type { Beneficiary } from "@/services/moneyMovementService";
import type { DynamicMode, DynamicOptions, DynamicTransfer } from "@/services/niumDynamicService";
import type { PreparationInput } from "@/services/niumDynamicPreparation";
import type { QuoteOnly, QuoteOnlyInput } from "@/services/niumDynamicQuoteOnly";
import type { LocalVerifiedPayment, ReferencePayment, VerifiedConfirmation, VerifiedOptions } from "@/services/niumDynamicVerified";
import { paymentBeneficiary, verifiedInput } from "./niumCustomerFlowFixtures";

// Synthetic public contracts only. These fixtures make no claim about live corridor admission.
export const dynamicBeneficiary: Beneficiary = { ...paymentBeneficiary, full_name: "GBP Payee" };
export const dynamicInput: PreparationInput = { ...verifiedInput, entered_amount: "1000" };
export const normalizeDynamicAmount = (amount: string) => amount.includes(".") ? amount.replace(/0+$/, "").replace(/\.$/, "") : amount;
const scope = (input: QuoteOnlyInput) => ({ provider_account_id: input.provider_account_id, balance_id: input.balance_id,
  beneficiary_id: input.beneficiary_id, destination_country: input.destination_country, destination_currency: input.destination_currency,
  payout_rail: input.payout_rail });
export const dynamicVerifiedOptions = (payee: Beneficiary = dynamicBeneficiary, modes: DynamicMode[] = ["SOURCE_AMOUNT", "DESTINATION_AMOUNT"]): VerifiedOptions => ({
  ...scope(dynamicInput), beneficiary_id: payee.id, destination_country: payee.bank_country_code || payee.country_code,
  destination_currency: payee.currency, payout_rail: payee.payout_method,
  contract_version: payee.payout_method === "SWIFT" ? "nium-dynamic-verified-payment-v3" : "nium-dynamic-verified-payment-v2",
  source_currency: "USD", status: "PREPARATION_ONLY", confirmable: false, input_max_scale: 8, supported_amount_modes: modes,
});
export const dynamicOptionsFixture = (payee: Beneficiary = dynamicBeneficiary): DynamicOptions => ({
  beneficiary: { id: payee.id, name: payee.full_name, currency: payee.currency, country_code: payee.country_code,
    bank_country_code: payee.bank_country_code },
  status: "PREPARATION_ONLY", reason_codes: [], verified_preparation: dynamicVerifiedOptions(payee),
  quote_availability: { status: "QUOTE_REFERENCE_ONLY", destination_currencies: [payee.currency], reason_codes: [] },
});
export function dynamicRateFixture(input: QuoteOnlyInput = dynamicInput, expires = new Date(Date.now() + 300000).toISOString()): QuoteOnly {
  return { ...scope(input), amount_mode: input.amount_mode, entered_amount: normalizeDynamicAmount(input.entered_amount),
    source_currency: "USD", contract_version: "nium-dynamic-quote-only-v1", status: "QUOTE_ONLY", financial_authority: "UNVERIFIED",
    confirmable: false, dispatch: "DENIED", source_amount_semantics: "REFERENCE_PRINCIPAL_NOT_TOTAL_DEBIT",
    destination_amount_semantics: "REFERENCE_PAYOUT_NOT_RECIPIENT_NET", principal_usd: null, fees: null, total_usd_debit: null,
    instructed_payout: null, recipient_net: null, financial_valid_until: null, origin_service_fee_usd: "0", origin_fx_markup: "0",
    net_amount_guarantee: "NOT_GUARANTEED", reason_codes: ["dynamic_quote_only_not_executable"],
    quote: { id: "reference-fx", source_amount: input.amount_mode === "SOURCE_AMOUNT" ? input.entered_amount : "1000.00",
      destination_amount: input.amount_mode === "DESTINATION_AMOUNT" ? input.entered_amount : "784.00", rate: "0.784", expires_at: expires } };
}
export function dynamicVerifiedFixture(input: PreparationInput = dynamicInput, expires = new Date(Date.now() + 300000).toISOString(),
  amounts = { principal: "980", total: "1000", destination: "784" }): LocalVerifiedPayment {
  return { ...scope(input), payout_rail: "LOCAL", source_currency: "USD", amount_mode: input.amount_mode,
    entered_amount: normalizeDynamicAmount(input.entered_amount), instruction: input.instruction,
    contract_version: "nium-dynamic-verified-payment-v2", status: "VERIFIED", financial_authority: "VERIFIED", confirmable: false,
    dispatch: "AUTOMATIC_AFTER_CONFIRMATION", authority_id: "11111111-1111-4111-8111-111111111111", authority_fingerprint: "a".repeat(64),
    instruction_fingerprint: "b".repeat(64), review_fingerprint: null, financial_valid_until: expires,
    currency_scales: { USD: 2, [input.destination_currency]: 2 }, fx_requirement: "REQUIRED", reason_codes: [],
    financial_values: { status: "VERIFIED", principal: amounts.principal, total_usd_debit: amounts.total,
      recipient_gross: amounts.destination, recipient_net: amounts.destination,
      provider_instruction: { amount: input.amount_mode === "SOURCE_AMOUNT" ? amounts.principal : amounts.destination,
        currency: input.amount_mode === "SOURCE_AMOUNT" ? "USD" : input.destination_currency },
      fees: [{ id: "fee-1", type: "REMIT_BANK_FEE_LOCAL", amount: "20", currency: "USD", payer: "SENDER", collection: "USD_WALLET_ADDITIONAL" }],
      fx: { quote_id: "verified-fx", rate: "0.8", source_amount: amounts.principal, destination_amount: amounts.destination, expires_at: expires },
      origin_service_fee_usd: "0", origin_fx_markup: "0" } };
}
export const dynamicReviewedFixture = (quote = dynamicVerifiedFixture()): LocalVerifiedPayment => ({
  ...quote, status: "REVIEWED", confirmable: true, review_fingerprint: "c".repeat(64),
});
export const dynamicReferenceFixture = (input = dynamicInput, expires = new Date(Date.now() + 300000).toISOString()): ReferencePayment => ({
  ...scope(input), source_currency: "USD", contract_version: "nium-dynamic-verified-payment-v2", status: "QUOTE_REFERENCE_ONLY",
  amount_mode: input.amount_mode, entered_amount: normalizeDynamicAmount(input.entered_amount), instruction: input.instruction,
  financial_authority: "UNVERIFIED", confirmable: false, dispatch: "DENIED", fees: null, total_usd_debit: null,
  financial_valid_until: null, reason_codes: ["dynamic_fee_plan_missing"], quote: dynamicRateFixture(input, expires).quote,
});
export const savedDynamicConfirmation: VerifiedConfirmation = { ...dynamicInput,
  authority_id: "11111111-1111-4111-8111-111111111111", authority_fingerprint: "a".repeat(64),
  review_fingerprint: "c".repeat(64), client_reference: "DYN-retained-confirmation", accepted: true };
export const dynamicTransferFixture = (status: DynamicTransfer["status"] = "processing", request = savedDynamicConfirmation): DynamicTransfer => ({
  id: "22222222-2222-4222-8222-222222222222", beneficiary: { id: request.beneficiary_id, country_code: request.destination_country },
  client_reference: request.client_reference, source_currency: "USD", destination_currency: request.destination_currency,
  amount_mode: request.amount_mode, payout_rail: "LOCAL", execution_contract_version: 2, status_contract_version: "nium-dynamic-customer-status-v2",
  total_usd_debit: "1000", principal: { currency: "USD", amount: "980" }, included_fee: { currency: "USD", amount: "20" },
  destination_amount: { currency: request.destination_currency, amount: "784" }, status, can_resubmit: false,
  actual_debit_usd: status === "paid" || status === "reconciled" ? "1000" : null, actual_refund_usd: "0", refunds: [],
  financial_state: status === "paid" || status === "reconciled" ? "settled" : "pending",
  financial_reconciled: status === "paid" || status === "reconciled", quote_expires_at: new Date(Date.now() + 300000).toISOString(), message: `Provider state: ${status}`,
});
