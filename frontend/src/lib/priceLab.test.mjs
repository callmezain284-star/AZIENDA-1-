import test from "node:test";
import assert from "node:assert/strict";
import {
  calculatePriceLabScenarios,
  estimateObservedPriceElasticity,
  isPriceLabLineForProduct,
  summarizePriceLabLines,
} from "./priceLab.mjs";

test("matches invoice lines to product and normalized size", () => {
  assert.equal(isPriceLabLineForProduct(
    { category: " Simple ", size: "910 × 100" },
    { product: "Simple", size: "910x100" },
  ), true);
  assert.equal(isPriceLabLineForProduct(
    { category: "Simple", size: "760x100" },
    { product: "Simple", size: "910x100" },
  ), false);
});

test("deduplicates invoices and summarizes only observed valid product lines", () => {
  const invoice = {
    id: "invoice-1",
    number: "1001",
    date: "2026-01-02",
    customer_name: "Customer A",
    items: [
      { category: "Simple", size: "910x100", qty: 2, unit_price: 100 },
      { category: "Simple", size: "910x100", qty: 0, unit_price: 100 },
      { category: "Simple", size: "760x100", qty: 1, unit_price: 50 },
    ],
  };
  const rows = summarizePriceLabLines([invoice, invoice], { product: "Simple", size: "910x100" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].quantity, 2);
  assert.equal(rows[0].revenue, 200);
});

test("calculates scenario estimates from explicit assumptions without implying elasticity", () => {
  const result = calculatePriceLabScenarios({
    proposedPrice: 105,
    baselineQuantity: 100,
    baselineRevenue: 10000,
    unitCost: 60,
    demandAdjustments: { conservative: -10, realistic: 0, optimistic: 10 },
  });
  assert.deepEqual(result.map((scenario) => scenario.estimatedQuantity), [90, 100, 110]);
  assert.deepEqual(result.map((scenario) => scenario.revenue), [9450, 10500, 11550]);
  assert.deepEqual(result.map((scenario) => scenario.grossProfit), [4050, 4500, 4950]);
});

test("rejects invalid prices and demand assumptions", () => {
  assert.throws(() => calculatePriceLabScenarios({
    proposedPrice: 0,
    baselineQuantity: 10,
    demandAdjustments: { conservative: 0, realistic: 0, optimistic: 0 },
  }));
  assert.throws(() => calculatePriceLabScenarios({
    proposedPrice: 10,
    baselineQuantity: 10,
    demandAdjustments: { conservative: -101, realistic: 0, optimistic: 0 },
  }));
  assert.throws(() => calculatePriceLabScenarios({
    proposedPrice: 10,
    baselineQuantity: 10,
    baselineRevenue: 100,
    demandAdjustments: { conservative: "", realistic: 0, optimistic: 0 },
  }));
});

test("estimates observational price response only with adequate customer-month variation", () => {
  const rows = [];
  for (let customerIndex = 0; customerIndex < 10; customerIndex += 1) {
    for (let monthIndex = 0; monthIndex < 6; monthIndex += 1) {
      const month = String(monthIndex + 1).padStart(2, "0");
      const price = 85 + ((customerIndex * 19 + monthIndex * 7) % 9) * 5;
      const quantity = (40 + customerIndex * 3) * (price / 100) ** -1.2;
      rows.push({
        customerId: `customer-${customerIndex}`,
        date: `2026-${month}-15`,
        unitPrice: price,
        quantity,
      });
    }
  }
  const estimate = estimateObservedPriceElasticity(rows);
  assert.equal(estimate.observations, 60);
  assert.equal(estimate.customers, 10);
  assert.ok(Math.abs(estimate.elasticity + 1.2) < 0.001);
  assert.equal(estimate.method, "log-log customer and calendar-month fixed-effects regression with customer-clustered errors");
  assert.equal(estimateObservedPriceElasticity(rows.slice(0, 20)).elasticity, null);
});
