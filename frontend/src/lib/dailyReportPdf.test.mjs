import assert from "node:assert/strict";
import test from "node:test";
import { createDailyReportPdf } from "./dailyReportPdf.js";

test("daily report PDF includes the cash deposited into bank section", async () => {
  const { pdf } = await createDailyReportPdf({
    company_name: "SUPER IQ-FOAM",
    date: "2026-12-14",
    day: "Monday",
    invoices: [],
    payments: [],
    expenses: [],
    diesel_usage: [],
    bank_deposits: [{
      bank_name: "First National Bank",
      reference: "DEP-123",
      notes: "Cash deposit",
      amount: 1250,
    }],
    totals: { bank_deposits: 1250 },
  });
  const content = pdf.internal.pages.flat().join("\n");

  assert.ok(content.includes("CASH DEPOSITED INTO BANK \\(INTERNAL TRANSFERS\\)"));
  assert.ok(content.includes("First National Bank"));
  assert.ok(content.includes("DEP-123"));
  assert.ok(content.includes("Total Deposited"));
  assert.equal(pdf.getNumberOfPages(), 2);
});
