import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyAssistantInvoiceConfirmation,
  detectAssistantLanguage,
  findAssistantInvoiceCustomer,
  getAssistantInvoiceDraftChangedFields,
  getAssistantInvoiceDraftReadiness,
  isAssistantInvoiceDraftRequest,
} from "./assistantInvoiceDraft.mjs";

test("recognizes English, Italian, and Urdu invoice creation requests", () => {
  assert.equal(isAssistantInvoiceDraftRequest("Create an invoice for Rossi"), true);
  assert.equal(isAssistantInvoiceDraftRequest("Fammi una fattura per Rossi"), true);
  assert.equal(isAssistantInvoiceDraftRequest("Mi serve una nuova fattura"), true);
  assert.equal(isAssistantInvoiceDraftRequest("creare un nuova fatturta"), true);
  assert.equal(isAssistantInvoiceDraftRequest("ایک انوائس بنا دو"), true);
  assert.equal(isAssistantInvoiceDraftRequest("براہ کرم انوائس بنائیں"), true);
  assert.equal(isAssistantInvoiceDraftRequest("invoice bana do"), true);
});

test("does not open a draft for invoice lookups or price questions", () => {
  assert.equal(isAssistantInvoiceDraftRequest("Mostra l'ultima fattura"), false);
  assert.equal(isAssistantInvoiceDraftRequest("Create a report about invoices"), false);
  assert.equal(isAssistantInvoiceDraftRequest("Quanto costa il prezzo della fattura?"), false);
  assert.equal(isAssistantInvoiceDraftRequest("نئی انوائس دکھاؤ"), false);
});

test("detects Urdu, Italian, and English messages including transliterated Urdu", () => {
  assert.equal(detectAssistantLanguage("ایک انوائس بنا دو"), "ur");
  assert.equal(detectAssistantLanguage("invoice bana do"), "ur");
  assert.equal(detectAssistantLanguage("Crea una fattura per Rossi"), "it");
  assert.equal(detectAssistantLanguage("creare un nuova fatturta"), "it");
  assert.equal(detectAssistantLanguage("Confermo, è tutto giusto"), "it");
  assert.equal(detectAssistantLanguage("Create an invoice for Rossi"), "en");
});

test("classifies invoice confirmation and cancellation without matching ordinary phrases", () => {
  assert.equal(classifyAssistantInvoiceConfirmation("Sì, confermo."), "confirm");
  assert.equal(classifyAssistantInvoiceConfirmation("Go ahead"), "confirm");
  assert.equal(classifyAssistantInvoiceConfirmation("Salva la fattura"), "review");
  assert.equal(classifyAssistantInvoiceConfirmation("Fammi vedere la bozza"), "review");
  assert.equal(classifyAssistantInvoiceConfirmation("Puoi mostrarmi la bozza?"), "review");
  assert.equal(classifyAssistantInvoiceConfirmation("Show invoice draft"), "review");
  assert.equal(classifyAssistantInvoiceConfirmation("Non salvare la fattura"), null);
  assert.equal(classifyAssistantInvoiceConfirmation("نہیں"), "cancel");
  assert.equal(classifyAssistantInvoiceConfirmation("No, annulla"), "cancel");
  assert.equal(classifyAssistantInvoiceConfirmation("Cambia la quantità"), null);
});

test("resolves invoice customers by normalized exact or unique partial name", () => {
  const customers = [
    { id: "1", name: "Rossi & Figli", active: true },
    { id: "2", name: "Rossi Foam", active: true },
    { id: "3", name: "Inactive Customer", active: false },
  ];
  assert.equal(findAssistantInvoiceCustomer("ROSSI & FIGLI", customers).customer?.id, "1");
  assert.equal(findAssistantInvoiceCustomer("Rossi Foam Ltd", customers).customer?.id, "2");
  assert.equal(findAssistantInvoiceCustomer("Rossi", customers).customer, null);
  assert.equal(findAssistantInvoiceCustomer("Rossi", customers).matches.length, 2);
  assert.equal(findAssistantInvoiceCustomer("Unknown", customers).matches.length, 0);
});

test("invoice draft is ready only when the customer and complete invoice lines are present", () => {
  const base = {
    customerName: "Rossi",
    madeBy: "Marta",
    items: [{ category: "Blocks", size: "20cm", qty: 2 }],
  };
  assert.deepEqual(getAssistantInvoiceDraftReadiness(base), { ready: true, missing: [] });
  assert.equal(getAssistantInvoiceDraftReadiness({ ...base, customerName: "" }).ready, false);
  assert.equal(getAssistantInvoiceDraftReadiness({
    ...base,
    items: [{ category: "Blocks", size: "", qty: 2 }],
  }).missing.includes("categoria e misura del prodotto 1"), true);
  assert.equal(getAssistantInvoiceDraftReadiness({
    ...base,
    freeformInvoiceItems: true,
    items: [{ description: "Custom foam", qty: 2 }],
  }).ready, false);
  assert.equal(getAssistantInvoiceDraftReadiness({
    ...base,
    freeformInvoiceItems: true,
    items: [{ description: "Custom foam", qty: 2, unit_price: 50 }],
  }).ready, true);
  assert.equal(getAssistantInvoiceDraftReadiness({
    ...base,
    hasConfigIssue: true,
  }).missing.includes("un prezzo valido per ogni prodotto"), true);
  assert.equal(getAssistantInvoiceDraftReadiness({
    ...base,
    madeBy: "",
  }).missing.includes("chi prepara la fattura"), true);
});

test("invoice draft update summary reports only fields that actually changed", () => {
  const currentDraft = {
    customer_name: "Rossi",
    made_by: "Marta",
    zone: 1,
    destination: "Johannesburg",
    notes: "",
    items: [{ category: "Foam", size: "910x100", qty: 1, unit_price: 125 }],
  };
  assert.deepEqual(getAssistantInvoiceDraftChangedFields(currentDraft, {
    customer_name: "Rossi",
    made_by: "Marta",
    zone: 1,
    destination: "Johannesburg",
    items: [{ category: "Foam", size: "910x100", qty: 3, unit_price: 125 }],
  }), ["prodotti e quantità"]);
  assert.deepEqual(getAssistantInvoiceDraftChangedFields(currentDraft, {
    destination: "Durban",
  }), ["città di destinazione"]);
  assert.deepEqual(getAssistantInvoiceDraftChangedFields(currentDraft, {
    zone: 2,
  }), ["fascia prezzi"]);
  assert.deepEqual(getAssistantInvoiceDraftChangedFields(currentDraft, {
    items: [{ category: "Ribbon Black", size: "910x100", qty: 1, unit_price: 125 }],
  }), ["prodotti e quantità"]);
  assert.deepEqual(getAssistantInvoiceDraftChangedFields(currentDraft, {
    customer_name: "Rossi",
    made_by: "Marta",
    zone: 1,
    items: [{ category: "Foam", size: "910x100", qty: 1, unit_price: 125 }],
  }), []);
});
