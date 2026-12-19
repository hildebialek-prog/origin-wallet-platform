import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { resolveNiumPaymentFlow, type PaymentFlowResolution } from "@/services/niumCustomerFlow";
import { paymentBeneficiary, paymentResolution } from "@/test/niumCustomerFlowFixtures";
import { useNiumPaymentFlow } from "./useNiumPaymentFlow";
vi.mock("@/services/niumCustomerFlow", () => ({ resolveNiumPaymentFlow: vi.fn() }));
const resolveFlow = vi.mocked(resolveNiumPaymentFlow);
describe("BF37.05 resolver response lifetime", () => {
  it("ignores a late beneficiary response and aborts the old lookup", async () => {
    let complete: (value: PaymentFlowResolution) => void;
    resolveFlow.mockReset().mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; })).mockResolvedValueOnce({ ...paymentResolution(), beneficiary_id: 5 });
    const { result } = renderHook(() => useNiumPaymentFlow("12", "token"));
    let old: Promise<PaymentFlowResolution>;
    act(() => { old = result.current.resolve(4); });
    await act(async () => { await result.current.resolve(5); });
    expect(resolveFlow.mock.calls[0][2].aborted).toBe(true);
    await act(async () => { complete(paymentResolution()); expect(await old).toBeNull(); });
    expect(result.current.result.beneficiary_id).toBe(5);
  });
  it("drops results on sign-in changes", async () => {
    let complete: (value: PaymentFlowResolution) => void;
    resolveFlow.mockReset().mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const { result, rerender } = renderHook(({ owner }) => useNiumPaymentFlow(owner, "token"), { initialProps: { owner: "12" } });
    let pending: Promise<PaymentFlowResolution>;
    act(() => { pending = result.current.resolve(4); }); rerender({ owner: "13" });
    await act(async () => { complete(paymentResolution()); expect(await pending).toBeNull(); });
    expect(result.current.result).toBeNull();
  });
  it("returns safe customer copy and no fallback when the provider lookup fails", async () => {
    resolveFlow.mockReset().mockRejectedValue(new Error("private evidence"));
    const { result } = renderHook(() => useNiumPaymentFlow("12", "token"));
    await act(async () => { await expect(result.current.resolve(4)).rejects.toThrow("Payment availability could not be verified."); });
    expect(result.current.result).toBeNull(); expect(result.current.loading).toBe(false); expect(resolveFlow).toHaveBeenCalledTimes(1);
  });
  it("keeps clear stable and preserves an active lookup across unrelated renders", async () => {
    let complete: (value: PaymentFlowResolution) => void;
    resolveFlow.mockReset().mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const { result, rerender } = renderHook(() => useNiumPaymentFlow("12", "token"));
    const clear = result.current.clear;
    let pending: Promise<PaymentFlowResolution>;
    act(() => { pending = result.current.resolve(4); });
    rerender();
    expect(result.current.clear).toBe(clear);
    expect(result.current.loading).toBe(true);
    expect(resolveFlow.mock.calls[0][2].aborted).toBe(false);
    expect(resolveFlow).toHaveBeenCalledTimes(1);
    const response = paymentResolution();
    await act(async () => { complete(response); expect(await pending).toBe(response); });
    expect(result.current.result).toBe(response);
  });
  it.each(["STANDARD", "DYNAMIC_VERIFIED"] as const)("discards a cleared response after an explicit %s pipeline selection", async (pipeline) => {
    let complete: (value: PaymentFlowResolution) => void;
    const payee = { ...paymentBeneficiary, country_code: "SG", bank_country_code: "SG", currency: "SGD" };
    const response = paymentResolution(payee, pipeline === "STANDARD" ? "STANDARD_SGD_LOCAL" : "DYNAMIC_VERIFIED");
    const stale = paymentResolution(payee, pipeline === "STANDARD" ? "DYNAMIC_VERIFIED" : "STANDARD_SGD_LOCAL");
    resolveFlow.mockReset().mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; })).mockResolvedValueOnce(response);
    const { result } = renderHook(() => useNiumPaymentFlow("12", "token"));
    let old: Promise<PaymentFlowResolution>;
    act(() => { old = result.current.resolve(4); });
    act(() => result.current.clear());
    expect(resolveFlow.mock.calls[0][2].aborted).toBe(true);
    expect(result.current.result).toBeNull(); expect(result.current.loading).toBe(false);
    await act(async () => { await result.current.resolve(4, pipeline); });
    await act(async () => { complete(stale); expect(await old).toBeNull(); });
    expect(result.current.result).toBe(response);
    expect(resolveFlow.mock.calls[1][1]).toEqual({ beneficiary_id: 4, pipeline });
    expect(resolveFlow).toHaveBeenCalledTimes(2);
  });
});
