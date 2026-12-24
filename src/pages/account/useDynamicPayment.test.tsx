import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Balance, Beneficiary } from "@/services/moneyMovementService";
import type { DynamicInstruction, DynamicMode, DynamicOptions, DynamicTransfer } from "@/services/niumDynamicService";
import type { PreparationCandidate, PreparationInput, PreparationOptions } from "@/services/niumDynamicPreparation";
import { isVerifiedPayment, type LocalVerifiedPayment, type VerifiedConfirmation, type VerifiedOptions } from "@/services/niumDynamicVerified";
import type { QuoteOnly, QuoteOnlyInput } from "@/services/niumDynamicQuoteOnly";
import { paymentBeneficiary, verifiedInput } from "@/test/niumCustomerFlowFixtures";
import { useDynamicPayment } from "./useDynamicPayment";
import { DynamicReviewStep } from "./DynamicPaymentSteps";
import { ApiRequestError } from "@/services/apiClient";

const api = vi.hoisted(() => ({
  getNiumPurposeCodes: vi.fn<typeof import("@/services/fxOrderService").getNiumPurposeCodes>(),
  dynamicOptions: vi.fn<typeof import("@/services/niumDynamicService").dynamicOptions>(),
  dynamicStatus: vi.fn<typeof import("@/services/niumDynamicService").dynamicStatus>(),
  dynamicTransfers: vi.fn<typeof import("@/services/niumDynamicService").dynamicTransfers>(),
  dynamicFinancialQuote: vi.fn<typeof import("@/services/niumDynamicService").dynamicFinancialQuote>(),
  dynamicFinancialReview: vi.fn<typeof import("@/services/niumDynamicService").dynamicFinancialReview>(),
  quoteOnly: vi.fn<typeof import("@/services/niumDynamicQuoteOnly").dynamicQuoteOnly>(),
  verifiedQuote: vi.fn<typeof import("@/services/niumDynamicVerified").verifiedQuote>(),
  verifiedReview: vi.fn<typeof import("@/services/niumDynamicVerified").verifiedReview>(),
  verifiedConfirm: vi.fn<typeof import("@/services/niumDynamicVerified").verifiedConfirm>(),
  outcome: vi.fn<typeof import("@/services/niumDynamicConfirmationOutcome").dynamicConfirmationOutcome>(),
}));
const session = vi.hoisted(() => ({ user: { id: "12" }, token: "customer-token" }));
vi.mock("@/services/niumDynamicService", () => api);
vi.mock("@/services/fxOrderService", () => api);
vi.mock("@/services/niumDynamicQuoteOnly", async (original) => ({
  ...await original<typeof import("@/services/niumDynamicQuoteOnly")>(), dynamicQuoteOnly: api.quoteOnly,
}));
vi.mock("@/services/niumDynamicVerified", async (original) => ({
  ...await original<typeof import("@/services/niumDynamicVerified")>(),
  verifiedQuote: api.verifiedQuote, verifiedReview: api.verifiedReview, verifiedConfirm: api.verifiedConfirm,
}));
vi.mock("@/services/niumDynamicConfirmationOutcome", async (original) => ({
  ...await original<typeof import("@/services/niumDynamicConfirmationOutcome")>(), dynamicConfirmationOutcome: api.outcome,
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => session }));
const beneficiary: Beneficiary = { ...paymentBeneficiary, bank_country_code: undefined };
const wallet: Balance = { id: 3, user_id: 12, provider_id: 10, currency: "USD", available_balance: "1000.00000000" };
const instruction = verifiedInput.instruction;
const scopeInput = { provider_account_id: verifiedInput.provider_account_id, balance_id: verifiedInput.balance_id,
  beneficiary_id: verifiedInput.beneficiary_id, destination_country: verifiedInput.destination_country,
  destination_currency: verifiedInput.destination_currency, payout_rail: verifiedInput.payout_rail };
const publicScope = (input: QuoteOnlyInput) => ({ provider_account_id: input.provider_account_id, balance_id: input.balance_id,
  beneficiary_id: input.beneficiary_id, destination_country: input.destination_country,
  destination_currency: input.destination_currency, payout_rail: input.payout_rail });
const feeClassification = {
  fee_owner: "NIUM", fee_type: "TRANSACTION_FEE", fee_basis: "CONTRACT_SCHEDULE", fx_margin_owner: "NIUM",
  fee_collection: "UNVERIFIED", origin_revenue: "NOT_RECOGNIZED",
};
const normalize = (value: string) => value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
const verifiedOptions = (currency = "GBP", country = "GB"): VerifiedOptions => ({
  ...scopeInput, source_currency: "USD", destination_currency: currency, destination_country: country,
  contract_version: "nium-dynamic-verified-payment-v2", status: "PREPARATION_ONLY", confirmable: false,
  supported_amount_modes: ["SOURCE_AMOUNT", "DESTINATION_AMOUNT"], input_max_scale: 8,
});
const candidateOptions = (scales: Record<string, number> = { USD: 2, GBP: 2 }): PreparationOptions => ({
  ...scopeInput, source_currency: "USD", contract_version: "nium-dynamic-financial-preparation-v2", status: "CANDIDATE_ONLY",
  financial_authority: "UNVERIFIED", confirmable: false, dispatch: "DENIED", currency_scales: scales,
  supported_amount_modes: ["SOURCE_AMOUNT", "DESTINATION_AMOUNT"], reason_codes: [],
});
const options = (currencies = ["GBP"]): DynamicOptions => ({
  beneficiary: { id: 4, name: "Payee", currency: "GBP", country_code: "GB" },
  verified_preparation: verifiedOptions(currencies[0]), status: "PREPARATION_ONLY", reason_codes: [],
  quote_availability: { status: "QUOTE_REFERENCE_ONLY", destination_currencies: currencies, reason_codes: [] },
});
const quote = (mode: DynamicMode = "SOURCE_AMOUNT", id = "quote-1", input: QuoteOnlyInput = {
  ...scopeInput, amount_mode: mode, entered_amount: mode === "SOURCE_AMOUNT" ? "1000" : "784",
}): QuoteOnly => ({
  ...input, amount_mode: mode, entered_amount: normalize(input.entered_amount), source_currency: "USD",
  contract_version: "nium-dynamic-quote-only-v1", status: "QUOTE_ONLY", financial_authority: "UNVERIFIED", confirmable: false, dispatch: "DENIED",
  source_amount_semantics: "REFERENCE_PRINCIPAL_NOT_TOTAL_DEBIT", destination_amount_semantics: "REFERENCE_PAYOUT_NOT_RECIPIENT_NET",
  principal_usd: null, fees: null, total_usd_debit: null, instructed_payout: null, recipient_net: null, financial_valid_until: null,
  origin_service_fee_usd: "0", origin_fx_markup: "0", net_amount_guarantee: "NOT_GUARANTEED", reason_codes: ["dynamic_quote_only_not_executable"],
  quote: { id, source_amount: mode === "SOURCE_AMOUNT" ? input.entered_amount : "1000.00",
    destination_amount: mode === "DESTINATION_AMOUNT" ? input.entered_amount : "784.00", rate: "0.784", expires_at: new Date(Date.now() + 300000).toISOString() },
});
const executableQuote = (input: PreparationInput = { ...verifiedInput, entered_amount: "1000" }, expires = new Date(Date.now() + 300000).toISOString()): LocalVerifiedPayment => ({
  ...publicScope(input), amount_mode: input.amount_mode, instruction: input.instruction,
  payout_rail: "LOCAL", entered_amount: normalize(input.entered_amount), source_currency: "USD",
  contract_version: "nium-dynamic-verified-payment-v2", status: "VERIFIED", financial_authority: "VERIFIED", confirmable: false,
  dispatch: "AUTOMATIC_AFTER_CONFIRMATION", authority_id: "11111111-1111-4111-8111-111111111111",
  authority_fingerprint: "a".repeat(64), instruction_fingerprint: "b".repeat(64), review_fingerprint: null,
  currency_scales: { USD: 2, [input.destination_currency]: 2 }, financial_valid_until: expires, fx_requirement: "REQUIRED", reason_codes: [],
  financial_values: { status: "VERIFIED", principal: "980", total_usd_debit: "1000",
    recipient_gross: "784", recipient_net: "784", provider_instruction: {
      amount: input.amount_mode === "SOURCE_AMOUNT" ? "980" : "784", currency: input.amount_mode === "SOURCE_AMOUNT" ? "USD" : input.destination_currency },
    fees: [{ id: "fee-1", type: "REMIT_BANK_FEE_LOCAL", amount: "20", currency: "USD", payer: "SENDER", collection: "USD_WALLET_ADDITIONAL" }],
    fx: { quote_id: "verified-fx", rate: "0.8", source_amount: "980", destination_amount: "784", expires_at: expires },
    origin_service_fee_usd: "0", origin_fx_markup: "0" },
});
const review = (q: LocalVerifiedPayment): LocalVerifiedPayment => ({ ...q, status: "REVIEWED", confirmable: true, review_fingerprint: "c".repeat(64) });
const candidate = (input: PreparationInput): PreparationCandidate => ({
  ...publicScope(input), entered_amount: normalize(input.entered_amount), source_currency: "USD", contract_version: "nium-dynamic-financial-preparation-v2",
  status: "UNAVAILABLE", candidate_state: "CANDIDATE_ONLY", financial_authority: "UNVERIFIED", confirmable: false, dispatch: "DENIED",
  financial_snapshot_id: "11111111-1111-4111-8111-111111111111", snapshot_version: "nium-financial-snapshot-v2",
  financial_fingerprint: "a".repeat(64), instruction_fingerprint: "b".repeat(64), amount_mode: input.amount_mode, fx_requirement: "REQUIRED",
  financial_valid_until: null, financial_values: { status: "UNKNOWN", principal: null, total_usd_debit: null, recipient_gross: null, recipient_net: null,
    fees: null, fx: null, origin_service_fee_usd: "0", origin_fx_markup: "0" }, reason_codes: ["dynamic_financial_authorization_unavailable"],
});
function currentVerifiedQuote(result: ReturnType<typeof mount>["result"]): LocalVerifiedPayment {
  const value = result.current.quote;
  if (!isVerifiedPayment(value) || value.payout_rail !== "LOCAL") throw new Error("Expected a verified LOCAL quote");
  return value;
}
function currentVerifiedReview(result: ReturnType<typeof mount>["result"]): LocalVerifiedPayment {
  const value = result.current.review;
  if (!isVerifiedPayment(value) || value.payout_rail !== "LOCAL" || value.status !== "REVIEWED") throw new Error("Expected a verified LOCAL review");
  return value;
}
async function issuedQuote(): Promise<LocalVerifiedPayment> {
  const results = api.verifiedQuote.mock.results;
  const value = await results[results.length - 1]!.value;
  if (!isVerifiedPayment(value) || value.payout_rail !== "LOCAL") throw new Error("Expected verified authority");
  return value;
}
const transfer = (status: DynamicTransfer["status"] = "pending_provider_confirmation"): DynamicTransfer => ({
  id: "22222222-2222-4222-8222-222222222222", beneficiary: { id: 4, country_code: "GB" }, source_currency: "USD", destination_currency: "GBP",
  amount_mode: "SOURCE_AMOUNT", total_usd_debit: "1000.00000000", principal: { currency: "USD", amount: "980" },
  fee_classification: feeClassification, included_fee: { currency: "USD", amount: "20" }, destination_amount: { currency: "GBP", amount: "784" },
  status, financial_reconciled: ["paid", "reconciled"].includes(status), message: "Provider outcome pending. Do not submit again.",
  quote_expires_at: "2020-01-01T00:00:00Z" });
