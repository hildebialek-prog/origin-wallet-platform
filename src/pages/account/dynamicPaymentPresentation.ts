import { ApiRequestError } from "@/services/apiClient";
import type { Beneficiary } from "@/services/moneyMovementService";
import type { DynamicOptions, DynamicTransfer } from "@/services/niumDynamicService";
import { beneficiaryDestinationCountryCode } from "@/lib/beneficiaryCountry";

export const dynamicCustomerMessages = {
  unavailable: "This receiving account is currently unavailable for this transfer.",
  temporary: "We couldn't retrieve the transfer details. Please try again.",
  expired: "Your exchange rate has expired. Please refresh your quote.",
  authorityExpired: "Your reviewed transfer terms have expired. Please refresh and review them again.",
  changed: "Your transfer details have changed. Please refresh your quote and review it again.",
  insufficient: "Your available USD balance is insufficient for this transfer.",
  uncertain: "Your transfer status is being checked. Please do not submit another transfer.",
};

const reasonMessages: Record<string, string> = {};
reasonMessages.dynamic_quote_expired = dynamicCustomerMessages.expired;
reasonMessages.dynamic_confirmation_evidence_expired = dynamicCustomerMessages.authorityExpired;
for (const reason of ["dynamic_financial_terms_changed", "dynamic_review_binding_changed", "dynamic_quote_binding_changed"]) reasonMessages[reason] = dynamicCustomerMessages.changed;
for (const reason of ["dynamic_registered_account_customer_scope_unavailable", "dynamic_registered_account_payload_changed",
  "dynamic_corridor_unsupported", "dynamic_customer_corridor_not_permitted", "dynamic_customer_corridor_ambiguous",
  "dynamic_authority_rail_semantics_unsupported", "dynamic_pricing_corridor_unsupported"]) reasonMessages[reason] = dynamicCustomerMessages.unavailable;
for (const reason of ["dynamic_quote_already_consumed", "dynamic_wallet_has_unresolved_payout", "dynamic_transfer_status_unavailable"]) reasonMessages[reason] = dynamicCustomerMessages.uncertain;
reasonMessages.dynamic_insufficient_available_funds = dynamicCustomerMessages.insufficient;
reasonMessages.dynamic_payout_instruction_rejected = "Please check the payment purpose, source of funds and reference.";

// Codes and exception/provider text stay in technical state, never in customer copy.
export function dynamicReasonMessage(reasons: readonly string[]): string {
  if (reasons.some((reason) => reasonMessages[reason] === dynamicCustomerMessages.uncertain)) return dynamicCustomerMessages.uncertain;
  return [...new Set(reasons.map((reason) => reasonMessages[reason] ?? dynamicCustomerMessages.temporary))].join(" ")
    || dynamicCustomerMessages.temporary;
}

export function dynamicErrorMessage(error: unknown, uncertain = false): string {
  if (uncertain) return dynamicCustomerMessages.uncertain;
  if (error instanceof ApiRequestError) {
    const reasons = error.payload?.reason_codes;
    if (Array.isArray(reasons) && reasons.length) return dynamicReasonMessage(reasons.filter((value): value is string => typeof value === "string"));
    if (error.status === 401 || error.status === 403) return "Please sign in again to continue your transfer.";
  }
  return dynamicCustomerMessages.temporary;
}

export function maskedDynamicAccount(account?: string | null): string {
  if (!account) return "Account details unavailable";
  return account.length > 4 ? `•••• ${account.slice(-4)}` : "••••";
}

// A name is never an ownership/grouping key. Each alternative is an independently
// registered ID explicitly associated with an available backend discovery tuple.
// Discovery still grants no quote, consent or execution permission for that ID.
export function dynamicReceivingAccountChoices(accounts: readonly Beneficiary[], selected: Beneficiary | null,
  options: DynamicOptions | null): Beneficiary[] {
  if (!selected || options?.beneficiary.id !== selected.id
    || options.beneficiary.currency !== selected.currency || options.beneficiary.country_code !== selected.country_code
    || beneficiaryDestinationCountryCode(options.beneficiary) !== beneficiaryDestinationCountryCode(selected)) return [];
  return accounts.filter((account) => account.provider_id === selected.provider_id
    && (selected.user_id === undefined || account.user_id === undefined || account.user_id === selected.user_id)
    && ["active", "approved", "verified"].includes(account.status.toLowerCase())
    && ["LOCAL", "SWIFT"].includes(account.payout_method ?? "")
    && options.discovered_corridors?.some((corridor) => corridor.customer_listing === "LISTED"
      && Array.isArray(corridor.reason_codes)
      && ((account.payout_method === "SWIFT") || (corridor.status === "QUOTE_REFERENCE_ONLY" && corridor.reason_codes.length === 0)
        || (corridor.status === "BLOCKED" && corridor.reason_codes.length > 0
          && corridor.reason_codes.every((reason) => reason === "dynamic_receiving_account_selection_required")))
      && corridor.receiving_account_ids.includes(account.id)
      && corridor.destination_country === beneficiaryDestinationCountryCode(account) && corridor.destination_currency === account.currency
      && corridor.payout_method === account.payout_method));
}

export function dynamicTransferMessage(transfer: DynamicTransfer): string {
  switch (transfer.status) {
    case "paid": return transfer.status_contract_version === "nium-dynamic-customer-status-v3"
      ? "Nium reported the payout paid and your wallet debit is reconciled. The final amount credited by the recipient's bank is not verified here."
      : "Your transfer is complete.";
    case "refunded": return "Your refund has been credited to your USD wallet.";
    case "returned": return transfer.return_funds_pending
      ? "Your transfer was returned. We are checking the refund; the amount credited may differ from the original transfer."
      : "Your transfer was returned. Any refund received is shown below.";
    case "cancelled": return "Your transfer was cancelled.";
    case "failed": case "requires_attention": return "This transfer needs attention. Please contact support before sending it again.";
    case "pending_provider_confirmation": return dynamicCustomerMessages.uncertain;
    case "reconciled": return "Your payment has been processed. Recipient delivery is still being checked.";
    default: return "Your transfer is being processed. Track its progress in Transactions.";
  }
}
