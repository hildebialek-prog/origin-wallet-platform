import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDynamicBeneficiaryOptions } from "@/services/niumCustomerFlow";
import AccountBeneficiaries from "./AccountBeneficiaries";

const api = vi.hoisted(() => ({ getProviders: vi.fn(), getBeneficiaries: vi.fn(), getBeneficiaryRequirements: vi.fn(), getBeneficiaryPayoutMethods: vi.fn(),
  createBeneficiary: vi.fn(), updateBeneficiary: vi.fn(), deleteBeneficiary: vi.fn() }));
vi.mock("@/services/moneyMovementService", () => api);
vi.mock("@/services/fxOrderService", () => api);
vi.mock("@/services/niumCustomerFlow", () => ({ getDynamicBeneficiaryOptions: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "12" }, token: "customer-token" }) }));
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (value: string) => void; children: React.ReactElement<{ id?: string }>[] }) =>
    <select id={children[0]?.props.id} value={value} onChange={(event) => onValueChange(event.target.value)}><option value="">Select</option>{children}</select>,
  SelectTrigger: () => null, SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{typeof children === "string" ? children : value}</option>,
}));
const clients: QueryClient[] = [];
beforeEach(() => {
  vi.resetAllMocks(); sessionStorage.clear(); vi.stubGlobal("crypto", webcrypto);
  api.getProviders.mockResolvedValue({ data: [{ id: 10, code: "nium", name: "Nium", status: "active", supports_beneficiaries: true }] });
  api.getBeneficiaries.mockResolvedValue([]); api.createBeneficiary.mockResolvedValue({ id: 44 });
  vi.mocked(getDynamicBeneficiaryOptions).mockImplementation(async (_auth, selected) => ({ provider_id: 10, provider_account_id: 2, source_currency: "USD",
    countries: ["GB", "DE"], currencies: selected.destination_country ? [selected.destination_country === "GB" ? "GBP" : "EUR"] : [],
    payout_methods: selected.destination_currency ? ["LOCAL", "SWIFT"] : [],
    selection: { beneficiary_country: selected.country_code ?? null, destination_country: selected.destination_country ?? null,
      destination_currency: selected.destination_currency ?? null, payout_method: selected.payout_method ?? null, beneficiary_type: selected.beneficiary_type ?? null },
    status: selected.beneficiary_type ? "READY_FOR_REGISTRATION" : "SELECTION_REQUIRED", registration_eligible: !!selected.beneficiary_type,
    expires_at: new Date(Date.now() + 60000).toISOString(), confirmable: false, eligibility_scope: "BENEFICIARY_REQUIREMENTS_ONLY",
    dimensions: { destinationCountry: selected.destination_country, destinationCurrency: selected.destination_currency, payoutMethod: selected.payout_method,
      beneficiaryAccountType: "CORPORATE", customerType: "CORPORATE" }, routing_code_types: ["SWIFT"],
    fields: [{ name: "beneficiaryName", required: true }, { name: "beneficiaryAccountNumber", required: true }, { name: "routingCodeType1", required: true, allowed_values: ["SWIFT"] }, { name: "routingCodeValue1", required: true }] }));
});
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.unstubAllGlobals(); });
const change = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
it("creates through the existing schema wizard and registration endpoint, with only backend destination choices", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }); clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/account/beneficiaries?dynamic=1"]}><AccountBeneficiaries /></MemoryRouter></QueryClientProvider>);
  await screen.findByLabelText("Beneficiary country");
  change(/Vendor's name/, "Test vendor"); change("Beneficiary country", "GB");
  fireEvent.click(screen.getByRole("button", { name: "Continue to add accounts" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  const countries = screen.getByLabelText("Bank country");
  await waitFor(() => expect(within(countries).getAllByRole("option").map((option) => option.getAttribute("value"))).toEqual(["", "GB", "DE"]));
  change("Bank country", "GB");
  await waitFor(() => expect(within(screen.getByLabelText("Currency")).getByRole("option", { name: /GBP/ })).toBeInTheDocument());
  change("Currency", "GBP");
  await waitFor(() => expect(within(screen.getByLabelText("Payout method")).getByRole("option", { name: /Local/i })).toBeInTheDocument());
  change("Payout method", "LOCAL");
  await screen.findByLabelText(/^SWIFT \/ BIC/);
  change(/^Account number/, "123456"); change(/^Confirm account number/, "123456"); change(/^SWIFT \/ BIC/, "TESTGB22");
  await waitFor(() => expect(screen.getByRole("button", { name: "Continue to review" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
  fireEvent.click(screen.getByRole("button", { name: "Create beneficiary" }));
  await waitFor(() => expect(api.createBeneficiary).toHaveBeenCalledTimes(1));
  expect(api.createBeneficiary).toHaveBeenCalledWith(expect.objectContaining({ userId: "12", clientRequestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
    payload: expect.objectContaining({ country_code: "GB", bank_country_code: "GB", currency: "GBP", raw_data: expect.objectContaining({ nium: expect.objectContaining({
      payoutMethod: "LOCAL", routingInfo: [{ type: "SWIFT", value: "TESTGB22" }] }) }) }) }));
  expect(api.getBeneficiaryRequirements).not.toHaveBeenCalled(); expect(api.getBeneficiaryPayoutMethods).not.toHaveBeenCalled();
});
