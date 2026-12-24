import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestApi } from "@/services/apiClient";
import { paymentBeneficiary, paymentResolution, standardSwiftBeneficiary, verifiedInput } from "@/test/niumCustomerFlowFixtures";
import AccountTransfers from "./AccountTransfers";

const api = vi.hoisted(() => ({ getProviders: vi.fn(), getNiumPurposeCodes: vi.fn(), getBalances: vi.fn(), getBeneficiaries: vi.fn(), getBeneficiary: vi.fn(),
  getTransfer: vi.fn(), getTransfers: vi.fn(), createTransfer: vi.fn(), submitTransfer: vi.fn(), syncTransferStatus: vi.fn(), cancelTransfer: vi.fn(), reviewTransfer: vi.fn(),
  dynamicOptions: vi.fn(), dynamicStatus: vi.fn(), dynamicTransfers: vi.fn() }));
vi.mock("@/services/moneyMovementService", () => api);
vi.mock("@/services/fxOrderService", () => api);
vi.mock("@/services/niumDynamicService", () => api);
vi.mock("@/services/apiClient", async (original) => ({ ...await original<typeof import("@/services/apiClient")>(), requestApi: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "12", kycStatus: "approved" }, token: "customer-token" }) }));
const call = vi.mocked(requestApi), clients: QueryClient[] = [];
beforeEach(() => {
  vi.resetAllMocks(); sessionStorage.clear(); localStorage.clear();
  api.getProviders.mockResolvedValue({ data: [{ id: 10, code: "nium", name: "Nium", status: "active", supports_transfers: true }] });
  api.getBalances.mockResolvedValue([{ id: 3, user_id: 12, provider_id: 10, currency: "USD", available_balance: "1000" }]);
  api.getBeneficiaries.mockResolvedValue([paymentBeneficiary]); api.getTransfers.mockResolvedValue([]);
  api.getNiumPurposeCodes.mockResolvedValue({ data: [{ code: "IR005", label: "Invoice" }] });
  call.mockResolvedValue(paymentResolution());
});
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); });
const mount = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }); clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter><AccountTransfers /></MemoryRouter></QueryClientProvider>);
};
const select = async () => {
  const button = await screen.findByRole("button", { name: /Test recipient/ });
  await waitFor(() => expect(button).toBeEnabled()); fireEvent.click(button);
};
describe("BF37.05 unified Move funds entry", () => {
  it.each(["HK", "BH", "SG", "NZ"])("reuses the Standard form for resolved %s USD SWIFT without a Dynamic quote", async (country) => {
    const payee = standardSwiftBeneficiary(country);
    api.getBeneficiaries.mockResolvedValue([payee]); call.mockResolvedValue(paymentResolution(payee, "STANDARD"));
    mount(); await select(); expect(await screen.findByPlaceholderText("Enter an amount")).toBeVisible();
    expect(api.dynamicOptions).not.toHaveBeenCalled(); expect(api.createTransfer).not.toHaveBeenCalled();
    expect(call.mock.calls[0][0]).toContain("pipeline=AUTO&beneficiary_id=4");
  });
  it("keeps the incident USD balance visible after Standard admission refusal and preserves the empty executable form", async () => {
    const payee = standardSwiftBeneficiary("SG");
    api.getBeneficiaries.mockResolvedValue([payee]);
    api.getBalances.mockResolvedValue([{ id: 3, user_id: 12, provider_id: 10, currency: "USD", available_balance: "19980.00" }]);
    call.mockResolvedValue({ ...paymentResolution(payee, "STANDARD"), provider_account_id: 77,
      readiness: "UNAVAILABLE", next_action: "NONE", reason_codes: ["standard_payment_admission_unavailable"] });
    mount(); await select();
    expect(await screen.findByText(/This USD SWIFT payment could not be admitted/)).toBeVisible();
    expect(within(screen.getByRole("region", { name: "Payment summary" })).getByText(/19,980.00/)).toBeVisible();
    expect(screen.queryByText("No synced balance")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Enter an amount")).not.toBeInTheDocument();
    expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled();
  });
  it("does not display another wallet when the resolver balance does not match", async () => {
    const payee = standardSwiftBeneficiary("SG");
    api.getBeneficiaries.mockResolvedValue([payee]);
    call.mockResolvedValue({ ...paymentResolution(payee, "STANDARD"), balance_id: 99,
      readiness: "UNAVAILABLE", next_action: "NONE", reason_codes: ["standard_payment_admission_unavailable"] });
    mount(); await select();
    expect(await screen.findByText(/Wallet binding mismatch/)).toBeVisible();
    expect(api.createTransfer).not.toHaveBeenCalled();
  });
  it("keeps SGD on Standard and resolves again only after explicit Dynamic selection", async () => {
    const payee = { ...paymentBeneficiary, country_code: "SG", bank_country_code: "SG", currency: "SGD", payout_admission: {
      allowed: false, reason: "contract_verification_pending", preparation_allowed: true, beneficiary_id: 4, provider_id: 10,
      source_currency: "USD", destination_country: "SG", destination_currency: "SGD", payout_method: "LOCAL" } };
    api.getBeneficiaries.mockResolvedValue([payee]); call.mockResolvedValueOnce(paymentResolution(payee, "STANDARD_SGD_LOCAL")).mockResolvedValueOnce(paymentResolution(payee));
    mount(); await select(); expect(await screen.findByPlaceholderText("Enter an amount")).toBeVisible();
    expect(api.dynamicOptions).not.toHaveBeenCalled();
    api.dynamicOptions.mockResolvedValue({ beneficiary: payee, reason_codes: [] });
    fireEvent.click(screen.getByRole("radio", { name: "Dynamic Multi-Currency" }));
    await waitFor(() => expect(call.mock.calls[1][0]).toContain("pipeline=DYNAMIC_VERIFIED"));
    expect(api.createTransfer).not.toHaveBeenCalled();
  });
  it.each(["LOCAL", "SWIFT"])("opens existing Verified UI for resolved Dynamic %s", async (method) => {
    const payee = { ...paymentBeneficiary, payout_method: method };
    api.getBeneficiaries.mockResolvedValue([payee]); call.mockResolvedValue(paymentResolution(payee));
    api.dynamicOptions.mockResolvedValue({ beneficiary: payee, reason_codes: [], verified_preparation: {
      ...verifiedInput, payout_rail: method, source_currency: "USD", contract_version: method === "LOCAL" ? "nium-dynamic-verified-payment-v2" : "nium-dynamic-verified-payment-v3",
      status: "PREPARATION_ONLY", confirmable: false, input_max_scale: 8, supported_amount_modes: ["SOURCE_AMOUNT", "DESTINATION_AMOUNT"] } });
    mount(); await select(); expect(await screen.findByRole("button", { name: "Change recipient" })).toBeVisible();
    await waitFor(() => expect(api.dynamicOptions).toHaveBeenCalledWith({ userId: "12", token: "customer-token" }, 4));
    expect(api.createTransfer).not.toHaveBeenCalled();
  });
  it.each(["JPY", "EUR", "AUD"])("opens Payment details for USD → %s SWIFT without treating read-only flags as rejection", async (currency) => {
    const payee = { ...paymentBeneficiary, id: 25, country_code: "HK", bank_country_code: "HK", currency, payout_method: "SWIFT" };
    const response = paymentResolution(payee);
    api.getBeneficiaries.mockResolvedValue([payee]); call.mockResolvedValue(response);
    api.dynamicOptions.mockResolvedValue({ beneficiary: payee, reason_codes: [], verified_preparation: {
      ...verifiedInput, beneficiary_id: 25, destination_country: "HK", destination_currency: currency, payout_rail: "SWIFT",
      source_currency: "USD", contract_version: "nium-dynamic-verified-payment-v3", status: "PREPARATION_ONLY",
      confirmable: false, input_max_scale: 8, supported_amount_modes: ["SOURCE_AMOUNT", "DESTINATION_AMOUNT"] } });
    // Another customer's persisted recovery must not bind this customer's selection.
    sessionStorage.setItem("origin-dynamic-payment:13", JSON.stringify({ request: { client_reference: "DYN-other-owner" } }));
    mount(); await select();
    await waitFor(() => expect(screen.getByLabelText("You send")).toBeEnabled());
    expect(screen.getByLabelText("Payout amount in " + currency)).toBeVisible();
    expect(response.payment_authorized).toBe(false); expect(response.execution_ready).toBe(false);
    expect(call.mock.calls[0][0]).toContain("pipeline=AUTO&beneficiary_id=25");
    expect(call.mock.calls.every(([, options]) => options.method !== "POST")).toBe(true);
    expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled();
  });
  it("keeps a genuine unresolved-wallet refusal on Choose payee without a fallback or submission", async () => {
    const payee = { ...paymentBeneficiary, id: 25, country_code: "HK", bank_country_code: "HK", currency: "JPY", payout_method: "SWIFT" };
    api.getBeneficiaries.mockResolvedValue([payee]);
    call.mockResolvedValue({ ...paymentResolution(payee), readiness: "UNAVAILABLE", next_action: "NONE", reason_codes: ["dynamic_wallet_has_unresolved_payout"] });
    mount(); await select();
    expect(await screen.findByText("A previous payment still needs review. Check its original reference before sending another payment.")).toBeVisible();
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent("Choose payee");
    expect(api.dynamicOptions).not.toHaveBeenCalled(); expect(api.createTransfer).not.toHaveBeenCalled(); expect(api.submitTransfer).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("refuses an unsupported resolver result and never falls back after failure", async () => {
    call.mockResolvedValue({ ...paymentResolution(), readiness: "UNAVAILABLE", next_action: "NONE", reason_codes: ["dynamic_payment_admission_unavailable"] });
    mount(); await select(); expect(await screen.findByText(/This payment is currently unavailable/)).toBeVisible();
    expect(screen.queryByPlaceholderText("Enter an amount")).not.toBeInTheDocument();
    expect(api.dynamicOptions).not.toHaveBeenCalled(); expect(api.createTransfer).not.toHaveBeenCalled(); expect(call).toHaveBeenCalledTimes(1);
  });
  it("shows a safe provider failure and preserves the registration and Standard management entries", async () => {
    call.mockRejectedValue(new Error("private provider evidence")); mount(); await select();
    expect(await screen.findByText(/Payment availability could not be verified/)).toBeVisible();
    expect(screen.queryByText("private provider evidence")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add beneficiary" })).toHaveAttribute("href", "/account/beneficiaries?create=1");
    expect(screen.getByRole("link", { name: "Manage beneficiaries" })).toHaveAttribute("href", "/account/beneficiaries");
    expect(api.createTransfer).not.toHaveBeenCalled();
  });
});