const page = (data: DynamicTransfer[] = [], number = 1, next: number | null = null) => ({ data, page: number, per_page: 20, has_more: next !== null, next_page: next });
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function mount() {
  return renderHook(({ selected, balances }: { selected: Beneficiary | null; balances: Balance[] }) => useDynamicPayment(selected, true, balances),
    { initialProps: { selected: beneficiary, balances: [wallet] } });
}
async function ready(result: ReturnType<typeof mount>["result"]) {
  await waitFor(() => expect(result.current.currency).toBe("GBP"));
  await waitFor(() => expect(result.current.busy).toBe(false));
}
async function enterAndQuote(result: ReturnType<typeof mount>["result"], mode: DynamicMode = "SOURCE_AMOUNT") {
  if (!result.current.inputPrecisionOnly) act(() => setInstruction(result.current));
  act(() => mode === "SOURCE_AMOUNT" ? result.current.changeSendAmount("1000") : result.current.changeReceiveAmount("784"));
  await act(async () => { await result.current.getQuote(); });
}
function setInstruction(payment: ReturnType<typeof useDynamicPayment>, value: DynamicInstruction = instruction) {
  payment.changeInstruction("purpose_code", value.purpose_code);
  payment.changeInstruction("source_of_funds", value.source_of_funds);
  payment.changeInstruction("comment", value.comment);
}
async function prepareReview(result: ReturnType<typeof mount>["result"]) {
  act(() => { result.current.changeInstruction("purpose_code", "IR005"); });
  act(() => { result.current.changeInstruction("source_of_funds", "Salary"); });
  act(() => { result.current.changeInstruction("comment", "Invoice"); });
  await act(async () => { await result.current.getReview(); });
}

