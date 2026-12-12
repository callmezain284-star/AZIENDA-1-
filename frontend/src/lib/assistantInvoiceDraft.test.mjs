import test from "node:test";
import assert from "node:assert/strict";

import {
  detectAssistantLanguage,
  isAssistantInvoiceDraftRequest,
} from "./assistantInvoiceDraft.mjs";

test("recognizes English, Italian, and Urdu invoice creation requests", () => {
  assert.equal(isAssistantInvoiceDraftRequest("Create an invoice for Rossi"), true);
  assert.equal(isAssistantInvoiceDraftRequest("Fammi una fattura per Rossi"), true);
  assert.equal(isAssistantInvoiceDraftRequest("Mi serve una nuova fattura"), true);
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
  assert.equal(detectAssistantLanguage("Create an invoice for Rossi"), "en");
});
