import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountTransfers from "./AccountTransfers";
import AccountDynamicTransfer from "./AccountDynamicTransfer";
import { ApiRequestError } from "@/services/apiClient";
import type { Beneficiary } from "@/services/moneyMovementService";
import type { DynamicMode, DynamicTransfer } from "@/services/niumDynamicService";
import type { LocalVerifiedPayment } from "@/services/niumDynamicVerified";
import { confirmationRequestDigest, type DefinitiveRejection } from "@/services/niumDynamicConfirmationOutcome";
import { paymentResolution } from "@/test/niumCustomerFlowFixtures";
import { dynamicBeneficiary, dynamicInput, dynamicOptionsFixture, dynamicRateFixture, dynamicReferenceFixture,
  dynamicReviewedFixture, dynamicTransferFixture, dynamicVerifiedFixture, dynamicVerifiedOptions,
  savedDynamicConfirmation } from "@/test/dynamicPaymentFixtures";

const api = vi.hoisted(() => ({ getProviders: vi.fn(), getBeneficiaries: vi.fn(), getNiumPurposeCodes: vi.fn(),
  getBalances: vi.fn(), getTransfers: vi.fn(), getTransfer: vi.fn(), getBeneficiary: vi.fn(),
  createTransfer: vi.fn(), reviewTransfer: vi.fn(), submitTransfer: vi.fn(), syncTransferStatus: vi.fn(), cancelTransfer: vi.fn(),
  dynamicOptions: vi.fn<typeof import("@/services/niumDynamicService").dynamicOptions>(),
  dynamicStatus: vi.fn<typeof import("@/services/niumDynamicService").dynamicStatus>(),
  dynamicTransfers: vi.fn<typeof import("@/services/niumDynamicService").dynamicTransfers>(),
  dynamicQuoteOnly: vi.fn<typeof import("@/services/niumDynamicQuoteOnly").dynamicQuoteOnly>(),
  verifiedQuote: vi.fn<typeof import("@/services/niumDynamicVerified").verifiedQuote>(),
  verifiedReview: vi.fn<typeof import("@/services/niumDynamicVerified").verifiedReview>(),
  verifiedConfirm: vi.fn<typeof import("@/services/niumDynamicVerified").verifiedConfirm>(),
  resolveNiumPaymentFlow: vi.fn<typeof import("@/services/niumCustomerFlow").resolveNiumPaymentFlow>(),
  dynamicConfirmationOutcome: vi.fn<typeof import("@/services/niumDynamicConfirmationOutcome").dynamicConfirmationOutcome>(),
}));
vi.mock("@/services/moneyMovementService", () => api);
vi.mock("@/services/fxOrderService", () => api);
vi.mock("@/services/niumDynamicService", () => api);
vi.mock("@/services/niumDynamicQuoteOnly", async (original) => ({ ...await original<typeof import("@/services/niumDynamicQuoteOnly")>(), dynamicQuoteOnly: api.dynamicQuoteOnly }));
vi.mock("@/services/niumDynamicVerified", async (original) => ({ ...await original<typeof import("@/services/niumDynamicVerified")>(),
  verifiedQuote: api.verifiedQuote, verifiedReview: api.verifiedReview, verifiedConfirm: api.verifiedConfirm }));
