import { Link } from "react-router-dom";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Beneficiary } from "@/services/moneyMovementService";
import type { DynamicTransfer } from "@/services/niumDynamicService";
import { amountPlaceholder, dynamicStatusLabel, dynamicSourceOfFundsOptions, instructionError } from "./dynamicPaymentTerms";
import type { DynamicPayment } from "./useDynamicPayment";
import type { PreparationCandidate } from "@/services/niumDynamicPreparation";
import { swiftDisclosure, verifiedDestination, parseVerifiedPayment, parseReferencePayment, type ReferencePayment, type VerifiedPayment } from "@/services/niumDynamicVerified";
import { dynamicCustomerMessages, dynamicTransferMessage, maskedDynamicAccount } from "./dynamicPaymentPresentation";
import { parseQuoteOnly, type QuoteOnly } from "@/services/niumDynamicQuoteOnly";

const field = "h-12 min-w-0 w-full rounded-xl border border-[#d7d7d2] bg-white px-3 text-[#0f2442] disabled:opacity-60 dark:border-white/10 dark:bg-[#10141b] dark:text-white";
const button = "h-12 rounded-full bg-[#15803d] px-7 text-white hover:bg-[#166534]";
const muted = "text-sm text-[#62708a] dark:text-gray-400";
const unavailable = "—";
const displayMoney = (currency: string, amount: string | null | undefined) => amount == null ? unavailable : `${currency} ${amount}`;
const quoteExpiry = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

