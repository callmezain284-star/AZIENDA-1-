function normalizeText(value) {
  return String(value || "")
    .toLocaleLowerCase("it-IT")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isAssistantOrderDraftRequest(message) {
  const query = normalizeText(message);
  const shippingReminder = /\b(domani|tomorrow)\b/.test(query)
    && /\b(si devono|devono essere|must be|should be)\b/.test(query)
    && /\b(sped\w*|ship\w*|deliver\w*|consegn\w*)\b/.test(query);
  if (shippingReminder || /\b(promemoria|ricorda|reminder|remember)\b/.test(query)) return false;

  const order = /\b(order|orders|ordine|ordini)\b/.test(query);
  const create = /\b(create|make|prepare|new|generate|place|add|need|submit|send|save|invia|salva|manda|crea|creare|creami|creiamo|fai|fare|fammi|prepara|preparare|nuovo|nuova|genera|aggiungi|metti|inserisci|serve)\b/.test(query);
  const compactOrderLine = /\b\d{3,4}\s*[x×]\s*\d{2,3}\s+[\p{L}][\p{L}/-]*(?:\s+[\p{L}][\p{L}/-]*)*\s+\d+(?:[.,]\d+)?\s*$/u.test(query);
  return (order && create) || compactOrderLine;
}

export function isAssistantOrderSubmitRequest(message) {
  const query = normalizeText(message);
  if (/\bsubmit\b/.test(query)) return true;
  const order = /\b(order|orders|ordine|ordini)\b/.test(query);
  return order
    && /\b(send|save|invia|inviare|salva|salvare|manda|mandare|procedi|conferma|confermare)\b/.test(query);
}

export function normalizeAssistantOrderCategory(value) {
  const category = String(value || "").trim();
  const key = category.toLocaleLowerCase("en-US").replace(/\s+/g, " ");
  if (["mix", "mix color", "simple", "simple mix", "simple/mix", "simple/mix color"].includes(key)) {
    return "Simple";
  }
  if (key === "ribbon") return "Ribbon Pink";
  return category;
}

export function getAssistantOrderDraftReadiness({ customerName, items = [] }) {
  const missing = [];
  if (!String(customerName || "").trim()) missing.push("il cliente");

  const enteredItems = items.filter((item) =>
    item.category?.trim() || item.size?.trim() || Number(item.qty) > 0
  );
  if (!enteredItems.length) {
    missing.push("almeno un prodotto");
  } else {
    enteredItems.forEach((item, index) => {
      if (!(Number(item.qty) > 0)) missing.push(`la quantità del prodotto ${index + 1}`);
      if (!item.category?.trim()) missing.push(`la categoria del prodotto ${index + 1}`);
      if (!item.size?.trim()) missing.push(`il prodotto/misura del prodotto ${index + 1}`);
    });
  }
  return { ready: missing.length === 0, missing };
}
