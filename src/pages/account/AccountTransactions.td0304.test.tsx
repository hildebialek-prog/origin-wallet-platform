import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AccountTransactions from "./AccountTransactions";
import type { Transaction } from "@/services/moneyMovementService";
import { paymentDetailsFixture } from "@/test/paymentDetailsFixture";

const api = vi.hoisted(() => ({ getTransactionActivity: vi.fn(), getTransactionActivityDetail: vi.fn(), syncProviderTransactions: vi.fn() }));
const session = vi.hoisted(() => ({ user: { id: "12" }, token: "offline-customer" }));
vi.mock("@/services/moneyMovementService", () => api);
vi.mock("@/services/fxOrderService", () => ({ getProviders: async () => ({ data: [] }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => session }));
const clients: QueryClient[] = [];
function fixture(): Transaction {
  const d = paymentDetailsFixture();
  return { id: d.transaction_id!, user_id: 12, provider_id: 10, record_kind: "dynamic", transaction_type: "Dynamic payment",
    external_transaction_id: "display-payment", direction: "debit", currency: "USD", amount: "100.30", status: "completed",
    created_at: d.timestamps.created_at, booked_at: d.timestamps.booked_at, payment_details: d,
    payment: { intent_id: "11111111-1111-4111-8111-111111111111", authorized: d.amounts.authorized_debit!, reserved: { amount: "0", currency: "USD" },
      posted_debit: d.amounts.posted_debit, destination: d.amounts.destination!, refund: { amount: "0", currency: "USD" },
      provider_status: "PAID", financial_state: "settled", reservation_state: "consumed", payout_rail: "LOCAL", provider_records: [] } };
}
const mount = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }); clients.push(client);
  return render(<QueryClientProvider client={client}><MemoryRouter><AccountTransactions /></MemoryRouter></QueryClientProvider>);
};
beforeEach(() => {
  vi.clearAllMocks(); session.user.id = "12"; session.token = "offline-customer";
  const item = fixture();
  api.getTransactionActivity.mockResolvedValue({ data: [{ ...item, payment_details: undefined }], current_page: 1, last_page: 1, per_page: 15, total: 1 });
  api.getTransactionActivityDetail.mockResolvedValue(item);
});
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); });
async function openDetail() {
  const trigger = await screen.findByRole("button", { name: "View transaction display-payment" });
  fireEvent.click(trigger);
  return { dialog: within(await screen.findByRole("dialog", { name: "Transaction details" })), trigger };
}

it("uses the detail projection while preserving wallet activity and the owner-scoped request", async () => {
  mount(); const { dialog } = await openDetail();
  expect(await dialog.findByText("Historical payment comment")).toBeVisible();
  expect(dialog.getByRole("region", { name: "From" })).toBeVisible();
  expect(dialog.getByRole("region", { name: "To" })).toBeVisible();
  expect(dialog.getByRole("region", { name: "Wallet activity" })).toHaveTextContent("Refund credited");
  expect(api.getTransactionActivityDetail).toHaveBeenCalledWith({ userId: "12", token: "offline-customer", id: fixture().id });
  expect(api.syncProviderTransactions).not.toHaveBeenCalled();
});

it("marks summary-only loading explicitly instead of presenting a list row as complete history", async () => {
  let resolve!: (value: Transaction) => void;
  api.getTransactionActivityDetail.mockImplementation(() => new Promise<Transaction>((done) => { resolve = done; }));
  mount(); const { dialog } = await openDetail();
  expect(dialog.getByRole("status")).toHaveTextContent("Loading historical transaction details");
  expect(dialog.getByText(/Showing the selected activity summary/)).toBeVisible();
  expect(dialog.queryByText("Historical payment comment")).not.toBeInTheDocument();
  resolve(fixture());
  expect(await dialog.findByText("Historical payment comment")).toBeVisible();
});

it("keeps a failed detail read honest and retains limited older-response compatibility", async () => {
  api.getTransactionActivityDetail.mockRejectedValue(new Error("offline failure"));
  mount(); const { dialog } = await openDetail();
  expect(await dialog.findByRole("alert")).toHaveTextContent("Unable to refresh transaction details");
  expect(dialog.getByText(/Historical detail projection is unavailable/)).toBeVisible();
  expect(dialog.queryByText("Historical payment comment")).not.toBeInTheDocument();
});

it("supports Escape close, focus return and an internally scrollable responsive dialog", async () => {
  mount(); const { trigger, dialog } = await openDetail();
  await dialog.findByText("Historical payment comment");
  expect(screen.getByRole("dialog")).toHaveClass("overflow-y-auto", "max-h-[90dvh]", "w-[calc(100vw-2rem)]");
  fireEvent.keyDown(document, { key: "Escape", code: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(trigger).toHaveFocus();
});

it.each(["Wallet_Funding_Credit", "Remittance_Refund_Credit"])("preserves %s, virtual account context and signed historical balances", async (type) => {
  const item: Transaction = { id: 99, user_id: 12, provider_id: 10, record_kind: "provider", external_transaction_id: "display-payment",
    transaction_type: type, direction: "credit", currency: "USD", amount: "25.50", status: "completed", fee_amount: null,
    booked_at: null, created_at: "2026-12-03T00:00:00Z", wallet_context: { provider_account_id: 3,
      virtual_account_reference: "VA-retained-reference", virtual_account_currency: "USD", account_type: "virtual",
      balance_after_transaction: { available_balance: "-1.25", reserved_balance: "0", ledger_balance: "25.50", currency: "USD" } } };
  api.getTransactionActivity.mockResolvedValue({ data: [item], total: 1, current_page: 1, last_page: 1, per_page: 15 });
  api.getTransactionActivityDetail.mockResolvedValue({ ...item, raw_data: { token: "DO-NOT-EXPOSE" } });
  mount(); const { dialog } = await openDetail();
  expect(await dialog.findByText("VA-retained-reference")).toBeVisible();
  expect(dialog.getByText("-1.25 USD")).toBeVisible();
  expect(dialog.queryByRole("region", { name: "From" })).not.toBeInTheDocument();
  expect(dialog.getByText("Booked date").closest("div")).toHaveTextContent("Unavailable");
  expect(dialog.queryByText("DO-NOT-EXPOSE")).not.toBeInTheDocument();
});