beforeEach(() => {
  vi.resetAllMocks(); sessionStorage.clear();
  session.user = { id: "12" }; session.token = "customer-token";
  api.dynamicTransfers.mockResolvedValue({ data: [], page: 1, per_page: 20, has_more: false, next_page: null });
  api.dynamicOptions.mockResolvedValue(options());
  api.getNiumPurposeCodes.mockResolvedValue({ data: [{ code: instruction.purpose_code, label: "Purpose returned by backend" }] });
  api.quoteOnly.mockImplementation(async (_auth, body) => quote(body.amount_mode, "quote-1", body));
  api.verifiedQuote.mockImplementation(async (_auth, body) => executableQuote(body));
  api.verifiedReview.mockImplementation(async () => review(await issuedQuote()));
  api.dynamicFinancialQuote.mockImplementation(async (_auth, body) => candidate(body));
  api.dynamicFinancialReview.mockImplementation(async (_auth, body) => candidate(body));
  api.verifiedConfirm.mockRejectedValue(new TypeError("Connection lost after confirmation"));
  api.outcome.mockResolvedValue({ outcome: "UNKNOWN" });
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("Dynamic beneficiary and bank country binding", () => {
  it.each(["LOCAL", "SWIFT"])("offers a provider-supported split-country %s preparation", async (rail) => {
    const selected: Beneficiary = { ...beneficiary, country_code: "HK", bank_country_code: "SG", currency: "SGD", payout_method: rail };
    api.dynamicOptions.mockResolvedValue({ ...options(["SGD"]), beneficiary: {
      id: selected.id, name: selected.full_name, currency: selected.currency, country_code: selected.country_code,
      bank_country_code: selected.bank_country_code, destination_country_code: selected.destination_country_code },
      verified_preparation: { ...verifiedOptions("SGD", "SG"), payout_rail: rail,
        contract_version: rail === "SWIFT" ? "nium-dynamic-verified-payment-v3" : "nium-dynamic-verified-payment-v2",
        country_binding_version: 2, beneficiary_country: "HK", bank_country: "SG" } });
    const { result } = renderHook(() => useDynamicPayment(selected, true, [wallet]));
    await waitFor(() => expect(result.current.currency).toBe("SGD"));
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.available).toBe(true);
    expect(result.current.availableBalance).toBe(wallet.available_balance);
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("discards reviewed authority when a raw null bank changes to an explicit same-country bank", async () => {
    const countries = { country_binding_version: 2 as const, beneficiary_country: "GB", bank_country: null };
    api.dynamicOptions.mockResolvedValue({ ...options(), verified_preparation: { ...verifiedOptions(), ...countries } });
    api.verifiedQuote.mockImplementation(async (_auth, body) => ({ ...executableQuote(body), ...countries }));
    const { result, rerender } = mount();
    await ready(result); await enterAndQuote(result); await prepareReview(result);
    act(() => result.current.setAccepted(true));
    expect(result.current.accepted).toBe(true);
    // Even though the effective destination is unchanged, these are different retained facts.
    const pending = deferred<DynamicOptions>();
    api.dynamicOptions.mockReturnValue(pending.promise);
    rerender({ selected: { ...beneficiary, bank_country_code: "GB" }, balances: [wallet] });
    expect(result.current.quote).toBeNull(); expect(result.current.review).toBeNull();
    expect(result.current.accepted).toBe(false);
    await act(async () => { pending.resolve(options()); });
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
});

describe("Dynamic instruction catalogue and binding", () => {
  it.each(["", "NOT-IN-CATALOGUE"])("refuses a missing or unlisted purpose %j before Review", async (code) => {
    const { result } = mount(); await ready(result); await enterAndQuote(result);
    act(() => {
      result.current.changeInstruction("purpose_code", code);
      result.current.changeInstruction("source_of_funds", instruction.source_of_funds);
      result.current.changeInstruction("comment", instruction.comment);
    });
    await act(async () => { await result.current.getReview(); });
    expect(result.current.error).toContain("Select a payment purpose");
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("binds the exact instruction and authority to the Verified Review request", async () => {
    const { result } = mount(); await ready(result); await enterAndQuote(result); await prepareReview(result);
    expect(api.getNiumPurposeCodes).toHaveBeenCalledWith({ userId: "12", token: "customer-token" });
    expect(api.verifiedReview).toHaveBeenCalledWith({ userId: "12", token: "customer-token" }, {
      ...verifiedInput, entered_amount: "1000", authority_id: currentVerifiedQuote(result).authority_id,
      authority_fingerprint: currentVerifiedQuote(result).authority_fingerprint,
    }, expect.any(AbortSignal));
    expect(api.verifiedQuote).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      ...verifiedInput, entered_amount: "1000", client_reference: expect.stringMatching(/^DYN-/),
    }), expect.any(AbortSignal));
    expect(result.current.review?.status).toBe("REVIEWED");
  });

  it("cannot request Review with complete instructions before a quote exists", async () => {
    const { result } = mount(); await ready(result); await prepareReview(result);
    expect(result.current.instruction).toEqual(instruction);
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it.each(["", "salary", "UNLISTED", " Salary", "Salary "])("rejects source of funds %j before Review", async (source) => {
    const { result } = mount(); await ready(result); await enterAndQuote(result);
    act(() => {
      result.current.changeInstruction("purpose_code", instruction.purpose_code);
      result.current.changeInstruction("source_of_funds", source);
      result.current.changeInstruction("comment", instruction.comment);
    });
    await act(async () => { await result.current.getReview(); });
    expect(result.current.error).toContain("Select a source of funds");
    expect(result.current.review).toBeNull();
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it.each(["Salary", "Personal Savings", "Personal Wealth", "Retirement Funds", "Business Owner/Shareholder",
    "Loan Facility", "Personal Account", "Corporate Account"])("preserves the selected source of funds %j through Review", async (source) => {
    const { result } = mount(); await ready(result); await enterAndQuote(result);
    const selectedInstruction = { ...instruction, source_of_funds: source };
    act(() => {
      result.current.changeInstruction("purpose_code", instruction.purpose_code);
      result.current.changeInstruction("source_of_funds", source);
      result.current.changeInstruction("comment", instruction.comment);
    });
    await act(async () => { await result.current.getReview(); });
    expect(api.verifiedReview).toHaveBeenCalledWith({ userId: "12", token: "customer-token" }, {
      ...verifiedInput, entered_amount: "1000", instruction: selectedInstruction,
      authority_id: currentVerifiedQuote(result).authority_id, authority_fingerprint: currentVerifiedQuote(result).authority_fingerprint,
    }, expect.any(AbortSignal));
    expect(currentVerifiedReview(result).instruction).toEqual(selectedInstruction);
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("revokes financial authority and consent on source-of-funds edits while retaining the amount-only quote", async () => {
    const { result } = mount(); await ready(result); await enterAndQuote(result); await prepareReview(result);
    const q = result.current.rateQuote;
    act(() => result.current.setAccepted(true));
    expect(result.current.accepted).toBe(true);
    act(() => result.current.changeInstruction("source_of_funds", "Personal Savings"));
    expect(result.current.quote).toBeNull(); expect(result.current.rateQuote).toBe(q); expect(result.current.quoteState).toBe("valid");
    expect(result.current.review).toBeNull(); expect(result.current.accepted).toBe(false);
    expect(result.current.executableAmountModes).toEqual([]);
    render(<DynamicReviewStep payment={result.current} onBack={() => {}} />);
    expect(screen.getByRole("button", { name: "Confirm transfer" })).toBeDisabled();
    await act(async () => { await result.current.submit(); });
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("rejects a raw newline in the reference before sending Review", async () => {
    const { result } = mount(); await ready(result); await enterAndQuote(result);
    act(() => {
      result.current.changeInstruction("purpose_code", instruction.purpose_code);
      result.current.changeInstruction("source_of_funds", instruction.source_of_funds);
      result.current.changeInstruction("comment", "Invoice\n");
    });
    await act(async () => { await result.current.getReview(); });
    expect(result.current.instruction.comment).toBe("Invoice\n");
    expect(result.current.error).toBe("Please check your payment details. Shorten the reference or remove extra spaces and special characters.");
    expect(result.current.quoteState).toBe("valid");
    expect(result.current.review).toBeNull();
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("ignores an old beneficiary's catalogue and clears instructions on a rail change", async () => {
    const old = deferred<{ data: { code: string; label: string }[] }>();
    api.getNiumPurposeCodes.mockReturnValueOnce(old.promise);
    const { result, rerender } = mount(); await ready(result);
    act(() => {
      result.current.changeInstruction("purpose_code", "OLD");
      result.current.changeInstruction("source_of_funds", instruction.source_of_funds);
      result.current.changeInstruction("comment", instruction.comment);
    });
    rerender({ selected: { ...beneficiary, payout_method: "SWIFT" }, balances: [wallet] });
    await waitFor(() => expect(result.current.purposeStatus).toBe("ready"));
    await act(async () => { old.resolve({ data: [{ code: "OLD", label: "Old catalogue" }] }); await old.promise; });
    expect(result.current.purposeOptions.map((option) => option.code)).toEqual([instruction.purpose_code]);
    expect(result.current.instruction).toEqual({ purpose_code: "", source_of_funds: "", comment: "" });
    expect(result.current.review).toBeNull(); expect(result.current.accepted).toBe(false);
  });

  it("clears instructions on a user currency change", async () => {
    const { result } = mount(); await ready(result); await prepareReview(result);
    act(() => result.current.changeCurrency(""));
    expect(result.current.instruction).toEqual({ purpose_code: "", source_of_funds: "", comment: "" });
    expect(result.current.quote).toBeNull(); expect(result.current.review).toBeNull();
  });

  it.each([undefined, { data: [{ code: "", label: "Missing code" }] },
    { data: [{ code: "A", label: "One" }, { code: "A", label: "Duplicate" }] }])(
    "fails closed for an invalid catalogue response %j", async (response) => {
      api.getNiumPurposeCodes.mockResolvedValueOnce(response);
      const { result } = mount(); await ready(result);
      await waitFor(() => expect(result.current.purposeStatus).toBe("error"));
      expect(result.current.purposeOptions).toEqual([]); expect(result.current.invalidPurpose).not.toBe("");
    });

  it("keeps the amount debounce while a pre-quote instruction is edited", async () => {
    const { result } = mount(); await ready(result); vi.useFakeTimers();
    act(() => result.current.changeSendAmount("1000"));
    await advanceQuoteClock(250);
    act(() => result.current.changeInstruction("comment", "Before quote"));
    await advanceQuoteClock(250);
    expect(api.quoteOnly).toHaveBeenCalledTimes(1);
    expect(result.current.quoteState).toBe("valid"); expect(result.current.instruction.comment).toBe("Before quote");
  });

  it.each([["comment", "Changed during Review"], ["source_of_funds", "Personal Savings"], ["purpose_code", "CORRIDOR-SPECIFIC"]] as const)(
    "keeps an in-flight quote while editing instructions and rejects a late Review after changing %s", async (field, value) => {
    const response = deferred<QuoteOnly>(); api.quoteOnly.mockReturnValueOnce(response.promise);
    const { result } = mount(); await ready(result);
    act(() => result.current.changeSendAmount("1000"));
    let request!: ReturnType<typeof result.current.getQuote>;
    act(() => { request = result.current.getQuote(); });
    const signal = api.quoteOnly.mock.calls[0][2];
    act(() => result.current.changeInstruction("comment", "During quote"));
    expect(signal.aborted).toBe(false); expect(result.current.busy).toBe(true);
    await act(async () => { response.resolve(quote()); await request; });
    expect(result.current.quoteState).toBe("valid"); expect(result.current.instruction.comment).toBe("During quote");
    const rate = result.current.rateQuote;
    const late = deferred<LocalVerifiedPayment>(); api.verifiedReview.mockReturnValueOnce(late.promise);
    act(() => {
      result.current.changeInstruction("purpose_code", instruction.purpose_code);
      result.current.changeInstruction("source_of_funds", instruction.source_of_funds);
    });
    let reviewRequest!: ReturnType<typeof result.current.getReview>;
    await act(async () => { reviewRequest = result.current.getReview(); await Promise.resolve(); });
    await waitFor(() => expect(api.verifiedReview).toHaveBeenCalledTimes(1));
    const q = currentVerifiedQuote(result);
    expect(result.current.busy).toBe(true);
    expect(api.verifiedReview).toHaveBeenCalledWith({ userId: "12", token: "customer-token" }, {
      ...verifiedInput, entered_amount: "1000", authority_id: q.authority_id, authority_fingerprint: q.authority_fingerprint,
      instruction: { ...instruction, comment: "During quote" },
    }, expect.any(AbortSignal));
    act(() => result.current.changeInstruction(field, value));
    expect(result.current.busy).toBe(false);
    let reviewed: boolean | undefined;
    await act(async () => {
      late.resolve({ ...review(q), instruction: { ...instruction, comment: "During quote" } });
      reviewed = await reviewRequest;
    });
    expect(reviewed).toBeUndefined();
    expect(result.current.quote).toBeNull(); expect(result.current.rateQuote).toBe(rate); expect(result.current.quoteState).toBe("valid");
    expect(result.current.instruction[field]).toBe(value);
    expect(result.current.review).toBeNull(); expect(result.current.accepted).toBe(false);
    expect(result.current.executableAmountModes).toEqual([]); expect(result.current.busy).toBe(false);
    render(<DynamicReviewStep payment={result.current} onBack={() => {}} />);
    expect(screen.queryByRole("heading", { name: "Review transfer" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm transfer" })).toBeDisabled();
    act(() => result.current.setAccepted(true));
    expect(result.current.accepted).toBe(false);
    await act(async () => { await result.current.submit(); });
    expect(api.quoteOnly).toHaveBeenCalledTimes(1); expect(api.verifiedReview).toHaveBeenCalledTimes(1);
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
});

describe("bidirectional Dynamic quote state", () => {
  it.each([undefined, {}, { USD: 2 }, { USD: 2, GBP: "2" }, { USD: 2, GBP: 9 }, { USD: 2, GBP: -1 }])("refuses missing or unsupported candidate scales: %j", async (scales) => {
    api.dynamicOptions.mockResolvedValueOnce({ ...options(), verified_preparation: undefined,
      financial_preparation: { ...candidateOptions(), currency_scales: scales } });
    const { result } = mount();
    await waitFor(() => expect(api.dynamicOptions).toHaveBeenCalled());
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.available).toBe(false); expect(result.current.amountModes).toEqual([]);
    expect(api.quoteOnly).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("does not treat Options modes as executable and defaults to the sole supported quote direction", async () => {
    api.dynamicOptions.mockResolvedValueOnce({ ...options(), verified_preparation: { ...verifiedOptions(), supported_amount_modes: ["DESTINATION_AMOUNT"] } });
    const { result } = mount(); await ready(result);
    expect(result.current.mode).toBe("DESTINATION_AMOUNT"); expect(result.current.amountModes).toEqual(["DESTINATION_AMOUNT"]);
    expect(result.current.executableAmountModes).toEqual([]);
    await enterAndQuote(result, "DESTINATION_AMOUNT"); await prepareReview(result);
    expect(result.current.executableAmountModes).toEqual(["DESTINATION_AMOUNT"]);
  });

  it("validates zero-decimal recipient amounts from the backend schema before quoting", async () => {
    api.dynamicOptions.mockResolvedValueOnce({ ...options(), verified_preparation: undefined, financial_preparation: candidateOptions({ USD: 2, GBP: 0 }) });
    const { result } = mount(); await ready(result);
    act(() => result.current.changeReceiveAmount("784.01"));
    await act(async () => { await result.current.getQuote(); });
    expect(result.current.error).toContain("0 decimal places"); expect(api.dynamicFinancialQuote).not.toHaveBeenCalled();
    await enterAndQuote(result, "DESTINATION_AMOUNT");
    expect(result.current.quote?.entered_amount).toBe("784");
    expect(result.current.quote?.status).toBe("UNAVAILABLE");
    act(() => result.current.setAccepted(true));
    expect(result.current.accepted).toBe(false); expect(result.current.executableAmountModes).toEqual([]);
  });

  it("honors a narrower authoritative USD scale without blocking whole-amount quotes", async () => {
    api.dynamicOptions.mockResolvedValueOnce({ ...options(), verified_preparation: undefined, financial_preparation: candidateOptions({ USD: 0, GBP: 2 }) });
    const { result } = mount(); await ready(result);
    act(() => result.current.changeSendAmount("1000.01"));
    await act(async () => { await result.current.getQuote(); });
    expect(result.current.error).toContain("0 decimal places"); expect(api.dynamicFinancialQuote).not.toHaveBeenCalled();
    await enterAndQuote(result); expect(result.current.quote?.entered_amount).toBe("1000");
    await prepareReview(result); expect(result.current.executableAmountModes).toEqual([]);
    expect(result.current.review?.status).toBe("UNAVAILABLE");
    expect(result.current.review?.financial_values.total_usd_debit).toBeNull();
    act(() => result.current.setAccepted(true)); expect(result.current.accepted).toBe(false);
    await act(async () => { await result.current.submit(); });
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("invalidates consent when the same beneficiary's rail or country binding changes", async () => {
    const { result, rerender } = mount(); await ready(result); await enterAndQuote(result); await prepareReview(result);
    act(() => result.current.setAccepted(true)); expect(result.current.accepted).toBe(true);
    rerender({ selected: { ...beneficiary, payout_method: "SWIFT", country_code: "FR" }, balances: [wallet] });
    expect(result.current.quote).toBeNull(); expect(result.current.review).toBeNull(); expect(result.current.accepted).toBe(false);
    expect(result.current.executableAmountModes).toEqual([]); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("expires consent at the shared financial deadline while the quote-only rate is still fresh", async () => {
    api.verifiedQuote.mockImplementationOnce(async (_auth, body) => executableQuote(body, new Date(Date.now() + 30000).toISOString()));
    const { result } = mount(); await ready(result); await enterAndQuote(result); await prepareReview(result);
    act(() => result.current.setAccepted(true));
    const expiry = Date.parse(currentVerifiedReview(result).financial_valid_until);
    expect(Date.parse(result.current.rateQuote.quote.expires_at)).toBeGreaterThan(expiry);
    vi.spyOn(Date, "now").mockReturnValue(expiry);
    await act(async () => { await result.current.submit(); });
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
    expect(result.current.accepted).toBe(false);
  });

  it.each([
    { contract_version: undefined }, { contract_version: "legacy" }, { source_currency: undefined }, { source_currency: "EUR" },
    { provider_account_id: undefined }, { balance_id: 0 }, { beneficiary_id: 99 }, { destination_country: "DE" },
    { destination_currency: "EUR" }, { payout_rail: "SWIFT" }, { status: "VERIFIED" }, { confirmable: true }, { input_max_scale: undefined },
  ])("does not infer authority from an incomplete options response: %j", async (change) => {
    api.dynamicOptions.mockResolvedValueOnce({ ...options(), verified_preparation: { ...verifiedOptions(), ...change } });
    const { result } = mount();
    await waitFor(() => expect(api.dynamicOptions).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.available).toBe(false); expect(result.current.currencies).toEqual([]);
    expect(result.current.availabilityReason).not.toBe("");
    act(() => result.current.changeSendAmount("1000"));
    await act(async () => { await result.current.getQuote(); });
    expect(api.quoteOnly).not.toHaveBeenCalled();
  });

  it.each([{ modes: undefined }, { modes: [] }, { modes: ["UNKNOWN_MODE"] }])("requires explicit supported amount modes: %j", async ({ modes }) => {
    api.dynamicOptions.mockResolvedValueOnce({ ...options(), verified_preparation: { ...verifiedOptions(), supported_amount_modes: modes } });
    const { result } = mount();
    await waitFor(() => expect(api.dynamicOptions).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.available).toBe(false); expect(result.current.currency).toBe("");
  });

  it("ignores late options for a previously selected beneficiary", async () => {
    const old = deferred<DynamicOptions>();
    api.dynamicOptions.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ ...options(["EUR"]),
      beneficiary: { ...options().beneficiary, id: 5, currency: "EUR" }, verified_preparation: { ...verifiedOptions("EUR"), beneficiary_id: 5 } });
    const { result, rerender } = mount();
    await waitFor(() => expect(api.dynamicOptions).toHaveBeenCalledTimes(1));
    rerender({ selected: { ...beneficiary, id: 5, currency: "EUR" }, balances: [wallet] });
    await waitFor(() => expect(result.current.currency).toBe("EUR"));
    await act(async () => { old.resolve(options()); await old.promise; });
    expect(result.current.options?.beneficiary.id).toBe(5); expect(result.current.currencies).toEqual(["EUR"]);
  });

  it("releases busy state and discards a stale Review when instructions change", async () => {
    const response = deferred<LocalVerifiedPayment>();
    api.verifiedReview.mockReturnValueOnce(response.promise);
    const { result } = mount(); await ready(result); await enterAndQuote(result);
    act(() => {
      result.current.changeInstruction("purpose_code", instruction.purpose_code);
      result.current.changeInstruction("source_of_funds", instruction.source_of_funds);
      result.current.changeInstruction("comment", instruction.comment);
    });
    const q = executableQuote();
    let request: ReturnType<typeof result.current.getReview>;
    act(() => { request = result.current.getReview(); });
    await waitFor(() => expect(api.verifiedReview).toHaveBeenCalledTimes(1));
    expect(result.current.busy).toBe(true);
    act(() => result.current.changeInstruction("comment", "New instruction"));
    expect(result.current.busy).toBe(false);
    await act(async () => { response.resolve(review(q)); await request; });
    expect(result.current.review).toBeNull(); expect(result.current.accepted).toBe(false);
    expect(result.current.instruction.comment).toBe("New instruction");
  });

  it("preserves exact decimal input bytes in the quote request", async () => {
    const { result } = mount(); await ready(result);
    act(() => result.current.changeReceiveAmount("784.00"));
    await act(async () => { await result.current.getQuote(); });
    expect(api.quoteOnly).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      amount_mode: "DESTINATION_AMOUNT", entered_amount: "784.00",
    }), expect.any(AbortSignal));
    expect(result.current.amount).toBe("784.00");
  });

  it("retains all backend refusal codes without inventing financial authority", async () => {
    api.verifiedReview.mockRejectedValueOnce(new ApiRequestError("Unavailable", 503, undefined,
      { reason_codes: ["dynamic_payout_instruction_rejected", "new_backend_evidence_refusal"] }));
    const { result } = mount(); await ready(result); await enterAndQuote(result); await prepareReview(result);
    expect(result.current.refusalCodes).toEqual(["dynamic_payout_instruction_rejected", "new_backend_evidence_refusal"]);
    expect(result.current.review).toBeNull(); expect(result.current.accepted).toBe(false);
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("refuses a quote for a payout method different from the selected backend option", async () => {
    api.quoteOnly.mockResolvedValueOnce({ ...quote(), payout_rail: "SWIFT" });
    const { result } = mount(); await ready(result); await enterAndQuote(result);
    expect(result.current.quote).toBeNull(); expect(result.current.rateQuote).toBeNull(); expect(result.current.error).not.toBe("");
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
  it.each(["SOURCE_AMOUNT", "DESTINATION_AMOUNT"] as const)("keeps one authoritative input and imports the other amount for %s", async (mode) => {
    const { result } = mount(); await ready(result);
    act(() => mode === "SOURCE_AMOUNT" ? result.current.changeSendAmount("1000") : result.current.changeReceiveAmount("784"));
    expect(api.quoteOnly).not.toHaveBeenCalled();
    expect(mode === "SOURCE_AMOUNT" ? result.current.receiveAmount : result.current.sendAmount).toBe("");
    await act(async () => { await result.current.getQuote(); });
    expect(result.current.sendAmount).toBe(mode === "SOURCE_AMOUNT" ? "1000" : "1000.00"); expect(result.current.receiveAmount).toBe(mode === "DESTINATION_AMOUNT" ? "784" : "784.00");
    expect(result.current.mode).toBe(mode);
    expect(api.quoteOnly).toHaveBeenCalledWith(expect.anything(), { provider_account_id: 2, balance_id: 3, beneficiary_id: 4,
      destination_country: "GB", destination_currency: "GBP", payout_rail: "LOCAL", amount_mode: mode, entered_amount: mode === "SOURCE_AMOUNT" ? "1000" : "784" }, expect.any(AbortSignal));
  });

  it("discards an old quote when a newer request in the other direction finishes first", async () => {
    const first = deferred<QuoteOnly>(), second = deferred<QuoteOnly>();
    api.quoteOnly.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = mount(); await ready(result);
    act(() => result.current.changeSendAmount("1000"));
    let oldRequest: Promise<void>;
    act(() => { oldRequest = result.current.getQuote(); });
    expect(result.current.busy).toBe(true);
    expect(result.current.locked).toBe(false); // Editing can supersede an in-flight quote.
    act(() => result.current.changeReceiveAmount("784"));
    let newRequest: Promise<void>;
    act(() => { newRequest = result.current.getQuote(); });
    await act(async () => { second.resolve(quote("DESTINATION_AMOUNT", "new")); await newRequest; });
    await act(async () => { first.resolve(quote("SOURCE_AMOUNT", "old")); await oldRequest; });
    expect(result.current.rateQuote?.quote.id).toBe("new");
    expect(result.current.mode).toBe("DESTINATION_AMOUNT");
    expect(result.current.receiveAmount).toBe("784");
    expect(result.current.busy).toBe(false);
  });

  it("an old failed request cannot replace the latest amount or unlock a newer pending request", async () => {
    const first = deferred<QuoteOnly>(), second = deferred<QuoteOnly>();
    api.quoteOnly.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = mount(); await ready(result);
    act(() => result.current.changeSendAmount("1000"));
    let oldRequest: Promise<void>, newRequest: Promise<void>;
    act(() => { oldRequest = result.current.getQuote(); });
    act(() => result.current.changeReceiveAmount("784"));
    act(() => { newRequest = result.current.getQuote(); });
    await act(async () => { first.reject(new Error("old timeout")); await oldRequest; });
    expect(result.current.busy).toBe(true); expect(result.current.error).toBe("");
    expect(result.current.receiveAmount).toBe("784"); expect(result.current.sendAmount).toBe("");
    await act(async () => { second.resolve(quote("DESTINATION_AMOUNT", "new")); await newRequest; });
    expect(result.current.rateQuote?.quote.id).toBe("new");
  });

  it("only defaults the beneficiary currency when backend eligibility includes it", async () => {
    api.dynamicOptions.mockResolvedValueOnce(options(["EUR"]));
    const { result } = mount();
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.available).toBe(false);
    expect(result.current.currency).toBe(""); expect(result.current.currencies).toEqual([]);
    act(() => result.current.changeCurrency("JPY")); expect(result.current.currency).toBe("");
    act(() => result.current.changeCurrency("EUR")); expect(result.current.currency).toBe("");
    expect(api.quoteOnly).not.toHaveBeenCalled();
  });

  it("never enables a reference-only currency when the backend explicitly blocks Dynamic", async () => {
    api.dynamicOptions.mockResolvedValueOnce({ ...options(), verified_preparation: undefined, status: "UNAVAILABLE",
      reason_codes: ["dynamic_financial_authorization_unavailable"] });
    const { result } = mount();
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.available).toBe(false); expect(result.current.currency).toBe("");
    expect(result.current.currencies).toEqual([]);
    act(() => result.current.changeSendAmount("1000"));
    await act(async () => { await result.current.getQuote(); }); expect(api.quoteOnly).not.toHaveBeenCalled();
  });

  it.each(["send", "receive", "currency", "beneficiary"] as const)("invalidates quote, Review and consent on %s edits", async (field) => {
    api.dynamicOptions.mockResolvedValue(options());
    const { result, rerender } = mount(); await ready(result); await enterAndQuote(result); await prepareReview(result);
    expect(result.current.review?.status).toBe("REVIEWED");
    act(() => result.current.setAccepted(true));
    if (field === "beneficiary") rerender({ selected: { ...beneficiary, id: 5 }, balances: [wallet] });
    else act(() => {
      if (field === "send") result.current.changeSendAmount("1001");
      if (field === "receive") result.current.changeReceiveAmount("785");
      if (field === "currency") result.current.changeCurrency("");
    });
    expect(result.current.quote).toBeNull(); expect(result.current.review).toBeNull(); expect(result.current.accepted).toBe(false);
    expect(api.verifiedConfirm).not.toHaveBeenCalled(); expect(api.quoteOnly).toHaveBeenCalledTimes(1);
  });

  it("does not reuse a late quote after changing beneficiary", async () => {
    const response = deferred<QuoteOnly>(); api.quoteOnly.mockReturnValueOnce(response.promise);
    const { result, rerender } = mount(); await ready(result);
    act(() => result.current.changeSendAmount("1000")); let request: Promise<void>;
    act(() => { request = result.current.getQuote(); });
    rerender({ selected: null, balances: [wallet] });
    await act(async () => { response.resolve(quote()); await request; });
    expect(result.current.quote).toBeNull(); expect(result.current.sendAmount).toBe(""); expect(result.current.receiveAmount).toBe("");
  });

  it("discards a pending destination quote when the currency changes", async () => {
    api.dynamicOptions.mockResolvedValueOnce(options(["GBP", "EUR"]));
    const response = deferred<QuoteOnly>(); api.quoteOnly.mockReturnValueOnce(response.promise);
    const { result } = mount(); await ready(result);
    act(() => result.current.changeReceiveAmount("784")); let request: Promise<void>;
    act(() => { request = result.current.getQuote(); });
    act(() => result.current.changeCurrency(""));
    await act(async () => { response.resolve(quote("DESTINATION_AMOUNT")); await request; });
    expect(result.current.currency).toBe(""); expect(result.current.quote).toBeNull();
    expect(result.current.sendAmount).toBe(""); expect(result.current.receiveAmount).toBe("");
    expect(result.current.busy).toBe(false);
  });

  it("does not restore Review or consent after a newer amount edit", async () => {
    const response = deferred<LocalVerifiedPayment>(); api.verifiedReview.mockReturnValueOnce(response.promise);
    const { result } = mount(); await ready(result); await enterAndQuote(result);
    const previousQuote = executableQuote();
    act(() => { result.current.changeInstruction("purpose_code", "IR005"); });
    act(() => { result.current.changeInstruction("source_of_funds", "Salary"); });
    act(() => { result.current.changeInstruction("comment", "Invoice"); });
    let request: ReturnType<typeof result.current.getReview>;
    act(() => { request = result.current.getReview(); });
    await waitFor(() => expect(api.verifiedReview).toHaveBeenCalledTimes(1));
    act(() => result.current.changeReceiveAmount("785"));
    await act(async () => { response.resolve(review(previousQuote)); await request; });
    expect(result.current.review).toBeNull(); expect(result.current.accepted).toBe(false);
    expect(result.current.quote).toBeNull(); expect(result.current.receiveAmount).toBe("785");
  });

  it("honors an explicit provider amount-mode restriction", async () => {
    const eligibility = options();
    eligibility.verified_preparation = { ...verifiedOptions(), supported_amount_modes: ["SOURCE_AMOUNT"] };
    api.dynamicOptions.mockResolvedValueOnce(eligibility);
    const { result } = mount(); await ready(result);
    await enterAndQuote(result, "DESTINATION_AMOUNT");
    expect(api.quoteOnly).not.toHaveBeenCalled(); expect(result.current.error).toContain("unavailable");
    await enterAndQuote(result, "SOURCE_AMOUNT");
    expect(api.quoteOnly).toHaveBeenCalledTimes(1); expect(result.current.rateQuote).not.toBeNull();
  });

  it.each(["ambiguous", "numeric"] as const)("refuses %s USD balance evidence", async (kind) => {
    const { result, rerender } = mount(); await ready(result);
    const balances = kind === "ambiguous" ? [wallet, { ...wallet }]
      : [{ ...wallet, available_balance: 1000 }];
    rerender({ selected: beneficiary, balances });
    await enterAndQuote(result, "DESTINATION_AMOUNT");
    if (kind === "ambiguous") {
      expect(api.quoteOnly).not.toHaveBeenCalled(); expect(result.current.quoteState).toBe("unavailable");
    } else expect(result.current.balanceError).toContain("balance is currently unavailable");
    await prepareReview(result); expect(api.verifiedReview).not.toHaveBeenCalled();
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("checks the destination quote's total debit including fees before Review", async () => {
    const { result, rerender } = mount(); await ready(result);
    rerender({ selected: beneficiary, balances: [{ ...wallet, available_balance: "999.99999999" }] });
    await enterAndQuote(result, "DESTINATION_AMOUNT");
    expect(result.current.sendAmount).toBe("1000.00"); expect(result.current.balanceError).toBe("");
    await prepareReview(result);
    expect(api.verifiedQuote).toHaveBeenCalledTimes(1); expect(api.verifiedReview).not.toHaveBeenCalled();
    expect(result.current.balanceError).toContain("insufficient");
  });

  it("rechecks the exact confirmed debit if balances decrease after consent", async () => {
    const { result, rerender } = mount(); await ready(result); await enterAndQuote(result); await prepareReview(result);
    act(() => result.current.setAccepted(true));
    rerender({ selected: beneficiary, balances: [{ ...wallet, available_balance: "999.99" }] });
    await act(async () => { await result.current.submit(); });
    expect(api.verifiedConfirm).not.toHaveBeenCalled(); expect(result.current.accepted).toBe(false);
    expect(result.current.balanceError).toContain("insufficient");
  });

  it("refuses a Review bound to a different wallet despite otherwise identical amounts", async () => {
    api.verifiedReview.mockImplementationOnce(async () => {
      return { ...review(executableQuote()), balance_id: 99 };
    });
    const { result } = mount(); await ready(result); await enterAndQuote(result); await prepareReview(result);
    expect(result.current.review).toBeNull(); expect(result.current.error).not.toBe("");
  });

  it("requires a fresh quote when the provider quote expires before Review or after consent", async () => {
    const { result } = mount(); await ready(result); await enterAndQuote(result); await prepareReview(result);
    act(() => result.current.setAccepted(true));
    const expiration = Date.parse(currentVerifiedQuote(result).financial_valid_until);
    vi.spyOn(Date, "now").mockReturnValue(expiration);
    await act(async () => { await result.current.submit(); await result.current.getReview(); });
    expect(api.verifiedConfirm).not.toHaveBeenCalled(); expect(api.verifiedReview).toHaveBeenCalledTimes(1);
  });
});

describe("Verified authority, consent and confirmation", () => {
  it.each(["SOURCE_AMOUNT", "DESTINATION_AMOUNT"] as const)("requires a reviewed authority and explicit consent for %s", async (mode) => {
    const { result } = mount(); await ready(result); await enterAndQuote(result, mode);
    expect(result.current.rateQuote?.status).toBe("QUOTE_ONLY");
    expect(result.current.quote).toBeNull(); expect(result.current.review).toBeNull();
    act(() => result.current.setAccepted(true));
    await act(async () => { await result.current.submit(); });
    expect(result.current.accepted).toBe(false); expect(api.verifiedConfirm).not.toHaveBeenCalled();
    await prepareReview(result);
    expect(currentVerifiedReview(result).amount_mode).toBe(mode);
    await act(async () => { await result.current.submit(); });
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
    act(() => result.current.setAccepted(true));
    await act(async () => { await result.current.submit(); });
    expect(api.verifiedConfirm).toHaveBeenCalledTimes(1);
    expect(api.verifiedConfirm).toHaveBeenCalledWith({ userId: "12", token: "customer-token" }, {
      ...verifiedInput, amount_mode: mode, entered_amount: mode === "SOURCE_AMOUNT" ? "1000" : "784",
      authority_id: currentVerifiedReview(result).authority_id, authority_fingerprint: currentVerifiedReview(result).authority_fingerprint,
      review_fingerprint: currentVerifiedReview(result).review_fingerprint, accepted: true, client_reference: expect.stringMatching(/^DYN-/),
    });
  });

  it.each([["GB", "GBP", 2], ["DE", "EUR", 2], ["JP", "JPY", 0], ["SG", "SGD", 2]] as const)(
    "reviews USD to %s/%s only through the backend Verified contract", async (country, currency, scale) => {
      const payee = { ...beneficiary, country_code: country, currency };
      api.dynamicOptions.mockResolvedValueOnce({ ...options([currency]),
        beneficiary: { id: payee.id, name: "Payee", country_code: country, currency }, verified_preparation: verifiedOptions(currency, country) });
      api.verifiedQuote.mockImplementationOnce(async (_auth, input) => ({ ...executableQuote(input), currency_scales: { USD: 2, [currency]: scale } }));
      const { result } = renderHook(() => useDynamicPayment(payee, true, [wallet]));
      await waitFor(() => expect(result.current.currency).toBe(currency));
      await waitFor(() => expect(result.current.busy).toBe(false));
      await enterAndQuote(result); await prepareReview(result);
      expect(currentVerifiedReview(result).destination_currency).toBe(currency);
      expect(api.verifiedQuote).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        destination_country: country, destination_currency: currency, payout_rail: "LOCAL",
      }), expect.any(AbortSignal));
      expect(api.verifiedQuote.mock.calls[0][1]).not.toHaveProperty("source_currency");
      expect(result.current.accepted).toBe(false); expect(api.verifiedConfirm).not.toHaveBeenCalled();
    });

  it.each(["authority", "instruction", "financial values", "deadline"])("rejects a Review whose %s differs from its verified quote", async (change) => {
    api.verifiedReview.mockImplementationOnce(async () => {
      const value = review(await issuedQuote());
      if (change === "authority") return { ...value, authority_fingerprint: "d".repeat(64) };
      if (change === "instruction") return { ...value, instruction: { ...value.instruction, comment: "Another invoice" } };
      if (change === "financial values") return { ...value, financial_values: { ...value.financial_values, total_usd_debit: "1001" } };
      return { ...value, financial_valid_until: new Date(Date.parse(value.financial_valid_until) - 1000).toISOString() };
    });
    const { result } = mount(); await ready(result); await enterAndQuote(result); await prepareReview(result);
    expect(result.current.review).toBeNull(); expect(result.current.executableAmountModes).toEqual([]);
    act(() => result.current.setAccepted(true)); await act(async () => { await result.current.submit(); });
    expect(result.current.accepted).toBe(false); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("persists one confirmation identity before POST and blocks double clicks and retries after an unknown outcome", async () => {
    const response = deferred<DynamicTransfer>(); api.verifiedConfirm.mockReturnValueOnce(response.promise);
    const { result } = mount(); await ready(result); await enterAndQuote(result); await prepareReview(result);
    act(() => result.current.setAccepted(true));
    let pending: Promise<void>;
    act(() => { pending = result.current.submit(); void result.current.submit(); });
    expect(api.verifiedConfirm).toHaveBeenCalledTimes(1);
    const request = api.verifiedConfirm.mock.calls[0][1];
    expect(api.verifiedQuote.mock.calls[0][1].client_reference).toBe(request.client_reference);
    expect(JSON.parse(sessionStorage.getItem("origin-dynamic-payment:12")).request).toEqual(request);
    await act(async () => { response.reject(new TypeError("Connection lost")); await pending; });
    expect(result.current.saved?.request).toEqual(request); expect(result.current.locked).toBe(true);
    expect(result.current.startAnother()).toBeUndefined();
    await act(async () => { await result.current.submit(); });
    expect(api.outcome).toHaveBeenCalledWith({ userId: "12", token: "customer-token" }, request.client_reference);
    expect(api.dynamicTransfers).toHaveBeenCalledWith({ userId: "12", token: "customer-token" }, { client_reference: request.client_reference });
    expect(api.verifiedConfirm).toHaveBeenCalledTimes(1); expect(result.current.saved?.request).toEqual(request);
  });
});

describe("read-only Dynamic recovery", () => {
  const savedRequest: VerifiedConfirmation = { ...verifiedInput, entered_amount: "1000",
    authority_id: "11111111-1111-4111-8111-111111111111", authority_fingerprint: "a".repeat(64),
    review_fingerprint: "c".repeat(64), accepted: true, client_reference: "DYN-original-confirmation" };

  it("recovers a lost UUID by exact reference even after expiry without another POST", async () => {
    sessionStorage.setItem("origin-dynamic-payment:12", JSON.stringify({ request: savedRequest }));
    api.dynamicTransfers.mockResolvedValueOnce(page([transfer()])); api.dynamicStatus.mockResolvedValue(transfer());
    const { result } = mount(); await waitFor(() => expect(result.current.saved?.request).toEqual(savedRequest));
    await act(async () => { await result.current.submit(); });
    expect(api.dynamicTransfers).toHaveBeenCalledWith({ userId: "12", token: "customer-token" }, { client_reference: savedRequest.client_reference });
    await waitFor(() => expect(result.current.transfer?.status).toBe("pending_provider_confirmation"));
    expect(result.current.saved?.id).toBe(transfer().id); expect(result.current.locked).toBe(true);
    expect(api.verifiedConfirm).not.toHaveBeenCalled(); expect(api.quoteOnly).not.toHaveBeenCalled();
    expect(api.outcome).toHaveBeenCalledWith({ userId: "12", token: "customer-token" }, savedRequest.client_reference);
    // A committed ID may leave the form, retaining its identity in read-only history.
    act(() => { expect(result.current.startAnother()).toBe(true); });
    expect(JSON.parse(sessionStorage.getItem("origin-dynamic-payment-history:12"))[0].id).toBe(transfer().id);
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it.each(["empty", "failure", "malformed", "ambiguous", "foreign beneficiary"])("retains the saved identity on %s lookup and never initiates", async (kind) => {
    sessionStorage.setItem("origin-dynamic-payment:12", JSON.stringify({ request: savedRequest }));
    if (kind === "failure") api.dynamicTransfers.mockRejectedValueOnce(new ApiRequestError("Lookup failed", 503));
    else api.dynamicTransfers.mockResolvedValueOnce(kind === "empty" ? page() : kind === "malformed"
      ? { ...page([transfer()]), next_page: 2 } : kind === "ambiguous" ? page([transfer()], 1, 2)
      : page([{ ...transfer(), beneficiary: { id: 99, country_code: "GB" } }]));
    const { result } = mount(); await waitFor(() => expect(result.current.saved).not.toBeNull());
    await act(async () => { await result.current.submit(); });
    expect(result.current.recoveryError).not.toBe(""); expect(result.current.saved).toEqual({ request: savedRequest });
    expect(result.current.transfer).toBeNull(); expect(result.current.locked).toBe(true);
    expect(result.current.startAnother()).toBeUndefined();
    expect(JSON.parse(sessionStorage.getItem("origin-dynamic-payment:12")!)).toEqual({ request: savedRequest });
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("lists and pages owned payments after complete browser identity loss, and opens only an explicitly selected ID", async () => {
    api.dynamicTransfers.mockResolvedValueOnce(page([transfer()], 1, 2)).mockResolvedValueOnce(page([], 2));
    api.dynamicStatus.mockResolvedValue(transfer());
    const { result } = mount(); await ready(result);
    await act(async () => { await result.current.lookupRecent(); });
    expect(result.current.recoveryPage?.next_page).toBe(2); expect(result.current.saved).toBeNull();
    expect(api.dynamicStatus).not.toHaveBeenCalled();
    await act(async () => { await result.current.lookupRecent(2); });
    expect(api.dynamicTransfers).toHaveBeenLastCalledWith({ userId: "12", token: "customer-token" }, { page: 2 });
    await act(async () => { await result.current.lookupId(transfer().id); });
    expect(result.current.saved).toEqual({ id: transfer().id, beneficiaryId: 4 });
    expect(result.current.review).toBeNull(); expect(result.current.accepted).toBe(false);
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("uses a manually retained exact reference after complete browser storage loss", async () => {
    api.dynamicTransfers.mockResolvedValueOnce(page([transfer()])); api.dynamicStatus.mockResolvedValue(transfer());
    const { result } = mount(); await ready(result);
    await act(async () => { await result.current.lookupReference("Case.Exact:reference"); });
    expect(api.dynamicTransfers).toHaveBeenCalledWith({ userId: "12", token: "customer-token" }, { client_reference: "Case.Exact:reference" });
    expect(result.current.saved).toEqual({ id: transfer().id, beneficiaryId: 4 });
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("allows read-only recovery when creation is unavailable", async () => {
    api.dynamicTransfers.mockResolvedValueOnce(page([transfer()])); api.dynamicStatus.mockResolvedValue(transfer());
    const { result } = renderHook(() => useDynamicPayment(null, false, []));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => { await result.current.lookupReference("Existing.reference"); });
    expect(result.current.transfer?.id).toBe(transfer().id);
    expect(result.current.locked).toBe(true); expect(result.current.accepted).toBe(false);
    expect(api.quoteOnly).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it.each(["not found", "changed ID"])("keeps direct ID recovery read-only on %s", async (failure) => {
    if (failure === "not found") api.dynamicStatus.mockRejectedValueOnce(new ApiRequestError("Not found", 404));
    else api.dynamicStatus.mockResolvedValueOnce({ ...transfer(), id: "33333333-3333-4333-8333-333333333333" });
    const { result } = mount(); await ready(result);
    await act(async () => { await result.current.lookupId(transfer().id); });
    expect(result.current.recoveryError).not.toBe(""); expect(result.current.saved).toBeNull(); expect(result.current.transfer).toBeNull();
    expect(api.verifiedConfirm).not.toHaveBeenCalled(); expect(api.dynamicTransfers).not.toHaveBeenCalled();
  });

  it("rejects altered exact lookup input without silently trimming it", async () => {
    const { result } = mount(); await ready(result);
    await act(async () => { await result.current.lookupReference("Exact.reference\n"); await result.current.lookupId(`${transfer().id}\n`); });
    expect(result.current.recoveryError).not.toBe("");
    expect(api.dynamicTransfers).not.toHaveBeenCalled(); expect(api.dynamicStatus).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("allows only one pending recovery lookup and never initiates from duplicate clicks", async () => {
    const response = deferred<ReturnType<typeof page>>(); api.dynamicTransfers.mockReturnValueOnce(response.promise);
    const { result } = mount(); await ready(result);
    let first: Promise<void>;
    act(() => { first = result.current.lookupRecent(); void result.current.lookupRecent(); });
    expect(api.dynamicTransfers).toHaveBeenCalledTimes(1);
    await act(async () => { response.resolve(page([transfer()])); await first; });
    expect(result.current.recoveryPage?.data).toEqual([transfer()]); expect(result.current.saved).toBeNull();
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("restores an ID-only recovery record and polls GET status without requiring consent or an unexpired quote", async () => {
    sessionStorage.setItem("origin-dynamic-payment:12", JSON.stringify({ id: transfer().id, beneficiaryId: 4 }));
    api.dynamicStatus.mockResolvedValue(transfer());
    const { result } = mount(); await waitFor(() => expect(result.current.transfer?.id).toBe(transfer().id));
    expect(api.dynamicStatus).toHaveBeenCalledWith({ userId: "12", token: "customer-token" }, transfer().id);
    expect(api.dynamicTransfers).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("discards a late lookup response and clears displayed records when the authenticated customer changes", async () => {
    const old = deferred<ReturnType<typeof page>>(); api.dynamicTransfers.mockReturnValueOnce(old.promise);
    const { result, rerender } = mount(); await ready(result);
    let lookup: Promise<void>; act(() => { lookup = result.current.lookupRecent(); });
    session.user = { id: "13" }; session.token = "other-customer-token";
    rerender({ selected: null, balances: [] });
    await act(async () => { old.resolve(page([transfer()])); await lookup; });
    expect(result.current.recoveryPage).toBeNull(); expect(result.current.transfer).toBeNull(); expect(result.current.activity).toEqual([]);
    await act(async () => { await result.current.lookupRecent(); });
    expect(api.dynamicTransfers).toHaveBeenLastCalledWith({ userId: "13", token: "other-customer-token" }, { page: 1 });
    expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });
});

// Synthetic customer-authorized contracts exercise UI behavior only; they do not assert live corridor availability.
const advanceQuoteClock = async (milliseconds: number) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); });
};
describe("500 ms Dynamic Auto-Quote", () => {
  it.each([
    ["GB", "GBP", 2, "784.12"], ["DE", "EUR", 1, "784.1"], ["JP", "JPY", 0, "784"], ["SG", "SGD", 2, "784.12"],
  ] as const)("uses backend quote-only amounts for %s/%s (%s decimal quote) in both directions without a projection loop", async (country, currency, _scale, credit) => {
    const payee = { ...beneficiary, country_code: country, currency };
    api.dynamicOptions.mockResolvedValueOnce({ ...options([currency]), verified_preparation: verifiedOptions(currency, country),
      beneficiary: { ...options().beneficiary, country_code: country, currency } });
    api.quoteOnly.mockImplementation(async (_auth, body) => {
      const reference = quote(body.amount_mode, "quote-1", body);
      return { ...reference, quote: { ...reference.quote, destination_amount: credit } };
    });
    const { result, rerender } = renderHook(() => useDynamicPayment(payee, true, [wallet]));
    await waitFor(() => expect(result.current.currency).toBe(currency));
    await waitFor(() => expect(result.current.busy).toBe(false));
    vi.useFakeTimers();
    expect(result.current.sourceCurrency).toBe(wallet.currency);
    await advanceQuoteClock(1000);
    expect(api.quoteOnly).not.toHaveBeenCalled(); // Opening details / expiry clock cannot quote.
    act(() => result.current.changeSendAmount("1000.00"));
    await advanceQuoteClock(499); expect(api.quoteOnly).not.toHaveBeenCalled();
    await advanceQuoteClock(1);
    expect(result.current.quoteState).toBe("valid");
    expect(result.current.sendAmount).toBe("1000.00"); expect(result.current.receiveAmount).toBe(credit);
    expect(api.quoteOnly).toHaveBeenLastCalledWith(expect.anything(), {
      ...scopeInput, destination_country: country, destination_currency: currency, amount_mode: "SOURCE_AMOUNT", entered_amount: "1000.00",
    }, expect.any(AbortSignal));
    rerender(); await advanceQuoteClock(1000);
    expect(api.quoteOnly).toHaveBeenCalledTimes(1);
    act(() => result.current.changeReceiveAmount(credit));
    expect(result.current.sendAmount).toBe("");
    await advanceQuoteClock(500);
    expect(result.current.mode).toBe("DESTINATION_AMOUNT"); expect(result.current.receiveAmount).toBe(credit);
    expect(result.current.sendAmount).toBe("1000.00");
    expect(api.quoteOnly).toHaveBeenLastCalledWith(expect.anything(), {
      ...scopeInput, destination_country: country, destination_currency: currency, amount_mode: "DESTINATION_AMOUNT", entered_amount: credit,
    }, expect.any(AbortSignal));
    await advanceQuoteClock(10000);
    expect(api.quoteOnly).toHaveBeenCalledTimes(2);
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("restarts the full debounce for each edit and preserves the final input bytes", async () => {
    const { result } = mount(); await ready(result); vi.useFakeTimers();
    act(() => result.current.changeReceiveAmount("7")); await advanceQuoteClock(300);
    act(() => result.current.changeReceiveAmount("78")); await advanceQuoteClock(300);
    act(() => result.current.changeReceiveAmount("784.00")); await advanceQuoteClock(499);
    expect(api.quoteOnly).not.toHaveBeenCalled();
    await advanceQuoteClock(1);
    expect(api.quoteOnly).toHaveBeenCalledTimes(1);
    expect(result.current.receiveAmount).toBe("784.00"); expect(result.current.sendAmount).toBe("1000.00");
  });

  it.each(["", "0", "0.00", "-1", "1e3", " 10", "1.", "1.000000001", "1000000000000"])("does not request an invalid amount %j", async (value) => {
    const { result } = mount(); await ready(result); vi.useFakeTimers();
    act(() => result.current.changeReceiveAmount(value)); await advanceQuoteClock(2000);
    expect(result.current.receiveAmount).toBe(value); expect(result.current.sendAmount).toBe("");
    expect(api.quoteOnly).not.toHaveBeenCalled(); expect(api.verifiedReview).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiRequestError("Unavailable", 503), "unavailable"],
    [new ApiRequestError("Connection failed", 0), "connection_error"],
    [new ApiRequestError("Funds", 409, undefined, { reason_codes: ["dynamic_insufficient_available_funds"] }), "insufficient_funds"],
  ] as const)("clears stale terms on failure and never retries: %s", async (failure, state) => {
    const { result, rerender } = mount(); await ready(result); vi.useFakeTimers();
    act(() => result.current.changeSendAmount("1000")); await advanceQuoteClock(500);
    expect(result.current.receiveAmount).toBe("784.00");
    api.quoteOnly.mockRejectedValueOnce(failure);
    act(() => result.current.changeReceiveAmount("784.00")); await advanceQuoteClock(500);
    expect(result.current.quoteState).toBe(state); expect(result.current.quote).toBeNull();
    expect(result.current.receiveAmount).toBe("784.00"); expect(result.current.sendAmount).toBe("");
    rerender({ selected: { ...beneficiary }, balances: [{ ...wallet }] }); await advanceQuoteClock(60000);
    expect(api.quoteOnly).toHaveBeenCalledTimes(2); expect(api.dynamicOptions).toHaveBeenCalledTimes(1);
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("aborts an obsolete request and ignores it even if transport still resolves", async () => {
    const old = deferred<QuoteOnly>(); api.quoteOnly.mockReturnValueOnce(old.promise);
    const { result } = mount(); await ready(result); vi.useFakeTimers();
    act(() => result.current.changeSendAmount("1000")); await advanceQuoteClock(500);
    const signal = api.quoteOnly.mock.calls[0][2];
    expect(result.current.quoteState).toBe("loading");
    act(() => result.current.changeReceiveAmount("784.00")); expect(signal.aborted).toBe(true);
    await advanceQuoteClock(500);
    await act(async () => { old.resolve(quote("SOURCE_AMOUNT", "obsolete")); await old.promise; });
    expect(result.current.rateQuote?.quote.id).toBe("quote-1"); expect(result.current.mode).toBe("DESTINATION_AMOUNT");
    expect(result.current.receiveAmount).toBe("784.00"); expect(api.quoteOnly).toHaveBeenCalledTimes(2);
  });

  it.each(["id", "external_account_id", "currency"] as const)("invalidates a pending quote when the existing source wallet %s changes", async (field) => {
    const old = deferred<QuoteOnly>(); api.quoteOnly.mockReturnValueOnce(old.promise);
    const { result, rerender } = mount(); await ready(result); vi.useFakeTimers();
    act(() => result.current.changeSendAmount("1000")); await advanceQuoteClock(500);
    const signal = api.quoteOnly.mock.calls[0][2];
    const changed = field === "id" ? { ...wallet, id: 99 } : field === "currency" ? { ...wallet, currency: "EUR" }
      : { ...wallet, external_account_id: "changed-account" };
    rerender({ selected: { ...beneficiary }, balances: [changed] });
    expect(signal.aborted).toBe(true);
    await act(async () => { old.resolve(quote()); await old.promise; });
    expect(result.current.quote).toBeNull(); expect(result.current.review).toBeNull(); expect(result.current.accepted).toBe(false);
    await advanceQuoteClock(5000); expect(api.quoteOnly).toHaveBeenCalledTimes(1);
  });

  it("cancels a debounce on beneficiary/rail switch and requires a fresh user edit", async () => {
    const { result, rerender } = mount(); await ready(result); vi.useFakeTimers();
    act(() => result.current.changeSendAmount("1000")); await advanceQuoteClock(499);
    api.dynamicOptions.mockResolvedValueOnce({ ...options(["EUR"]), beneficiary: { id: 5, name: "Other", country_code: "DE", currency: "EUR" },
      verified_preparation: { ...verifiedOptions("EUR", "DE"), beneficiary_id: 5 } });
    await act(async () => { rerender({ selected: { ...beneficiary, id: 5, country_code: "DE", currency: "EUR" }, balances: [wallet] }); });
    await advanceQuoteClock(5000);
    expect(result.current.currency).toBe("EUR"); expect(result.current.quote).toBeNull(); expect(api.quoteOnly).not.toHaveBeenCalled();
    api.dynamicOptions.mockResolvedValueOnce({ ...options(["EUR"]), beneficiary: { id: 5, name: "Other", country_code: "DE", currency: "EUR" },
      verified_preparation: { ...verifiedOptions("EUR", "DE"), beneficiary_id: 5 } });
    await act(async () => { rerender({ selected: { ...beneficiary, id: 5, country_code: "DE", currency: "EUR", payout_method: "SWIFT" }, balances: [wallet] }); });
    await advanceQuoteClock(1000); expect(result.current.available).toBe(false); expect(api.quoteOnly).not.toHaveBeenCalled();
  });

  it("expires without polling, rejects an expired response, and never advances automatically", async () => {
    // Install before mounting so the hook's expiry interval uses the same clock as Date.now().
    vi.useFakeTimers();
    const { result } = mount();
    await advanceQuoteClock(0);
    expect(result.current.currency).toBe("GBP"); expect(result.current.busy).toBe(false);
    expect(result.current.ready).toBe(true);
    act(() => result.current.changeSendAmount("1000")); await advanceQuoteClock(500);
    expect(result.current.quoteState).toBe("valid"); expect(result.current.expired).toBe(false);
    await advanceQuoteClock(301000);
    expect(result.current.expired).toBe(true);
    expect(result.current.quoteState).toBe("expired"); expect(api.quoteOnly).toHaveBeenCalledTimes(1);
    const stale = quote();
    api.quoteOnly.mockResolvedValueOnce({ ...stale, quote: { ...stale.quote, expires_at: new Date(Date.now() - 1).toISOString() } });
    act(() => result.current.changeSendAmount("1000.00")); await advanceQuoteClock(500);
    expect(result.current.quoteState).toBe("expired"); expect(result.current.quote).toBeNull();
    expect(result.current.sendAmount).toBe("1000.00"); expect(result.current.receiveAmount).toBe("");
    await advanceQuoteClock(5000);
    expect(api.quoteOnly).toHaveBeenCalledTimes(2); expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it.each(["debounce", "request"] as const)("cancels %s work on unmount", async (phase) => {
    const old = deferred<QuoteOnly>(); api.quoteOnly.mockReturnValueOnce(old.promise);
    const { result, unmount } = mount(); await ready(result); vi.useFakeTimers();
    act(() => result.current.changeSendAmount("1000"));
    if (phase === "request") await advanceQuoteClock(500);
    const signal = api.quoteOnly.mock.calls[0]?.[2];
    unmount(); await advanceQuoteClock(5000);
    if (phase === "request") expect(signal?.aborted).toBe(true);
    else expect(api.quoteOnly).not.toHaveBeenCalled();
    await act(async () => { old.resolve(quote()); await old.promise; });
    expect(api.verifiedReview).not.toHaveBeenCalled(); expect(api.verifiedConfirm).not.toHaveBeenCalled();
  });

  it("keeps an unverified source financial contract unavailable", async () => {
    api.dynamicOptions.mockResolvedValueOnce({ ...options(), verified_preparation: { ...verifiedOptions(), source_currency: "EUR" } });
    const { result, rerender } = mount();
    rerender({ selected: beneficiary, balances: [{ ...wallet, currency: "EUR" }] });
    await waitFor(() => expect(result.current.busy).toBe(false)); vi.useFakeTimers();
    act(() => result.current.changeSendAmount("1000")); await advanceQuoteClock(5000);
    expect(result.current.available).toBe(false); expect(result.current.quoteState).toBe("unavailable");
    expect(api.quoteOnly).not.toHaveBeenCalled();
  });
});
