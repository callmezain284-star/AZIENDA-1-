import test from "node:test";
import assert from "node:assert/strict";

import { hasFinancialActivity, salesProfitChartData } from "./salesProfitChart.mjs";

test("year chart aggregates active months and omits months without financial activity", () => {
  const daily = [
    { date: "2026-01-01", payments_received: 0, expenses: 0, sales_revenue: 0, grv: 0 },
    { date: "2026-01-15", payments_received: 250, expenses: 50, sales_revenue: 400, grv: 100 },
    { date: "2026-02-01", payments_received: 0, expenses: 0, sales_revenue: 0, grv: 0 },
    { date: "2026-03-05", payments_received: 100, expenses: 20, sales_revenue: 0, grv: 0 },
  ];

  assert.deepEqual(salesProfitChartData(daily, "year"), [
    { date: "Jan", payments: 250, expenses: 50, invoiced: 400, grv: 100 },
    { date: "Mar", payments: 100, expenses: 20, invoiced: 0, grv: 0 },
  ]);
});

test("year chart shows a sole active month without zero-only months", () => {
  const daily = [
    { date: "2026-01-01", payments_received: 0, expenses: 0, sales_revenue: 0, grv: 0 },
    { date: "2026-02-12", payments_received: 0, expenses: 0, sales_revenue: 725, grv: 0 },
    { date: "2026-03-01", payments_received: 0, expenses: 0, sales_revenue: 0, grv: 0 },
  ];

  assert.deepEqual(salesProfitChartData(daily, "year"), [
    { date: "Feb", payments: 0, expenses: 0, invoiced: 725, grv: 0 },
  ]);
});

test("non-year charts retain daily rows", () => {
  const daily = [
    { date: "2026-02-12", payments_received: 10, expenses: 2, sales_revenue: 20, grv: 0 },
    { date: "2026-02-13", payments_received: 5, expenses: 0, sales_revenue: 0, grv: 0 },
  ];

  assert.deepEqual(salesProfitChartData(daily, "current"), [
    { date: "02-12", payments: 10, expenses: 2, invoiced: 20, grv: 0 },
    { date: "02-13", payments: 5, expenses: 0, invoiced: 0, grv: 0 },
  ]);
});

test("financial activity check handles invalid series data safely", () => {
  assert.equal(hasFinancialActivity({ payments: 10 }), false);
  assert.equal(hasFinancialActivity([null, { payments: 0, expenses: 0, invoiced: 0, grv: 0 }]), false);
  assert.equal(hasFinancialActivity([{ payments: 10, expenses: 0, invoiced: 0, grv: 0 }]), true);
});
