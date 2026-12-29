import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import PaymentDetails from "./PaymentDetails";
import TransactionDetails from "@/components/account/TransactionDetails";
import { parsePaymentDetails, type PaymentDetails as PaymentDetailsData } from "@/lib/paymentDetails";
import { creditDetailsFixture, paymentDetailsFixture } from "@/test/paymentDetailsFixture";
import type { Transaction } from "@/services/moneyMovementService";

afterEach(cleanup);
const mount = (d: PaymentDetailsData) => render(<PaymentDetails details={d} fallback={{
  recordKind: d.record_kind, id: d.transaction_id!, direction: d.direction, status: d.status,
  transactionType: "Wallet_Credit_Mode_Offline",
}} />);
const field = (region: string, label: string) => within(screen.getByRole("region", { name: region })).getByText(label, { exact: true }).closest("div")!;

describe("BF42.03 incoming contract", () => {
  it("accepts the exact Backend contract and strips private/unsupported fields at every depth", () => {
    const d = creditDetailsFixture(), incoming = d.incoming!;
    const result = parsePaymentDetails({ ...d, raw_data: "PRIVATE", incoming: { ...incoming, raw_response_body: "PRIVATE",
      from: { ...incoming.from, customerHashId: "PRIVATE", walletHashId: "PRIVATE", accountNumber: "PRIVATE" },
      to: { ...incoming.to, provider_payment_id: "PRIVATE" }, references: { ...incoming.references, evidence_id: "PRIVATE" } } });
    expect(result?.incoming).toEqual(incoming);
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
  });

  it("normalizes omitted optional fields independently without discarding verified name or wallet", () => {
    const d = creditDetailsFixture(), incoming = d.incoming!;
    const result = parsePaymentDetails({ ...d, incoming: { ...incoming,
      from: { name: "Only Name", provenance: incoming.from.provenance }, references: null, narrative: undefined, comments: null } });
    expect(result?.incoming?.from.name).toBe("Only Name");
    expect(result?.incoming?.from.bank_name).toBeNull();
    expect(result?.incoming?.references.bank_reference_display).toBeNull();
    expect(result?.incoming?.narrative).toBeNull();
    expect(result?.incoming?.to.currency).toBe("USD");
  });

  it("drops malformed optional values and unmasked references while retaining other valid fields", () => {
    const d = creditDetailsFixture(), incoming = d.incoming!;
    const result = parsePaymentDetails({ ...d, incoming: { ...incoming,
      from: { ...incoming.from, name: ["invalid"], bank_name: "Available Bank", payer_identifier_display: "PAYER123456789" },
      references: { ...incoming.references, bank_reference_display: "1234567890" }, narrative: "bad\ncontrol", comments: 42 } });
    expect(result?.incoming?.from.name).toBeNull();
    expect(result?.incoming?.from.bank_name).toBe("Available Bank");
    expect(result?.incoming?.from.payer_identifier_display).toBeNull();
    expect(result?.incoming?.references.bank_reference_display).toBeNull();
    expect(result?.incoming?.references.customer_reference_display).toBe("•••• 2222");
    expect(result?.incoming?.narrative).toBeNull();
    expect(result?.incoming?.comments).toBeNull();
    expect(result?.amounts).toEqual(d.amounts);
  });

  it.each([
    { version: "unknown" },
    { from: { provenance: "current_profile", name: "Unverified Sender" } },
    { to: { kind: "wallet", currency: "USD", provenance: "current_wallet" } },
    { to: { kind: "bank", currency: "USD", provenance: "verified_receiving_wallet" } },
    { to: { kind: "wallet", currency: "EUR", provenance: "verified_receiving_wallet" } },
    { to: null },
  ])("ignores unsupported or contradictory incoming authority without losing the existing document: %j", (patch) => {
    const d = creditDetailsFixture();
    const result = parsePaymentDetails({ ...d, incoming: { ...d.incoming, ...patch } });
    expect(result).not.toBeNull();
    expect(result?.incoming).toBeUndefined();
    expect(result?.amounts.recorded).toEqual(d.amounts.recorded);
  });

  it("does not accept incoming details for Debit or a Dynamic/Standard payment document", () => {
    const d = creditDetailsFixture();
    expect(parsePaymentDetails({ ...d, direction: "debit" })?.incoming).toBeUndefined();
    expect(parsePaymentDetails({ ...d, record_kind: "dynamic" })?.incoming).toBeUndefined();
    expect(parsePaymentDetails({ ...d, record_kind: "legacy_payment" })?.incoming).toBeUndefined();
  });

  it("does not add unsupported receiving VA/bank details or sender accounts to the approved contract", () => {
    const d = creditDetailsFixture(), incoming = d.incoming!;
    const result = parsePaymentDetails({ ...d, incoming: { ...incoming,
      from: { ...incoming.from, account_display: "•••• 9999" },
      to: { ...incoming.to, name: "INVENTED RECIPIENT", bank_name: "INVENTED BANK", account_display: "•••• 8888",
        virtual_account: { account_display: "•••• 7777", verified: true } } } });
    expect(result?.incoming?.from.account_display).toBeNull();
    expect(result?.incoming?.to).toEqual(incoming.to);
  });

  it("preserves old Backend responses with absent or null incoming data", () => {
    const d = creditDetailsFixture(); delete d.incoming;
    expect(parsePaymentDetails(d)).toEqual({ ...d, display_sources: {} });
    expect(parsePaymentDetails({ ...d, incoming: null })).toEqual({ ...d, display_sources: {} });
  });

  it("rejects unmasked outbound sender accounts using the existing masking boundary", () => {
    const d = paymentDetailsFixture();
    expect(parsePaymentDetails({ ...d, sender: { ...d.sender, account_display: "1234567890" } })).toBeNull();
    expect(parsePaymentDetails({ ...d, sender: { ...d.sender, account_display: "•••• 7890" } })).not.toBeNull();
  });
});