type ReceivingAccount = { id: number; name: string; country_code: string; currency: string; payout_method: string | null; masked_account?: string };
function FinancialRows({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return <dl className="space-y-3">{rows.map(([label, value]) => <div key={label} className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
    <dt className={muted}>{label}</dt><dd className="min-w-0 break-words text-right font-semibold [overflow-wrap:anywhere]">{value}</dd>
  </div>)}</dl>;
}

export function DynamicRecipient({ beneficiary }: { beneficiary: Beneficiary | null }) {
  if (!beneficiary) return null;
  return <div aria-label="Selected recipient" className="min-w-0 space-y-1">
    <p className="break-words font-semibold text-[#0f2442] dark:text-white">{beneficiary.company_name || beneficiary.full_name}</p>
    <p className={`${muted} break-words`}>
      {[beneficiary.country_code, maskedDynamicAccount(beneficiary.account_number || beneficiary.iban),
        beneficiary.beneficiary_type === "business" ? "Business" : beneficiary.beneficiary_type === "individual" ? "Individual" : null].filter(Boolean).join(" · ")}
    </p>
    <p className={muted}><span aria-label="Recipient currency">{beneficiary.currency}</span>
      {beneficiary.payout_method && <> · {beneficiary.payout_method === "LOCAL" ? "Local bank transfer" : beneficiary.payout_method}</>}</p>
  </div>;
}

// SWIFT payout is distinct from the unknown final bank credit.
export function DynamicRecipientAmount({ currency, amount, method }: { currency: string; amount?: string | null; method?: string | null }) {
  const swift = method === "SWIFT";
  return <div className="space-y-2">
    <FinancialRows rows={[[method === "LOCAL" ? "Recipient gets" : method === "SWIFT" ? "Quoted payout amount" : "Quoted recipient amount", displayMoney(currency, amount)]]} />
    {swift && <p className={muted}>{swiftDisclosure}</p>}
  </div>;
}

export function DynamicReferenceValues({ reference, expired = false }: { reference: ReferencePayment; expired?: boolean }) {
  const r = parseReferencePayment(reference);
  if (!r) return null;
  return <section aria-label="Indicative quote" className="space-y-3">
    <p role="status" className={muted}>{expired ? dynamicCustomerMessages.expired
      : "Final transfer details are currently unavailable. Please refresh your quote before reviewing."}</p>
    <FinancialRows rows={[["Indicative exchange rate", `1 USD = ${r.quote.rate} ${r.destination_currency}`],
      ["Transfer fee", unavailable], ["Total USD debit", unavailable]]} />
    <DynamicRecipientAmount currency={r.destination_currency} amount={r.quote.destination_amount} />
    <p className={muted}>This amount is indicative. No transfer has been confirmed.</p>
  </section>;
}

export function DynamicQuoteOnlyValues({ quote, expired }: { quote: QuoteOnly; expired: boolean }) {
  const q = parseQuoteOnly(quote);
  if (!q) return null;
  return <section aria-label="Provider quote" className="space-y-3">
    <p className={muted}>{expired ? dynamicCustomerMessages.expired : "Quote only. Complete payment details to review final transfer terms."}</p>
    <FinancialRows rows={[["Quoted USD principal", expired ? unavailable : displayMoney("USD", q.quote.source_amount)],
      ["Quoted payout amount", expired ? unavailable : displayMoney(q.destination_currency, q.quote.destination_amount)],
      ["Exchange rate", expired ? unavailable : `1 USD = ${q.quote.rate} ${q.destination_currency}`],
      ["Transfer fee", "Unverified"], ["Total USD debit", "Unverified"]]} />
    <p className={muted}>USD principal excludes any unverified fees. Payout is a quote reference; final terms are shown for review.</p>
    {q.payout_rail === "SWIFT" && <p className={muted}>{swiftDisclosure}</p>}
    <p className={muted}>Quote expires {quoteExpiry(q.quote.expires_at)}</p>
  </section>;
}

export function DynamicFinancialValues({ candidate, method, expired = false }: {
  candidate: PreparationCandidate | VerifiedPayment | null; method?: string | null; expired?: boolean;
}) {
  const c = parseVerifiedPayment(candidate);
  const f = c?.financial_values;
  // Candidate assertions and documentary fees never populate a payable summary.
  const fees = f ? f.fees.length ? f.fees.map((fee) => displayMoney(fee.currency, fee.amount)).join(" + ") : "USD 0" : unavailable;
  return <div className="space-y-4">
    <FinancialRows rows={[
      ["Exchange rate", c && f ? `1 USD = ${f.fx.rate} ${c.destination_currency}` : unavailable],
      ["Transfer fee", fees],
      ...(c?.payout_rail === "SWIFT" ? [["USD principal", displayMoney("USD", f?.principal)],
        ["Separate Nium wallet fee", fees], ["Origin service fee", "USD 0"], ["Origin FX markup", "0"]] as const : []),
      ...(method ? [["Transfer method", method === "LOCAL" ? "Local bank transfer" : method] as const] : []),
      ["Total USD debit", displayMoney("USD", f?.total_usd_debit)],
    ]} />
    <DynamicRecipientAmount currency={c?.destination_currency ?? candidate?.destination_currency ?? ""}
      amount={c ? verifiedDestination(c) : undefined} method={c?.payout_rail ?? method} />
    {c && <p className={muted}>{expired ? dynamicCustomerMessages.authorityExpired
      : <>Reviewed terms valid until <time dateTime={c.financial_valid_until}>{quoteExpiry(c.financial_valid_until)}</time></>}</p>}
    <p className={muted}>Origin Wallet service fee: USD 0. No added FX markup.</p>
    {c?.payout_rail === "SWIFT" && <p className={muted}>FX pricing is included in the Nium exchange rate.</p>}
  </div>;
}

export function DynamicDetails({ payment: p, onBack, onReview, receivingAccounts = [], onSelectReceivingAccount }: {
  payment: DynamicPayment; onBack: () => void; onReview: () => void;
  receivingAccounts?: readonly ReceivingAccount[]; onSelectReceivingAccount?: (id: number) => void;
}) {
  const invalidInstruction = instructionError(p.instruction);
  const verifiedQuote = parseVerifiedPayment(p.quote);
  const method = p.selected?.payout_method ?? p.options?.receiving_account?.payout_method;
  const currency = p.selected?.currency ?? p.currency;
  const canReview = (!!verifiedQuote || !!parseQuoteOnly(p.rateQuote)) && !p.locked && !p.busy && p.quoteState === "valid" && !p.expired
    && !p.balanceError && !invalidInstruction && !p.invalidPurpose && p.purposeStatus === "ready";
  const selectedId = p.selected?.id ?? p.options?.beneficiary.id;
  const alternatives = receivingAccounts.filter((account) => account.id !== selectedId);
  const status = p.expired ? (verifiedQuote ? dynamicCustomerMessages.authorityExpired : dynamicCustomerMessages.expired) : {
    idle: "Enter either amount to get a quote.", debouncing: "Updating your quote…", loading: "Getting your quote…",
    valid: verifiedQuote ? "Your quote is ready to review." : p.rateQuote ? "Quote ready. Complete payment details to review." : "Transfer details are currently unavailable.",
    unavailable: p.busy ? "Loading transfer details…" : dynamicCustomerMessages.unavailable,
    expired: verifiedQuote ? dynamicCustomerMessages.authorityExpired : dynamicCustomerMessages.expired, insufficient_funds: dynamicCustomerMessages.insufficient,
    connection_error: dynamicCustomerMessages.temporary, invalid_amount: "Enter a valid amount.",
  }[p.quoteState];
  return <div className="mx-auto min-w-0 max-w-3xl space-y-6">
    <div className="flex min-w-0 items-start justify-between gap-3">
      <DynamicRecipient beneficiary={p.selected} />
      <Button variant="outline" className="shrink-0 rounded-full" disabled={p.busy || !!p.saved} onClick={onBack}>Change recipient</Button>
    </div>
    {onSelectReceivingAccount && alternatives.length > 0 && <label className="grid gap-2 text-sm font-medium">Registered receiving account
      <select aria-label="Registered receiving account" className={field} value={selectedId ?? ""}
        disabled={p.receivingAccountLocked ?? p.locked} onChange={(event) => {
          const id = Number(event.target.value);
          if (!(p.receivingAccountLocked ?? p.locked) && alternatives.some((account) => account.id === id)) onSelectReceivingAccount(id);
        }}>
        {!receivingAccounts.some((account) => account.id === selectedId) && <option value={selectedId ?? ""}>Current account · {currency} · {method}</option>}
        {receivingAccounts.map((account) => <option key={account.id} value={account.id}>
          {account.name} · {account.country_code} · {account.currency} · {account.payout_method}{account.masked_account ? ` · ${account.masked_account}` : ""}
        </option>)}
      </select>
    </label>}
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      <label className="grid min-w-0 gap-3 rounded-2xl border border-[#d7d7d2] p-4 focus-within:border-[#15803d] sm:p-5 dark:border-white/10">
        <span className="flex items-center justify-between gap-2 font-medium">You send <span className="rounded-md bg-[#f3fdf9] px-2 py-1 text-sm text-[#0f2442]">USD</span></span>
        <Input aria-label="You send" aria-describedby="dynamic-send-help" className="h-14 min-w-0 border-0 bg-transparent p-0 text-3xl font-semibold shadow-none focus-visible:ring-0 md:text-3xl"
          inputMode="decimal" autoComplete="off" value={p.sendAmount} placeholder={amountPlaceholder(p.sourceScale) || "—"}
          disabled={p.locked || !p.currency || !p.amountModes.includes("SOURCE_AMOUNT")}
          onChange={(e) => p.changeSendAmount(e.target.value)} />
        <span id="dynamic-send-help" className={muted}>Available: {displayMoney("USD", p.availableBalance)}. Quote-only USD amounts are principal; fees and total debit are verified at review.</span>
      </label>
      <label className="grid min-w-0 gap-3 rounded-2xl border border-[#d7d7d2] p-4 focus-within:border-[#15803d] sm:p-5 dark:border-white/10">
        <span className="flex items-center justify-between gap-2 font-medium">{method === "SWIFT" ? `Payout amount in ${currency}` : "Recipient gets"} <span className="rounded-md bg-[#f3fdf9] px-2 py-1 text-sm text-[#0f2442]">{currency || "—"}</span></span>
        <Input aria-label={method === "SWIFT" ? `Payout amount in ${currency}` : "Recipient gets"} aria-describedby="dynamic-receive-help" className="h-14 min-w-0 border-0 bg-transparent p-0 text-3xl font-semibold shadow-none focus-visible:ring-0 md:text-3xl"
          inputMode="decimal" autoComplete="off" value={p.receiveAmount} placeholder={amountPlaceholder(p.destinationScale) || "—"}
          disabled={p.locked || !p.currency || !p.amountModes.includes("DESTINATION_AMOUNT")}
          onChange={(e) => p.changeReceiveAmount(e.target.value)} />
        <span id="dynamic-receive-help" className={muted}>{method === "SWIFT" ? "Intermediary bank charges may reduce what your recipient receives." : "Quoted payout reference. Final recipient terms are shown at review."}</span>
      </label>
    </div>
    <p role="status" aria-live="polite" className={muted}>{status}</p>
    {p.definitiveRejection && <p role="status">{p.definitiveRejection}</p>}
    <section aria-label="Payment instructions" className="grid gap-4 sm:grid-cols-2">
      <label className="grid gap-2 text-sm font-medium">Payment purpose
        <select aria-label="Payment purpose" aria-describedby="dynamic-purpose-status" className={field}
          value={p.purposeOptions.some((option) => option.code === p.instruction.purpose_code) ? p.instruction.purpose_code : ""}
          disabled={p.locked || p.purposeStatus !== "ready"} onChange={(e) => p.changeInstruction("purpose_code", e.target.value)}>
          <option value="">Select purpose</option>
          {p.purposeOptions.map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
        </select>
      </label>
      <label className="grid gap-2 text-sm font-medium">Source of funds
        <select aria-label="Source of funds" className={field}
          value={dynamicSourceOfFundsOptions.includes(p.instruction.source_of_funds) ? p.instruction.source_of_funds : ""}
          disabled={p.locked} onChange={(e) => p.changeInstruction("source_of_funds", e.target.value)}>
          <option value="">Select source of funds</option>
          {dynamicSourceOfFundsOptions.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <p id="dynamic-purpose-status" role={p.purposeStatus === "error" ? "alert" : "status"} className={`${muted} empty:hidden sm:col-span-2`}>
        {p.purposeStatus === "loading" ? "Loading payment purposes…" : p.purposeStatus === "error" || p.purposeStatus === "empty"
          ? "Payment purposes are currently unavailable. Please reopen this transfer later." : null}
      </p>
      <label className="grid gap-2 text-sm font-medium sm:col-span-2">Payment reference
        <Input aria-label="Payment reference" className={field} maxLength={255} value={p.instruction.comment}
          disabled={p.locked} onChange={(e) => p.changeInstruction("comment", e.target.value)} />
      </label>
      {invalidInstruction && Object.values(p.instruction).every((value) => value.length > 0)
        && <p role="alert" className={`${muted} sm:col-span-2`}>{invalidInstruction}</p>}
    </section>
    <section aria-label="Quoted payment" className="space-y-4 border-t border-[#e4e9f2] pt-5 dark:border-white/10">
      {p.rateQuote && !p.quote ? <DynamicQuoteOnlyValues quote={p.rateQuote} expired={p.expired} />
        : p.referenceQuote ? <DynamicReferenceValues reference={p.referenceQuote} expired={p.expired} />
        : <DynamicFinancialValues candidate={p.quote} method={method} expired={p.expired} />}
      {p.balanceError && <p role="alert" className={muted}>{p.balanceError}</p>}
    </section>
    <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
      <Button variant="outline" className="h-12 rounded-full" disabled={p.locked || p.busy || !p.amount}
        onClick={() => void p.getQuote()}>{p.busy && p.quoteState === "loading" ? "Getting quote…" : p.quote || p.rateQuote || p.referenceQuote || p.expired ? "Refresh quote" : "Get quote"}</Button>
      <Button className={button} disabled={!canReview} onClick={onReview}>Review transfer</Button>
    </div>
  </div>;
}

export function DynamicReviewStep({ payment: p, onBack }: { payment: DynamicPayment; onBack: () => void }) {
  const r = parseVerifiedPayment(p.review);
  const verified = !!r && r.status === "REVIEWED" && r.confirmable;
  if (!r || !p.quote) return <section aria-label="Payment review" className="space-y-4">
    <p role="status">Your transfer details are unavailable. Please return to refresh your quote.</p>
    <Button variant="outline" onClick={onBack}>Back / Edit</Button><Button disabled>Confirm transfer</Button>
  </section>;
  return <section aria-label="Payment review" className="mx-auto min-w-0 max-w-3xl space-y-6">
    <h2 className="text-2xl font-bold text-[#0f2442] dark:text-white">Review transfer</h2>
    <DynamicRecipient beneficiary={p.selected?.id === r.beneficiary_id ? p.selected : null} />
    <FinancialRows rows={[["You send", displayMoney("USD", r.financial_values.total_usd_debit)]]} />
    <DynamicFinancialValues candidate={r} method={r.payout_rail} expired={p.expired || p.reviewExpired} />
    <div className="border-t border-[#e4e9f2] pt-5 dark:border-white/10"><FinancialRows rows={[
      ["Payment purpose", p.purposeOptions.find((option) => option.code === p.instruction.purpose_code)?.label ?? "Unavailable"],
      ["Source of funds", p.instruction.source_of_funds], ["Payment reference", p.instruction.comment],
    ]} /></div>
    {p.balanceError && <p role="alert">{p.balanceError}</p>}
    <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-emerald-700" checked={p.accepted}
      disabled={!verified || p.locked || p.busy || p.expired || p.reviewExpired || !!p.balanceError || !!p.saved}
      onChange={(event) => p.setAccepted(event.target.checked)} />{r.payout_rail === "SWIFT" ? "I confirm the total USD debit and the quoted payout amount. I understand intermediary bank charges may reduce the amount credited to the recipient." : "I confirm these amounts and payment instructions."}</label>
    <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
      <Button variant="outline" className="h-12 rounded-full" disabled={p.busy || !!p.saved} onClick={onBack}>Back / Edit</Button>
      <Button className={button} disabled={!verified || p.locked || !p.accepted || p.busy || p.expired || p.reviewExpired || !!p.balanceError || !!p.saved}
        onClick={() => void p.submit()}>{p.busy ? "Confirming…" : "Confirm transfer"}</Button>
    </div>
  </section>;
}

export function DynamicResult({ payment: p, onNewPayment }: { payment: DynamicPayment; onNewPayment: () => void }) {
  const t = p.transfer;
  return <section aria-label="Payment status" className="mx-auto min-w-0 max-w-3xl space-y-4">
    <h2 className="text-2xl font-bold">{t ? dynamicStatusLabel[t.status] ?? "Status unavailable" : "Checking your transfer"}</h2>
    {t && <><p role="status">{dynamicTransferMessage(t)}</p>
      <FinancialRows rows={[["Total USD debit", displayMoney(t.source_currency, t.total_usd_debit)],
        ...(t.execution_contract_version === 2 ? [["Amount debited", displayMoney("USD", t.actual_debit_usd)], ["Refund credited", displayMoney("USD", t.actual_refund_usd)]] as const : [])]} />
      <DynamicRecipientAmount currency={t.destination_amount.currency} amount={t.destination_amount.amount} method={t.payout_rail ?? (t.execution_contract_version === 2 ? "LOCAL" : undefined)} />
      <p className={`${muted} break-all`}>Transfer ID: {t.id}</p></>}
    {p.saved && !t && <p role="status">{dynamicCustomerMessages.uncertain}</p>}
    {t && <Link to="/account/transactions" className="text-sm font-semibold text-[#15803d] underline">View transaction details and history</Link>}
    {p.saved?.id && <Button variant="outline" onClick={p.refreshStatus}>Refresh payment status</Button>}
    {p.saved?.id && t && p.saved.id === t.id
      && <Button className={button} disabled={p.busy} onClick={onNewPayment}>New transfer</Button>}
    {p.saved?.request && !p.saved.id && <><p className={`${muted} break-all`}>Transfer reference: {p.saved.request.client_reference}</p>
      <Button className={button} disabled={p.busy} onClick={() => void p.lookupReference(p.saved!.request!.client_reference)}>Check transfer status</Button></>}
  </section>;
}

export function DynamicSummary({ payment: p }: { payment: DynamicPayment }) {
  if (p.transfer) return <FinancialRows rows={[["Total USD debit", displayMoney("USD", p.transfer.total_usd_debit)],
    [p.transfer.payout_rail === "SWIFT" ? "Quoted payout amount" : "Quoted recipient amount", displayMoney(p.transfer.destination_currency, p.transfer.destination_amount.amount)]]} />;
  if (p.referenceQuote) return <DynamicReferenceValues reference={p.referenceQuote} expired={p.expired} />;
  return <DynamicFinancialValues candidate={p.review ?? p.quote} method={p.selected?.payout_method} expired={p.expired || p.reviewExpired} />;
}

export function DynamicRecovery({ payment: p, disabled = false }: { payment: DynamicPayment; disabled?: boolean }) {
  const [reference, setReference] = useState("");
  const [id, setId] = useState("");
  const blocked = disabled || p.busy;
  return <section aria-label="Dynamic payment recovery" className="space-y-3 rounded-xl border p-5">
    <h3 className="font-semibold">Find an existing transfer</h3>
    <p className={muted}>Use your saved reference or transfer ID to check its status.</p>
    {disabled && <p role="status">Please check your current transfer before opening another.</p>}
    <label className="grid gap-2">Transfer reference<Input aria-label="Transfer reference" value={reference}
      disabled={blocked} onChange={(event) => setReference(event.target.value)} /></label>
    <Button variant="outline" disabled={blocked || !reference} onClick={() => void p.lookupReference(reference)}>Find transfer by reference</Button>
    <label className="grid gap-2">Transfer ID<Input aria-label="Transfer ID" value={id}
      disabled={blocked} onChange={(event) => setId(event.target.value)} /></label>
    <Button variant="outline" disabled={blocked || !id} onClick={() => void p.lookupId(id)}>Find transfer by ID</Button>
    <Button variant="outline" disabled={blocked} onClick={() => void p.lookupRecent()}>Show recent transfers</Button>
    {p.recovering && <p role="status">Looking up your transfers…</p>}
    {p.recoveryError && <p role="alert">{p.recoveryError}</p>}
    {p.recoveryPage && <div aria-label="Recent Dynamic payments" className="space-y-3">
      {p.recoveryPage.data.length === 0 && <p>No transfers were found. If you recently confirmed a transfer, keep checking its original reference before sending again.</p>}
      {p.recoveryPage.data.map((item) => <div key={item.id} className="space-y-2 border-t pt-3">
        <p className="break-all">{item.id}</p><p>{dynamicStatusLabel[item.status]}</p>
        <p>{item.source_currency} {item.total_usd_debit} · {item.payout_rail === "SWIFT" ? "Quoted payout: " : ""}{item.destination_amount.currency} {item.destination_amount.amount}</p>
        {item.payout_rail === "SWIFT" && <p className={muted}>{swiftDisclosure}</p>}
        <Button variant="outline" disabled={blocked || (!!p.saved && p.saved.id !== item.id)} onClick={() => void p.lookupId(item.id)}>Open transfer {item.id}</Button>
      </div>)}
      {p.recoveryPage.page > 1 && <Button variant="outline" disabled={blocked} onClick={() => void p.lookupRecent(p.recoveryPage!.page - 1)}>Previous transfers</Button>}
      {p.recoveryPage.next_page !== null && <Button variant="outline" disabled={blocked} onClick={() => void p.lookupRecent(p.recoveryPage!.next_page!)}>More transfers</Button>}
    </div>}
  </section>;
}

export function DynamicActivity({ transfer, name }: { transfer: DynamicTransfer; name?: string }) {
  return <div className="space-y-2 px-5 py-5">
    <p className="break-all font-semibold">{transfer.id}</p><p>{name ?? "Recipient"}</p>
    <p>{dynamicStatusLabel[transfer.status] ?? "Status unavailable"}</p>
    <p>Total USD debit: {transfer.source_currency} {transfer.total_usd_debit}</p>
    {transfer.execution_contract_version === 2 && <><p>Amount debited: {displayMoney("USD", transfer.actual_debit_usd)}</p>
      <p>Refund credited: {displayMoney("USD", transfer.actual_refund_usd)}</p></>}
    <p>{transfer.payout_rail === "SWIFT" ? "Quoted payout amount" : "Quoted recipient amount"}: {transfer.destination_amount.currency} {transfer.destination_amount.amount}</p>
    {transfer.payout_rail === "SWIFT" && <p>{swiftDisclosure}</p>}
  </div>;
}
