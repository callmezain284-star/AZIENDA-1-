import test from "node:test";
import assert from "node:assert/strict";

import {
  getAssistantOrderDraftReadiness,
  isAssistantOrderDraftRequest,
  isAssistantOrderSubmitRequest,
  normalizeAssistantOrderCategory,
} from "./assistantOrderDraft.mjs";

test("recognizes explicit Italian and English order creation requests", () => {
  assert.equal(isAssistantOrderDraftRequest("Crea un ordine per Acme"), true);
  assert.equal(isAssistantOrderDraftRequest("Creami un ordine per Acme"), true);
  assert.equal(isAssistantOrderDraftRequest("Fammi un nuovo ordine"), true);
  assert.equal(isAssistantOrderDraftRequest("Make a new order for Acme"), true);
  assert.equal(isAssistantOrderDraftRequest("EMAX HOME 910X100 SIMPLE 5"), true);
  assert.equal(isAssistantOrderDraftRequest("Mostra l'ultimo ordine"), false);
});

test("does not mistake temporary shipping reminders for order creation", () => {
  assert.equal(isAssistantOrderDraftRequest("Ricorda che domani si devono spedire gli ordini"), false);
  assert.equal(isAssistantOrderDraftRequest("Create an order for tomorrow"), true);
});

test("recognizes an explicit submit command for the active order draft", () => {
  assert.equal(isAssistantOrderSubmitRequest("Fai submit dell'ordine"), true);
  assert.equal(isAssistantOrderSubmitRequest("submit"), true);
  assert.equal(isAssistantOrderSubmitRequest("Salva la categoria Foam, quantità 2"), false);
  assert.equal(isAssistantOrderSubmitRequest("Conferma ordine"), true);
  assert.equal(isAssistantOrderSubmitRequest("aggiungi altri prodotti"), false);
});

test("normalizes mix and generic ribbon categories while preserving other names", () => {
  assert.equal(normalizeAssistantOrderCategory("MIX"), "Simple");
  assert.equal(normalizeAssistantOrderCategory("simple/mix color"), "Simple");
  assert.equal(normalizeAssistantOrderCategory("RIBBON"), "Ribbon Pink");
  assert.equal(normalizeAssistantOrderCategory("Ribbon Black"), "Ribbon Black");
  assert.equal(normalizeAssistantOrderCategory("Custom Product"), "Custom Product");
});

test("order draft requires a customer and products with positive quantities", () => {
  assert.deepEqual(getAssistantOrderDraftReadiness({
    customerName: "Acme",
    items: [{ category: "Foam", size: "910x100", qty: 3 }],
  }), { ready: true, missing: [] });
  assert.deepEqual(getAssistantOrderDraftReadiness({
    customerName: "Acme",
    items: [{ category: "Simple", qty: 3 }],
  }), {
    ready: false,
    missing: ["il prodotto/misura del prodotto 1"],
  });
  assert.deepEqual(getAssistantOrderDraftReadiness({
    customerName: "",
    items: [{ category: "Foam", size: "910x100", qty: 0 }],
  }), {
    ready: false,
    missing: ["il cliente", "la quantità del prodotto 1"],
  });
  assert.deepEqual(getAssistantOrderDraftReadiness({
    customerName: "Acme",
    items: [],
  }), { ready: false, missing: ["almeno un prodotto"] });
});
