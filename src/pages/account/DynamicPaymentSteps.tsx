import { Button } from "@/components/ui/button";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import type { DynamicTransfer } from "@/services/niumDynamicService";
import { amountPlaceholder, dynamicStatusLabel, dynamicSourceOfFundsOptions, instructionError } from "./dynamicPaymentTerms";
import type { DynamicPayment } from "./useDynamicPayment";
import { candidateExplanation, parsePreparationCandidate, type PreparationCandidate } from "@/services/niumDynamicPreparation";

import { parseVerifiedPayment, parseReferencePayment, isVerifiedPayment, type ReferencePayment, type VerifiedPayment } from "@/services/niumDynamicVerified";

const field = "h-12 rounded-xl border border-[#d7d7d2] bg-white px-3 text-[#0f2442] disabled:opacity-60 dark:border-white/10 dark:bg-[#10141b] dark:text-white";
const button = "h-12 rounded-full bg-[#15803d] px-7 text-white hover:bg-[#166534]";

export function DynamicReferenceValues({ reference, expired = false }: { reference: ReferencePayment; expired?: boolean }) {
  const r = parseReferencePayment(reference);
  if (!r) return null;
  const rows = [["Provider source reference", `USD ${r.quote.source_amount}`],
    ["Provider destination reference", `${r.destination_currency} ${r.quote.destination_amount}`],
    ["Nium FX rate (markup included)", r.quote.rate], ["Quote expiry", r.quote.expires_at],
    ["Applicable payout fee", "Unknown — verification required"], ["Total USD wallet debit", "Unknown — verification required"]];
  return <section aria-label="Unverified provider quote" className="space-y-3 rounded-xl border p-5">
    <p role="status">{expired ? "This reference quote expired. Request a fresh quote and review it again."
      : "Nium returned a reference quote. The complete wallet debit is not verified, so this payment cannot be confirmed."}</p>
    <dl>{rows.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-2"><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <p>The source reference is not a guaranteed total debit. FX markup is already included in the rate.</p>
  </section>;
}

export function DynamicFinancialValues({ candidate }: { candidate: PreparationCandidate | VerifiedPayment | null }) {
  const c = parseVerifiedPayment(candidate) ?? parsePreparationCandidate(candidate);
  const verified = isVerifiedPayment(c);
  if (!c) return <p role="status">{candidateExplanation}</p>;
  const f = c.financial_values;
  const money = (currency: string, value: string | null) => value === null ? "Unavailable" : `${currency} ${value}`;
  const rows = [
    ["Financial availability", verified ? "Verified Nium financial terms" : `${f.status} — unverified Candidate`],
    ["Source input amount", c.amount_mode === "SOURCE_AMOUNT" ? `USD ${c.entered_amount}` : "Not entered"],
    ["Destination input amount", c.amount_mode === "DESTINATION_AMOUNT" ? `${c.destination_currency} ${c.entered_amount}` : "Not entered"],
    ["Principal", money("USD", f.principal)], ["Provider instruction amount", verified ? `${c.financial_values.provider_instruction.currency} ${c.financial_values.provider_instruction.amount}` : "Unavailable"],
    ["FX requirement", c.fx_requirement === "NONE" ? "NONE — no currency conversion" : "REQUIRED"],
    ["Nium fee components", f.fees === null ? "Unavailable" : f.fees.length ? f.fees.map((fee) =>
      `${fee.type}: ${fee.currency} ${fee.amount} (${fee.payer}, ${fee.collection}${verified ? "" : "; unverified"})`).join("; ") : verified ? "USD 0 — FX markup included in the Nium rate" : "Unavailable"],
    ["Origin service fee", `USD ${f.origin_service_fee_usd}`], ["Origin FX markup", f.origin_fx_markup],
    ["Total USD wallet debit", money("USD", f.total_usd_debit)],
    ["Recipient gross amount", money(c.destination_currency, f.recipient_gross)],
    ["Recipient net amount", money(c.destination_currency, f.recipient_net)],
    ["Financial validity", c.financial_valid_until ?? "Unavailable"],
  ];
  if (c.fx_requirement === "REQUIRED") rows.push(["FX rate", f.fx?.rate ?? "Unavailable"], ["FX expiry", f.fx?.expires_at ?? "Unavailable"]);
  return <div className="space-y-3"><p role="status">{verified ? "Review these verified terms before confirming. Funds are reserved only after confirmation." : candidateExplanation}</p>
    <dl className="space-y-3">{rows.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-2">
      <dt>{label}</dt><dd className="break-words text-right font-semibold">{value}</dd></div>)}</dl></div>;
}