describe("Credit FROM / TO presentation", () => {
  it("shows sender, bank, receiving wallet, masked references and independent narrative/comments", () => {
    mount(creditDetailsFixture());
    expect(field("From", "Sender name")).toHaveTextContent("Synthetic Remitter");
    expect(field("From", "Sender bank name")).toHaveTextContent("Synthetic Sender Bank");
    expect(field("To", "Receiving wallet")).toHaveTextContent("Origin Wallet balance");
    expect(field("To", "Receiving currency")).toHaveTextContent("USD");
    expect(field("Transaction information", "Bank reference")).toHaveTextContent("•••• 1111");
    expect(field("Transaction information", "Customer reference")).toHaveTextContent("•••• 2222");
    expect(field("Transaction information", "Narrative")).toHaveTextContent("Synthetic receipt narrative");
    expect(field("Transaction information", "Comments")).toHaveTextContent("Synthetic receipt comments");
    expect(field("Transaction information", "Recorded amount")).toHaveTextContent("42,122.00 USD");
    expect(field("Transaction information", "Transaction status")).toHaveTextContent("completed");
    expect(screen.getByText("Amount recorded")).toBeVisible();
    expect(screen.queryByText(/Historical sender and recipient bank information is unavailable/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Historical detail projection is unavailable/)).not.toBeInTheDocument();
    expect(screen.queryByText("Account number / IBAN")).not.toBeInTheDocument();
    expect(screen.queryByText("•••• 6789")).not.toBeInTheDocument();
    expect(screen.queryByText("•••• 4321")).not.toBeInTheDocument();
    expect(screen.queryByText("Source principal")).not.toBeInTheDocument();
    expect(screen.queryByText("Destination payout")).not.toBeInTheDocument();
  });

  it.each(["name", "bank_name"] as const)("retains partial sender information when %s is absent", (missing) => {
    const d = creditDetailsFixture(); d.incoming!.from[missing] = null;
    mount(d);
    expect(field("From", missing === "name" ? "Sender name" : "Sender bank name")).toHaveTextContent("Unavailable");
    expect(screen.getByText(missing === "name" ? "Synthetic Sender Bank" : "Synthetic Remitter")).toBeVisible();
    expect(field("To", "Receiving wallet")).toHaveTextContent("Origin Wallet balance");
    expect(screen.queryByText(/Historical .* unavailable/)).not.toBeInTheDocument();
  });

  it("keeps verified wallet context when all optional party fields and references are missing", () => {
    const d = creditDetailsFixture();
    d.incoming!.from.name = null; d.incoming!.from.bank_name = null;
    d.incoming!.references = { bank_reference_display: null, customer_reference_display: null, payment_identifier_display: null };
    d.incoming!.narrative = null; d.incoming!.comments = null;
    mount(d);
    expect(field("To", "Receiving currency")).toHaveTextContent("USD");
    expect(screen.queryByText("Narrative")).not.toBeInTheDocument();
    expect(screen.queryByText("Bank reference")).not.toBeInTheDocument();
    expect(screen.queryByText(/Historical sender and recipient/)).not.toBeInTheDocument();
  });

  it("shows a conflict notice without replacing the original values", () => {
    const d = creditDetailsFixture(); d.incoming!.metadata_conflict = true;
    mount(d);
    expect(screen.getByText("Synthetic Remitter")).toBeVisible();
    expect(screen.getByText(/The original verified information is shown/)).toBeVisible();
  });

  it("binds incoming information to the selected record and its Credit direction", () => {
    const d = creditDetailsFixture();
    render(<PaymentDetails details={d} fallback={{ recordKind: "provider_transaction", id: "other", direction: "credit" }} />);
    expect(screen.queryByText("Synthetic Remitter")).not.toBeInTheDocument();
    cleanup();
    render(<PaymentDetails details={d} fallback={{ recordKind: "provider_transaction", id: "51", direction: "debit" }} />);
    expect(screen.queryByText("Synthetic Remitter")).not.toBeInTheDocument();
  });

  it("preserves older Credit amount/status/dates when the Backend has no incoming metadata", () => {
    const d = creditDetailsFixture(); delete d.incoming;
    mount(d);
    expect(screen.queryByRole("region", { name: "From" })).not.toBeInTheDocument();
    expect(screen.getByText(/Historical sender and recipient bank information is unavailable/)).toBeVisible();
    expect(field("Transaction information", "Recorded amount")).toHaveTextContent("42,122.00 USD");
    expect(field("Transaction information", "Transaction status")).toHaveTextContent("completed");
    expect(field("Transaction information", "Submitted date")).toHaveTextContent("01 Dec 2026");
    expect(field("Transaction information", "Booked date")).toHaveTextContent("02 Dec 2026");
  });

  it("does not substitute the current VA inventory as the receiving account, including older responses", () => {
    const d = creditDetailsFixture();
    const row: Transaction = { id: 51, user_id: 14, provider_id: 10, transaction_type: "Wallet_Credit_Mode_Offline", direction: "credit",
      currency: "USD", amount: "42122", status: "completed", payment_details: d,
      wallet_context: { provider_account_id: 10, virtual_account_reference: "CURRENT-VA-PRIVATE", provider_payment_id: "PROVIDER-PRIVATE",
        virtual_account_currency: "USD", balance_after_transaction: { currency: "USD", available_balance: "42122", ledger_balance: "42122", reserved_balance: "0" } } };
    render(<TransactionDetails transaction={row} />);
    expect(field("To", "Receiving wallet")).toHaveTextContent("Origin Wallet balance");
    expect(screen.queryByRole("region", { name: "Virtual account" })).not.toBeInTheDocument();
    expect(screen.queryByText("CURRENT-VA-PRIVATE")).not.toBeInTheDocument();
    expect(screen.queryByText("PROVIDER-PRIVATE")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Wallet balance after transaction" })).toHaveTextContent("42,122.00 USD");
    cleanup();
    delete row.payment_details;
    render(<TransactionDetails transaction={row} />);
    expect(screen.queryByText("CURRENT-VA-PRIVATE")).not.toBeInTheDocument();
    expect(screen.queryByText("PROVIDER-PRIVATE")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Transaction record" })).toHaveTextContent("42,122.00 USD");
  });
});
