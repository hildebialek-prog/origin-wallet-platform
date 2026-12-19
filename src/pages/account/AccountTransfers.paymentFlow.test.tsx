import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  it.each(["HK", "BH"])("reuses the Standard form for resolved %s USD SWIFT without a Dynamic quote", async (country) => {
    const payee = standardSwiftBeneficiary(country);
    api.getBeneficiaries.mockResolvedValue([payee]); call.mockResolvedValue(paymentResolution(payee, "STANDARD"));
    mount(); await select(); expect(await screen.findByPlaceholderText("Enter an amount")).toBeVisible();
    expect(api.dynamicOptions).not.toHaveBeenCalled(); expect(api.createTransfer).not.toHaveBeenCalled();
    expect(call.mock.calls[0][0]).toContain("pipeline=AUTO&beneficiary_id=4");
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
    expect(screen.getByRole("link", { name: "Add Dynamic beneficiary" })).toHaveAttribute("href", "/account/beneficiaries?dynamic=1");
    expect(screen.getByRole("link", { name: "Manage beneficiaries" })).toHaveAttribute("href", "/account/beneficiaries");
    expect(api.createTransfer).not.toHaveBeenCalled();
  });
});
