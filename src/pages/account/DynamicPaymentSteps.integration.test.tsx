import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { DynamicFinancialValues, DynamicResult } from "./DynamicPaymentSteps";
import type { DynamicPayment } from "./useDynamicPayment";
import { verifiedInput, verifiedPayment } from "@/test/niumCustomerFlowFixtures";

describe("BF37.05 payment presentation", () => {
  it("shows verified SWIFT SHA as a payout with uncertain recipient net", () => {
    render(<DynamicFinancialValues candidate={verifiedPayment({ ...verifiedInput, payout_rail: "SWIFT" })} method="SWIFT" />);
    expect(screen.getByText(/final amount credited to the recipient is not guaranteed/i)).toBeVisible();
    expect(screen.queryByText(/Guaranteed net/)).not.toBeInTheDocument();
  });
  it("keeps an unknown transfer fee unavailable", () => {
    render(<DynamicFinancialValues candidate={null} method="LOCAL" />);
    expect(screen.getByText("Transfer fee").parentElement).toHaveTextContent("—");
    expect(screen.getByText("Transfer fee").parentElement).not.toHaveTextContent("USD 0");
  });
  it("links to existing transaction history/details and preserves the actual processing status", () => {
    const payment = { transfer: { id: "22222222-2222-4222-8222-222222222222", status: "processing", source_currency: "USD", total_usd_debit: "10",
      execution_contract_version: 2, actual_debit_usd: null, actual_refund_usd: "0", payout_rail: "LOCAL", destination_amount: { currency: "GBP", amount: "8" } },
      saved: null } as unknown as DynamicPayment;
    render(<MemoryRouter><DynamicResult payment={payment} onNewPayment={vi.fn()} /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: "Processing" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Completed" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View transaction details and history" })).toHaveAttribute("href", "/account/transactions");
  });
});
