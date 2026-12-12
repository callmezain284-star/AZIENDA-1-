function normalizeText(value) {
  return String(value || "")
    .toLocaleLowerCase("it-IT")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyAssistantInvoiceConfirmation(message) {
  const query = normalizeText(message).replace(/[.,!?;:]/g, "");
  const negative = new Set(["no", "annulla", "annullo", "cancella", "rifiuta", "cancel", "stop", "nahi", "nahin", "nahi karo", "نہیں", "منسوخ", "رد"]);
  const affirmative = new Set(["si", "conferma", "confermo", "approva", "approvo", "procedi", "esegui", "yes", "confirm", "approve", "go ahead", "haan", "ji", "منظور", "ہاں", "جی", "تصدیق"]);
  if (negative.has(query) || /^(no|annulla|annullo|cancella|rifiuta|cancel|stop)\b/.test(query)) return "cancel";
  if (affirmative.has(query) || /^(s[iì]|conferma|confermo|approva|approvo|procedi|esegui|yes|confirm|approve|go ahead|haan|ji)\b/.test(query)) return "confirm";
  const negated = /\b(non|don't|do not)\b/.test(query);
  const asksToShowDraft = /\b(mostra(?:mi|rmi)?|visualizza|apri|vedi|fammi vedere|show|display|open|preview|anteprima)\b/.test(query)
    && /\b(bozza|fattura|fatture|invoice|invoices|draft|anteprima|preview)\b/.test(query);
  const asksToSaveDraft = /\b(salva|salvare|invia|inviare|save|submit|send)\b/.test(query)
    && /\b(fattura|fatture|invoice|invoices|bozza|draft)\b/.test(query);
  if (!negated && (asksToShowDraft || asksToSaveDraft)) return "review";
  return null;
}

export function findAssistantInvoiceCustomer(name, customers = []) {
  const normalizeCustomerName = (value) => normalizeText(value)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const query = normalizeCustomerName(name);
  if (!query) return { customer: null, matches: [] };
  const activeCustomers = customers.filter((customer) => customer.active !== false);
  const exactMatches = activeCustomers.filter(
    (customer) => normalizeCustomerName(customer.name) === query,
  );
  if (exactMatches.length) {
    return { customer: exactMatches.length === 1 ? exactMatches[0] : null, matches: exactMatches };
  }
  if (query.length < 4) return { customer: null, matches: [] };
  const partialMatches = activeCustomers.filter((customer) => {
    const candidate = normalizeCustomerName(customer.name);
    return candidate.startsWith(`${query} `)
      || candidate.includes(` ${query} `)
      || query.startsWith(`${candidate} `);
  });
  return {
    customer: partialMatches.length === 1 ? partialMatches[0] : null,
    matches: partialMatches,
  };
}

export function getAssistantInvoiceDraftReadiness({
  customerName,
  madeBy,
  items = [],
  freeformInvoiceItems = false,
  hasConfigIssue = false,
  catalogReady = true,
  updatePending = false,
}) {
  const missing = [];
  if (!String(customerName || "").trim()) missing.push("il cliente");
  if (!String(madeBy || "").trim()) missing.push("chi prepara la fattura");
  if (!catalogReady || updatePending) missing.push("il completamento dei dati ERP");

  const enteredItems = items.filter((item) =>
    item.category?.trim() || item.size?.trim() || item.description?.trim()
  );
  if (!enteredItems.length) {
    missing.push("almeno un prodotto");
  } else {
    enteredItems.forEach((item, index) => {
      const line = index + 1;
      if (!(Number(item.qty) > 0)) missing.push(`la quantità del prodotto ${line}`);
      if (freeformInvoiceItems) {
        if (!item.description?.trim()) missing.push(`la descrizione del prodotto ${line}`);
        if (!(Number(item.unit_price) > 0)) missing.push(`il prezzo del prodotto ${line}`);
      } else if (!!item.category?.trim() !== !!item.size?.trim()) {
        missing.push(`categoria e misura del prodotto ${line}`);
      } else if (!item.category?.trim() && !item.description?.trim()) {
        missing.push(`il prodotto ${line}`);
      }
    });
    if (hasConfigIssue) missing.push("un prezzo valido per ogni prodotto");
  }

  return { ready: missing.length === 0, missing };
}

export function getAssistantInvoiceDraftChangedFields(currentDraft = {}, update = {}) {
  const changedFields = [];
  if (update.customer_name !== undefined
    && normalizeText(update.customer_name) !== normalizeText(currentDraft.customer_name)) {
    changedFields.push("cliente");
  }
  if (update.made_by !== undefined
    && normalizeText(update.made_by) !== normalizeText(currentDraft.made_by)) {
    changedFields.push("preparatore");
  }
  if (update.zone !== undefined && Number(update.zone) !== Number(currentDraft.zone)) {
    changedFields.push("fascia prezzi");
  }
  if (update.destination !== undefined
    && normalizeText(update.destination) !== normalizeText(currentDraft.destination)) {
    changedFields.push("città di destinazione");
  }
  if (update.notes !== undefined && normalizeText(update.notes) !== normalizeText(currentDraft.notes)) {
    changedFields.push("note");
  }
  if (Array.isArray(update.items)) {
    const normalizeItems = (items) => items.map((item) => [
      normalizeText(item.category),
      normalizeText(item.size),
      normalizeText(item.description),
      Number(item.qty) || 0,
      Number(item.unit_price) || 0,
    ]);
    if (JSON.stringify(normalizeItems(update.items)) !== JSON.stringify(normalizeItems(currentDraft.items || []))) {
      changedFields.push("prodotti e quantità");
    }
  }
  return changedFields;
}

export function detectAssistantLanguage(message) {
  const raw = String(message || "");
  if (/[\u0600-\u06ff]/u.test(raw)) return "ur";

  const query = normalizeText(raw);
  if (/\b(banao|banado|banaye|banayen|banadein|bana\s+(?:do|dein|den)|tayyar\s+(?:karo|karein)|mujhe|chahiye|nahi|nahin|kya|hai|hain|kar\s+do)\b/.test(query)) {
    return "ur";
  }
  if (/\b(italiano|italian|ciao|salve|buongiorno|buonasera|fattura|fatture|fatturta|crea|fammi|voglio|vorrei|prepara|aggiungi|mostra|dimmi|grazie|cliente|zona|prezzo|oggi|spesa|ordine|conferma|confermo|annulla|annullo|approva|procedi|esegui|giusto|corretto|per favore|mi serve|ho bisogno di)\b/.test(query)) {
    return "it";
  }
  return "en";
}

export function isAssistantInvoiceDraftRequest(message) {
  const query = normalizeText(message);
  const scriptQuery = String(message || "").toLocaleLowerCase("ur-PK").normalize("NFC");
  const invoice = /\b(invoice|invoices|fattura|fatture|fatturta)\b/.test(query)
    || /(?:انوائسز|انوائس|فاکتور)/u.test(scriptQuery);
  const create = /\b(create|make|prepare|draft|new|generate|crea|creare|prepara|preparare|genera|generare|emetti|emettere|compila|compilare|fammi|nuova|nuovo|mi serve|ho bisogno di|banao|banado|banaye|banayen|banadein|bana\s+(?:do|dein|den)|tayyar\s+(?:karo|karein)|nayi|naya|naye)\b/.test(query)
    || /(?:بناؤ|بنائیں|بنائیے|بنا\s*(?:دیں|دو|دے)|تیار\s*(?:کرو|کریں|کر\s*(?:دیں|دو))|نئی|نیا|نئے)/u.test(scriptQuery);
  const lookup = /\b(show|display|find|search|lookup|mostra|mostrami|visualizza|cerca|trova|ultima|ultimo|today|oggi|price|prezzo|prezzi|dikhao|dikhaye|dikhayen|qeemat)\b/.test(query)
    || /(?:دکھاؤ|دکھائیں|دکھائیے|تلاش|قیمت|قیمتیں)/u.test(scriptQuery);
  const unrelatedDocument = /\b(report|pdf|summary|riepilogo|export|esporta)\b/.test(query);
  return invoice && create && !lookup && !unrelatedDocument;
}
