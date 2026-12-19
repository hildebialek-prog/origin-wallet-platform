import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AccountTransactions from "./AccountTransactions";
import type { Transaction } from "@/services/moneyMovementService";

const api = vi.hoisted(() => ({ getTransactionActivity: vi.fn(), getTransactionActivityDetail: vi.fn(), syncProviderTransactions: vi.fn() }));
vi.mock("@/services/moneyMovementService", () => api);
vi.mock("@/services/fxOrderService", () => ({ getProviders: async () => ({ data: [] }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "12" }, token: "offline" }) }));
const payment: Transaction = {
  id: "dynamic:22222222-2222-4222-8222-222222222222", user_id: 12, provider_id: 10,
  record_kind: "dynamic", external_transaction_id: "synthetic-payment", transaction_type: "Dynamic payment",
  direction: "debit", currency: "USD", amount: null, status: "processing", provider_reference: "synthetic-order",
  payment: { intent_id: "22222222-2222-4222-8222-222222222222", authorized: { amount: "12.78", currency: "USD" },
    reserved: { amount: "12.78", currency: "USD" }, posted_debit: null, destination: { amount: "100", currency: "HKD" },
    refund: { amount: "0", currency: "USD" }, provider_status: "APPROVED", financial_state: "pending",
    reservation_state: "held", payout_rail: "SWIFT", provider_records: [] },
};
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <MemoryRouter><AccountTransactions /></MemoryRouter></QueryClientProvider>);
beforeEach(() => { vi.clearAllMocks(); api.getTransactionActivity.mockResolvedValue({ data: [payment], total: 1, current_page: 1, last_page: 2, per_page: 15 }); api.getTransactionActivityDetail.mockResolvedValue(payment); });
afterEach(cleanup);

it("shows a confirmed payment immediately as authorized and inspects separate accounting fields", async () => {
  mount(); expect(await screen.findByText("Authorized USD 12.78")).toBeInTheDocument();
  expect(screen.getByText("processing")).toBeInTheDocument(); expect(screen.queryByText(/100.00 USD/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "View transaction synthetic-payment" }));
  expect(await screen.findByText("Not posted")).toBeInTheDocument();
  expect(screen.getByText("Destination payout")).toBeInTheDocument();
  expect(screen.getByText("100.00 HKD")).toBeInTheDocument(); expect(screen.getByText("APPROVED")).toBeInTheDocument();
  expect(api.getTransactionActivityDetail).toHaveBeenCalledWith({ userId: "12", token: "offline", id: payment.id });
  expect(screen.getByText(/Intermediary bank charges/)).toBeInTheDocument();
  const fee = screen.getByText("Transfer fee (actual)").parentElement;
  expect(fee).toHaveTextContent("Unavailable");
  expect(fee).not.toHaveTextContent("USD 0.00");
});

it("uses server search, sorting and pagination across the unified feed", async () => {
  mount(); await screen.findByText("Authorized USD 12.78");
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  await waitFor(() => expect(api.getTransactionActivity).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
  fireEvent.change(screen.getByRole("textbox", { name: "Search transactions" }), { target: { value: "synthetic-order" } });
  await waitFor(() => expect(api.getTransactionActivity).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, search: "synthetic-order" })));
  fireEvent.change(screen.getByRole("combobox", { name: "Sort transactions" }), { target: { value: "oldest" } });
  await waitFor(() => expect(api.getTransactionActivity).toHaveBeenLastCalledWith(expect.objectContaining({ sort: "oldest" })));
});
