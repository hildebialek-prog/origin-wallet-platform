import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDynamicBeneficiaryOptions, type DynamicBeneficiaryOptions } from "@/services/niumCustomerFlow";
import { buildPayload, emptyForm } from "./AccountBeneficiaries";
import { resetDynamicBeneficiary, useDynamicBeneficiaryDiscovery } from "./useDynamicBeneficiaryDiscovery";

vi.mock("@/services/niumCustomerFlow", () => ({ getDynamicBeneficiaryOptions: vi.fn() }));
const getOptions = vi.mocked(getDynamicBeneficiaryOptions);
const auth = { userId: "12", token: "customer-token" };
const form = { ...emptyForm, providerId: "10", countryCode: "GB", bankCountryCode: "GB", currency: "GBP", payoutMethod: "LOCAL", beneficiaryType: "individual" };
const options = (): DynamicBeneficiaryOptions => ({ provider_id: 10, provider_account_id: 2, source_currency: "USD", countries: ["GB"], currencies: ["GBP"], payout_methods: ["LOCAL"],
  selection: { beneficiary_country: "GB", destination_country: "GB", destination_currency: "GBP", payout_method: "LOCAL", beneficiary_type: "individual" },
  status: "READY_FOR_REGISTRATION", expires_at: new Date(Date.now() + 60000).toISOString(), registration_eligible: true, confirmable: false,
  eligibility_scope: "BENEFICIARY_REQUIREMENTS_ONLY", dimensions: { destinationCountry: "GB", destinationCurrency: "GBP", payoutMethod: "LOCAL", beneficiaryAccountType: "INDIVIDUAL", customerType: "INDIVIDUAL" },
  routing_code_types: ["SWIFT"], fields: [{ name: "beneficiaryAccountNumber", required: true }, { name: "routingCodeType1", required: true, allowed_values: ["SWIFT"] }, { name: "routingCodeValue1", required: true }] });
const clients: QueryClient[] = [];
const wrapper = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }); clients.push(client);
  return ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};
beforeEach(() => getOptions.mockReset());
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); });
describe("BF37.05 beneficiary discovery", () => {
  it("begins without a fabricated destination and discovers each dependent list", async () => {
    getOptions.mockResolvedValue({ ...options(), registration_eligible: false, countries: ["GB"], currencies: [], payout_methods: [], fields: [] });
    const blank = { ...form, bankCountryCode: "", currency: "", payoutMethod: "" };
    const { result, rerender } = renderHook(({ selected }) => useDynamicBeneficiaryDiscovery(auth, selected, true), { wrapper: wrapper(), initialProps: { selected: blank } });
    await waitFor(() => expect(result.current.data?.countries).toEqual(["GB"]));
    expect(getOptions).toHaveBeenLastCalledWith(auth, {}, expect.any(AbortSignal));
    expect(result.current.requirements).toBeUndefined();
    rerender({ selected: { ...blank, bankCountryCode: "GB" } });
    await waitFor(() => expect(getOptions).toHaveBeenLastCalledWith(auth, { destination_country: "GB" }, expect.any(AbortSignal)));
  });
  it.each([
    ["bankCountryCode", "DE", "", ""], ["currency", "EUR", "EUR", ""], ["payoutMethod", "SWIFT", "GBP", "SWIFT"],
    ["beneficiaryType", "business", "GBP", "LOCAL"], ["countryCode", "DE", "GBP", "LOCAL"],
  ])("invalidates requirements and incompatible account values after changing %s", (field, value, currency, method) => {
    const entered = { ...form, accountNumber: "old", confirmAccountNumber: "old", iban: "old", routingValue: "old", schemaValues: { extra: "old" } };
    const reset = resetDynamicBeneficiary(entered, { ...entered, [field]: value });
    expect(reset).toMatchObject({ currency, payoutMethod: method, accountNumber: "", confirmAccountNumber: "", iban: "", routingValue: "", schemaValues: {} });
  });
  it("ignores an obsolete response even when transport completes after selection changed", async () => {
    let complete: (value: DynamicBeneficiaryOptions) => void;
    getOptions.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; })).mockResolvedValueOnce({ ...options(), currencies: ["EUR"], registration_eligible: false });
    const { result, rerender } = renderHook(({ selected }) => useDynamicBeneficiaryDiscovery(auth, selected, true), { wrapper: wrapper(), initialProps: { selected: form } });
    await waitFor(() => expect(getOptions).toHaveBeenCalledTimes(1));
    rerender({ selected: { ...form, currency: "EUR", payoutMethod: "" } });
    await waitFor(() => expect(result.current.data?.currencies).toEqual(["EUR"]));
    await act(async () => { complete(options()); });
    expect(result.current.data?.currencies).toEqual(["EUR"]); expect(result.current.requirements).toBeUndefined();
  });
  it("uses exact schema and retains LOCAL when the routing type is SWIFT", async () => {
    getOptions.mockResolvedValue(options());
    const { result } = renderHook(() => useDynamicBeneficiaryDiscovery(auth, form, true), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.requirements).toBeDefined());
    const payload = buildPayload({ ...form, routingType: "SWIFT", routingValue: "TESTGB22", accountNumber: "123" }, false, result.current.requirements);
    expect(payload).toMatchObject({ country_code: "GB", bank_country_code: "GB", currency: "GBP", raw_data: { nium: { payoutMethod: "LOCAL", routingInfo: [{ type: "SWIFT", value: "TESTGB22" }] } } });
    expect(result.current.requirements.confirmable).toBe(false);
  });
  it.each(["expired", "wrong dimensions", "not eligible"])("blocks registration for %s evidence", async (kind) => {
    const value = options();
    if (kind === "expired") value.expires_at = new Date(Date.now() - 1000).toISOString();
    if (kind === "wrong dimensions") value.dimensions.destinationCurrency = "EUR";
    if (kind === "not eligible") value.registration_eligible = false;
    getOptions.mockResolvedValue(value);
    const { result } = renderHook(() => useDynamicBeneficiaryDiscovery(auth, form, true), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true)); expect(result.current.requirements).toBeUndefined();
  });
  it("clears readiness for a different customer and for provider failure", async () => {
    getOptions.mockResolvedValueOnce(options()).mockRejectedValueOnce(new Error("private provider detail"));
    const { result, rerender } = renderHook(({ owner }) => useDynamicBeneficiaryDiscovery(owner, form, true), { wrapper: wrapper(), initialProps: { owner: auth } });
    await waitFor(() => expect(result.current.requirements).toBeDefined());
    rerender({ owner: { ...auth, userId: "13" } });
    expect(result.current.requirements).toBeUndefined();
    await waitFor(() => expect(result.current.query.isError).toBe(true)); expect(result.current.data).toBeUndefined();
  });
});
