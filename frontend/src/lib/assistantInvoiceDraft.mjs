function normalizeText(value) {
  return String(value || "")
    .toLocaleLowerCase("it-IT")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectAssistantLanguage(message) {
  const raw = String(message || "");
  if (/[\u0600-\u06ff]/u.test(raw)) return "ur";

  const query = normalizeText(raw);
  if (/\b(banao|banado|banaye|banayen|banadein|bana\s+(?:do|dein|den)|tayyar\s+(?:karo|karein)|mujhe|chahiye|nahi|nahin|kya|hai|hain|kar\s+do)\b/.test(query)) {
    return "ur";
  }
  if (/\b(italiano|italian|ciao|salve|buongiorno|buonasera|fattura|fatture|crea|fammi|voglio|vorrei|prepara|aggiungi|mostra|dimmi|grazie|cliente|zona|prezzo|oggi|spesa|ordine|per favore|mi serve|ho bisogno di)\b/.test(query)) {
    return "it";
  }
  return "en";
}

export function isAssistantInvoiceDraftRequest(message) {
  const query = normalizeText(message);
  const scriptQuery = String(message || "").toLocaleLowerCase("ur-PK").normalize("NFC");
  const invoice = /\b(invoice|invoices|fattura|fatture)\b/.test(query)
    || /(?:انوائسز|انوائس|فاکتور)/u.test(scriptQuery);
  const create = /\b(create|make|prepare|draft|new|generate|crea|creare|prepara|preparare|genera|generare|emetti|emettere|compila|compilare|fammi|nuova|nuovo|mi serve|ho bisogno di|banao|banado|banaye|banayen|banadein|bana\s+(?:do|dein|den)|tayyar\s+(?:karo|karein)|nayi|naya|naye)\b/.test(query)
    || /(?:بناؤ|بنائیں|بنائیے|بنا\s*(?:دیں|دو|دے)|تیار\s*(?:کرو|کریں|کر\s*(?:دیں|دو))|نئی|نیا|نئے)/u.test(scriptQuery);
  const lookup = /\b(show|display|find|search|lookup|mostra|mostrami|visualizza|cerca|trova|ultima|ultimo|today|oggi|price|prezzo|prezzi|dikhao|dikhaye|dikhayen|qeemat)\b/.test(query)
    || /(?:دکھاؤ|دکھائیں|دکھائیے|تلاش|قیمت|قیمتیں)/u.test(scriptQuery);
  const unrelatedDocument = /\b(report|pdf|summary|riepilogo|export|esporta)\b/.test(query);
  return invoice && create && !lookup && !unrelatedDocument;
}
