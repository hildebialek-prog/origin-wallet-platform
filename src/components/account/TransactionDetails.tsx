import PaymentDocumentsPanel from "@/components/shared/PaymentDocumentsPanel";
import type { DocumentContext } from "@/lib/paymentDocuments";
import PaymentDetails, { DetailRows, DetailSection } from "@/components/shared/PaymentDetails";
import { activityFallback, detailBalance, detailDate, detailMoney, detailText, legacyMoney } from "@/lib/paymentDetails";
import type { Transaction } from "@/services/moneyMovementService";

export default function TransactionDetails({ transaction: row, detailLoaded = true, documentContext }: { transaction: Transaction; detailLoaded?: boolean; documentContext?: DocumentContext }) {
  const p = row.payment;
  const wallet = row.wallet_context;
  const balance = wallet?.balance_after_transaction;
  const credit = ["credit", "inbound"].includes(row.direction.toLowerCase());
  return <div className="min-w-0 space-y-7">
    <PaymentDetails details={detailLoaded ? row.payment_details : null} fallback={activityFallback(row)} />
    {detailLoaded && documentContext && <PaymentDocumentsPanel context={documentContext} />}
    {p && <DetailSection title="Wallet activity"><DetailRows rows={[
      ["Authorized debit", detailMoney(p.authorized)], ["Posted wallet debit", p.posted_debit === null ? "Not posted" : detailMoney(p.posted_debit)],
      ["Reserved amount", detailMoney(p.reserved)], ["Refund credited", detailMoney(p.refund)],
      ["Wallet accounting", p.financial_state], ["Reservation state", p.reservation_state],
      ["Provider status", detailText(p.provider_status)], ["Provider reference", detailText(row.provider_reference)],
    ]} /></DetailSection>}
    {(row.billing_observation || row.destination_observation || row.correlation_pending) && <DetailSection title="Provider observations">
      <DetailRows rows={[["Billing observation", detailMoney(row.billing_observation)], ["Payout observation", detailMoney(row.destination_observation)]]} />
      <p className="mt-3 text-xs text-muted-foreground">Provider observations do not establish wallet posting or recipient-bank credit.</p>
      {row.correlation_pending && <p role="status" className="mt-2 text-sm">Provider activity is awaiting payment correlation.</p>}
    </DetailSection>}
    <DetailSection title="Transaction record"><DetailRows rows={[
      ["Record ID", detailText(row.id)], ["External transaction reference", detailText(row.external_transaction_id)],
      ["Type", detailText(row.transaction_type)], ["Direction", detailText(row.direction)],
      ["Description", detailText(row.description)],
      ...(!p ? [["Recorded amount", detailMoney(legacyMoney(row.amount, row.currency))]] as [string, string][] : []),
      ["Recorded fee (unverified)", detailMoney(legacyMoney(row.fee_amount, row.currency))],
    ]} /><p className="mt-3 text-xs text-muted-foreground">A recorded provider fee is separate from agreed fees and verified actual fees.</p></DetailSection>
    {!credit && <DetailSection title="Virtual account"><DetailRows rows={[
      ["VA number", detailText(wallet?.virtual_account_reference ?? wallet?.provider_payment_id)],
      ["Currency", detailText(wallet?.virtual_account_currency)], ["Account type", detailText(wallet?.account_type)],
      ["Category", detailText(wallet?.account_category)], ["VA status", detailText(wallet?.virtual_account_status)],
    ]} /><p className="mt-3 text-xs text-muted-foreground">Current wallet account context; this is not a historical sender-bank snapshot.</p></DetailSection>}
    <DetailSection title="Wallet balance after transaction">{balance ? <>
      <DetailRows rows={[["Available", detailBalance(balance.available_balance, balance.currency)],
        ["Reserved", detailBalance(balance.reserved_balance, balance.currency)],
        ["Ledger", detailBalance(balance.ledger_balance, balance.currency)],
        ["Recorded at", detailDate(balance.posted_at)]]} />
      <p className="mt-3 text-xs text-muted-foreground">Balance recorded immediately after this transaction event.</p>
    </> : <p className="text-sm text-muted-foreground">Historical balance is unavailable for this transaction.</p>}</DetailSection>
  </div>;
}