export function DynamicDetails({ payment: p, onBack, onReview, receivingAccounts = [], onSelectReceivingAccount }: {
  payment: DynamicPayment; onBack: () => void; onReview: () => void;
  receivingAccounts?: readonly { id: number; name: string; country_code: string; currency: string; payout_method: string | null }[];
  onSelectReceivingAccount?: (id: number) => void;
}) {
  const invalidInstruction = instructionError(p.instruction);
  return <div className="mx-auto max-w-3xl space-y-6">
    <h2 className="text-center text-2xl font-bold">Complete payment details</h2>
    {p.options && <dl aria-label="Payment availability" className="space-y-2 text-sm">
      <div><dt>Provider-supported</dt><dd>{p.options.provider_listing?.status === "LISTED" ? "Listed" : "Unavailable"}</dd></div>
      <div><dt>Customer-entitled</dt><dd>{p.options.customer_entitlement === "VERIFIED" ? "Verified" : "Unavailable"}</dd></div>
      <div><dt>Financially authorized</dt><dd>{isVerifiedPayment(p.quote) ? "Verified for this quote" : "Awaiting verified financial terms"}</dd></div>
      <div><dt>Executable</dt><dd>{isVerifiedPayment(p.review) && !p.expired && !p.reviewExpired ? "Requires your explicit confirmation" : "A current verified review is required"}</dd></div>
    </dl>}
    {!!p.options?.discovered_corridors?.length && <section aria-label="Discovered payment corridors" className="space-y-3">
      <p>Destinations listed for your Nium account. Each payment still needs a matching saved receiving account and verified payment terms.</p>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr><th>Country</th><th>Currency</th><th>Method</th><th>Availability</th></tr></thead>
        <tbody>{p.options.discovered_corridors.map((corridor) => <tr key={`${corridor.destination_country}:${corridor.destination_currency}:${corridor.payout_method}`}>
          <td>{corridor.destination_country}</td><td>{corridor.destination_currency}</td><td>{corridor.payout_method}</td>
          <td>{corridor.status === "QUOTE_REFERENCE_ONLY" ? "Reference quote only — execution not authorized"
            : corridor.reason_codes.includes("dynamic_pricing_corridor_unsupported") ? "Pricing evidence unavailable"
            : corridor.reason_codes.includes("dynamic_customer_corridor_ambiguous") ? "Account entitlement needs verification"
            : corridor.receiving_account_ids.length === 0 ? "Saved receiving account required"
            : "Further verification required"}</td>
        </tr>)}</tbody>
      </table></div>
      {onSelectReceivingAccount && receivingAccounts.length > 0 && <label className="grid gap-2">Saved receiving account
        <select aria-label="Saved receiving account" className={field}
          value={receivingAccounts.some((account) => account.id === p.options.beneficiary.id) ? p.options.beneficiary.id : ""}
          disabled={p.receivingAccountLocked ?? p.locked}
          onChange={(event) => {
            const id = Number(event.target.value);
            if (!(p.receivingAccountLocked ?? p.locked) && receivingAccounts.some((account) => account.id === id)) onSelectReceivingAccount(id);
          }}>
          <option value="" disabled>Select a registered receiving account</option>
          {receivingAccounts.map((account) => <option key={account.id} value={account.id}>
            {account.name} · {account.country_code} · {account.currency} · {account.payout_method} · #{account.id}
          </option>)}
        </select>
        <span className="text-sm">Changing the saved account requires a new quote and review.</span>
      </label>}
    </section>}
    <div className="grid gap-4">
      <label className="grid gap-2">Recipient currency<select aria-label="Recipient currency" className={field}
        value={p.currency} disabled={p.locked || !p.available} onChange={(e) => p.changeCurrency(e.target.value)}>
        <option value="">Select recipient currency</option>
        {p.currencies.map((code) => <option key={code} value={code}>{code}</option>)}
      </select></label>
      {p.rails.length > 0 && <label className="grid gap-2">Payout rail<select aria-label="Payout rail" className={field}
        value={p.payoutRail} disabled={p.locked || p.rails.length === 1} onChange={() => p.invalidate()}>
        {p.rails.map((rail) => <option key={rail} value={rail}>{rail}</option>)}
      </select><span className="text-sm">The registered rail for this receiving account.</span></label>}
      {p.availabilityReason && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
        <p>Payment preparation is blocked for this receiving account.</p><p>{p.availabilityReason}</p>
      </div>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-3 rounded-2xl border border-[#d7d7d2] p-5 dark:border-white/10">
          <span className="text-lg font-semibold">You send <span className="text-sm">{p.sourceCurrency || "Unavailable"}</span></span>
          <Input aria-label="You send" aria-describedby="dynamic-send-help" className={`${field} text-2xl font-semibold`}
            inputMode="decimal" autoComplete="off" value={p.sendAmount} placeholder={amountPlaceholder(p.sourceScale)}
            disabled={p.locked || !p.currency || !p.amountModes.includes("SOURCE_AMOUNT")}
            onChange={(e) => p.changeSendAmount(e.target.value)} />
          <span id="dynamic-send-help" className="text-sm">Source input in USD. The exact wallet debit requires verified financial terms.</span>
          {p.sourceScale !== undefined && p.sourceScale < 2 && <span className="text-sm">{p.sourceScale === 0 ? "Whole amounts only." : `Up to ${p.sourceScale} decimal place.`}</span>}
        </label>
        <label className="grid gap-3 rounded-2xl border border-[#d7d7d2] p-5 dark:border-white/10">
          <span className="text-lg font-semibold">Recipient gets <span className="text-sm">{p.currency || "Select currency"}</span></span>
          <Input aria-label="Recipient gets" aria-describedby="dynamic-receive-help" className={`${field} text-2xl font-semibold`}
            inputMode="decimal" autoComplete="off" value={p.receiveAmount} placeholder={amountPlaceholder(p.destinationScale)}
            disabled={p.locked || !p.currency || !p.amountModes.includes("DESTINATION_AMOUNT")}
            onChange={(e) => p.changeReceiveAmount(e.target.value)} />
          <span id="dynamic-receive-help" className="text-sm">Destination input in {p.currency || "the selected currency"}. Recipient net remains subject to verification.</span>
          {p.inputPrecisionOnly ? <span className="text-sm">The provider must verify exact currency precision before review.</span> : p.destinationScale !== undefined && <span className="text-sm">{p.destinationScale === 0 ? "Whole amounts only." : `Up to ${p.destinationScale} decimal places.`}</span>}
        </label>
      </div>
      <p className="text-sm">Choose either supported amount field and complete payment instructions. Financial preparation starts after you pause typing.</p>
      <p>Available {p.sourceCurrency || "funding"} balance: {p.availableBalance === null ? "Unavailable" : `${p.sourceCurrency} ${p.availableBalance}`}</p>
      <p role="status" aria-live="polite">{{
        idle: "Enter an amount and payment instructions.", debouncing: "Waiting for your payment details…", loading: "Preparing financial terms…",
        valid: isVerifiedPayment(p.quote) ? "Verified financial terms ready for review." : "Candidate prepared. Execution unavailable.", unavailable: "Financial preparation unavailable.", expired: "Financial validity expired. Prepare again.",
        insufficient_funds: "Insufficient available funds.", connection_error: "Connection failed. Edit an amount to try again.",
        invalid_amount: "Enter a valid positive amount using the supported currency precision.",
      }[p.quoteState]}</p>
      {p.busy && p.quoteState !== "loading" && <p role="status">Checking payment terms…</p>}
    </div>
    <section aria-label="Payment instructions" className="space-y-4 rounded-xl border p-5">
      <label className="grid gap-2">Payment purpose code
        <select aria-label="Payment purpose code" aria-describedby="dynamic-purpose-status" className={field}
          value={p.purposeOptions.some((option) => option.code === p.instruction.purpose_code) ? p.instruction.purpose_code : ""}
          disabled={p.locked || p.purposeStatus !== "ready"}
          onChange={(e) => p.changeInstruction("purpose_code", e.target.value)}>
          <option value="">Select payment purpose</option>
          {p.purposeOptions.map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
        </select>
      </label>
      <p id="dynamic-purpose-status" role={p.purposeStatus === "error" ? "alert" : "status"} aria-live="polite" className="text-sm">
        {p.purposeStatus === "loading" ? "Loading payment purposes…"
          : p.purposeStatus === "error" ? "Payment purposes are temporarily unavailable. Reopen payment details to try again."
          : p.purposeStatus === "empty" ? "No payment purposes are currently available."
          : p.invalidPurpose}
      </p>
      <label className="grid gap-2">Source of funds
        <select aria-label="Source of funds" className={field}
          value={dynamicSourceOfFundsOptions.includes(p.instruction.source_of_funds) ? p.instruction.source_of_funds : ""}
          disabled={p.locked} onChange={(e) => p.changeInstruction("source_of_funds", e.target.value)}>
          <option value="">Select source of funds</option>
          {dynamicSourceOfFundsOptions.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <label className="grid gap-2">Payment reference
        <Input aria-label="Payment reference" className={field} maxLength={255} value={p.instruction.comment}
          disabled={p.locked} onChange={(e) => p.changeInstruction("comment", e.target.value)} />
      </label>
      {invalidInstruction && Object.values(p.instruction).every((value) => value.length > 0)
        && <p role="alert">{invalidInstruction}</p>}
    </section>
    <Button variant="outline" disabled={p.locked || p.busy || !p.amount || !!invalidInstruction || !!p.invalidPurpose}
      onClick={() => void p.getQuote()}>Prepare financial terms</Button>
    {p.quote && <section aria-label="Quoted payment" className="space-y-3 rounded-xl border p-5">
      <DynamicFinancialValues candidate={p.quote} />
      {p.balanceError && <p role="alert">{p.balanceError}</p>}
    </section>}
    {p.referenceQuote && <DynamicReferenceValues reference={p.referenceQuote} expired={p.expired} />}
    <Button className={button} disabled={p.locked || p.busy || !p.quote || p.quoteState !== "valid" || p.expired
      || !!p.balanceError || !!invalidInstruction || !!p.invalidPurpose}
      onClick={onReview}>Review payment</Button>
    <Button variant="outline" disabled={p.busy || !!p.saved} onClick={onBack}>Back</Button>
  </div>;
}

export function DynamicReviewStep({ payment: p, onBack }: { payment: DynamicPayment; onBack: () => void }) {
  const r = parseVerifiedPayment(p.review) ?? parsePreparationCandidate(p.review);
  const verified = isVerifiedPayment(r) && r.status === "REVIEWED" && r.confirmable;
  // Old cached READY reviews, digests and local checkbox state never grant authority.
  if (p.review && !r) return <section aria-label="Payment review"><p role="status">{candidateExplanation}</p>
    <Button variant="outline" onClick={onBack}>Back</Button><Button disabled>Submit payment</Button></section>;
  if (!r || !p.quote) return null;
  return <section aria-label="Payment review" className="mx-auto max-w-3xl space-y-4">
    <h2 className="text-center text-2xl font-bold">Payment review</h2>
    <p>Beneficiary: {p.options?.beneficiary.id === r.beneficiary_id ? p.options.beneficiary.name : `#${r.beneficiary_id}`} (#{r.beneficiary_id})</p>
    <p>Recipient currency: {r.destination_currency}</p><p>Payout rail: {r.payout_rail}</p>
    <DynamicFinancialValues candidate={r} />
    <p>Payment purpose code: {p.instruction.purpose_code}</p>
    <p>Source of funds: {p.instruction.source_of_funds}</p>
    <p>Payment reference: {p.instruction.comment}</p>
    {p.balanceError && <p role="alert">{p.balanceError}</p>}
    {p.expired && <p role="status">Quote expired. Go back and edit an amount to get a new quote.</p>}
    {p.reviewExpired && <p role="status">Payment checks expired. Review the payment again before submitting.</p>}
    <label className="flex items-start gap-2"><input type="checkbox" checked={p.accepted} disabled={!verified || p.locked || p.busy || p.expired || p.reviewExpired || !!p.saved} onChange={(event) => p.setAccepted(event.target.checked)} />
      I confirm these amounts and payment instructions.</label>
    <div className="flex gap-3">
      <Button variant="outline" disabled={p.busy || !!p.saved} onClick={onBack}>Back</Button>
      <Button className={button} disabled={!verified || p.locked || !p.accepted || p.busy || p.expired || p.reviewExpired || !!p.balanceError || !!p.saved} onClick={() => void p.submit()}>Submit payment</Button>
    </div>
  </section>;
}

export function DynamicResult({ payment: p, onNewPayment }: { payment: DynamicPayment; onNewPayment: () => void }) {
  return <section aria-label="Payment status" className="mx-auto max-w-3xl space-y-4">
    <h2 className="text-2xl font-bold">{p.transfer ? dynamicStatusLabel[p.transfer.status] ?? "Status unavailable" : "Submission recovery"}</h2>
    {p.transfer && <><p role="status">{p.transfer.message}</p><p>{p.transfer.execution_contract_version === 2 ? "Authorized wallet debit" : "Wallet debit"}: {p.transfer.source_currency} {p.transfer.total_usd_debit}</p>
      {p.transfer.execution_contract_version === 2 && <><p>Funds reservation: {p.transfer.reservation_state}</p><p>Provider status: {p.transfer.provider_status ?? "Awaiting provider confirmation"}</p><p>Financial status: {p.transfer.financial_state?.replace(/_/g, " ")}</p>
        <p>Actual settled USD debit: {p.transfer.actual_debit_usd ?? "Pending verification"}</p>
        <p>Actual USD refund credited: {p.transfer.actual_refund_usd}</p>
        {p.transfer.return_funds_pending && <p>Returned funds are pending verification. A return status does not guarantee a full refund.</p>}</>}
      <p>Recipient amount: {p.transfer.destination_amount.currency} {p.transfer.destination_amount.amount}</p><p>Payment: {p.transfer.id}</p>
      {p.transfer.execution_contract_version === 2
        ? <><p>Actual transfer principal: {p.transfer.actual_principal ? `${p.transfer.actual_principal.currency} ${p.transfer.actual_principal.amount}` : "Pending verification"}</p>
            <p>Actual Nium settlement fees: {p.transfer.actual_fees?.map((fee) => `${fee.currency} ${fee.amount}`).join(", ") ?? "Pending verification"}</p></>
        : p.transfer.provider_fee_observation?.status === "SETTLED_FEE_RECORDS"
        ? <p>Observed Nium settlement fees: {p.transfer.provider_fee_observation.fees?.map((fee) => `${fee.currency} ${fee.amount}`).join(", ")}</p>
        : <p>Actual Nium settlement fee: unverified.</p>}</>}
    {p.saved?.id && !p.transfer && <p role="status">Payment status is unavailable and the outcome may be unknown. Refresh this payment's status before starting another payment.</p>}
    {p.saved?.id && <Button variant="outline" onClick={p.refreshStatus}>Refresh payment status</Button>}
    {p.saved?.id && p.transfer && ["paid", "cancelled", "refunded"].includes(p.transfer.status)
      && <Button className={button} disabled={p.busy} onClick={onNewPayment}>Start another payment</Button>}
    {p.saved?.request && !p.saved.id && <><p>The provider outcome may be unknown. Keep this payment identity while recovering.</p>
      <p>Recovery reference: {p.saved.request.client_reference}</p>
      <Button className={button} disabled={p.busy} onClick={() => void p.lookupReference(p.saved!.request!.client_reference)}>Look up saved payment</Button></>}
  </section>;
}

export function DynamicSummary({ payment: p }: { payment: DynamicPayment }) {
  if (!p.transfer && p.referenceQuote) return <DynamicReferenceValues reference={p.referenceQuote} expired={p.expired} />;
  if (!p.transfer && (p.review || p.quote)) return <DynamicFinancialValues candidate={p.review ?? p.quote} />;
  if (!p.transfer && !p.review && !p.quote) return <div className="space-y-3">
    <p className="font-semibold">Dynamic Multi-Currency</p>
    <p>Select a beneficiary and complete the amount and instructions to prepare financial terms. Only verified financial terms can be confirmed.</p>
  </div>;
  const terms = p.transfer;
  const principal = terms?.principal;
  const fee = terms?.included_fee;
  const debit = terms?.total_usd_debit;
  const credit = terms?.destination_amount;
  const rows = [
    ["Payment", "Dynamic Multi-Currency"],
    [`${principal?.currency || p.sourceCurrency} transfer principal`, principal && `${principal.currency} ${principal.amount}`],
    [p.transfer && p.transfer.execution_contract_version !== 2 && p.transfer.fee_classification?.fee_owner !== "NIUM"
      ? "Included fee (ownership unverified)" : p.transfer?.execution_contract_version === 2 ? "Customer-authorized Nium fees" : "Included Nium transaction fee (contract)", fee && `${fee.currency} ${fee.amount}`],
    [p.transfer?.execution_contract_version === 2 ? "Authorized USD wallet debit" : "Historical authorized wallet debit", debit && `${principal?.currency || p.sourceCurrency} ${debit}`],
    ["Recipient amount", credit && `${credit.currency} ${credit.amount}`],
    [p.transfer?.execution_contract_version === 2 ? "Quote expiry" : "Historical quote expiry", terms?.quote_expires_at],
  ];
  return <dl className="space-y-3">{rows.map(([label, value]) => <div key={label} className="flex justify-between gap-4">
    <dt>{label}</dt><dd className="break-all text-right font-semibold">{value || "Awaiting provider terms"}</dd>
  </div>)}</dl>;
}

export function DynamicRecovery({ payment: p, disabled = false }: { payment: DynamicPayment; disabled?: boolean }) {
  const [reference, setReference] = useState("");
  const [id, setId] = useState("");
  const blocked = disabled || p.busy;
  return <section aria-label="Dynamic payment recovery" className="space-y-3 rounded-xl border p-5">
    <h3 className="font-semibold">Find an existing Dynamic payment</h3>
    <p className="text-sm">Check your payments if browser recovery details are missing. These lookups never send a payment.</p>
    {disabled && <p role="status">Resolve the active saved payment before opening another payment.</p>}
    <label className="grid gap-2">Dynamic client reference<Input aria-label="Dynamic client reference" value={reference}
      disabled={blocked} onChange={(event) => setReference(event.target.value)} /></label>
    <Button variant="outline" disabled={blocked || !reference} onClick={() => void p.lookupReference(reference)}>Find payment by reference</Button>
    <label className="grid gap-2">Dynamic transfer ID<Input aria-label="Dynamic transfer ID" value={id}
      disabled={blocked} onChange={(event) => setId(event.target.value)} /></label>
    <Button variant="outline" disabled={blocked || !id} onClick={() => void p.lookupId(id)}>Find payment by ID</Button>
    <Button variant="outline" disabled={blocked} onClick={() => void p.lookupRecent()}>Show recent Dynamic payments</Button>
    {p.recovering && <p role="status">Looking up your Dynamic payments…</p>}
    {p.recoveryError && <p role="alert">{p.recoveryError}</p>}
    {p.recoveryPage && <div aria-label="Recent Dynamic payments" className="space-y-3">
      {p.recoveryPage.data.length === 0 && <p>No payments were found on this page. An unknown outcome still requires checking its original reference.</p>}
      {p.recoveryPage.data.map((item) => <div key={item.id} className="space-y-1 border-t pt-3">
        <p className="break-all">{item.id}</p><p>Beneficiary #{item.beneficiary.id} · {dynamicStatusLabel[item.status]}</p>
        <p>{item.execution_contract_version === 2 ? "Authorized amounts: " : ""}{item.source_currency} {item.total_usd_debit} · {item.destination_amount.currency} {item.destination_amount.amount}</p>
        {item.execution_contract_version === 2 && <p>Funds reservation: {item.reservation_state} · Actual debit: {item.actual_debit_usd ?? "Pending verification"} USD · Refund credited: {item.actual_refund_usd} USD</p>}
        {item.created_at && <p>Created: {item.created_at}</p>}
        <Button variant="outline" disabled={blocked || (!!p.saved && p.saved.id !== item.id)}
          onClick={() => void p.lookupId(item.id)}>Open payment {item.id}</Button>
      </div>)}
      {p.recoveryPage.page > 1 && <Button variant="outline" disabled={blocked}
        onClick={() => void p.lookupRecent(p.recoveryPage!.page - 1)}>Previous payments</Button>}
      {p.recoveryPage.next_page !== null && <Button variant="outline" disabled={blocked}
        onClick={() => void p.lookupRecent(p.recoveryPage!.next_page!)}>More payments</Button>}
    </div>}
  </section>;
}

export function DynamicActivity({ transfer, name }: { transfer: DynamicTransfer; name?: string }) {
  return <div className="space-y-2 px-5 py-5">
    <p className="break-all font-semibold">{transfer.id}</p>
    <p>{name ?? `Beneficiary #${transfer.beneficiary.id}`} · Dynamic Multi-Currency</p>
    <p>{dynamicStatusLabel[transfer.status] ?? "Status unavailable"}</p>
    <p>{transfer.execution_contract_version === 2 ? "Authorized wallet debit" : "Wallet debit"}: {transfer.source_currency} {transfer.total_usd_debit}</p>
    {transfer.execution_contract_version === 2 && <><p>Funds reservation: {transfer.reservation_state}</p>
      <p>Actual settled USD debit: {transfer.actual_debit_usd ?? "Pending verification"}</p>
      <p>Actual USD refund credited: {transfer.actual_refund_usd}</p></>}
    <p>Recipient amount: {transfer.destination_amount.currency} {transfer.destination_amount.amount}</p>
  </div>;
}
