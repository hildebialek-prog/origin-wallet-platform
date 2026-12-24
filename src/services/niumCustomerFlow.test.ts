import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestApi } from "./apiClient";
import { getDynamicBeneficiaryOptions, paymentFlowMessage, resolvedPaymentAction, resolveNiumPaymentFlow } from "./niumCustomerFlow";
import { paymentBeneficiary, paymentResolution, standardSwiftBeneficiary } from "@/test/niumCustomerFlowFixtures";

vi.mock("./apiClient", () => ({ requestApi: vi.fn() }));
const call = vi.mocked(requestApi), auth = { userId: "12", token: "customer-token" };
beforeEach(() => call.mockReset());
describe("BF37.05 customer contracts", () => {
  it("discovers only customer-scoped destination values and uses the exact selected query", async () => {
    const selection = { destination_country: "GB", destination_currency: "GBP", payout_method: "LOCAL", beneficiary_type: "individual", country_code: "GB" };
    call.mockResolvedValue({ source_currency: "USD", provider_id: 10, provider_account_id: 2, countries: ["GB"], currencies: ["GBP"], payout_methods: ["LOCAL"],
      confirmable: false, eligibility_scope: "BENEFICIARY_REQUIREMENTS_ONLY", expires_at: new Date(Date.now() + 10000).toISOString(),
      selection: { beneficiary_country: "GB", destination_country: "GB", destination_currency: "GBP", payout_method: "LOCAL", beneficiary_type: "individual" } });
    expect((await getDynamicBeneficiaryOptions(auth, selection)).countries).toEqual(["GB"]);
    expect(call).toHaveBeenCalledWith("/user/users/12/beneficiaries/dynamic-options?destination_country=GB&destination_currency=GBP&payout_method=LOCAL&beneficiary_type=individual&country_code=GB",
      { token: auth.token, signal: undefined });
  });
  it("requests AUTO with USD and forwards saved identity without a POST", async () => {
    call.mockResolvedValue(paymentResolution());
    await resolveNiumPaymentFlow(auth, { beneficiary_id: 4, client_reference: "DYN-exact:case" });
    expect(call).toHaveBeenCalledWith("/user/users/12/nium/payment-flow?source_currency=USD&pipeline=AUTO&beneficiary_id=4&client_reference=DYN-exact%3Acase", { token: auth.token, signal: undefined });
  });
  it.each(["HK", "BH", "SG", "NZ"])("routes Standard %s USD SWIFT despite read-only authorization flags", (country) => {
    const value = paymentResolution(standardSwiftBeneficiary(country), "STANDARD");
    expect(resolvedPaymentAction(value, "12")).toBe("standard");
    expect(value.confirmable).toBe(false);
  });
  it("requires exact wallet and supported wire method for new Standard navigation", () => {
    const value = paymentResolution(standardSwiftBeneficiary("SG"), "STANDARD");
    expect(resolvedPaymentAction({ ...value, balance_id: undefined }, "12")).toBe("unavailable");
    expect(resolvedPaymentAction({ ...value, provider_account_id: undefined }, "12")).toBe("unavailable");
    expect(resolvedPaymentAction({ ...value, payout_method: "LOCAL" }, "12")).toBe("unavailable");
    expect(paymentFlowMessage({ ...value, reason_codes: ["standard_payment_admission_unavailable"] })).toContain("ask support");
  });
  it("keeps SGD on Standard by default and permits only explicit supported Dynamic", async () => {
    const payee = { ...paymentBeneficiary, country_code: "SG", bank_country_code: "SG", currency: "SGD" };
    call.mockResolvedValue(paymentResolution(payee, "STANDARD_SGD_LOCAL"));
    expect(resolvedPaymentAction(await resolveNiumPaymentFlow(auth, { beneficiary_id: 4 }), "12")).toBe("sgd");
    call.mockResolvedValue(paymentResolution(payee));
    expect(resolvedPaymentAction(await resolveNiumPaymentFlow(auth, { beneficiary_id: 4, pipeline: "DYNAMIC_VERIFIED" }), "12")).toBe("dynamic");
    expect(call.mock.calls[1][0]).toContain("pipeline=DYNAMIC_VERIFIED");
  });
  it.each(["LOCAL", "SWIFT"])("routes only the exact Verified %s protocol", (method) => {
    const value = paymentResolution({ ...paymentBeneficiary, payout_method: method });
    expect(resolvedPaymentAction(value, "12")).toBe("dynamic");
    expect(resolvedPaymentAction({ ...value, contract_version_required: "unknown" }, "12")).toBe("unavailable");
  });
  it("blocks unsupported/admission failures without a Standard fallback", () => {
    expect(resolvedPaymentAction({ ...paymentResolution(), readiness: "UNAVAILABLE", next_action: "NONE", reason_codes: ["dynamic_payment_admission_unavailable"] }, "12")).toBe("unavailable");
  });
  it.each(["JPY", "EUR", "AUD"])("routes USD → %s SWIFT as Verified v3 while authorization remains unevaluated", async (currency) => {
    const payee = { ...paymentBeneficiary, id: 25, country_code: "HK", bank_country_code: "HK", currency, payout_method: "SWIFT" };
    call.mockResolvedValue(paymentResolution(payee));
    const resolution = await resolveNiumPaymentFlow(auth, { beneficiary_id: 25 });
    expect(resolution.contract_version_required).toBe("nium-dynamic-verified-payment-v3");
    expect(resolution.payment_authorized).toBe(false); expect(resolution.financial_authority).toBe("NOT_EVALUATED");
    expect(resolvedPaymentAction(resolution, "12")).toBe("dynamic");
    expect(call).toHaveBeenCalledWith(expect.stringContaining("pipeline=AUTO&beneficiary_id=25"), { token: auth.token, signal: undefined });
  });
  it("renders the unresolved warning only from the resolver reason, and never bypasses its refusal", () => {
    const value = { ...paymentResolution(), readiness: "UNAVAILABLE", next_action: "NONE", reason_codes: ["dynamic_wallet_has_unresolved_payout"] };
    expect(paymentFlowMessage(value)).toBe("A previous payment still needs review. Check its original reference before sending another payment.");
    expect(resolvedPaymentAction(value, "12")).toBe("unavailable");
    expect(resolvedPaymentAction(paymentResolution(), "12")).toBe("dynamic");
  });
  it("does not send credentials to changed endpoint URLs or a different owner", () => {
    const value = paymentResolution(); value.endpoints.confirm.url = "https://other.invalid/confirm";
    expect(resolvedPaymentAction(value, "12")).toBe("unavailable");
    expect(resolvedPaymentAction(paymentResolution(), "13")).toBe("unavailable");
  });
  it("recognizes existing transfer and confirmation recovery instead of creating", () => {
    const base = "/api/user/users/12";
    expect(resolvedPaymentAction({ ...paymentResolution(), readiness: "EXISTING_TRANSFER", next_action: "VIEW_TRANSFER", transfer_id: 17,
      endpoints: { details: { method: "GET", url: base + "/transfers/17" } } }, "12")).toBe("transfer");
    const value = paymentResolution(); value.readiness = "CONFIRMATION_OUTCOME_REQUIRED"; value.next_action = "GET_CONFIRMATION_OUTCOME";
    value.endpoints.confirmation_outcome.query = { client_reference: "DYN-original" };
    expect(resolvedPaymentAction(value, "12")).toBe("outcome");
  });
  it("rejects a resolver response bound to a different beneficiary", async () => {
    call.mockResolvedValue(paymentResolution({ ...paymentBeneficiary, id: 99 }));
    await expect(resolveNiumPaymentFlow(auth, { beneficiary_id: 4 })).rejects.toThrow();
  });
});