vi.mock("@/services/niumCustomerFlow", async (original) => ({ ...await original<typeof import("@/services/niumCustomerFlow")>(), resolveNiumPaymentFlow: api.resolveNiumPaymentFlow }));
vi.mock("@/services/niumDynamicConfirmationOutcome", async (original) => ({ ...await original<typeof import("@/services/niumDynamicConfirmationOutcome")>(), dynamicConfirmationOutcome: api.dynamicConfirmationOutcome }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "12", kycStatus: "approved" }, token: "customer-token" }) }));
const auth = { userId: "12", token: "customer-token" };
const instruction = dynamicInput.instruction;
const request = savedDynamicConfirmation;
const makeTransfer = dynamicTransferFixture;
const clients: QueryClient[] = [];
let prepared: LocalVerifiedPayment;
const Location = () => <output aria-label="Current route">{useLocation().pathname}</output>;
const mount = (path = "/account/transfers") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Location /><Routes>
    <Route path="/account/transfers" element={<AccountTransfers />} />
    <Route path="/account/transfers/dynamic" element={<AccountDynamicTransfer />} />
  </Routes></MemoryRouter></QueryClientProvider>);
};
const findPayeeCard = (name = dynamicBeneficiary.full_name) => screen.findByRole("button", {
  // The accessible name includes the provider logo before the recipient name.
  // Match the exact recipient label so GBP Payee cannot select Second GBP Payee.
  name: (_accessibleName, card) => card.querySelector("p")?.textContent === name,
});
async function selectPayee(name = dynamicBeneficiary.full_name) {
  const button = await findPayeeCard(name);
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}
async function openDetails() {
  await selectPayee();
  await waitFor(() => expect(screen.getByLabelText("You send")).toBeEnabled());
}
async function quotePayment(mode: DynamicMode = "SOURCE_AMOUNT") {
  await openDetails();
  fireEvent.change(screen.getByLabelText(mode === "SOURCE_AMOUNT" ? "You send" : "Recipient gets"),
    { target: { value: mode === "SOURCE_AMOUNT" ? "1000" : "784" } });
  await screen.findByRole("region", { name: "Provider quote" });
}
function enterInstruction(values = instruction) {
  fireEvent.change(screen.getByLabelText("Payment purpose"), { target: { value: values.purpose_code } });
  fireEvent.change(screen.getByLabelText("Source of funds"), { target: { value: values.source_of_funds } });
  fireEvent.change(screen.getByLabelText("Payment reference"), { target: { value: values.comment } });
}
async function reviewPayment(values = instruction) {
  enterInstruction(values);
  const review = screen.getByRole("button", { name: "Review transfer" });
  await waitFor(() => expect(review).toBeEnabled());
  fireEvent.click(review);
}
async function acceptReview() {
  const region = await screen.findByRole("region", { name: "Payment review" });
  fireEvent.click(within(region).getByRole("checkbox"));
}
function expectRow(region: HTMLElement, label: string, value: string) {
  const term = within(region).getByText(label, { selector: "dt" });
  expect(term.parentElement).toHaveTextContent(value);
}
const stored = () => JSON.parse(sessionStorage.getItem("origin-dynamic-payment:12")!);
const unavailable = "We couldn't retrieve the transfer details. Please try again.";
const uncertain = "Your transfer status is being checked. Please do not submit another transfer.";
const insufficient = "Your available USD balance is insufficient for this transfer.";
const resultRegion = () => screen.findByRole("region", { name: "Payment status" });
function legacyPayee(country: string, currency: string, method: string | null): Beneficiary {
  return { ...dynamicBeneficiary, full_name: "Legacy payee", country_code: country, bank_country_code: country,
    currency, payout_method: method,
    ...(currency === "SGD" ? { payout_admission: { allowed: false, reason: "financial_terms_unverified", preparation_allowed: true,
      beneficiary_id: 4, provider_id: 10, source_currency: "USD", destination_country: country, destination_currency: currency, payout_method: "LOCAL" } } : {}) };
}
beforeEach(() => {
  vi.resetAllMocks(); sessionStorage.clear(); localStorage.clear(); vi.stubGlobal("crypto", webcrypto);
  prepared = dynamicVerifiedFixture();
  api.dynamicTransfers.mockResolvedValue({ data: [], page: 1, per_page: 20, has_more: false, next_page: null });
  api.getProviders.mockResolvedValue({ data: [{ id: 10, code: "nium", name: "Nium", status: "active", supports_transfers: true }] });
  api.getBeneficiaries.mockResolvedValue([dynamicBeneficiary]);
  api.getBalances.mockResolvedValue([{ id: 3, user_id: 12, provider_id: 10, currency: "USD", available_balance: "5000" }]);
  api.getTransfers.mockResolvedValue([]);
  api.getNiumPurposeCodes.mockResolvedValue({ data: [{ code: "IR005", label: "Payment purpose" }] });
  api.resolveNiumPaymentFlow.mockResolvedValue(paymentResolution(dynamicBeneficiary));
  api.dynamicOptions.mockResolvedValue(dynamicOptionsFixture());
  api.dynamicQuoteOnly.mockImplementation(async (_auth, body) => dynamicRateFixture(body));
  // Real parsers, input/financial comparisons, consent, storage and receipt matching stay active.
  api.verifiedQuote.mockImplementation(async (_auth, body) => { prepared = dynamicVerifiedFixture(body); return prepared; });
  api.verifiedReview.mockImplementation(async () => dynamicReviewedFixture(prepared));
  api.verifiedConfirm.mockImplementation(async (_auth, body) => makeTransfer("processing", body));
  api.dynamicStatus.mockImplementation(async () => {
    const body = api.verifiedConfirm.mock.calls[api.verifiedConfirm.mock.calls.length - 1]?.[1] ?? request;
    return makeTransfer("processing", body);
  });
  api.dynamicConfirmationOutcome.mockResolvedValue({ outcome: "UNKNOWN" });
});
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); sessionStorage.clear(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Dynamic instruction fields before Quote", () => {
  it("shows all fields before quoting, displays the backend label and keeps the wire code without a default", async () => {
    mount(); await openDetails(); await screen.findByRole("option", { name: "Payment purpose" });
    const purpose = screen.getByRole("combobox", { name: "Payment purpose" });
    expect(purpose).toHaveValue(""); expect(screen.getByLabelText("Source of funds")).toHaveValue("");
    const source = screen.getByRole("combobox", { name: "Source of funds" });
    expect(Array.from(within(source).getAllByRole("option"), (option) => ({ value: option.getAttribute("value"), label: option.textContent })))
      .toEqual([{ value: "", label: "Select source of funds" }, ...["Salary", "Personal Savings", "Personal Wealth", "Retirement Funds",
        "Business Owner/Shareholder", "Loan Facility", "Personal Account", "Corporate Account"].map((value) => ({ value, label: value }))]);
    expect(screen.getByLabelText("Payment reference")).toHaveAttribute("maxlength", "255");
    enterInstruction(); expect(purpose).toHaveValue(instruction.purpose_code);
    expect(screen.getByRole("button", { name: "Review transfer" })).toBeDisabled();
    expect(screen.queryByRole("region", { name: "Provider quote" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm transfer" })).not.toBeInTheDocument();
    expect(api.dynamicQuoteOnly).not.toHaveBeenCalled(); expect(api.verifiedQuote).not.toHaveBeenCalled(); expect(api.verifiedReview).not.toHaveBeenCalled();
  });
  it("shows purpose loading independently and preserves a reference typed before the catalogue returns", async () => {
    let resolve!: (value: { data: { code: string; label: string }[] }) => void;
    api.getNiumPurposeCodes.mockReturnValueOnce(new Promise((yes) => { resolve = yes; }));
    mount(); await openDetails();
    expect(screen.getByText("Loading payment purposes…")).toBeVisible();
    expect(screen.getByLabelText("Payment purpose")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Payment reference"), { target: { value: "Typed before catalogue" } });
    await act(async () => resolve({ data: [{ code: instruction.purpose_code, label: "Backend purpose" }] }));
    await screen.findByRole("option", { name: "Backend purpose" });
    expect(screen.getByLabelText("Payment reference")).toHaveValue("Typed before catalogue");
    expect(screen.getByLabelText("Payment purpose")).toHaveValue("");
  });
  it.each(["error", "empty"])("blocks Review for a purpose catalogue %s without adding fallback values", async (state) => {
    if (state === "error") api.getNiumPurposeCodes.mockRejectedValueOnce(new Error("Catalogue unavailable"));
    else api.getNiumPurposeCodes.mockResolvedValueOnce({ data: [] });
    mount(); await quotePayment();
    expect(await screen.findByText("Payment purposes are currently unavailable. Please reopen this transfer later.")).toBeVisible();
    const purpose = screen.getByLabelText("Payment purpose");
    expect(purpose).toBeDisabled(); expect(within(purpose).getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Review transfer" })).toBeDisabled(); expect(api.verifiedReview).not.toHaveBeenCalled();
  });
  it.each(["", " Invoice", "Invoice ", "ก".repeat(86)])("keeps backend reference validation for %j", async (comment) => {
    mount(); await quotePayment(); enterInstruction({ ...instruction, comment });
    expect(screen.getByRole("button", { name: "Review transfer" })).toBeDisabled();
    expect(api.verifiedQuote).not.toHaveBeenCalled(); expect(api.verifiedReview).not.toHaveBeenCalled();
  });
  it("uses the single-line reference value after the browser removes a newline", async () => {
    mount(); await quotePayment(); enterInstruction({ ...instruction, comment: "Invoice\n" });
    // The DOM text input strips CR/LF. Raw rejection remains covered at the hook/terms boundary.
    expect(screen.getByLabelText("Payment reference")).toHaveValue("Invoice");
    fireEvent.click(screen.getByRole("button", { name: "Review transfer" }));
    await screen.findByRole("region", { name: "Payment review" });
    expect(api.verifiedQuote).toHaveBeenCalledWith(auth, expect.objectContaining({ ...dynamicInput, client_reference: expect.stringMatching(/^DYN-/) }), expect.any(AbortSignal));
    expect(api.verifiedReview).toHaveBeenCalledWith(auth, { ...dynamicInput, authority_id: prepared.authority_id, authority_fingerprint: prepared.authority_fingerprint }, expect.any(AbortSignal));
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it.each(["a".repeat(255), "ก".repeat(85)])("requires source of funds and sends an exact 255-byte reference through the Verified payload (%j)", async (comment) => {
    mount(); await quotePayment();
    enterInstruction({ ...instruction, comment, source_of_funds: "" });
    expect(screen.getByRole("button", { name: "Review transfer" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Source of funds"), { target: { value: instruction.source_of_funds } });
    fireEvent.click(screen.getByRole("button", { name: "Review transfer" }));
    await screen.findByRole("region", { name: "Payment review" });
    expect(api.verifiedReview).toHaveBeenCalledWith(auth, expect.objectContaining({ instruction: { ...instruction, comment } }), expect.any(AbortSignal));
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("sends a selected source of funds unchanged and offers no unlisted value", async () => {
    mount(); await quotePayment(); enterInstruction({ ...instruction, source_of_funds: "" });
    const source = screen.getByLabelText("Source of funds"); expect(source).toHaveValue("");
    fireEvent.change(source, { target: { value: "UNLISTED" } });
    expect(screen.getByRole("button", { name: "Review transfer" })).toBeDisabled(); expect(api.verifiedReview).not.toHaveBeenCalled();
    const selected = { ...instruction, source_of_funds: "Business Owner/Shareholder" };
    await reviewPayment(selected);
    expectRow(await screen.findByRole("region", { name: "Payment review" }), "Source of funds", selected.source_of_funds);
    expect(api.verifiedReview).toHaveBeenCalledWith(auth, expect.objectContaining({ instruction: selected }), expect.any(AbortSignal));
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
});

describe("Move funds Dynamic payment", () => {
  it("finds a payment after complete browser identity loss using recent listing and a selected GET status", async () => {
    api.dynamicTransfers.mockResolvedValueOnce({ data: [makeTransfer("pending_provider_confirmation")], page: 1, per_page: 20, has_more: true, next_page: 2 });
    api.dynamicStatus.mockResolvedValue(makeTransfer("pending_provider_confirmation")); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Show recent transfers" }));
    const recent = within(await screen.findByLabelText("Recent Dynamic payments"));
    expect(recent.getByText("Checking transfer status")).toBeVisible(); expect(recent.getByRole("button", { name: "More transfers" })).toBeEnabled();
    expect(api.dynamicStatus).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
    fireEvent.click(recent.getByRole("button", { name: `Open transfer ${makeTransfer().id}` }));
    const status = await resultRegion(); expect(within(status).getByRole("heading", { name: "Checking transfer status" })).toBeVisible();
    expect(stored()).toEqual({ id: makeTransfer().id, beneficiaryId: 4 });
    expect(api.dynamicStatus).toHaveBeenCalledWith(auth, makeTransfer().id);
    expect(api.verifiedConfirm).not.toHaveBeenCalled(); expect(api.createTransfer).not.toHaveBeenCalled();
  });
  it("recovers by a manually retained exact client reference without creating a payment", async () => {
    const reference = "Exact.case:reference";
    api.dynamicStatus.mockResolvedValue(makeTransfer("processing", { ...request, client_reference: reference }));
    api.dynamicTransfers.mockResolvedValueOnce({ data: [makeTransfer("processing", { ...request, client_reference: reference })], page: 1, per_page: 20, has_more: false, next_page: null });
    mount(); fireEvent.change(await screen.findByLabelText("Transfer reference"), { target: { value: reference } });
    fireEvent.click(screen.getByRole("button", { name: "Find transfer by reference" })); await resultRegion();
    expect(api.dynamicTransfers).toHaveBeenCalledWith(auth, { client_reference: reference });
    expect(api.verifiedConfirm).not.toHaveBeenCalled(); expect(api.createTransfer).not.toHaveBeenCalled();
  });
  it("displays destination-driven USD principal and total entirely from the backend", async () => {
    api.verifiedQuote.mockImplementationOnce(async (_auth, body) => {
      prepared = dynamicVerifiedFixture(body, undefined, { principal: "1999.37", total: "2019.37", destination: "784" }); return prepared;
    });
    mount(); await quotePayment("DESTINATION_AMOUNT");
    const reference = screen.getByRole("region", { name: "Provider quote" }); expectRow(reference, "Total USD debit", "Unverified");
    await reviewPayment(); const reviewed = await screen.findByRole("region", { name: "Payment review" });
    expectRow(reviewed, "Total USD debit", "USD 2019.37"); expectRow(reviewed, "Transfer fee", "USD 20");
    expect(prepared.financial_values.principal).toBe("1999.37"); expect(prepared.financial_values.provider_instruction).toEqual({ amount: "784", currency: "GBP" });
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("does not display an unverified fee or accept financial terms when provider pricing evidence is missing", async () => {
    api.verifiedQuote.mockImplementation(async (_auth, body) => dynamicReferenceFixture(body));
    mount(); await quotePayment(); const reference = screen.getByRole("region", { name: "Provider quote" });
    expectRow(reference, "Transfer fee", "Unverified"); expectRow(reference, "Total USD debit", "Unverified");
    await reviewPayment(); const indicative = await screen.findByRole("region", { name: "Indicative quote" });
    expectRow(indicative, "Transfer fee", "—"); expectRow(indicative, "Total USD debit", "—");
    expect(within(indicative).queryByText("USD 0")).not.toBeInTheDocument();
    expect(api.verifiedQuote).toHaveBeenCalledTimes(1);
    // Review may retry evidence acquisition, but a reference cannot authorize financial review.
    const review = screen.getByRole("button", { name: "Review transfer" });
    await waitFor(() => expect(review).toBeEnabled());
    await act(async () => { fireEvent.click(review); });
    expect(api.verifiedQuote).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(review).toBeEnabled());
    const retried = screen.getByRole("region", { name: "Indicative quote" });
    expectRow(retried, "Transfer fee", "—"); expectRow(retried, "Total USD debit", "—");
    expect(within(retried).queryByText("USD 0")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Payment review" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm transfer" })).not.toBeInTheDocument();
    expect(sessionStorage.getItem("origin-dynamic-payment:12")).toBeNull();
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
    expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled();
  });
  it("uses the existing recipient cards before requesting authoritative currencies", async () => {
    mount(); await screen.findByRole("button", { name: /GBP Payee/ });
    expect(screen.getByRole("heading", { name: "Move funds" })).toBeVisible();
    expect(screen.getAllByRole("button", { name: /GBP Payee/ })).toHaveLength(1);
    expect(screen.queryByLabelText("Recipient currency")).not.toBeInTheDocument(); expect(api.dynamicOptions).not.toHaveBeenCalled();
    await openDetails(); expect(screen.getByLabelText("Recipient currency")).toHaveTextContent(/^GBP$/);
    expect(screen.queryByRole("combobox", { name: "Recipient currency" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Recipient gets")).toBeVisible(); expect(screen.queryByLabelText("Amount mode")).not.toBeInTheDocument();
    expect(api.getBeneficiaries).toHaveBeenCalledTimes(1);
    expect(api.resolveNiumPaymentFlow).toHaveBeenCalledWith(auth, { beneficiary_id: 4, pipeline: "AUTO" }, expect.any(AbortSignal));
    expect(api.dynamicOptions).toHaveBeenCalledWith(auth, 4);
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent("Payment details");
  });
  it("shows one verified Nium wallet fee and exact total debit through customer Review", async () => {
    mount(); await quotePayment(); expect(screen.getByLabelText("You send")).toHaveValue("1000");
    expect(screen.getByLabelText("Recipient gets")).toHaveValue("784.00");
    expectRow(screen.getByRole("region", { name: "Provider quote" }), "Total USD debit", "Unverified");
    await reviewPayment(); const region = await screen.findByRole("region", { name: "Payment review" });
    expect(within(region).getByLabelText("Recipient currency")).toHaveTextContent("GBP");
    expectRow(region, "Exchange rate", "1 USD = 0.8 GBP"); expectRow(region, "Transfer fee", "USD 20");
    expectRow(region, "Transfer method", "Local bank transfer"); expectRow(region, "Total USD debit", "USD 1000");
    expectRow(region, "Recipient gets", "GBP 784");
    expect(prepared.financial_values).toMatchObject({ principal: "980", total_usd_debit: "1000", origin_service_fee_usd: "0", origin_fx_markup: "0" });
    expect(prepared.financial_values.fees).toHaveLength(1); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it.each(["missing", "0", "21", "EUR"])("keeps settlement observation %s separate without repricing or Origin revenue", async (value) => {
    const transfer: DynamicTransfer = { ...makeTransfer(value === "missing" ? "processing" : "requires_attention"),
      provider_fee_observation: value === "missing" ? { status: "UNVERIFIED", fees: null }
        : { status: "SETTLED_FEE_RECORDS", fees: [{ currency: value === "EUR" ? "EUR" : "USD", amount: value === "EUR" ? "7.25" : value }] } };
    api.dynamicStatus.mockImplementation(async () => ({ ...transfer, client_reference: api.verifiedConfirm.mock.calls[0][1].client_reference }));
    mount(); await quotePayment(); await reviewPayment(); await acceptReview();
    fireEvent.click(screen.getByRole("button", { name: "Confirm transfer" }));
    await waitFor(() => expect(api.dynamicStatus).toHaveBeenCalledWith(auth, transfer.id));
    const region = await resultRegion();
    await within(region).findByRole("heading", { name: value === "missing" ? "Processing" : "Contact support" });
    expectRow(region, "Total USD debit", "USD 1000"); expectRow(region, "Amount debited", "—");
    expect(within(region).getByRole("link", { name: "View transaction details and history" })).toHaveAttribute("href", "/account/transactions");
    expect(screen.queryByText(/Origin revenue|platform fee/i)).not.toBeInTheDocument();
    expect(api.verifiedConfirm).toHaveBeenCalledTimes(1); expect(prepared.financial_values.fees[0].amount).toBe("20");
  });
  it("keeps provider listing, customer entitlement and pricing distinct from execution", async () => {
    api.dynamicOptions.mockResolvedValueOnce({ ...dynamicOptionsFixture(), verified_preparation: undefined,
      provider_listing: { status: "LISTED", reason_codes: [] }, customer_entitlement: "UNAVAILABLE",
      financial_authorization: "CUSTOMER_PRICING_AUTHORIZED" });
    mount(); await selectPayee(); await screen.findByRole("button", { name: "Change recipient" });
    await waitFor(() => expect(api.dynamicOptions).toHaveBeenCalled());
    expect(screen.getByLabelText("You send")).toBeDisabled(); expect(screen.getByRole("button", { name: "Review transfer" })).toBeDisabled();
    expect(api.dynamicQuoteOnly).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("never promotes QUOTE_REFERENCE_ONLY to an executable Review", async () => {
    api.verifiedQuote.mockImplementationOnce(async (_auth, body) => dynamicReferenceFixture(body));
    mount(); await quotePayment(); await reviewPayment(); await screen.findByRole("region", { name: "Indicative quote" });
    expect(screen.queryByRole("region", { name: "Payment review" })).not.toBeInTheDocument(); expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("disables an amount direction omitted by the authoritative options", async () => {
    api.dynamicOptions.mockResolvedValueOnce({ ...dynamicOptionsFixture(), verified_preparation: dynamicVerifiedOptions(dynamicBeneficiary, ["SOURCE_AMOUNT"]) });
    mount(); await openDetails(); expect(screen.getByLabelText("Recipient gets")).toBeDisabled(); expect(api.dynamicQuoteOnly).not.toHaveBeenCalled();
  });
  it("retains a known transfer ID when the post-response storage update fails", async () => {
    mount(); await quotePayment(); await reviewPayment(); await acceptReview();
    const store = Storage.prototype.setItem; let writes = 0;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (key, value) {
      if (key === "origin-dynamic-payment:12" && ++writes === 2) throw new Error("Storage update failed"); store.call(this, key, value);
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm transfer" }));
    await waitFor(() => expect(api.dynamicStatus).toHaveBeenCalledWith(auth, makeTransfer().id));
    expect(screen.getByRole("button", { name: "Refresh payment status" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Check transfer status" })).not.toBeInTheDocument(); expect(api.verifiedConfirm).toHaveBeenCalledTimes(1);
  });
  it("keeps an ambiguous submission identity when returned financial terms do not match Review", async () => {
    api.verifiedConfirm.mockImplementationOnce(async (_auth, body) => ({ ...makeTransfer("processing", body), total_usd_debit: "1020" }));
    mount(); await quotePayment(); await reviewPayment(); await acceptReview(); fireEvent.click(screen.getByRole("button", { name: "Confirm transfer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(uncertain);
    expect(screen.getByRole("button", { name: "Check transfer status" })).toBeEnabled();
    expect(stored()).toEqual({ request: api.verifiedConfirm.mock.calls[0][1] });
    expect(api.dynamicStatus).not.toHaveBeenCalled(); expect(api.verifiedConfirm).toHaveBeenCalledTimes(1);
  });
  it("retains a saved transfer during a status timeout without presenting definitive failure", async () => {
    sessionStorage.setItem("origin-dynamic-payment:12", JSON.stringify({ request, id: makeTransfer().id }));
    api.dynamicStatus.mockRejectedValueOnce(new ApiRequestError("Status timeout", 0)); mount();
    expect(await screen.findByRole("alert")).toHaveTextContent(uncertain);
    expect(screen.queryByRole("heading", { name: "Failed" })).not.toBeInTheDocument(); expect(screen.queryByRole("button", { name: "New transfer" })).not.toBeInTheDocument();
    expect(api.verifiedConfirm).not.toHaveBeenCalled(); expect(stored().id).toBe(makeTransfer().id);
  });
  it("shows no invented currencies when the backend reports an unavailable corridor", async () => {
    api.dynamicOptions.mockResolvedValueOnce({ ...dynamicOptionsFixture(), verified_preparation: undefined, status: "UNAVAILABLE",
      reason_codes: ["dynamic_customer_corridor_not_permitted"], quote_availability: { status: "UNAVAILABLE", destination_currencies: [], reason_codes: ["dynamic_customer_corridor_not_permitted"] } });
    mount(); await selectPayee(); await screen.findByText("This receiving account is currently unavailable for this transfer.");
    expect(screen.getByLabelText("Recipient currency")).toHaveTextContent("GBP");
    expect(screen.queryByRole("combobox", { name: "Recipient currency" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("You send")).toBeDisabled(); expect(api.dynamicQuoteOnly).not.toHaveBeenCalled();
  });
  it.each([["HK", "USD", "SWIFT"], ["SG", "SGD", "LOCAL"], ["GB", "GBP", "SWIFT"], ["US", "USD", null]] as const)(
    "checks backend Dynamic eligibility for %s/%s/%s and never falls back on refusal", async (country, currency, method) => {
      const payee = legacyPayee(country, currency, method); api.getBeneficiaries.mockResolvedValueOnce([payee]);
      api.resolveNiumPaymentFlow.mockResolvedValueOnce({ ...paymentResolution(payee), pipeline: "UNSUPPORTED", readiness: "UNAVAILABLE", next_action: "NONE", reason_codes: ["beneficiary_corridor_unsupported"] });
      mount(); await selectPayee("Legacy payee");
      expect(await screen.findByText("This country, currency and payment method combination is not supported.")).toBeVisible();
      expect(api.resolveNiumPaymentFlow).toHaveBeenCalledWith(auth, { beneficiary_id: 4, pipeline: "AUTO" }, expect.any(AbortSignal));
      expect(api.dynamicOptions).not.toHaveBeenCalled(); expect(screen.queryByPlaceholderText("Enter an amount")).not.toBeInTheDocument();
      expect(api.dynamicQuoteOnly).not.toHaveBeenCalled(); expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled();
    });
  it("fails closed and shows a safe unknown backend refusal even if it includes currencies", async () => {
    api.dynamicOptions.mockResolvedValueOnce({ ...dynamicOptionsFixture(), verified_preparation: undefined, status: "UNAVAILABLE",
      reason_codes: ["dynamic_provider_account_ineligible"], quote_availability: { status: "UNAVAILABLE", destination_currencies: ["GBP"], reason_codes: ["dynamic_provider_account_ineligible"] } });
    mount(); await selectPayee(); await screen.findByText("This receiving account is currently unavailable for this transfer.");
    expect(screen.getByLabelText("You send")).toBeDisabled(); expect(screen.queryByText(/dynamic_provider_account_ineligible/)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Recipient currency" })).not.toBeInTheDocument(); expect(api.dynamicQuoteOnly).not.toHaveBeenCalled();
  });
  it.each(["approved", "verified"])("lets a backend-eligible %s recipient reach the currency check", async (status) => {
    api.getBeneficiaries.mockResolvedValueOnce([{ ...dynamicBeneficiary, status }]); mount(); await openDetails(); expect(api.dynamicOptions).toHaveBeenCalledTimes(1);
  });
  it("redirects old Dynamic links to Move funds and recovers their saved operation", async () => {
    sessionStorage.setItem("origin-dynamic-payment:12", JSON.stringify({ request })); mount("/account/transfers/dynamic");
    expect(await screen.findByRole("button", { name: "Check transfer status" })).toBeEnabled();
    expect(screen.getByLabelText("Current route")).toHaveTextContent(/^\/account\/transfers$/);
    expect(screen.getByRole("heading", { name: "Move funds" })).toBeVisible(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("keeps existing HK USD SWIFT selection on its original details step", async () => {
    const payee = legacyPayee("HK", "USD", "SWIFT"); api.getBeneficiaries.mockResolvedValueOnce([payee]);
    api.resolveNiumPaymentFlow.mockResolvedValueOnce(paymentResolution(payee, "STANDARD"));
    mount(); await selectPayee("Legacy payee"); expect(await screen.findByPlaceholderText("Enter an amount")).toBeVisible();
    expect(screen.queryByRole("radio", { name: "Dynamic Multi-Currency" })).not.toBeInTheDocument();
    expect(api.dynamicOptions).not.toHaveBeenCalled(); expect(api.dynamicQuoteOnly).not.toHaveBeenCalled(); expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  // USD->USD executable Dynamic switching remains unsupported; retain the valid Standard case.
  it("keeps HK/USD/SWIFT on Standard without offering an executable Dynamic switch", async () => {
    const payee = legacyPayee("HK", "USD", "SWIFT");
    api.getBeneficiaries.mockResolvedValue([payee]);
    api.resolveNiumPaymentFlow.mockImplementation(async (_auth, input) => input.pipeline === "DYNAMIC_VERIFIED"
      ? { ...paymentResolution(payee), pipeline: "UNSUPPORTED", readiness: "UNAVAILABLE", next_action: "NONE", reason_codes: ["beneficiary_corridor_unsupported"] }
      : paymentResolution(payee, "STANDARD"));
    api.dynamicOptions.mockResolvedValue(dynamicOptionsFixture(payee));
    mount(); await selectPayee("Legacy payee"); fireEvent.change(await screen.findByPlaceholderText("Enter an amount"), { target: { value: "10" } });
    expect(screen.queryByRole("radio", { name: "Dynamic Multi-Currency" })).not.toBeInTheDocument();
    expect(api.dynamicOptions).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
    expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled();
  });
  it("routes fresh eligible SG/SGD/LOCAL AUTO into Dynamic without exposing Standard SGD", async () => {
    const payee = legacyPayee("SG", "SGD", "LOCAL");
    api.getBeneficiaries.mockResolvedValue([payee]);
    api.resolveNiumPaymentFlow.mockResolvedValue(paymentResolution(payee));
    api.dynamicOptions.mockResolvedValue(dynamicOptionsFixture(payee));
    mount(); await selectPayee("Legacy payee");
    await waitFor(() => expect(screen.getByLabelText("You send")).toBeEnabled());
    expect(screen.getByLabelText("Recipient gets")).toBeEnabled();
    expect(screen.getByLabelText("Recipient currency")).toHaveTextContent(/^SGD$/);
    expect(screen.getByRole("radio", { name: "Dynamic Multi-Currency" })).toBeChecked();
    expect(screen.queryByRole("radio", { name: /Standard SGD/ })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Enter an amount")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "SGD LOCAL payment review" })).not.toBeInTheDocument();
    expect(api.resolveNiumPaymentFlow).toHaveBeenCalledTimes(1);
    expect(api.resolveNiumPaymentFlow).toHaveBeenCalledWith(auth, { beneficiary_id: 4, pipeline: "AUTO" }, expect.any(AbortSignal));
    expect(api.dynamicOptions).toHaveBeenCalledTimes(1); expect(api.dynamicOptions).toHaveBeenCalledWith(auth, 4);
    expect(api.dynamicQuoteOnly).not.toHaveBeenCalled(); expect(api.verifiedQuote).not.toHaveBeenCalled();
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
    expect(api.reviewTransfer).not.toHaveBeenCalled(); expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled();
    expect(localStorage.getItem("ow-payment-identity-v1:12")).toBeNull();
  });
  it.each(["stale legacy", "unavailable Dynamic"])("rejects fresh SGD %s admission without a legacy fallback", async (kind) => {
    const payee = legacyPayee("SG", "SGD", "LOCAL"); api.getBeneficiaries.mockResolvedValue([payee]);
    api.resolveNiumPaymentFlow.mockResolvedValue(kind === "stale legacy" ? paymentResolution(payee, "STANDARD_SGD_LOCAL")
      : { ...paymentResolution(payee), readiness: "UNAVAILABLE", next_action: "NONE", reason_codes: ["dynamic_payment_admission_unavailable"] });
    mount(); await selectPayee("Legacy payee");
    expect(await screen.findByText("This payment is currently unavailable. Check the beneficiary details or try again later.")).toBeVisible();
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent("Choose payee");
    expect(screen.queryByRole("radio", { name: /Standard SGD/ })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Enter an amount")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("You send")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "SGD LOCAL payment review" })).not.toBeInTheDocument();
    expect(api.resolveNiumPaymentFlow).toHaveBeenCalledTimes(1);
    expect(api.resolveNiumPaymentFlow).toHaveBeenCalledWith(auth, { beneficiary_id: 4, pipeline: "AUTO" }, expect.any(AbortSignal));
    expect(api.dynamicOptions).not.toHaveBeenCalled(); expect(api.dynamicQuoteOnly).not.toHaveBeenCalled();
    expect(api.verifiedQuote).not.toHaveBeenCalled(); expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
    expect(api.reviewTransfer).not.toHaveBeenCalled(); expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled();
    expect(localStorage.getItem("ow-payment-identity-v1:12")).toBeNull();
  });
  it("discards fresh SGD Dynamic quote, review and consent when the receiving instruction changes", async () => {
    const payee = legacyPayee("SG", "SGD", "LOCAL");
    const second = { ...payee, id: 5, full_name: "Second SGD payee", payout_admission: { ...payee.payout_admission!, beneficiary_id: 5 } };
    api.getBeneficiaries.mockResolvedValue([payee, second]);
    api.resolveNiumPaymentFlow.mockImplementation(async (_auth, input) => paymentResolution(input.beneficiary_id === 5 ? second : payee));
    api.dynamicOptions.mockImplementation(async (_auth, id) => dynamicOptionsFixture(id === 5 ? second : payee));
    mount(); await selectPayee("Legacy payee");
    await waitFor(() => expect(screen.getByLabelText("You send")).toBeEnabled()); expect(screen.getByLabelText("You send")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("You send"), { target: { value: "1000" } }); await screen.findByRole("region", { name: "Provider quote" });
    await reviewPayment();
    const review = await screen.findByRole("region", { name: "Payment review" });
    expect(within(review).getByRole("button", { name: "Confirm transfer" })).toBeDisabled();
    expectRow(review, "Total USD debit", "USD 1000");
    expect(prepared).toMatchObject({ destination_country: "SG", destination_currency: "SGD", payout_rail: "LOCAL", financial_authority: "VERIFIED" });
    await acceptReview(); expect(screen.getByRole("button", { name: "Confirm transfer" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Back / Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Change recipient" })); await selectPayee("Second SGD payee");
    await waitFor(() => expect(screen.getByLabelText("You send")).toBeEnabled()); expect(screen.getByLabelText("You send")).toHaveValue("");
    expect(screen.getByLabelText("Recipient currency")).toHaveTextContent(/^SGD$/);
    expect(screen.queryByRole("radio", { name: /Standard SGD/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Provider quote" })).not.toBeInTheDocument(); expect(screen.queryByRole("region", { name: "Payment review" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument(); expect(screen.queryByRole("button", { name: "Confirm transfer" })).not.toBeInTheDocument();
    expectRow(screen.getByRole("region", { name: "Payment summary" }), "Total USD debit", "—");
    expect(api.resolveNiumPaymentFlow).toHaveBeenCalledTimes(2);
    expect(api.resolveNiumPaymentFlow).toHaveBeenLastCalledWith(auth, { beneficiary_id: 5, pipeline: "AUTO" }, expect.any(AbortSignal));
    expect(api.dynamicOptions).toHaveBeenCalledTimes(2);
    expect(api.dynamicQuoteOnly).toHaveBeenCalledTimes(1);
    expect(api.verifiedQuote).toHaveBeenCalledTimes(1); expect(api.verifiedReview).toHaveBeenCalledTimes(1);
    expect(api.verifiedQuote).toHaveBeenCalledWith(auth, expect.objectContaining({ beneficiary_id: 4,
      destination_country: "SG", destination_currency: "SGD", payout_rail: "LOCAL", entered_amount: "1000", instruction }), expect.any(AbortSignal));
    expect(api.verifiedReview).toHaveBeenCalledWith(auth, expect.objectContaining({ beneficiary_id: 4,
      authority_id: prepared.authority_id, authority_fingerprint: prepared.authority_fingerprint }), expect.any(AbortSignal));
    expect(api.verifiedConfirm).not.toHaveBeenCalled(); expect(api.reviewTransfer).not.toHaveBeenCalled();
    expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled();
  });
  it("discards quote, Review and consent on recipient change and never offers a currency outside the beneficiary binding", async () => {
    api.dynamicOptions.mockResolvedValueOnce({ ...dynamicOptionsFixture(), quote_availability: { status: "QUOTE_REFERENCE_ONLY", destination_currencies: ["GBP", "EUR"], reason_codes: [] } });
    mount(); await quotePayment(); await reviewPayment(); await acceptReview();
    expect(screen.queryByRole("option", { name: "EUR" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back / Edit" })); fireEvent.click(screen.getByRole("button", { name: "Change recipient" }));
    await openDetails(); expect(screen.getByLabelText("Recipient currency")).toHaveTextContent(/^GBP$/);
    expect(screen.queryByRole("combobox", { name: "Recipient currency" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("You send")).toHaveValue(""); expect(screen.queryByRole("region", { name: "Provider quote" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Payment review" })).not.toBeInTheDocument(); expect(screen.queryByRole("checkbox")).not.toBeInTheDocument(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("rejects a changed quote identity or entered amount before Review", async () => {
    api.dynamicQuoteOnly.mockImplementationOnce(async (_auth, body) => ({ ...dynamicRateFixture(body), beneficiary_id: 99 }));
    mount(); await openDetails(); fireEvent.change(screen.getByLabelText("You send"), { target: { value: "1000" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(unavailable); expect(screen.queryByRole("region", { name: "Provider quote" })).not.toBeInTheDocument();
    api.dynamicQuoteOnly.mockImplementationOnce(async (_auth, body) => ({ ...dynamicRateFixture(body), entered_amount: "1001" }));
    fireEvent.change(screen.getByLabelText("You send"), { target: { value: "1000.00" } });
    await waitFor(() => expect(api.dynamicQuoteOnly).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("alert")).toHaveTextContent(unavailable); expect(screen.getByRole("button", { name: "Review transfer" })).toBeDisabled(); expect(api.verifiedReview).not.toHaveBeenCalled();
  });
  it("clears the quote, Review and consent when the entered amount changes", async () => {
    mount(); await quotePayment(); await reviewPayment(); await acceptReview(); fireEvent.click(screen.getByRole("button", { name: "Back / Edit" }));
    fireEvent.change(screen.getByLabelText("You send"), { target: { value: "1200" } });
    expect(screen.queryByRole("region", { name: "Provider quote" })).not.toBeInTheDocument(); expect(screen.queryByRole("region", { name: "Payment review" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Payment summary" })).queryByText("USD 1000")).not.toBeInTheDocument(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("retains legacy transfer history alongside the Dynamic payment", async () => {
    api.getTransfers.mockResolvedValue([{ id: 55, transfer_no: "LEGACY-HK-55", provider_id: 10, beneficiary_id: 9,
      transfer_type: "payout", source_currency: "USD", target_currency: "USD", source_amount: "100", status: "completed" }]);
    mount(); await quotePayment(); await reviewPayment(); await acceptReview(); fireEvent.click(screen.getByRole("button", { name: "Confirm transfer" })); await resultRegion();
    const activity = document.getElementById("transfer-activity")!;
    expect(within(activity).getByText("LEGACY-HK-55")).toBeVisible(); await waitFor(() => expect(within(activity).getByText(makeTransfer().id)).toBeVisible());
    expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled();
  });
  it.each(["SOURCE_AMOUNT", "DESTINATION_AMOUNT"] as const)("quotes, reviews and confirms %s with the server-provided wallet fee", async (mode) => {
    mount(); await quotePayment(mode); expect(screen.getByLabelText("You send")).toHaveValue(mode === "SOURCE_AMOUNT" ? "1000" : "1000.00");
    expect(screen.getByLabelText("Recipient gets")).toHaveValue(mode === "DESTINATION_AMOUNT" ? "784" : "784.00");
    expectRow(screen.getByRole("region", { name: "Provider quote" }), "Transfer fee", "Unverified");
    await reviewPayment(); const region = await screen.findByRole("region", { name: "Payment review" });
    expectRow(region, "Total USD debit", "USD 1000"); expectRow(region, "Transfer fee", "USD 20");
    expectRow(screen.getByRole("region", { name: "Payment summary" }), "Total USD debit", "USD 1000");
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent("Review"); expect(screen.getByLabelText("Current route")).toHaveTextContent("/account/transfers");
    const entered = mode === "SOURCE_AMOUNT" ? "1000" : "784";
    expect(api.dynamicQuoteOnly).toHaveBeenCalledWith(auth, expect.objectContaining({ amount_mode: mode, entered_amount: entered, beneficiary_id: 4, balance_id: 3, provider_account_id: 2 }), expect.any(AbortSignal));
    expect(api.verifiedQuote).toHaveBeenCalledWith(auth, expect.objectContaining({ amount_mode: mode, entered_amount: entered, instruction, client_reference: expect.stringMatching(/^DYN-/) }), expect.any(AbortSignal));
    const confirmation = screen.getByRole("button", { name: "Confirm transfer" }); expect(confirmation).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox")); fireEvent.click(confirmation); fireEvent.click(confirmation); await resultRegion();
    await waitFor(() => expect(api.verifiedConfirm).toHaveBeenCalledTimes(1));
    const body = api.verifiedConfirm.mock.calls[0][1];
    expect(body).toEqual({ ...dynamicInput, amount_mode: mode, entered_amount: entered, authority_id: prepared.authority_id,
      authority_fingerprint: prepared.authority_fingerprint, review_fingerprint: "c".repeat(64), accepted: true, client_reference: api.verifiedQuote.mock.calls[0][1].client_reference });
    expect(stored()).toEqual({ request: body, id: makeTransfer().id });
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent("Submit"); expect(screen.getByText("Transfer activity")).toBeVisible();
    expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled(); expect(screen.queryByText(/Admin Approve/i)).not.toBeInTheDocument();
  });
  it.each(["beneficiary", "provider account", "wallet"])("blocks a mismatched %s binding before quoting", async (binding) => {
    const preparation = dynamicVerifiedOptions();
    api.dynamicOptions.mockResolvedValueOnce({ ...dynamicOptionsFixture(), verified_preparation: { ...preparation,
      ...(binding === "beneficiary" ? { beneficiary_id: 99 } : binding === "provider account" ? { provider_account_id: 99 } : { balance_id: 99 }) } });
    mount(); await selectPayee(); await screen.findByText("This receiving account is currently unavailable for this transfer.");
    expect(screen.getByLabelText("You send")).toBeDisabled(); expect(screen.getByRole("button", { name: "Review transfer" })).toBeDisabled();
    expect(api.dynamicQuoteOnly).not.toHaveBeenCalled(); expect(api.verifiedQuote).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("rejects a late amount-only response after an amount edit", async () => {
    let resolve!: (value: ReturnType<typeof dynamicRateFixture>) => void;
    let first!: ReturnType<typeof dynamicRateFixture>;
    api.dynamicQuoteOnly.mockImplementationOnce((_auth, body) => {
      first = dynamicRateFixture(body); return new Promise((yes) => { resolve = yes; });
    });
    mount(); await openDetails(); fireEvent.change(screen.getByLabelText("You send"), { target: { value: "1000" } });
    await waitFor(() => expect(api.dynamicQuoteOnly).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText("You send"), { target: { value: "2000" } });
    await act(async () => resolve(first));
    expect(screen.queryByRole("region", { name: "Provider quote" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Recipient gets")).toHaveValue("");
    const region = await screen.findByRole("region", { name: "Provider quote" }); expectRow(region, "Quoted USD principal", "USD 2000");
    expect(api.dynamicQuoteOnly).toHaveBeenCalledTimes(2); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("uses the last edited field and clears the other amount until the debounced automatic quote returns", async () => {
    mount(); await quotePayment(); expect(api.dynamicQuoteOnly).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("Recipient gets"), { target: { value: "784" } }); expect(screen.getByLabelText("You send")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Recipient gets"), { target: { value: "784.00" } }); expect(screen.getByLabelText("You send")).toHaveValue("");
    expect(screen.queryByRole("region", { name: "Provider quote" })).not.toBeInTheDocument(); expect(api.dynamicQuoteOnly).toHaveBeenCalledTimes(1);
    await screen.findByRole("region", { name: "Provider quote" });
    expect(api.dynamicQuoteOnly).toHaveBeenLastCalledWith(auth, expect.objectContaining({ amount_mode: "DESTINATION_AMOUNT", entered_amount: "784.00" }), expect.any(AbortSignal));
    expect(screen.getByLabelText("You send")).toHaveValue("1000.00");
    fireEvent.change(screen.getByLabelText("You send"), { target: { value: "1000" } }); expect(screen.getByLabelText("Recipient gets")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("You send"), { target: { value: "1000.00" } }); expect(screen.getByLabelText("Recipient gets")).toHaveValue("");
    expect(screen.queryByRole("region", { name: "Provider quote" })).not.toBeInTheDocument(); expect(api.dynamicQuoteOnly).toHaveBeenCalledTimes(2);
    await screen.findByRole("region", { name: "Provider quote" });
    expect(api.dynamicQuoteOnly).toHaveBeenLastCalledWith(auth, expect.objectContaining({ amount_mode: "SOURCE_AMOUNT", entered_amount: "1000.00" }), expect.any(AbortSignal));
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("shows the exact debit but prevents executable Review when verified destination terms exceed the USD balance", async () => {
    api.getBalances.mockResolvedValueOnce([{ id: 3, provider_id: 10, currency: "USD", available_balance: "999.99" }]);
    mount(); await quotePayment("DESTINATION_AMOUNT");
    expectRow(screen.getByRole("region", { name: "Provider quote" }), "Total USD debit", "Unverified");
    await reviewPayment(); await waitFor(() => expect(screen.getAllByRole("alert").some((alert) => alert.textContent === insufficient)).toBe(true));
    expectRow(screen.getByRole("region", { name: "Quoted payment" }), "Total USD debit", "USD 1000");
    expect(screen.getByLabelText("You send")).toHaveValue("1000"); expect(screen.getByLabelText("Recipient gets")).toHaveValue("784");
    expect(screen.getByRole("button", { name: "Review transfer" })).toBeDisabled(); expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("recovers a timeout by exact reference GET after reload without another POST", async () => {
    api.verifiedConfirm.mockRejectedValueOnce(new ApiRequestError("Network timeout", 0));
    api.dynamicTransfers.mockImplementationOnce(async () => ({ data: [makeTransfer("pending_provider_confirmation", api.verifiedConfirm.mock.calls[0][1])], page: 1, per_page: 20, has_more: false, next_page: null }));
    const view = mount(); await quotePayment(); await reviewPayment(); await acceptReview(); fireEvent.click(screen.getByRole("button", { name: "Confirm transfer" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Check transfer status" })).toBeEnabled());
    const body = api.verifiedConfirm.mock.calls[0][1]; expect(stored()).toEqual({ request: body }); view.unmount(); mount();
    fireEvent.click(await screen.findByRole("button", { name: "Check transfer status" }));
    await waitFor(() => expect(api.dynamicTransfers).toHaveBeenCalledWith(auth, { client_reference: body.client_reference }));
    await waitFor(() => expect(api.dynamicStatus).toHaveBeenCalledWith(auth, makeTransfer().id));
    expect(api.dynamicConfirmationOutcome).toHaveBeenCalledWith(auth, body.client_reference); expect(api.verifiedConfirm).toHaveBeenCalledTimes(1);
    expect(stored()).toEqual({ request: body, id: makeTransfer().id });
  });
  it("keeps submission unavailable for a provider evidence refusal", async () => {
    api.verifiedReview.mockRejectedValue(new ApiRequestError("Private provider evidence", 503, undefined, { reason_codes: ["dynamic_customer_corridor_response_contract_unavailable"] }));
    mount(); await quotePayment(); await reviewPayment(); expect(await screen.findByRole("alert")).toHaveTextContent(unavailable);
    expect(screen.queryByText("Private provider evidence")).not.toBeInTheDocument(); expect(screen.queryByRole("button", { name: "Confirm transfer" })).not.toBeInTheDocument(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("shows a backend Review refusal without changing payment methods", async () => {
    api.verifiedReview.mockRejectedValueOnce(new ApiRequestError("Review unavailable", 422, undefined, { reason_codes: ["dynamic_customer_corridor_not_permitted"] }));
    mount(); await quotePayment(); await reviewPayment(); expect(await screen.findByRole("alert")).toHaveTextContent("This receiving account is currently unavailable for this transfer.");
    expect(screen.getByRole("radio", { name: "Dynamic Multi-Currency" })).toBeChecked(); expect(screen.queryByRole("button", { name: "Confirm transfer" })).not.toBeInTheDocument();
    expect(api.verifiedConfirm).not.toHaveBeenCalled(); expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled();
  });
  it("rejects insufficient balance and expired quote before consent", async () => {
    api.dynamicQuoteOnly.mockRejectedValueOnce(new ApiRequestError("Insufficient balance", 409, undefined, { reason_codes: ["dynamic_insufficient_available_funds"] }));
    mount(); await openDetails(); fireEvent.change(screen.getByLabelText("You send"), { target: { value: "1000" } });
    expect(await screen.findByRole("alert")).toHaveTextContent(insufficient);
    api.dynamicQuoteOnly.mockImplementationOnce(async (_auth, body) => dynamicRateFixture(body, new Date(Date.now() - 1000).toISOString()));
    fireEvent.change(screen.getByLabelText("You send"), { target: { value: "1000.00" } });
    await screen.findByText("Your exchange rate has expired. Please refresh your quote.");
    expect(screen.queryByRole("region", { name: "Provider quote" })).not.toBeInTheDocument(); expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("invalidates consent when instructions change and refuses changed server terms", async () => {
    mount(); await quotePayment(); await reviewPayment(); await acceptReview(); fireEvent.click(screen.getByRole("button", { name: "Back / Edit" }));
    fireEvent.change(screen.getByLabelText("Payment reference"), { target: { value: "Changed" } });
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument(); expectRow(screen.getByRole("region", { name: "Payment summary" }), "Total USD debit", "—");
    api.verifiedReview.mockImplementationOnce(async () => ({ ...dynamicReviewedFixture(prepared), financial_values: { ...prepared.financial_values, total_usd_debit: "1020" } }));
    await reviewPayment({ ...instruction, comment: "Changed" }); expect(await screen.findByRole("alert")).toHaveTextContent(unavailable);
    expect(screen.queryByRole("region", { name: "Payment review" })).not.toBeInTheDocument(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("discards Review and consent when the selected beneficiary changes", async () => {
    const second = { ...dynamicBeneficiary, id: 5, full_name: "Second GBP Payee" }; api.getBeneficiaries.mockResolvedValue([dynamicBeneficiary, second]);
    api.resolveNiumPaymentFlow.mockImplementation(async (_auth, input) => paymentResolution(input.beneficiary_id === 5 ? second : dynamicBeneficiary));
    api.dynamicOptions.mockImplementation(async (_auth, id) => dynamicOptionsFixture(id === 5 ? second : dynamicBeneficiary));
    mount(); await quotePayment(); await reviewPayment(); await acceptReview(); fireEvent.click(screen.getByRole("button", { name: "Back / Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Change recipient" })); await selectPayee("Second GBP Payee");
    await waitFor(() => expect(screen.getByLabelText("You send")).toBeEnabled());
    expect(screen.getByLabelText("You send")).toHaveValue(""); expect(screen.queryByRole("region", { name: "Provider quote" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Payment review" })).not.toBeInTheDocument(); expect(screen.queryByRole("checkbox")).not.toBeInTheDocument(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("refuses submission when the reviewed financial deadline expires after consent", async () => {
    mount(); await quotePayment(); await reviewPayment(); await acceptReview(); vi.spyOn(Date, "now").mockReturnValue(Date.now() + 600000);
    fireEvent.click(screen.getByRole("button", { name: "Confirm transfer" })); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("does not send if durable browser recovery cannot be saved first", async () => {
    mount(); await quotePayment(); await reviewPayment(); await acceptReview(); vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Recovery storage unavailable"); });
    fireEvent.click(screen.getByRole("button", { name: "Confirm transfer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your browser could not save this transfer. Confirmation was not sent. Please enable browser storage.");
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("requires fresh terms after a bound definitive pre-admission balance refusal", async () => {
    api.verifiedConfirm.mockImplementationOnce(async (_auth, body) => {
      const receipt: DefinitiveRejection = { contract_version: "nium-dynamic-confirmation-outcome-v1", receipt_id: "33333333-3333-4333-8333-333333333333",
        authenticated_owner_id: 12, client_reference: body.client_reference, authority_id: body.authority_id,
        authority_fingerprint: body.authority_fingerprint, review_fingerprint: body.review_fingerprint,
        confirmation_request_sha256: await confirmationRequestDigest("12", body), outcome: "DEFINITIVELY_REJECTED", committed_financial_obligation: "NONE",
        dispatch: "PERMANENTLY_FENCED", retry_same_attempt: "FORBIDDEN", reason_code: "dynamic_insufficient_available_funds", recorded_at: "2026-12-19T00:00:00.000000Z" };
      throw new ApiRequestError("Insufficient funds", 409, undefined, receipt);
    });
    mount(); await quotePayment(); await reviewPayment(); await acceptReview(); fireEvent.click(screen.getByRole("button", { name: "Confirm transfer" }));
    await screen.findByText(/Your available balance changed/); await waitFor(() => expect(sessionStorage.getItem("origin-dynamic-payment:12")).toBeNull());
    expect(screen.queryByRole("region", { name: "Payment status" })).not.toBeInTheDocument(); expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(api.verifiedConfirm).toHaveBeenCalledTimes(1); expect(screen.queryByRole("button", { name: "Confirm transfer" })).not.toBeInTheDocument();
  });
  it("retains identity after a bare 409 refusal and recovers without replaying confirmation", async () => {
    api.verifiedConfirm.mockRejectedValueOnce(new ApiRequestError("Insufficient funds", 409, undefined,
      { reason_codes: ["dynamic_insufficient_available_funds"] }));
    mount(); await quotePayment(); await reviewPayment(); await acceptReview(); fireEvent.click(screen.getByRole("button", { name: "Confirm transfer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(uncertain);
    const body = api.verifiedConfirm.mock.calls[0][1]; expect(stored()).toEqual({ request: body });
    fireEvent.click(screen.getByRole("button", { name: "Check transfer status" }));
    await waitFor(() => expect(api.dynamicTransfers).toHaveBeenCalledWith(auth, { client_reference: body.client_reference }));
    expect(stored()).toEqual({ request: body }); expect(api.verifiedConfirm).toHaveBeenCalledTimes(1);
  });
  it("retains an unknown saved payment when its recovery lookup fails after reload", async () => {
    sessionStorage.setItem("origin-dynamic-payment:12", JSON.stringify({ request }));
    api.dynamicTransfers.mockRejectedValueOnce(new ApiRequestError("Status unavailable", 503, undefined, { reason_codes: ["dynamic_transfer_status_unavailable"] }));
    mount(); fireEvent.click(await screen.findByRole("button", { name: "Check transfer status" })); expect(await screen.findByRole("alert")).toHaveTextContent(uncertain);
    expect(await resultRegion()).toBeVisible(); expect(stored()).toEqual({ request }); expect(screen.queryByRole("button", { name: "New transfer" })).not.toBeInTheDocument(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it("blocks consent when Review changes the shared financial deadline independently of its quote", async () => {
    api.verifiedReview.mockImplementationOnce(async () => ({ ...dynamicReviewedFixture(prepared), financial_valid_until: new Date(Date.now() - 1000).toISOString() }));
    mount(); await quotePayment(); await reviewPayment(); expect(await screen.findByRole("alert")).toHaveTextContent(unavailable);
    expect(screen.queryByRole("region", { name: "Payment review" })).not.toBeInTheDocument(); expect(screen.queryByRole("checkbox")).not.toBeInTheDocument(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it.each([["queued", "Pending"], ["processing", "Processing"], ["pending_provider_confirmation", "Checking transfer status"],
    ["reconciled", "Delivery pending"], ["paid", "Completed"], ["failed", "Failed"], ["returned", "Returned"], ["requires_attention", "Contact support"], ["cancelled", "Cancelled"]] as const)(
    "loads the backend %s state without resubmission", async (status, heading) => {
      const transfer = makeTransfer(status); sessionStorage.setItem("origin-dynamic-payment:12", JSON.stringify({ request, id: transfer.id }));
      api.dynamicStatus.mockResolvedValue(transfer); mount(); const region = await resultRegion();
      expect(await within(region).findByRole("heading", { name: heading })).toBeVisible(); expect(within(region).queryByText(`Provider state: ${status}`)).not.toBeInTheDocument();
      expectRow(region, "Total USD debit", "USD 1000"); expectRow(region, "Amount debited", ["paid", "reconciled"].includes(status) ? "USD 1000" : "—");
      expectRow(region, "Refund credited", "USD 0"); expect(api.verifiedConfirm).not.toHaveBeenCalled(); expect(screen.queryByRole("button", { name: "Confirm transfer" })).not.toBeInTheDocument();
      // A committed ID permits a new instruction, but preserves the backend operation and local history.
      expect(within(region).getByRole("button", { name: "New transfer" })).toBeVisible(); expect(stored().id).toBe(transfer.id);
      if (status === "processing") {
        fireEvent.click(within(region).getByRole("button", { name: "New transfer" }));
        await findPayeeCard();
        expect(sessionStorage.getItem("origin-dynamic-payment:12")).toBeNull();
        expect(within(document.getElementById("transfer-activity")!).getByText(transfer.id)).toBeVisible();
        expect(api.verifiedConfirm).not.toHaveBeenCalled();
      }
    });
});
