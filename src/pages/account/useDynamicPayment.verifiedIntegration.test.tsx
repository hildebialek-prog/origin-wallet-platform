import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestApi } from "@/services/apiClient";
import { paymentBeneficiary, paymentResolution, verifiedInput, verifiedPayment } from "@/test/niumCustomerFlowFixtures";
import type { PreparationInput } from "@/services/niumDynamicPreparation";
import { useDynamicPayment } from "./useDynamicPayment";

const api = vi.hoisted(() => ({ dynamicOptions: vi.fn(), dynamicStatus: vi.fn(), dynamicTransfers: vi.fn(), getNiumPurposeCodes: vi.fn() }));
vi.mock("@/services/niumDynamicService", () => api);
vi.mock("@/services/fxOrderService", () => api);
vi.mock("@/services/apiClient", async (original) => ({ ...await original<typeof import("@/services/apiClient")>(), requestApi: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "12" }, token: "customer-token" }) }));
const call = vi.mocked(requestApi);
const wallet = { id: 3, user_id: 12, provider_id: 10, currency: "USD", available_balance: "1000" };
let prepared: ReturnType<typeof verifiedPayment>;
let deadline: string;
beforeEach(() => {
  vi.resetAllMocks(); sessionStorage.clear(); deadline = new Date(Date.now() + 300000).toISOString();
  api.dynamicOptions.mockResolvedValue({ beneficiary: paymentBeneficiary, reason_codes: [], verified_preparation: {
    ...verifiedInput, source_currency: "USD", contract_version: "nium-dynamic-verified-payment-v2", status: "PREPARATION_ONLY", confirmable: false,
    supported_amount_modes: ["SOURCE_AMOUNT", "DESTINATION_AMOUNT"], input_max_scale: 8 } });
  api.getNiumPurposeCodes.mockResolvedValue({ data: [{ code: "IR005", label: "Invoice" }] });
  call.mockImplementation(async (path, options) => {
    const body = options.body as PreparationInput;
    if (path.endsWith("/quote-only")) return { ...body, source_currency: "USD", contract_version: "nium-dynamic-quote-only-v1", status: "QUOTE_ONLY",
      financial_authority: "UNVERIFIED", confirmable: false, dispatch: "DENIED", source_amount_semantics: "REFERENCE_PRINCIPAL_NOT_TOTAL_DEBIT",
      destination_amount_semantics: "REFERENCE_PAYOUT_NOT_RECIPIENT_NET", principal_usd: null, fees: null, total_usd_debit: null,
      instructed_payout: null, recipient_net: null, financial_valid_until: null, origin_service_fee_usd: "0", origin_fx_markup: "0",
      net_amount_guarantee: "NOT_GUARANTEED", reason_codes: ["dynamic_quote_only_not_executable"],
      quote: { id: "test-fx", source_amount: "10", destination_amount: "8", rate: "0.8", expires_at: deadline } };
    if (path.endsWith("/quotes")) { prepared = verifiedPayment(body, false, deadline); return prepared; }
    if (path.endsWith("/reviews")) return { ...prepared, status: "REVIEWED", confirmable: true, review_fingerprint: "c".repeat(64) };
    if (path.endsWith("/confirm")) throw new Error("connection lost after dispatch");
    if (path.includes("confirmation-outcome")) return { outcome: "UNKNOWN" };
    throw new Error("Unexpected API operation");
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const start = async () => {
  const hook = renderHook(() => useDynamicPayment(paymentBeneficiary, true, [wallet], paymentResolution()));
  await waitFor(() => expect(hook.result.current.available && hook.result.current.purposeStatus === "ready").toBe(true));
  return hook;
};
const enter = (current: ReturnType<typeof useDynamicPayment>, mode = "SOURCE_AMOUNT") => {
  if (mode === "SOURCE_AMOUNT") current.changeSendAmount("10"); else current.changeReceiveAmount("8");
  for (const [key, value] of Object.entries(verifiedInput.instruction)) current.changeInstruction(key as keyof typeof verifiedInput.instruction, value);
};
const review = async (mode = "SOURCE_AMOUNT") => {
  const hook = await start(); act(() => enter(hook.result.current, mode));
  await act(async () => { await hook.result.current.getQuote(); });
  await act(async () => { await hook.result.current.getReview(); });
  expect(hook.result.current.review?.status).toBe("REVIEWED"); return hook;
};
describe("BF37.05 verified execution integration", () => {
  it.each(["SOURCE_AMOUNT", "DESTINATION_AMOUNT"])("sends exact %s instruction through quote and review", async (mode) => {
    const { result } = await review(mode);
    const quote = call.mock.calls.find(([path]) => path.endsWith("/quotes"));
    expect(quote[1].body).toMatchObject({ amount_mode: mode, entered_amount: mode === "SOURCE_AMOUNT" ? "10" : "8", balance_id: 3, instruction: verifiedInput.instruction });
    expect(result.current.accepted).toBe(false); expect(call.mock.calls.some(([path]) => path.endsWith("/confirm"))).toBe(false);
  });
  it("requires a current verified review plus explicit consent", async () => {
    const { result } = await review();
    await act(async () => { await result.current.submit(); });
    expect(call.mock.calls.some(([path]) => path.endsWith("/confirm"))).toBe(false);
    act(() => result.current.setAccepted(true)); expect(result.current.accepted).toBe(true);
  });
  it.each(["amount", "mode", "instruction"])("invalidates quote, review and consent on %s edits", async (edit) => {
    const { result } = await review(); act(() => result.current.setAccepted(true));
    act(() => { if (edit === "amount") result.current.changeSendAmount("11"); else if (edit === "mode") result.current.changeReceiveAmount("8"); else result.current.changeInstruction("comment", "New invoice"); });
    expect(result.current.quote).toBeNull(); expect(result.current.review).toBeNull(); expect(result.current.accepted).toBe(false);
  });
  it("checks expiry again at confirmation even before the UI timer ticks", async () => {
    const { result } = await review(); act(() => result.current.setAccepted(true));
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(deadline) + 1);
    await act(async () => { await result.current.submit(); });
    expect(call.mock.calls.some(([path]) => path.endsWith("/confirm"))).toBe(false);
    expect(result.current.accepted).toBe(false);
  });
  it("blocks a wallet or credential account that differs from the resolver binding", async () => {
    const { result } = renderHook(() => useDynamicPayment(paymentBeneficiary, true, [wallet], { ...paymentResolution(), provider_account_id: 99 }));
    await waitFor(() => expect(api.dynamicOptions).toHaveBeenCalled());
    expect(result.current.available).toBe(false); expect(result.current.locked).toBe(true);
  });
  it("retains one confirmation identity after double clicks and ambiguous transport; recovery is GET only", async () => {
    const { result } = await review(); act(() => result.current.setAccepted(true));
    await act(async () => { await Promise.all([result.current.submit(), result.current.submit()]); });
    expect(call.mock.calls.filter(([path]) => path.endsWith("/confirm"))).toHaveLength(1);
    const reference = result.current.saved.request.client_reference;
    expect(JSON.parse(sessionStorage.getItem("origin-dynamic-payment:12")).request.client_reference).toBe(reference);
    api.dynamicTransfers.mockRejectedValue(new Error("not yet indexed"));
    await act(async () => { await result.current.submit(); });
    expect(call.mock.calls.filter(([path]) => path.endsWith("/confirm"))).toHaveLength(1);
    expect(call.mock.calls.find(([path]) => path.includes("confirmation-outcome"))[1].method).toBeUndefined();
    expect(result.current.saved.request.client_reference).toBe(reference);
  });
  it("never makes quote-only data executable or invents a zero fee", async () => {
    const { result } = await start(); act(() => enter(result.current));
    await act(async () => { await result.current.getQuote(); });
    expect(result.current.rateQuote.fees).toBeNull(); expect(result.current.quote).toBeNull(); expect(result.current.review).toBeNull();
    act(() => result.current.setAccepted(true)); await act(async () => { await result.current.submit(); });
    expect(call.mock.calls.some(([path]) => path.endsWith("/confirm"))).toBe(false);
  });
  it("keeps a reference-only quote outside executable quote/review state", async () => {
    const { result } = await start(); act(() => enter(result.current));
    await act(async () => { await result.current.getQuote(); });
    call.mockResolvedValueOnce({ ...verifiedInput, source_currency: "USD", contract_version: "nium-dynamic-verified-payment-v2",
      status: "QUOTE_REFERENCE_ONLY", financial_authority: "UNVERIFIED", confirmable: false, dispatch: "DENIED",
      fees: null, total_usd_debit: null, financial_valid_until: null, reason_codes: ["dynamic_fee_plan_missing"],
      quote: { id: "reference-fx", source_amount: "10", destination_amount: "8", rate: "0.8", expires_at: deadline } });
    await act(async () => { await result.current.getReview(); });
    expect(result.current.referenceQuote.status).toBe("QUOTE_REFERENCE_ONLY");
    expect(result.current.quote).toBeNull(); expect(result.current.review).toBeNull(); expect(result.current.executableAmountModes).toEqual([]);
  });
});
