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
    countries: ["GB", "DE", "HK", "BH"], currencies: selected.destination_country ? [({ GB: "GBP", DE: "EUR", HK: "USD", BH: "USD" })[selected.destination_country]] : [],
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
const mount = (path = "/account/beneficiaries") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }); clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><AccountBeneficiaries /></MemoryRouter></QueryClientProvider>);
};
it.each([
  ["GB", "GB", "GBP", "LOCAL", "TESTGB22"],
  ["HK", "HK", "USD", "SWIFT", "HSBCHKHHHKH"],
  ["HK", "BH", "USD", "SWIFT", "TESTBHBM"],
])("registers %s residence → %s/%s/%s through the unified entry and existing endpoint", async (residence, destination, currency, method, bic) => {
  mount();
  const add = screen.getByRole("button", { name: "Add beneficiary" });
  await waitFor(() => expect(add).toBeEnabled()); fireEvent.click(add);
  await screen.findByLabelText("Beneficiary country");
  change(/Vendor's name/, "Test vendor"); change("Beneficiary country", residence);
  fireEvent.click(screen.getByRole("button", { name: "Continue to add accounts" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  const countries = screen.getByLabelText("Bank country");
  await waitFor(() => expect(within(countries).getAllByRole("option").map((option) => option.getAttribute("value"))).toEqual(["", "GB", "DE", "HK", "BH"]));
  change("Bank country", destination);
  await waitFor(() => expect(within(screen.getByLabelText("Currency")).getByRole("option", { name: currency })).toBeInTheDocument());
  change("Currency", currency);
  await waitFor(() => expect(within(screen.getByLabelText("Payout method")).getByRole("option", { name: /Local/i })).toBeInTheDocument());
  change("Payout method", method);
  await screen.findByLabelText(/^SWIFT \/ BIC/);
  change(/^Account number/, "123456"); change(/^Confirm account number/, "123456"); change(/^SWIFT \/ BIC/, bic);
  await waitFor(() => expect(screen.getByRole("button", { name: "Continue to review" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
  const create = screen.getByRole("button", { name: "Create beneficiary" });
  fireEvent.click(create); fireEvent.click(create);
  await waitFor(() => expect(api.createBeneficiary).toHaveBeenCalledTimes(1));
  expect(api.createBeneficiary).toHaveBeenCalledWith(expect.objectContaining({ userId: "12", clientRequestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
    payload: expect.objectContaining({ country_code: residence, bank_country_code: destination, currency, raw_data: expect.objectContaining({ nium: expect.objectContaining({
      payoutMethod: method, routingInfo: [{ type: "SWIFT", value: bic }] }) }) }) }));
  expect(api.getBeneficiaryRequirements).not.toHaveBeenCalled(); expect(api.getBeneficiaryPayoutMethods).not.toHaveBeenCalled();
});

it.each([false, true])("shows exactly one Add beneficiary entry with existing list = %s", async (populated) => {
  if (populated) api.getBeneficiaries.mockResolvedValue([{ id: 4, provider_id: 10, full_name: "Existing vendor", country_code: "HK", currency: "USD", status: "active" }]);
  mount();
  await waitFor(() => expect(screen.queryByText("Loading beneficiaries...")).not.toBeInTheDocument());
  expect(screen.getAllByRole("button", { name: "Add beneficiary" })).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Add Dynamic beneficiary" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Make a payment" })).not.toBeInTheDocument();
  if (populated) {
    expect(screen.getByText("Existing vendor")).toBeVisible();
    expect(document.querySelector("svg.lucide-pencil")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Delete Existing vendor" })).toBeVisible();
  }
});
it.each(["create=1", "dynamic=1"])("opens the same registration wizard from the %s link", async (query) => {
  mount(`/account/beneficiaries?${query}`);
  expect(await screen.findByRole("dialog")).toHaveAccessibleName("Add vendor");
  expect(await screen.findByLabelText("Beneficiary country")).toHaveValue("");
  await waitFor(() => expect(getDynamicBeneficiaryOptions).toHaveBeenCalledWith(
    { userId: "12", token: "customer-token" }, {}, expect.any(AbortSignal)));
  expect(api.createBeneficiary).not.toHaveBeenCalled();
});
