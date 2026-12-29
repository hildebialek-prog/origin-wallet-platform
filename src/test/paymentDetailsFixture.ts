import type { PaymentDetails } from "@/lib/paymentDetails";

/** Synthetic display fixtures. No real customer, provider or bank evidence. */
export function paymentDetailsFixture(): PaymentDetails {
  return {
    version: "payment-details-v1", record_kind: "dynamic", transaction_id: "dynamic:11111111-1111-4111-8111-111111111111",
    status: "completed", direction: "debit", client_reference: "client-reference-001",
    timestamps: { created_at: "2026-12-01T01:00:00.000000Z", payment_created_at: "2026-12-01T01:00:00.000000Z",
      booked_at: "2026-12-02T02:00:00.000000Z", value_date: "2026-12-02", submitted_at: "2026-12-01T01:01:00.000000Z" },
    sender: { name: null, account_display: null, account_kind: "wallet", currency: "USD" },
    beneficiary: { name: null, bank_country: null, destination_country: "GB", bank_name: null, account_display: null, routing_display: null },
    amounts: { source_principal: { amount: "100", currency: "USD" }, actual_principal: { amount: "100.01", currency: "USD" },
      authorized_debit: { amount: "100.3", currency: "USD" }, posted_debit: { amount: "100.30", currency: "USD" },
      destination: { amount: "80", currency: "GBP" }, recipient_credited: null, recorded: null },
    destination_amount_basis: "instructed_payout", fees: { agreed: [{ amount: "0.3", currency: "USD" }], actual: [{ amount: "0.29", currency: "USD" }] },
    exchange_rate: { agreed: { rate: "0.8", source_currency: "USD", destination_currency: "GBP" }, executed: null },
    pay_with: "origin_wallet", transfer_method: "LOCAL", payment_reference: "Historical payment comment", purpose_code: "IR005",
    provider_payment_reference: "provider-order-001", provider_transfer_reference: null, disclosures: [],
    provenance: { record: null, financial_terms: "bound_dynamic_consent", actual_financials: "retained_financial_receipt",
      instruction: "bound_dynamic_consent", beneficiary: "not_retained", destination: "instructed_payout" },
  };
}

export function sgdDetailsFixture(): PaymentDetails {
  const d = paymentDetailsFixture();
  return { ...d, record_kind: "legacy_payment", transaction_id: "PAY-42", client_reference: "sgd-client-reference",
    sender: { name: null, account_display: null, account_kind: null, currency: "USD" },
    beneficiary: { name: "Historical recipient", bank_country: null, destination_country: "SG", bank_name: "Historical bank",
      account_display: "•••• 1234", routing_display: null },
    amounts: { source_principal: { amount: "5", currency: "USD" }, actual_principal: null,
      authorized_debit: { amount: "5", currency: "USD" }, posted_debit: null, destination: null, recipient_credited: null, recorded: null },
    destination_amount_basis: null, fees: { agreed: [{ amount: "0", currency: "USD" }], actual: null },
    exchange_rate: { agreed: { rate: "1.31", source_currency: "USD", destination_currency: "SGD" }, executed: null }, pay_with: null,
    provenance: { record: null, financial_terms: "retained_sgd_business_confirmation", actual_financials: "unavailable",
      instruction: "retained_sgd_acceptance", beneficiary: "retained_sgd_acceptance", destination: null } };
}

/** Synthetic shape emitted by BF42.03; no bank account or historical VA is verified. */
export function creditDetailsFixture(): PaymentDetails {
  const d = paymentDetailsFixture();
  return { ...d, record_kind: "provider_transaction", transaction_id: "51", direction: "credit", client_reference: null,
    sender: { name: null, account_display: null, account_kind: null, currency: "USD" },
    beneficiary: { name: null, bank_country: null, destination_country: null, bank_name: null, account_display: null, routing_display: null },
    amounts: { source_principal: null, actual_principal: null, authorized_debit: null, posted_debit: null,
      destination: null, recipient_credited: null, recorded: { amount: "42122.00000000", currency: "USD" } },
    destination_amount_basis: null, fees: { agreed: null, actual: null }, exchange_rate: { agreed: null, executed: null },
    pay_with: null, transfer_method: null, payment_reference: null, purpose_code: null,
    provider_payment_reference: null, provider_transfer_reference: null,
    provenance: { record: "saved_transaction", financial_terms: "unavailable", actual_financials: "unavailable",
      instruction: "unavailable", beneficiary: "not_retained", destination: null },
    incoming: { version: "incoming-details-v1",
      from: { name: "Synthetic Remitter", bank_name: "Synthetic Sender Bank", account_display: null,
        payer_identifier_display: "•••• 6789", provenance: "authenticated_provider_transaction" },
      to: { kind: "wallet", name: null, bank_name: null, account_display: null, currency: "USD", virtual_account: null,
        provenance: "verified_receiving_wallet" },
      references: { payment_identifier_display: "•••• 4321", bank_reference_display: "•••• 1111", customer_reference_display: "•••• 2222" },
      narrative: "Synthetic receipt narrative", comments: "Synthetic receipt comments", metadata_conflict: false },
  };
}
