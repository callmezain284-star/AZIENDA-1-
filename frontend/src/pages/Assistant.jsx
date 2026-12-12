import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { API_BASE_URL, api, apiError, invalidateGetCache } from "@/lib/api";
import { activeAuthToken } from "@/lib/activeAuthToken.mjs";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { Card, Btn, Modal, PageHeader } from "@/components/common";
import { InvoiceDocument } from "@/components/InvoiceDocument";
import InvoiceEditor from "@/pages/InvoiceEditor";
import { Sparkles, Send, Plus, Trash2, MessageSquare, Mic, X, LoaderCircle, Square } from "lucide-react";
import { listViewState, loadListRequest } from "@/lib/listRequest.mjs";
import { downloadAssistantReportPdf } from "@/lib/assistantReportPdf.mjs";
import {
  classifyAssistantInvoiceConfirmation,
  detectAssistantLanguage,
  getAssistantInvoiceDraftChangedFields,
  isAssistantInvoiceDraftRequest,
} from "@/lib/assistantInvoiceDraft.mjs";
import {
  getAssistantOrderDraftReadiness,
  isAssistantOrderDraftRequest,
  isAssistantOrderSubmitRequest,
  normalizeAssistantOrderCategory,
} from "@/lib/assistantOrderDraft.mjs";
import {
  detectAssistantFastPath,
  formatAssistantFastPathResult,
} from "@/lib/assistantFastPath.mjs";

const SUGGESTIONS = ["Who owes me money right now?", "Create an invoice", "Calculate this week's salaries", "Export a stock report to PDF"];
const AGENT_SKILLS = [
  "Invoice",
  "Customers",
  "Stock",
  "Orders",
  "Salaries",
  "Expenses",
  "Quotations",
  "Reports",
  "Documents",
  "Audit",
  "PDF",
];

const VOICE_PREFERENCES_KEY = "assistant-voice-preferences";
const VOICE_LANGUAGES = {
  it: { tag: "it-IT", prefix: "it", label: "Italiano" },
  en: { tag: "en-US", prefix: "en", label: "English" },
  ur: { tag: "ur-PK", prefix: "ur", label: "اردو (Urdu)" },
};
const VOICE_CONFIRMATION_PROMPTS = {
  it: { pending: "Azione pronta. Dì conferma oppure annulla.", confirmed: "Confermato.", cancelled: "Azione annullata." },
  en: { pending: "Action ready. Say confirm or cancel.", confirmed: "Confirmed.", cancelled: "Action cancelled." },
  ur: { pending: "عمل تیار ہے۔ تصدیق یا منسوخ کہیں۔", confirmed: "تصدیق ہو گئی۔", cancelled: "عمل منسوخ کر دیا گیا۔" },
};
const INVOICE_DRAFT_PROMPTS = {
  it: {
    missing: (fields) => `Per completare la fattura mi servono ancora: ${fields.join(", ")}.`,
    review: "La bozza è pronta. Controlla la fattura mostrata; dì conferma per inviarla, oppure dimmi cosa correggere.",
    submitting: "Invio la fattura.",
    additional: "Per completare l'invio serve un'ulteriore scelta nel modulo della fattura.",
    blocked: "Non posso inviare la fattura così com'è. Controlla i campi evidenziati e riprova.",
    cancelled: "Va bene, non invio la fattura. Puoi correggere i dati.",
    submitted: (number) => `Fattura inviata${number ? `, numero ${number}` : ""}.`,
  },
  en: {
    missing: () => "I still need the customer, the preparer's name, at least one complete product and its quantity, and a valid price if no catalog price is available.",
    review: "The draft is ready. Review the invoice shown; say confirm to submit it, or tell me what to change.",
    submitting: "Submitting the invoice.",
    additional: "One more choice is needed in the invoice form to complete submission.",
    blocked: "I can't submit this invoice yet. Review the highlighted fields and try again.",
    cancelled: "I won't submit the invoice. You can edit its details.",
    submitted: (number) => `Invoice submitted${number ? `, number ${number}` : ""}.`,
  },
  ur: {
    missing: "انوائس مکمل کرنے کے لیے گاہک، تیار کرنے والے کا نام، کم از کم ایک مکمل پروڈکٹ اور مقدار، اور جہاں فہرست میں قیمت نہ ہو درست قیمت درکار ہے۔",
    review: "انوائس تیار ہے۔ دکھائی گئی انوائس دیکھیں؛ بھیجنے کے لیے تصدیق کہیں، یا تبدیلی بتائیں۔",
    submitting: "انوائس بھیجی جا رہی ہے۔",
    additional: "انوائس بھیجنے کے لیے فارم میں ایک اور انتخاب درکار ہے۔",
    blocked: "ابھی انوائس نہیں بھیجی جا سکتی۔ نمایاں معلومات درست کریں۔",
    cancelled: "انوائس نہیں بھیجی جائے گی۔ آپ تفصیلات درست کر سکتے ہیں۔",
    submitted: (number) => `انوائس بھیج دی گئی${number ? `، نمبر ${number}` : ""}۔`,
  },
};
const ORDER_DRAFT_PROMPTS = {
  it: {
    missing: (fields) => `Per completare l'ordine mi servono ancora: ${fields.join(", ")}. Completa i dati, poi premi Submit ordine nella preview.`,
    updated: "Bozza ordine aggiornata. Puoi continuare ad aggiungere o correggere i dati; quando hai finito, controlla la preview e premi Submit ordine.",
    review: "Controlla cliente, prodotti e quantità nella preview; premi Submit ordine per creare l'ordine oppure Cancel per annullarlo.",
    noChange: "Non ho riconosciuto nuovi dati per l'ordine. Ripeti il prodotto, la categoria o la quantità; se la bozza è completa, premi Submit ordine nella preview.",
  },
  en: {
    missing: (fields) => `I still need ${fields.join(", ")} to complete the order. Complete the details, then press Submit order in the preview.`,
    updated: "Order draft updated. You can keep adding or correcting details; review the preview and press Submit order when you're done.",
    review: "Review the customer, products, and quantities in the preview; press Submit order to create it or Cancel to discard it.",
    noChange: "I didn't recognize new order details. Repeat the product, category, or quantity; if the draft is complete, press Submit order in the preview.",
  },
  ur: {
    missing: (fields) => `آرڈر مکمل کرنے کے لیے ابھی یہ معلومات درکار ہیں: ${fields.join(", ")}۔ مکمل ہونے پر preview میں Submit order دبائیں۔`,
    updated: "آرڈر کا مسودہ اپ ڈیٹ ہو گیا ہے۔ مزید تفصیلات شامل یا درست کریں؛ preview دیکھ کر Submit order دبائیں۔",
    review: "preview میں گاہک، مصنوعات اور مقدار دیکھیں؛ آرڈر بنانے کے لیے Submit order یا منسوخ کرنے کے لیے Cancel دبائیں۔",
    noChange: "آرڈر کی نئی تفصیل سمجھ نہیں آئی۔ پروڈکٹ، کیٹیگری یا مقدار دوبارہ بتائیں؛ مسودہ مکمل ہو تو preview میں Submit order دبائیں۔",
  },
};
const DEFAULT_VOICE_PREFERENCES = { voiceURI: "", recognitionLanguage: "it-IT", rate: 0.94, pitch: 1.02, volume: 1 };
const MAX_LOCAL_TOOL_ROUNDS = 2;

async function streamBackendAssistant({ message, sessionId, voiceMode, language, onEvent, signal }) {
  const token = activeAuthToken(window.localStorage, window.sessionStorage);
  let response;
  try {
    response = await fetch(`${API_BASE_URL}/assistant/gateway/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal,
      body: JSON.stringify({ message, session_id: sessionId, voice_mode: voiceMode, language }),
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new Error("Non riesco a raggiungere il backend dell’assistente. Controlla la connessione e riprova.");
  }
  if (!response.ok) {
    let message = `Il backend dell’assistente ha risposto con errore ${response.status}.`;
    try {
      const body = await response.json();
      const detail = body.detail || body.error;
      if (typeof detail === "string") message = detail;
      else if (Array.isArray(detail)) message = detail.map((item) => item.msg || JSON.stringify(item)).join(" ");
    } catch {
      // Keep the HTTP status when the server does not return JSON.
    }
    throw new Error(message);
  }
  if (!response.body) throw new Error("Il backend non ha restituito lo stream dell’assistente.");
  const processEvent = (event) => {
    for (const line of event.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      const data = JSON.parse(payload);
      if (data.type === "error") throw new Error(data.message || "L’assistente non è disponibile.");
      onEvent(data);
    }
  };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() || "";
    events.forEach(processEvent);
  }
  buffer += decoder.decode();
  if (buffer.trim()) processEvent(buffer);
}

function scoreSpeechVoice(voice, languageTag) {
  const language = String(voice.lang || "").toLowerCase();
  const name = String(voice.name || "").toLowerCase();
  const languagePrefix = languageTag.slice(0, 2).toLowerCase();
  let score = language.startsWith(languagePrefix) ? 70 : -100;
  if (language === languageTag.toLowerCase()) score += 30;
  if (/\b(natural|neural|premium|enhanced|siri)\b/.test(name)) score += 35;
  if (/\b(apple|google|microsoft)\b/.test(name)) score += 12;
  if (/\b(compact|low quality|desktop)\b/.test(name)) score -= 20;
  if (voice.default) score += 3;
  return score;
}

function preferredSpeechVoice(voices, languageTag) {
  const languagePrefix = languageTag.slice(0, 2).toLowerCase();
  return voices
    .filter((voice) => String(voice.lang || "").toLowerCase().startsWith(languagePrefix))
    .sort((first, second) => scoreSpeechVoice(second, languageTag) - scoreSpeechVoice(first, languageTag))[0] || null;
}

function InlineContent({ text }) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith("**") && part.endsWith("**")) {
          return <strong key={index} className="font-semibold text-slate-900">{part.slice(2, -2)}</strong>;
        }
        if (part.startsWith("`") && part.endsWith("`")) {
          return <code key={index} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs">{part.slice(1, -1)}</code>;
        }
        return <span key={index}>{part}</span>;
      })}
    </>
  );
}

function AssistantContent({ content }) {
  const lines = String(content).replace(/\r/g, "").split("\n");
  const blocks = [];

  for (let index = 0; index < lines.length;) {
    const line = lines[index].trim();
    if (!line) {
      index += 1;
      continue;
    }

    if (/^#{1,3}\s/.test(line)) {
      const level = line.match(/^#+/)?.[0].length || 1;
      const text = line.replace(/^#{1,3}\s*/, "");
      const className = level === 1
        ? "mt-1 text-lg font-bold text-slate-900"
        : level === 2
          ? "mt-3 mb-1 text-base font-bold text-slate-900"
          : "mt-2 mb-1 text-sm font-bold uppercase tracking-wide text-slate-700";
      blocks.push(level === 3
        ? <h3 key={index} className={className}><InlineContent text={text} /></h3>
        : level === 2
          ? <h2 key={index} className={className}><InlineContent text={text} /></h2>
          : <h1 key={index} className={className}><InlineContent text={text} /></h1>);
      index += 1;
      continue;
    }

    if (/^[-*]\s/.test(line)) {
      const items = [];
      while (index < lines.length) {
        const item = lines[index].trim();
        if (!/^[-*]\s/.test(item)) break;
        items.push(item.replace(/^[-*]\s*/, ""));
        index += 1;
      }
      blocks.push(
        <ul key={index} className="my-2 list-disc space-y-1 pl-5 marker:text-primary">
          {items.map((item, itemIndex) => <li key={itemIndex} className="pl-1"><InlineContent text={item} /></li>)}
        </ul>,
      );
      continue;
    }

    if (/^\d+[.)]\s/.test(line)) {
      const items = [];
      while (index < lines.length) {
        const item = lines[index].trim();
        if (!/^\d+[.)]\s/.test(item)) break;
        items.push(item.replace(/^\d+[.)]\s*/, ""));
        index += 1;
      }
      blocks.push(
        <ol key={index} className="my-2 list-decimal space-y-1 pl-5 marker:font-semibold marker:text-slate-600">
          {items.map((item, itemIndex) => <li key={itemIndex} className="pl-1"><InlineContent text={item} /></li>)}
        </ol>,
      );
      continue;
    }

    if (line.startsWith("|") && lines[index + 1]?.trim().match(/^\|?\s*:?-{3}/)) {
      const parseRow = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
      const headers = parseRow(line);
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].trim().startsWith("|")) {
        rows.push(parseRow(lines[index].trim()));
        index += 1;
      }
      blocks.push(
        <div key={index} className="my-3 overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-slate-50 text-slate-700">
              <tr>{headers.map((header, headerIndex) => <th key={headerIndex} className="border-b border-slate-200 px-3 py-2 font-semibold"><InlineContent text={header} /></th>)}</tr>
            </thead>
            <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex} className={rowIndex % 2 ? "bg-slate-50/50" : "bg-white"}>{row.map((cell, cellIndex) => <td key={cellIndex} className="border-b border-slate-100 px-3 py-2 last:border-b-0"><InlineContent text={cell} /></td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }

    const paragraph = [line];
    index += 1;
    while (index < lines.length) {
      const next = lines[index].trim();
      if (!next || /^#{1,3}\s/.test(next) || /^[-*]\s/.test(next) || /^\d+[.)]\s/.test(next) || next.startsWith("|")) break;
      paragraph.push(next);
      index += 1;
    }
    blocks.push(<p key={index} className="my-1 leading-relaxed"><InlineContent text={paragraph.join(" ")} /></p>);
  }

  return <div className="space-y-0.5">{blocks}</div>;
}

function assistantReplyBody(content) {
  return String(content || "").replace(/^\s*sir\b[.,:;!?-]?\s*/i, "").trimStart();
}

function AssistantReplyContent({ content, delayBody = false }) {
  const [bodyVisible, setBodyVisible] = useState(!delayBody);
  useEffect(() => {
    if (!delayBody) {
      setBodyVisible(true);
      return undefined;
    }
    const timer = window.setTimeout(() => setBodyVisible(true), 500);
    return () => window.clearTimeout(timer);
  }, [delayBody]);

  const body = assistantReplyBody(content);
  return (
    <span>
      <span>Sir.</span>
      {bodyVisible && body ? <>{" "}<AssistantContent content={body} /></> : null}
    </span>
  );
}

function Bubble({ m, idx, onConfirmAction, onCancelAction }) {
  const mine = m.role === "user";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`} data-testid={`chat-message-${idx}`}>
      <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${mine ? "bg-primary text-white rounded-br-sm" : "bg-white border border-border text-slate-700 rounded-bl-sm"}`}>
        {mine
          ? <span className="whitespace-pre-wrap">{m.content}</span>
          : m.content
            ? <AssistantReplyContent content={m.content} delayBody={m.withSirDelay} />
            : <span className="inline-flex gap-1 text-slate-400"><span className="animate-pulse">Thinking</span>…</span>}
        {m.pendingAction && !m.pendingAction.orderDraft && (
          <div className="mt-3 border-t border-slate-200 pt-3 whitespace-normal">
            {m.pendingAction.rationale && (
              <p className="mb-2 text-xs text-slate-600">
                <strong>Why:</strong> {m.pendingAction.rationale}
              </p>
            )}
            <div className="flex gap-2">
            <Btn
              className="px-3 py-1.5 text-xs"
              onClick={() => onConfirmAction(m.pendingAction.actionId)}
              data-testid={`assistant-confirm-action-${m.pendingAction.actionId}`}
            >
              Confirm in ERP
            </Btn>
            <Btn
              variant="outline"
              className="px-3 py-1.5 text-xs"
              onClick={() => onCancelAction(m.pendingAction.actionId)}
              data-testid={`assistant-cancel-action-${m.pendingAction.actionId}`}
            >
              Cancel
            </Btn>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SessionList({ sessions, loading, error, active, onPick, onNew, onDelete, onRetry }) {
  const sessionState = listViewState({ loading, error, items: sessions });

  return (
    <Card className="p-3 h-full flex flex-col">
      <Btn onClick={onNew} className="w-full mb-3" data-testid="new-chat-btn"><Plus size={16} /> New chat</Btn>
      <div className="space-y-1 overflow-y-auto flex-1">
        {sessionState === "loading" && (
          <p className="px-2 text-xs text-slate-400" role="status">Loading conversations...</p>
        )}
        {sessionState === "error" && (
          <div className="space-y-2 px-2 py-3" role="alert">
            <p className="text-xs text-red-700">Conversations could not be loaded: {error}</p>
            <Btn variant="outline" className="px-3 py-1.5 text-xs" onClick={onRetry} data-testid="assistant-conversations-retry">
              Retry
            </Btn>
          </div>
        )}
        {sessionState === "empty" && (
          <p className="px-2 text-xs text-slate-400" data-testid="assistant-conversations-empty">No conversations yet.</p>
        )}
        {(sessionState === "items" || (sessionState === "error" && sessions.length > 0)) && sessions.map((s) => (
          <div key={s.id} className={`group flex items-center gap-2 rounded-lg px-2 py-2 cursor-pointer text-sm ${active === s.id ? "bg-blue-50 text-primary" : "hover:bg-slate-50 text-slate-600"}`} onClick={() => onPick(s.id)} data-testid={`chat-session-${s.id}`}>
            <MessageSquare size={14} className="shrink-0" />
            <div className="flex-1 min-w-0"><p className="truncate font-semibold">{s.title}</p><p className="text-[10px] text-slate-400">{fmtDateTime(s.updated_at)}</p></div>
            <button onClick={(e) => { e.stopPropagation(); onDelete(s.id); }} className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-600" data-testid={`delete-chat-${s.id}`}><Trash2 size={13} /></button>
          </div>))}
      </div>
    </Card>
  );
}

function VoiceOrb({ status }) {
  const ticks = Array.from({ length: 72 }, (_, index) => {
    const angle = (index * 5 - 90) * (Math.PI / 180);
    const major = index % 6 === 0;
    const inner = major ? 123 : 129;
    const outer = 142;
    return {
      x1: 160 + Math.cos(angle) * inner,
      y1: 160 + Math.sin(angle) * inner,
      x2: 160 + Math.cos(angle) * outer,
      y2: 160 + Math.sin(angle) * outer,
      major,
    };
  });
  const particles = Array.from({ length: 66 }, (_, index) => {
    const angle = index * 2.399;
    const radius = 145 + ((index * 17) % 38);
    return {
      cx: 160 + Math.cos(angle) * radius,
      cy: 160 + Math.sin(angle) * radius,
      r: index % 9 === 0 ? 1.5 : 0.7,
      opacity: 0.18 + ((index * 13) % 60) / 100,
    };
  });

  return (
    <div
      className={`assistant-hud assistant-hud-${status} relative aspect-square w-full max-w-[min(74vw,390px)]`}
      role="img"
      aria-label={status === "listening" ? "Assistant is listening" : status === "speaking" ? "Assistant is speaking" : "Assistant voice interface"}
      data-testid="assistant-voice-orb"
    >
      <svg viewBox="0 0 320 320" className="h-full w-full overflow-visible" aria-hidden="true">
        <defs>
          <radialGradient id="hud-space" cx="50%" cy="48%" r="64%">
            <stop offset="0" stopColor="#0d2735" />
            <stop offset=".62" stopColor="#07131e" />
            <stop offset="1" stopColor="#101a22" />
          </radialGradient>
          <radialGradient id="hud-glass" cx="36%" cy="28%" r="78%">
            <stop offset="0" stopColor="#b6f7ff" stopOpacity=".28" />
            <stop offset=".32" stopColor="#208ab5" stopOpacity=".12" />
            <stop offset="1" stopColor="#06121c" stopOpacity=".88" />
          </radialGradient>
          <linearGradient id="hud-cyan-ring" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#dbffff" />
            <stop offset=".35" stopColor="#63e4ff" />
            <stop offset=".7" stopColor="#168ac3" />
            <stop offset="1" stopColor="#b8ffff" />
          </linearGradient>
          <filter id="hud-soft-glow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <filter id="hud-core-glow" x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="12" />
          </filter>
          <pattern id="hud-microdots" width="5" height="5" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r=".65" fill="#70dfff" opacity=".58" />
          </pattern>
        </defs>
        <circle className="hud-aura" cx="160" cy="160" r="90" fill="#1fb9f3" opacity=".18" filter="url(#hud-core-glow)" />
        <g className="hud-particles" fill="#a5efff">
          {particles.map((particle, index) => <circle key={index} {...particle} />)}
        </g>
        <circle cx="160" cy="160" r="153" fill="none" stroke="#64dfff" strokeWidth="1" strokeDasharray="1 4" opacity=".34" />
        <g className="hud-rotor-slow">
          <circle cx="160" cy="160" r="144" fill="none" stroke="url(#hud-cyan-ring)" strokeWidth="2" strokeDasharray="142 13 61 19 94 18" opacity=".88" filter="url(#hud-soft-glow)" />
          <circle cx="160" cy="160" r="136" fill="none" stroke="#74e4ff" strokeWidth="1.2" strokeDasharray="1 4" opacity=".72" />
          <circle cx="160" cy="160" r="128" fill="none" stroke="#219ccf" strokeWidth="7" strokeDasharray="94 18 42 13 78 22 35 18" opacity=".8" />
        </g>
        <g className="hud-rotor-reverse">
          <circle cx="160" cy="160" r="119" fill="none" stroke="#a4f5ff" strokeWidth="1.3" strokeDasharray="58 16 28 20 85 15 38 25" opacity=".82" />
          <circle cx="160" cy="160" r="111" fill="none" stroke="#44bfe9" strokeWidth="2.5" strokeDasharray="4 32 68 19 18 25" opacity=".72" />
          <circle cx="160" cy="160" r="101" fill="none" stroke="#70ddff" strokeWidth="1" strokeDasharray="1 3" opacity=".58" />
        </g>
        <g stroke="#c3faff" strokeLinecap="round" filter="url(#hud-soft-glow)">
          {ticks.map((tick, index) => (
            <line key={index} x1={tick.x1} y1={tick.y1} x2={tick.x2} y2={tick.y2}
              strokeWidth={tick.major ? 1.7 : .8} opacity={tick.major ? .9 : .4} />
          ))}
        </g>
        <path d="M66 109 A111 111 0 0 1 124 48" fill="none" stroke="#c1ffff" strokeWidth="3.2" strokeLinecap="round" filter="url(#hud-soft-glow)" />
        <path d="M195 43 A119 119 0 0 1 251 91" fill="none" stroke="#83ecff" strokeWidth="4" strokeLinecap="round" filter="url(#hud-soft-glow)" />
        <path d="M254 208 A108 108 0 0 1 212 261" fill="none" stroke="#63d9ff" strokeWidth="3.2" strokeLinecap="round" filter="url(#hud-soft-glow)" />
        <path d="M108 262 A116 116 0 0 1 61 214" fill="none" stroke="#6ee5ff" strokeWidth="2.4" strokeLinecap="round" filter="url(#hud-soft-glow)" />
        <g className="hud-rotor-fast">
          <circle cx="160" cy="160" r="94" fill="none" stroke="#65dfff" strokeWidth="1" opacity=".6" />
          <circle cx="160" cy="160" r="87" fill="none" stroke="url(#hud-cyan-ring)" strokeWidth="4" strokeDasharray="224 18 82 22 148 24" opacity=".94" filter="url(#hud-soft-glow)" />
          <circle cx="160" cy="160" r="80" fill="none" stroke="#9ef3ff" strokeWidth="1.5" strokeDasharray="3 5" opacity=".8" />
        </g>
        <circle cx="160" cy="160" r="75" fill="url(#hud-space)" stroke="#77e4ff" strokeWidth="1.5" filter="url(#hud-soft-glow)" />
        <circle cx="160" cy="160" r="70" fill="url(#hud-glass)" />
        <circle cx="160" cy="160" r="67" fill="url(#hud-microdots)" opacity=".7" />
        <circle cx="160" cy="160" r="57" fill="none" stroke="#65c7e7" strokeWidth="1" strokeDasharray="2 3" opacity=".46" />
        <ellipse cx="145" cy="127" rx="40" ry="17" fill="#b9f8ff" opacity=".1" transform="rotate(-32 145 127)" />
        <circle cx="160" cy="160" r="48" fill="#07131e" opacity=".52" />
        <path d="M151 160h18M160 151v18" stroke="#71e7ff" strokeWidth="1" opacity=".42" />
      </svg>
    </div>
  );
}

function InvoicePreview({ invoice }) {
  if (!invoice) return null;
  const fallbackCustomer = {
    phone: invoice.customer_phone || "",
    city: invoice.customer_city || "",
    address: invoice.customer_address || "",
    email: invoice.customer_email || "",
  };
  const [documentContext, setDocumentContext] = useState({
    customer: fallbackCustomer,
    settings: {},
    printTemplate: null,
    loading: true,
    error: "",
  });

  useEffect(() => {
    let active = true;
    setDocumentContext({
      customer: fallbackCustomer,
      settings: {},
      printTemplate: null,
      loading: true,
      error: "",
    });
    const customerRequest = invoice.customer_id && !invoice.customer_deleted
      ? api.getUncached(`/customers/${invoice.customer_id}`)
      : Promise.resolve(fallbackCustomer);
    Promise.allSettled([
      api.getUncached("/settings"),
      api.getUncached("/print-templates"),
      customerRequest,
    ]).then(([settingsResult, templateResult, customerResult]) => {
      if (!active) return;
      const failures = [settingsResult, templateResult, customerResult]
        .filter((result) => result.status === "rejected")
        .map((result) => apiError(result.reason));
      setDocumentContext({
        settings: settingsResult.status === "fulfilled" ? settingsResult.value : {},
        printTemplate: templateResult.status === "fulfilled" ? templateResult.value : null,
        customer: customerResult.status === "fulfilled"
          ? { ...fallbackCustomer, ...customerResult.value }
          : fallbackCustomer,
        loading: false,
        error: failures.join(" "),
      });
    });
    return () => { active = false; };
  }, [invoice.id, invoice.customer_id, invoice.customer_deleted]);

  const totals = {
    subtotal: Number(invoice.subtotal) || 0,
    tax: Number(invoice.tax_amount) || 0,
    total: Number(invoice.total) || 0,
    outstanding: Number(invoice.outstanding) || 0,
  };
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-cyan-100 bg-white text-slate-900 shadow-2xl" data-testid="assistant-voice-invoice">
      {documentContext.loading && <p className="px-4 pt-3 text-xs text-slate-500" role="status">Loading invoice details…</p>}
      {documentContext.error && <p className="px-4 pt-3 text-xs text-amber-700" role="status">Some invoice details could not be loaded: {documentContext.error}</p>}
      <div className="min-h-0 flex-1 overflow-auto p-3">
        <InvoiceDocument
          inv={invoice}
          totals={totals}
          customer={documentContext.customer}
          settings={documentContext.settings}
          previousInvoices={invoice.previous_invoices_pending || []}
          customerBalanceBeforeInvoice={Number(invoice.customer_balance_before_invoice) || 0}
          showCustomerBalance={invoice.include_previous_balance !== false
            && invoice.customer_balance_before_invoice != null}
          printTemplate={documentContext.printTemplate}
        />
        {invoice.payment_records?.length > 0 && (
          <section className="mx-auto mt-4 w-[794px] border-t border-slate-300 bg-white p-5 text-sm">
            <h3 className="mb-2 font-bold">Payments recorded</h3>
            <div className="space-y-2">
              {invoice.payment_records.map((payment) => (
                <div key={payment.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2">
                  <span>{fmtDate(payment.date)}{payment.method ? ` · ${payment.method}` : ""}</span>
                  <span className="font-semibold">{fmtMoney(payment.amount)}</span>
                  {(payment.reference || payment.notes) && (
                    <span className="w-full text-xs text-slate-500">{[payment.reference, payment.notes].filter(Boolean).join(" · ")}</span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function DailyRecordTable({ result }) {
  const { resource, record } = result;
  const headings = {
    expenses_today: "Today's expenses",
    invoices_today: "Today's invoices",
    payments_today: "Today's payments",
    latest_payment: "Latest recorded payment",
  };
  const rows = record.records || [];
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-cyan-100 bg-white text-slate-900 shadow-2xl" data-testid={`assistant-voice-${resource}`}>
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 px-5 py-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-700">{headings[resource] || "ERP records"}</p>
          <h3 className="mt-1 text-lg font-bold">{fmtDate(record.date)}</h3>
        </div>
        <span className="text-sm text-slate-500">{rows.length} record{rows.length === 1 ? "" : "s"}</span>
      </header>
      <div className="max-h-[58vh] overflow-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500">
            {resource === "expenses_today" ? (
              <tr><th className="px-3 py-2">Expense</th><th className="px-3 py-2">Category / Payment</th><th className="px-3 py-2">Reference</th><th className="px-3 py-2 text-right">Amount</th></tr>
            ) : resource === "invoices_today" ? (
              <tr><th className="px-3 py-2">Invoice / Date</th><th className="px-3 py-2">Customer / Items</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Total / Balance</th></tr>
            ) : (
              <tr><th className="px-3 py-2">Payment / Date</th><th className="px-3 py-2">Customer / Invoice</th><th className="px-3 py-2">Method / Reference</th><th className="px-3 py-2 text-right">Amount</th></tr>
            )}
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.id || index} className="border-t border-slate-100 align-top">
                {resource === "expenses_today" ? <>
                  <td className="px-3 py-3"><p className="font-semibold">{row.description || "Expense"}</p><p className="text-xs text-slate-500">{fmtDate(row.date)}</p>{row.notes && <p className="mt-1 whitespace-pre-wrap text-xs text-slate-500">{row.notes}</p>}</td>
                  <td className="px-3 py-3">{row.category || "General"}<p className="text-xs text-slate-500">{row.payment_method || "—"}{row.destination_city ? ` · ${row.destination_city}` : ""}</p></td>
                  <td className="px-3 py-3">{row.reference || "—"}</td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums">{fmtMoney(row.amount)}</td>
                </> : resource === "invoices_today" ? <>
                  <td className="px-3 py-3"><p className="font-semibold">{row.number || "Draft invoice"}</p><p className="text-xs text-slate-500">{fmtDate(row.date)}{row.due_date ? ` · Due ${fmtDate(row.due_date)}` : ""}</p></td>
                  <td className="px-3 py-3"><p>{row.customer_name || "—"}</p><p className="mt-1 max-w-xs whitespace-pre-wrap text-xs text-slate-500">{(row.items || []).map((item) => `${item.qty ?? 0} × ${[item.category || item.description, item.size].filter(Boolean).join(" ")}`).join("\n") || "No item lines"}</p></td>
                  <td className="px-3 py-3">{row.status || "—"}<p className="text-xs text-slate-500">{row.payment_terms || ""}</p></td>
                  <td className="px-3 py-3 text-right tabular-nums"><p className="font-semibold">{fmtMoney(row.total)}</p><p className="text-xs text-slate-500">Paid {fmtMoney(row.amount_paid)} · Due {fmtMoney(row.outstanding)}</p></td>
                </> : <>
                  <td className="px-3 py-3"><p className="font-semibold">{row.invoice_number || "Payment"}</p><p className="text-xs text-slate-500">{fmtDate(row.date)}</p></td>
                  <td className="px-3 py-3">{row.customer_name || "—"}<p className="text-xs text-slate-500">{row.express ? "Express invoice" : ""}</p></td>
                  <td className="px-3 py-3">{row.method || "—"}<p className="text-xs text-slate-500">{row.reference || row.receiving_on || "—"}</p>{row.notes && <p className="mt-1 text-xs text-slate-500">{row.notes}</p>}</td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums">{fmtMoney(row.amount)}</td>
                </>}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="p-6 text-center text-sm text-slate-500">No records found for this date.</p>}
      </div>
      {resource !== "latest_payment" && (
        <footer className="flex justify-between border-t border-slate-200 bg-slate-50 px-5 py-3 text-sm font-bold">
          <span>Total</span><span>{fmtMoney(record.total_amount)}</span>
        </footer>
      )}
    </section>
  );
}

function DailyRecordsPreview({ result }) {
  if (result.resource === "today_financial_records") {
    return (
      <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto" data-testid="assistant-voice-today-records">
        {result.record.sections.map((section) => <DailyRecordTable key={section.resource} result={section} />)}
      </div>
    );
  }
  return <DailyRecordTable result={result} />;
}

function ErpRecordPreview({ result }) {
  if (!result?.record) return null;
  const { resource, record } = result;
  if (resource === "invoice") return <InvoicePreview invoice={record} />;
  if (resource === "price_list") {
    const prices = record.prices || [];
    return (
      <article className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-cyan-100 bg-white text-slate-900 shadow-2xl" data-testid="assistant-voice-price-list">
        <header className="border-b border-slate-200 px-5 py-4">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-700">ERP price list</p>
          <h3 className="mt-1 text-xl font-bold">Zone 1 and Zone 2</h3>
        </header>
        <div className="grid min-h-0 flex-1 gap-4 overflow-auto p-4 xl:grid-cols-2">
          {[1, 2].map((zone) => {
            const rows = prices
              .filter((item) => Number(item.zone) === zone)
              .sort((first, second) =>
                String(first.category).localeCompare(String(second.category))
                || String(first.size).localeCompare(String(second.size), undefined, { numeric: true })
              );
            return (
              <section key={zone} className="min-w-0">
                <h4 className="mb-2 font-semibold">Zone {zone}</h4>
                <table className="w-full border-collapse text-left text-sm">
                  <thead><tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2 pr-2">Category</th><th className="px-2 py-2">Size</th><th className="py-2 pl-2 text-right">Price</th>
                  </tr></thead>
                  <tbody>{rows.map((item, index) => (
                    <tr key={`${item.category}-${item.size}-${index}`} className="border-b border-slate-100">
                      <td className="py-2 pr-2 font-medium">{item.category || "—"}</td>
                      <td className="px-2 py-2">{item.size || "—"}</td>
                      <td className="py-2 pl-2 text-right tabular-nums">
                        {item.price == null || item.confirmed === false ? "Not configured" : fmtMoney(item.price)}
                      </td>
                    </tr>
                  ))}</tbody>
                </table>
                {!rows.length && <p className="py-3 text-sm text-slate-500">No configured prices.</p>}
              </section>
            );
          })}
        </div>
      </article>
    );
  }
  if (["expenses_today", "invoices_today", "payments_today", "latest_payment", "today_financial_records"].includes(resource)) {
    return <DailyRecordsPreview result={result} />;
  }

  const titles = {
    expense: "Latest expense",
    order: "Latest order",
    grv: "Latest GRV",
    employee_salary: "Employee salary",
  };
  const heading = resource === "expense"
    ? record.description || "Expense"
    : resource === "order"
      ? record.reference || "Order"
      : resource === "grv"
        ? record.grv_number || "GRV"
        : record.name || "Employee";
  const details = resource === "expense"
    ? [["Date", fmtDate(record.date)], ["Category", record.category], ["Payment", record.payment_method]]
    : resource === "order"
      ? [["Customer", record.customer_name], ["Status", record.status], ["Priority", record.priority], ["Destination", record.destination], ["Expected date", fmtDate(record.expected_ship_date)]]
      : resource === "grv"
        ? [["Supplier", record.supplier_name], ["Received", fmtDate(record.received_date)], ["Status", record.status], ["Purpose", record.purpose]]
        : [["Period", `${fmtDate(record.period_start)} – ${fmtDate(record.period_end)}`], ["Department", record.department], ["Pay frequency", record.pay_frequency]];

  return (
    <article className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-cyan-100 bg-white text-slate-900 shadow-2xl" data-testid={`assistant-voice-${resource}`}>
      <header className="border-b border-slate-200 px-5 py-4">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-700">{titles[resource] || "ERP record"}</p>
        <h3 className="mt-1 text-xl font-bold">{heading}</h3>
        {resource === "employee_salary" && <p className="mt-1 text-sm text-slate-600">{record.department || "Employee"}</p>}
      </header>
      <div className="grid grid-cols-2 gap-3 border-b border-slate-100 px-5 py-4 text-sm sm:grid-cols-3">
        {details.map(([label, value]) => (
          <div key={label}><p className="text-xs text-slate-500">{label}</p><p className="font-medium">{value || "—"}</p></div>
        ))}
      </div>
      {(resource === "order" || resource === "grv") && (
        <div className="min-h-0 flex-1 overflow-auto p-5">
          {resource === "order" && record.products && <p className="whitespace-pre-wrap text-sm text-slate-700">{record.products}</p>}
          {record.items?.length > 0 && (
            <table className="w-full border-collapse text-left text-sm">
              <thead><tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2 pr-2">Product</th><th className="py-2 px-2 text-right">Quantity</th>
              </tr></thead>
              <tbody>{record.items.map((item, index) => (
                <tr key={`${item.product || item.description || "item"}-${index}`} className="border-b border-slate-100">
                  <td className="py-3 pr-2 font-medium">{[item.product || item.description || item.category, item.size].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="py-3 px-2 text-right tabular-nums">{item.accepted_quantity ?? item.quantity ?? item.qty ?? "—"}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
          {resource === "grv" && !record.items?.length && <p className="text-sm text-slate-500">No GRV lines are available.</p>}
        </div>
      )}
      <footer className="border-t border-slate-200 bg-slate-50 px-5 py-4">
        {resource === "expense" && <div className="flex justify-between text-base font-bold"><span>Amount</span><span>{fmtMoney(record.amount)}</span></div>}
        {resource === "order" && <p className="text-sm text-slate-600">{record.created_at ? `Created ${fmtDate(record.created_at)}` : ""}</p>}
        {resource === "grv" && <div className="flex justify-between text-base font-bold"><span>Total</span><span>{fmtMoney(record.total_including_vat)}</span></div>}
        {resource === "employee_salary" && (
          <div className="space-y-2 text-sm">
            {record.salary_rate_missing && <p className="text-amber-700">A salary rate is not configured for this employee.</p>}
            <div className="flex justify-between"><span className="text-slate-600">Gross salary</span><span>{fmtMoney(record.gross_salary)}</span></div>
            <div className="flex justify-between"><span className="text-slate-600">Cuts</span><span>{fmtMoney(record.cut)}</span></div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold"><span>Net salary</span><span>{fmtMoney(record.net_salary)}</span></div>
          </div>
        )}
      </footer>
    </article>
  );
}

function OrderDraftPreview({
  draft,
  missing,
  processing,
  submitting,
  stage,
  onSubmit,
  onCancelDraft,
}) {
  const items = draft?.items || [];
  return (
    <div className="space-y-3 rounded-xl border border-cyan-100 bg-white p-4 text-slate-800" data-testid="assistant-order-draft-preview">
      <header>
        <h2 className="font-bold">Bozza ordine</h2>
        <p className="mt-1 text-xs text-slate-500">
          {processing
            ? "Sto interpretando i dati..."
            : stage === "ready" && !missing.length
              ? "Controlla cliente, prodotti e quantità; Submit ordine crea l'ordine e Cancel annulla la bozza."
              : "Completa cliente, prodotto/misura, categoria e quantità; l'ordine viene creato solo dopo la tua conferma."}
        </p>
      </header>
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Cliente</p>
        <p className="mt-1 text-sm">{draft?.customer_name || "Da specificare"}</p>
      </div>
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Prodotti</p>
        {items.length ? (
          <ul className="mt-1 space-y-1 text-sm">
            {items.map((item, index) => (
              <li key={`${item.category}-${item.size}-${index}`}>
                {Number(item.qty) > 0 ? `${item.qty} x ` : "Quantità da specificare — "}
                {[item.category, item.size].filter(Boolean).join(" ") || "Prodotto da specificare"}
              </li>
            ))}
          </ul>
        ) : <p className="mt-1 text-sm text-slate-500">Da specificare</p>}
      </div>
      {draft?.notes && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Note</p>
          <p className="mt-1 text-sm">{draft.notes}</p>
        </div>
      )}
      {!!missing.length && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Mancano: {missing.join(", ")}.
        </p>
      )}
      <div className="flex gap-2">
        <Btn
          type="button"
          onClick={onSubmit}
          disabled={processing || submitting || !!missing.length}
          className="flex-1"
          data-testid="assistant-order-submit-btn"
        >
          {submitting ? "Invio ordine..." : "Submit ordine"}
        </Btn>
        <Btn
          type="button"
          variant="outline"
          onClick={onCancelDraft}
          disabled={processing || submitting}
          className="flex-1"
          data-testid="assistant-order-cancel-btn"
        >
          Cancel
        </Btn>
      </div>
    </div>
  );
}

export default function Assistant() {
  const [sessionsRequest, setSessionsRequest] = useState({ items: [], loading: true, error: "" });
  const [sid, setSid] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [agentStatus, setAgentStatus] = useState(null);
  const [voiceMode, setVoiceMode] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState("ready");
  const [voiceError, setVoiceError] = useState("");
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const [voiceRecord, setVoiceRecord] = useState(null);
  const [invoiceDraftOpen, setInvoiceDraftOpen] = useState(false);
  const [invoiceDraftProcessing, setInvoiceDraftProcessing] = useState(false);
  const [invoiceDraftCommand, setInvoiceDraftCommand] = useState(null);
  const [invoiceDraftSnapshot, setInvoiceDraftSnapshot] = useState(null);
  const [invoiceDraftReady, setInvoiceDraftReady] = useState(false);
  const [invoiceDraftMissing, setInvoiceDraftMissing] = useState([]);
  const [invoiceDraftStage, setInvoiceDraftStage] = useState("closed");
  const [invoiceDraftSubmitRequest, setInvoiceDraftSubmitRequest] = useState(0);
  const [orderDraftOpen, setOrderDraftOpen] = useState(false);
  const [orderDraftProcessing, setOrderDraftProcessing] = useState(false);
  const [orderDraftSubmitting, setOrderDraftSubmitting] = useState(false);
  const [orderDraftSnapshot, setOrderDraftSnapshot] = useState(null);
  const [orderDraftMissing, setOrderDraftMissing] = useState([]);
  const [orderDraftStage, setOrderDraftStage] = useState("closed");
  const [speechVoices, setSpeechVoices] = useState([]);
  const [voicePreferences, setVoicePreferences] = useState(DEFAULT_VOICE_PREFERENCES);
  const [voicePreferencesLoaded, setVoicePreferencesLoaded] = useState(false);
  const endRef = useRef(null);
  const recognitionRef = useRef(null);
  const startRecognitionRef = useRef(null);
  const handleVoiceTranscriptRef = useRef(null);
  const sendRef = useRef(null);
  const confirmActionRef = useRef(null);
  const cancelActionRef = useRef(null);
  const voiceModeRef = useRef(false);
  const voiceSpeakingRef = useRef(false);
  const speechGenerationRef = useRef(0);
  const voiceTranscriptBufferRef = useRef("");
  const voiceTranscriptTimerRef = useRef(null);
  const busyRef = useRef(false);
  const voiceErrorRef = useRef("");
  const responseLanguageRef = useRef("it");
  const sendGenerationRef = useRef(0);
  const generationAbortRef = useRef(null);
  const invoiceDraftAbortRef = useRef(null);
  const invoiceDraftSnapshotRef = useRef(null);
  const orderDraftAbortRef = useRef(null);
  const orderDraftSnapshotRef = useRef(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const updateInvoiceDraftSnapshot = useCallback((draft) => {
    const snapshot = draft ? { ...draft, items: (draft.items || []).map((item) => ({ ...item })) } : null;
    if (JSON.stringify(snapshot) !== JSON.stringify(invoiceDraftSnapshotRef.current)) {
      setInvoiceDraftStage((current) => current === "review" ? "ready" : current);
    }
    invoiceDraftSnapshotRef.current = snapshot;
    setInvoiceDraftSnapshot(snapshot);
  }, []);
  const handleInvoiceDraftReadinessChange = useCallback(({ ready, missing }) => {
    setInvoiceDraftMissing(missing);
    if (!ready) return;
    setInvoiceDraftReady(true);
    setInvoiceDraftStage((current) => current === "collecting" ? "ready" : current);
  }, []);
  const updateOrderDraftSnapshot = useCallback((draft) => {
    const snapshot = draft
      ? { ...draft, items: (draft.items || []).map((item) => ({ ...item })) }
      : null;
    orderDraftSnapshotRef.current = snapshot;
    setOrderDraftSnapshot(snapshot);
  }, []);
  const requestInvoiceDraftSubmission = useCallback(() => {
    setInvoiceDraftStage("submitting");
    setVoiceStatus("thinking");
    setInvoiceDraftSubmitRequest((revision) => revision + 1);
  }, []);
  const loadSessions = ({ showLoading = true } = {}) => loadListRequest({
    request: () => api.get("/assistant/sessions"),
    setState: setSessionsRequest,
    errorMessage: apiError,
    showLoading,
  });
  useEffect(() => { void loadSessions(); }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(VOICE_PREFERENCES_KEY) || "{}");
      setVoicePreferences({
        voiceURI: typeof saved.voiceURI === "string" ? saved.voiceURI : DEFAULT_VOICE_PREFERENCES.voiceURI,
        recognitionLanguage: ["it-IT", "en-US", "ur-PK"].includes(saved.recognitionLanguage)
          ? saved.recognitionLanguage
          : DEFAULT_VOICE_PREFERENCES.recognitionLanguage,
        rate: Number.isFinite(saved.rate) ? Math.min(1.3, Math.max(0.7, saved.rate)) : DEFAULT_VOICE_PREFERENCES.rate,
        pitch: Number.isFinite(saved.pitch) ? Math.min(1.4, Math.max(0.7, saved.pitch)) : DEFAULT_VOICE_PREFERENCES.pitch,
        volume: Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : DEFAULT_VOICE_PREFERENCES.volume,
      });
    } catch (error) {
      toast.error(`Impossibile caricare le preferenze vocali: ${error.message}`);
    } finally {
      setVoicePreferencesLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!voicePreferencesLoaded) return;
    try {
      window.localStorage.setItem(VOICE_PREFERENCES_KEY, JSON.stringify(voicePreferences));
    } catch (error) {
      toast.error(`Impossibile salvare le preferenze vocali: ${error.message}`);
    }
  }, [voicePreferences, voicePreferencesLoaded]);

  useEffect(() => {
    if (!("speechSynthesis" in window)) return undefined;
    const refreshVoices = () => {
      setSpeechVoices(window.speechSynthesis.getVoices());
    };
    refreshVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", refreshVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", refreshVoices);
    };
  }, []);

  useEffect(() => {
    if (!voicePreferencesLoaded || !speechVoices.length) return;
    const language = voicePreferences.recognitionLanguage;
    const matchingVoice = speechVoices.some((voice) =>
      voice.voiceURI === voicePreferences.voiceURI
      && String(voice.lang || "").toLowerCase().startsWith(language.slice(0, 2).toLowerCase())
    );
    if (!matchingVoice) {
      setVoicePreferences((current) => ({
        ...current,
        voiceURI: preferredSpeechVoice(speechVoices, language)?.voiceURI || "",
      }));
    }
  }, [speechVoices, voicePreferences.recognitionLanguage, voicePreferences.voiceURI, voicePreferencesLoaded]);

  useEffect(() => {
    voiceModeRef.current = voiceMode;
    if (!voiceMode) return undefined;

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceStatus("error");
      setVoiceError("Il riconoscimento vocale non è supportato da questo browser. Prova con Chrome.");
      voiceErrorRef.current = "unsupported";
      return undefined;
    }

    let recognition;
    try {
      recognition = new SpeechRecognition();
    } catch {
      setVoiceStatus("error");
      setVoiceError("Impossibile inizializzare il riconoscimento vocale.");
      voiceErrorRef.current = "initialization-failed";
      return undefined;
    }
    recognition.lang = voicePreferences.recognitionLanguage;
    recognition.continuous = true;
    recognition.interimResults = true;
    let disposed = false;
    let restartTimer;

    const startListening = () => {
      if (disposed || !voiceModeRef.current || busyRef.current || voiceSpeakingRef.current || voiceErrorRef.current) return;
      try {
        recognition.start();
      } catch (error) {
        if (error?.name !== "InvalidStateError") {
          setVoiceError("Impossibile avviare il microfono. Controlla i permessi del browser.");
          voiceErrorRef.current = "start-failed";
          setVoiceStatus("error");
        }
      }
    };

    startRecognitionRef.current = startListening;
    recognitionRef.current = recognition;
    recognition.onstart = () => {
      if (!voiceSpeakingRef.current) setVoiceStatus("listening");
      setVoiceError("");
      voiceErrorRef.current = "";
    };
    recognition.onerror = (event) => {
      if (event.error === "no-speech") {
        setVoiceStatus(voiceSpeakingRef.current ? "speaking" : "ready");
        return;
      }
      const message = event.error === "not-allowed" || event.error === "service-not-allowed"
        ? "Consenti l'accesso al microfono nelle impostazioni del browser."
        : `Riconoscimento vocale non disponibile (${event.error}).`;
      setVoiceError(message);
      voiceErrorRef.current = event.error || "recognition-error";
      setVoiceStatus("error");
    };
    recognition.onresult = (event) => {
      const results = Array.from(event.results)
        .slice(event.resultIndex)
        .filter((result) => result[0]?.transcript?.trim());
      const finalTranscript = results
        .filter((result) => result.isFinal)
        .map((result) => result[0].transcript)
        .join(" ")
        .trim();
      if (busyRef.current || voiceSpeakingRef.current || !finalTranscript) return;
      voiceTranscriptBufferRef.current = [
        voiceTranscriptBufferRef.current,
        finalTranscript,
      ].filter(Boolean).join(" ");
      window.clearTimeout(voiceTranscriptTimerRef.current);
      voiceTranscriptTimerRef.current = window.setTimeout(() => {
        const transcript = voiceTranscriptBufferRef.current.trim();
        voiceTranscriptBufferRef.current = "";
        voiceTranscriptTimerRef.current = null;
        if (transcript && voiceModeRef.current && !busyRef.current) {
          void handleVoiceTranscriptRef.current?.(transcript);
        }
      }, 1500);
    };
    recognition.onend = () => {
      if (disposed || !voiceModeRef.current || busyRef.current || voiceSpeakingRef.current || voiceErrorRef.current) return;
      restartTimer = window.setTimeout(startListening, 500);
    };
    startListening();

    return () => {
      disposed = true;
      window.clearTimeout(restartTimer);
      window.clearTimeout(voiceTranscriptTimerRef.current);
      voiceTranscriptTimerRef.current = null;
      voiceTranscriptBufferRef.current = "";
      recognition.onresult = null;
      recognition.onend = null;
      recognition.onerror = null;
      try {
        recognition.stop();
      } catch {
        // The recognition service may already have stopped.
      }
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      if (startRecognitionRef.current === startListening) startRecognitionRef.current = null;
    };
  }, [voiceMode, voicePreferences.recognitionLanguage]);

  useEffect(() => {
    if (!voiceMode || busy || voiceSpeaking || voiceError) return undefined;
    const timer = window.setTimeout(() => startRecognitionRef.current?.(), 350);
    return () => window.clearTimeout(timer);
  }, [voiceMode, busy, voiceSpeaking, voiceError]);

  const speakText = (text) => {
    const cleanText = String(text || "")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/[#*`_|]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleanText || !voiceModeRef.current) return Promise.resolve();
    const body = assistantReplyBody(cleanText);
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      const message = "La sintesi vocale non è supportata da questo browser.";
      setVoiceError(message);
      voiceErrorRef.current = "speech-unsupported";
      setVoiceStatus("error");
      return Promise.resolve();
    }

    const speechRequest = ++speechGenerationRef.current;
    voiceSpeakingRef.current = true;
    setVoiceSpeaking(true);
    setVoiceStatus("speaking");
    return new Promise((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (speechGenerationRef.current === speechRequest && voiceSpeakingRef.current) {
          voiceSpeakingRef.current = false;
          setVoiceSpeaking(false);
          setVoiceStatus("ready");
        }
        resolve();
      };
      try {
        recognitionRef.current?.stop();
      } catch (error) {
        if (error?.name !== "InvalidStateError") {
          toast.error("Impossibile mettere in pausa il microfono durante la risposta.");
        }
      }
      const responseLanguage = VOICE_LANGUAGES[responseLanguageRef.current] || VOICE_LANGUAGES.en;
      const selectedVoice = speechVoices.find((option) =>
        option.voiceURI === voicePreferences.voiceURI
        && String(option.lang || "").toLowerCase().startsWith(responseLanguage.prefix)
      );
      const voice = selectedVoice || preferredSpeechVoice(speechVoices, responseLanguage.tag);
      const createUtterance = (content) => {
        const utterance = new SpeechSynthesisUtterance(content);
        utterance.lang = responseLanguage.tag;
        if (voice) utterance.voice = voice;
        utterance.rate = voicePreferences.rate;
        utterance.pitch = voicePreferences.pitch;
        utterance.volume = voicePreferences.volume;
        return utterance;
      };
      const speakAnswer = () => {
        if (speechGenerationRef.current !== speechRequest || !voiceModeRef.current || !body) {
          finish();
          return;
        }
        const answer = createUtterance(body);
        answer.onend = finish;
        answer.onerror = finish;
        window.speechSynthesis.speak(answer);
      };
      const sir = createUtterance("Sir.");
      sir.onend = () => window.setTimeout(speakAnswer, 500);
      sir.onerror = finish;
      try {
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(sir);
      } catch (error) {
        setVoiceError("Impossibile riprodurre la risposta vocale.");
        voiceErrorRef.current = "speech-failed";
        setVoiceStatus("error");
        finish();
      }
    });
  };

  const handleInvoiceDraftSubmitState = useCallback((state) => {
    if (state === "additional_confirmation") {
      setInvoiceDraftStage("additional_confirmation");
      if (voiceModeRef.current) {
        const prompts = INVOICE_DRAFT_PROMPTS[responseLanguageRef.current] || INVOICE_DRAFT_PROMPTS.en;
        void speakText(prompts.additional);
      }
    }
    if (state === "blocked") {
      setInvoiceDraftStage("ready");
      if (voiceModeRef.current) {
        const prompts = INVOICE_DRAFT_PROMPTS[responseLanguageRef.current] || INVOICE_DRAFT_PROMPTS.en;
        void speakText(prompts.blocked);
      }
    }
  }, [speakText]);

  const handleInvoiceDraftSubmitted = async (invoice) => {
    setVoiceRecord({ resource: "invoice", record: invoice });
    closeInvoiceDraft();
    if (voiceModeRef.current) {
      const prompts = INVOICE_DRAFT_PROMPTS[responseLanguageRef.current] || INVOICE_DRAFT_PROMPTS.en;
      await speakText(prompts.submitted(invoice.number));
    }
  };

  const interruptSpeech = () => {
    if (!voiceSpeakingRef.current) return;
    voiceSpeakingRef.current = false;
    busyRef.current = false;
    window.speechSynthesis?.cancel();
    setVoiceSpeaking(false);
    setBusy(false);
    setVoiceStatus("ready");
    window.setTimeout(() => startRecognitionRef.current?.(), 350);
  };

  const closeInvoiceDraft = () => {
    invoiceDraftAbortRef.current?.abort();
    setInvoiceDraftProcessing(false);
    setInvoiceDraftOpen(false);
    setInvoiceDraftReady(false);
    setInvoiceDraftMissing([]);
    setInvoiceDraftStage("closed");
    setInvoiceDraftSubmitRequest(0);
    setInvoiceDraftCommand(null);
    updateInvoiceDraftSnapshot(null);
  };
  const closeOrderDraft = () => {
    orderDraftAbortRef.current?.abort();
    setOrderDraftProcessing(false);
    setOrderDraftSubmitting(false);
    setOrderDraftOpen(false);
    setOrderDraftMissing([]);
    setOrderDraftStage("closed");
    updateOrderDraftSnapshot(null);
  };
  const createOrderFromDraft = async (sessionId, draft) => {
    const proposed = await api.post("/assistant/local/tool", {
      session_id: sessionId,
      name: "create_order",
      arguments: {
        customer_name: draft.customer_name,
        items: draft.items.map((item) => ({
          category: normalizeAssistantOrderCategory(item.category),
          size: item.size,
          qty: Number(item.qty),
        })),
        notes: draft.notes || "",
      },
    });
    const pendingAction = proposed.events.find((event) => event.type === "pending_action");
    if (!pendingAction) {
      throw new Error(typeof proposed.result === "string"
        ? proposed.result
        : "Non è stato possibile preparare l'ordine.");
    }
    try {
      return await api.post(`/assistant/actions/${pendingAction.action_id}/confirm`);
    } catch (error) {
      try {
        await api.post(`/assistant/actions/${pendingAction.action_id}/cancel`);
      } catch (cancelError) {
        toast.error(`La proposta d'ordine potrebbe essere ancora in attesa: ${apiError(cancelError)}`);
      }
      throw error;
    }
  };
  const handleSubmitOrderDraft = async () => {
    if (busyRef.current || orderDraftSubmitting) return;
    const draft = orderDraftSnapshotRef.current;
    const readiness = getAssistantOrderDraftReadiness({
      customerName: draft?.customer_name,
      items: draft?.items || [],
    });
    setOrderDraftMissing(readiness.missing);
    if (!readiness.ready) return;
    if (!sid) {
      toast.error("La conversazione dell'ordine non è pronta. Invia di nuovo un dato dell'ordine e riprova.");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setOrderDraftSubmitting(true);
    setOrderDraftStage("submitting");
    if (voiceModeRef.current) setVoiceStatus("thinking");
    let preparedSessionId = null;
    let userMessage = "";
    let assistantMessage = "";
    try {
      const prepared = await api.post("/assistant/local/prepare", {
        message: "Submit order",
        session_id: sid,
        voice_mode: voiceModeRef.current,
      });
      setSid(prepared.session_id);
      preparedSessionId = prepared.session_id;
      userMessage = "Submit order";
      const result = await createOrderFromDraft(prepared.session_id, draft);
      const reference = result.result?.reference;
      assistantMessage = `Ordine creato${reference ? ` (${reference})` : ""}: ${result.summary}`;
      setMessages((items) => [
        ...items,
        { role: "user", content: userMessage },
        { role: "assistant", content: assistantMessage, withSirDelay: true },
      ]);
      closeOrderDraft();
      toast.success(assistantMessage);
      try {
        await api.post("/assistant/local/complete", {
          session_id: prepared.session_id,
          content: assistantMessage,
        });
        void loadSessions({ showLoading: false });
      } catch (error) {
        toast.error(`Ordine creato, ma la conversazione non è stata salvata: ${apiError(error)}`);
      }
      if (voiceModeRef.current) await speakText(assistantMessage);
    } catch (error) {
      toast.error(apiError(error));
      if (preparedSessionId) {
        assistantMessage = `Non sono riuscito a creare l'ordine: ${apiError(error)}`;
        setMessages((items) => [
          ...items,
          ...(userMessage ? [{ role: "user", content: userMessage }] : []),
          { role: "assistant", content: assistantMessage, withSirDelay: true },
        ]);
        try {
          await api.post("/assistant/local/complete", {
            session_id: preparedSessionId,
            content: assistantMessage,
          });
        } catch (saveError) {
          toast.error(`Esito dell'ordine non salvato nella conversazione: ${apiError(saveError)}`);
        }
      }
      if (voiceModeRef.current && assistantMessage) await speakText(assistantMessage);
    } finally {
      busyRef.current = false;
      setBusy(false);
      setOrderDraftSubmitting(false);
      setOrderDraftStage((current) => current === "submitting" ? "ready" : current);
      if (voiceModeRef.current) setVoiceStatus("ready");
    }
  };
  const openVoiceMode = () => {
    voiceErrorRef.current = "";
    voiceModeRef.current = true;
    setVoiceError("");
    setVoiceStatus("ready");
    setVoiceRecord(null);
    setInvoiceDraftCommand(null);
    setVoiceMode(true);
  };
  const closeVoiceMode = () => {
    voiceModeRef.current = false;
    voiceSpeakingRef.current = false;
    speechGenerationRef.current += 1;
    voiceErrorRef.current = "";
    try {
      recognitionRef.current?.stop();
    } catch (error) {
      if (error?.name !== "InvalidStateError") {
        toast.error("Impossibile chiudere correttamente il microfono.");
      }
    }
    window.speechSynthesis?.cancel();
    setVoiceSpeaking(false);
    setVoiceError("");
    setVoiceStatus("ready");
    setInvoiceDraftCommand(null);
    setVoiceMode(false);
  };

  const pick = async (id) => {
    if (busy) return;
    try { const s = await api.get(`/assistant/sessions/${id}`); setSid(id); setMessages(s.messages); } catch (e) { toast.error(apiError(e)); }
  };
  const confirmAction = async (actionId, speakResult = false) => {
    try {
      const result = await api.post(`/assistant/actions/${actionId}/confirm`);
      const orderDraftAction = messagesRef.current.some(
        (message) => message.pendingAction?.actionId === actionId && message.pendingAction?.orderDraft,
      );
      setMessages((items) => items.map((message) => message.pendingAction?.actionId === actionId
        ? { ...message, content: `${message.content}\n\nConfirmed: ${result.summary}`, pendingAction: null }
        : message));
      if (orderDraftAction) closeOrderDraft();
      toast.success("ERP action confirmed");
      await loadSessions({ showLoading: false });
      if (speakResult) {
        const language = VOICE_CONFIRMATION_PROMPTS[responseLanguageRef.current] || VOICE_CONFIRMATION_PROMPTS.en;
        await speakText(`${language.confirmed} ${result.summary}`);
      }
    } catch (error) {
      toast.error(apiError(error));
      if (speakResult) await speakText(`Non sono riuscito a confermare l'azione. ${apiError(error)}`);
    }
  };
  const cancelAction = async (actionId, speakResult = false) => {
    try {
      await api.post(`/assistant/actions/${actionId}/cancel`);
      const orderDraftAction = messagesRef.current.some(
        (message) => message.pendingAction?.actionId === actionId && message.pendingAction?.orderDraft,
      );
      setMessages((items) => items.map((message) => message.pendingAction?.actionId === actionId
        ? { ...message, content: `${message.content}\n\nCancelled.`, pendingAction: null }
        : message));
      if (orderDraftAction) setOrderDraftStage("ready");
      toast.success("ERP action cancelled");
      if (speakResult) {
        const language = VOICE_CONFIRMATION_PROMPTS[responseLanguageRef.current] || VOICE_CONFIRMATION_PROMPTS.en;
        await speakText(language.cancelled);
      }
    } catch (error) {
      toast.error(apiError(error));
      if (speakResult) await speakText(`Non sono riuscito ad annullare l'azione. ${apiError(error)}`);
    }
  };
  confirmActionRef.current = confirmAction;
  cancelActionRef.current = cancelAction;
  const remove = async (id) => {
    if (!window.confirm("Delete this conversation?")) return;
    try {
      await api.del(`/assistant/sessions/${id}`);
      if (id === sid) { setSid(null); setMessages([]); }
      await loadSessions({ showLoading: false });
    } catch (error) {
      toast.error(apiError(error));
    }
  };

  const send = async (text, { voice = false } = {}) => {
    const msg = (text ?? input).trim();
    if (!msg || busyRef.current) return;
    const language = detectAssistantLanguage(msg);
    responseLanguageRef.current = language;
    const pendingOrderAction = orderDraftStage === "proposed"
      ? [...messagesRef.current].reverse().find((message) => message.pendingAction?.orderDraft)?.pendingAction
      : null;
    if (pendingOrderAction) {
      const normalized = msg.toLocaleLowerCase("it-IT")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[.,!?;:]/g, "")
        .trim()
        .replace(/\s+/g, " ");
      const approve = new Set(["si", "conferma", "confermo", "approva", "approvo", "procedi", "esegui", "yes", "confirm", "approve", "go ahead", "submit", "submit order", "invia ordine", "salva ordine", "manda ordine", "conferma ordine", "confirm order"]);
      const cancel = new Set(["no", "annulla", "annullo", "cancella", "rifiuta", "cancel", "stop", "non confermo", "annulla ordine", "cancel order"]);
      if (approve.has(normalized) || cancel.has(normalized)) {
        setInput("");
        setMessages((items) => [...items, { role: "user", content: msg }]);
        if (approve.has(normalized)) await confirmAction(pendingOrderAction.actionId, voice);
        else await cancelAction(pendingOrderAction.actionId, voice);
        return;
      }
      await cancelAction(pendingOrderAction.actionId);
    }
    const invoiceConfirmation = invoiceDraftOpen
      ? classifyAssistantInvoiceConfirmation(msg)
      : null;
    if (invoiceConfirmation) {
      setInput("");
      const prompts = INVOICE_DRAFT_PROMPTS[language] || INVOICE_DRAFT_PROMPTS.en;
      const announce = async (content) => {
        setMessages((items) => [
          ...items,
          { role: "user", content: msg },
          { role: "assistant", content, withSirDelay: true },
        ]);
        if (voice) await speakText(content);
      };

      if (invoiceConfirmation === "review") {
        if (invoiceDraftStage === "collecting" || !invoiceDraftReady || invoiceDraftMissing.length) {
          const message = invoiceDraftMissing.length
            ? prompts.missing(invoiceDraftMissing)
            : "Sto ancora completando i dati della fattura. Riprova tra poco.";
          await announce(message);
          return;
        }
        if (invoiceDraftStage === "additional_confirmation") {
          await announce(prompts.additional);
          return;
        }
        if (invoiceDraftStage === "submitting") return;
        setInvoiceDraftStage("review");
        await announce(prompts.review);
        return;
      }

      if (invoiceConfirmation === "confirm") {
        if (invoiceDraftStage === "collecting" || !invoiceDraftReady || invoiceDraftMissing.length) {
          const message = language === "ur"
            ? prompts.missing
            : invoiceDraftMissing.length
              ? prompts.missing(invoiceDraftMissing)
              : "Sto ancora completando i dati della fattura. Riprova tra poco.";
          await announce(message);
          return;
        }
        if (invoiceDraftStage === "ready") {
          setInvoiceDraftStage("review");
          await announce(prompts.review);
          return;
        }
        if (invoiceDraftStage === "review") {
          setInvoiceDraftStage("submitting");
          setVoiceStatus("thinking");
          await announce(prompts.submitting);
          setInvoiceDraftSubmitRequest((revision) => revision + 1);
          return;
        }
        if (invoiceDraftStage === "additional_confirmation") {
          await announce(prompts.additional);
          return;
        }
        return;
      }

      if (invoiceDraftStage === "review") {
        setInvoiceDraftStage("ready");
        await announce(prompts.cancelled);
      } else if (invoiceDraftStage === "additional_confirmation") {
        await announce(prompts.additional);
      } else if (invoiceDraftStage !== "submitting") {
        closeInvoiceDraft();
        await announce(prompts.cancelled);
      }
      return;
    }

    if (invoiceDraftOpen && invoiceDraftStage === "submitting") return;
    if (invoiceDraftOpen && invoiceDraftStage === "additional_confirmation") {
      setInput("");
      const prompts = INVOICE_DRAFT_PROMPTS[language] || INVOICE_DRAFT_PROMPTS.en;
      const message = prompts.additional;
      setMessages((items) => [
        ...items,
        { role: "user", content: msg },
        { role: "assistant", content: message, withSirDelay: true },
      ]);
      if (voice) await speakText(message);
      return;
    }

    if (invoiceDraftOpen && invoiceDraftStage === "review") {
      setInvoiceDraftStage("ready");
    }
    const createsInvoiceDraft = isAssistantInvoiceDraftRequest(msg);
    const invoiceDraftFlow = invoiceDraftOpen || createsInvoiceDraft;
    const createsOrderDraft = !invoiceDraftFlow && isAssistantOrderDraftRequest(msg);
    const orderDraftFlow = !invoiceDraftFlow && (orderDraftOpen || createsOrderDraft);
    if (createsInvoiceDraft) {
      if (orderDraftOpen) closeOrderDraft();
      setInvoiceDraftOpen(true);
      setInvoiceDraftReady(false);
      setInvoiceDraftMissing([]);
      setInvoiceDraftStage("collecting");
      setInvoiceDraftSubmitRequest(0);
      setInvoiceDraftSnapshot(null);
      invoiceDraftSnapshotRef.current = null;
      setInvoiceDraftCommand(null);
    }
    if (createsOrderDraft) {
      setOrderDraftOpen(true);
      setOrderDraftMissing([]);
      setOrderDraftStage("collecting");
      updateOrderDraftSnapshot({ customer_name: "", notes: "", items: [] });
    }
    const requestId = sendGenerationRef.current + 1;
    const controller = new AbortController();
    sendGenerationRef.current = requestId;
    generationAbortRef.current = controller;
    busyRef.current = true;
    setInput(""); setBusy(true); setAgentStatus({ status: "Analyzing the request", step: 1, maxSteps: MAX_LOCAL_TOOL_ROUNDS });
    if (voice) {
      setVoiceStatus("thinking");
      setVoiceRecord(null);
    }
    setMessages((m) => [
      ...m,
      { role: "user", content: msg },
      { role: "assistant", content: "", withSirDelay: true },
    ]);
    const append = (t) => setMessages((m) => { const c = [...m]; c[c.length - 1] = { ...c[c.length - 1], content: c[c.length - 1].content + t }; return c; });
    let spokenReply = "";
    let pendingActionSummary = "";
    let preparedSessionId = null;
    let assistantReply = "";
    let invoiceDraftRequest = null;
    let invoiceDraftBaseline = null;
    let orderDraftRequest = null;
    let orderDraftBaseline = null;
    try {
      invalidateGetCache();
      const fastPath = invoiceDraftFlow || orderDraftFlow ? null : detectAssistantFastPath(msg);
      if (invoiceDraftFlow && !fastPath) {
        const draftController = new AbortController();
        invoiceDraftAbortRef.current = draftController;
        const currentDraft = invoiceDraftSnapshotRef.current || {};
        const draftForExtraction = {
          customer_name: currentDraft.customer_name || null,
          made_by: currentDraft.made_by || null,
          zone: currentDraft.zone === 1 || currentDraft.zone === 2 ? currentDraft.zone : null,
          destination: currentDraft.destination || null,
          notes: currentDraft.notes || null,
          items: (currentDraft.items || [])
            .filter((item) => (item.category && item.size) || item.description)
            .map(({ category, size, description, qty, unit_price }) => ({
              category: category || null,
              size: size || null,
              description: description || null,
              qty: Number(qty) > 0 ? Number(qty) : null,
              unit_price: Number(unit_price) > 0 ? Number(unit_price) : null,
            })),
        };
        invoiceDraftBaseline = draftForExtraction;
        setInvoiceDraftProcessing(true);
        invoiceDraftRequest = api.postUncached(
          "/assistant/gateway/invoice-draft",
          { message: msg, current_draft: draftForExtraction, language },
          { signal: draftController.signal },
        )
          .then((update) => {
            if (Object.keys(update || {}).length) {
              setInvoiceDraftCommand({ revision: requestId, update });
            }
            return update;
          })
          .catch((error) => {
            if (error?.name !== "CanceledError" && error?.code !== "ERR_CANCELED") {
              toast.error(`Non sono riuscito ad aggiornare la bozza invoice: ${apiError(error)}`);
            }
            throw error;
          })
          .finally(() => {
            if (invoiceDraftAbortRef.current === draftController) invoiceDraftAbortRef.current = null;
            setInvoiceDraftProcessing(false);
          });
      }
      if (orderDraftFlow && !fastPath) {
        const draftController = new AbortController();
        orderDraftAbortRef.current = draftController;
        const currentDraft = orderDraftSnapshotRef.current || {};
        orderDraftBaseline = {
          customer_name: currentDraft.customer_name || null,
          notes: currentDraft.notes || null,
          items: (currentDraft.items || []).map(({ category, size, qty }) => ({
            category: category || null,
            size: size || null,
            qty: Number(qty) > 0 ? Number(qty) : null,
          })),
        };
        setOrderDraftProcessing(true);
        orderDraftRequest = api.postUncached(
          "/assistant/gateway/order-draft",
          { message: msg, current_draft: orderDraftBaseline, language },
          { signal: draftController.signal },
        )
          .finally(() => {
            if (orderDraftAbortRef.current === draftController) orderDraftAbortRef.current = null;
            setOrderDraftProcessing(false);
          });
      }
      let prepared;
      let fastToolResult;
      if (invoiceDraftFlow || orderDraftFlow) {
        setAgentStatus({
          status: invoiceDraftFlow ? "Updating invoice draft" : "Updating order draft",
          step: 1,
          maxSteps: 1,
        });
        prepared = await api.post("/assistant/local/prepare", {
          message: msg,
          session_id: sid,
          voice_mode: voice,
        });
      } else if (fastPath) {
        setAgentStatus({ status: "Fast ERP lookup", step: 1, maxSteps: 1 });
        const toolName = fastPath.tool || ({
          create_expense: "create_expense",
          create_stock: "create_stock",
          show_record: "show_erp_record",
          stock_target: "search_stock",
        }[fastPath.type]);
        const fast = await api.post("/assistant/local/fast", {
          message: msg,
          session_id: sid,
          voice_mode: voice,
          ...(toolName ? {
            name: toolName,
            arguments: fastPath.type === "stock_target"
              ? { query: fastPath.arguments.product }
              : fastPath.arguments,
          } : {}),
        });
        prepared = { session_id: fast.session_id, messages: [], tools: [] };
        fastToolResult = fast;
      } else {
        prepared = null;
      }
      if (prepared) {
        setSid(prepared.session_id);
        preparedSessionId = prepared.session_id;
      }
      const applyToolEvent = (event, isOrderDraft = false) => {
        if (event.type === "report_ready") {
          downloadAssistantReportPdf(event.report)
            .then(() => toast.success(`PDF downloaded: ${event.report.title}`))
            .catch((error) => toast.error(error.message));
        } else if (event.type === "invoice_ready") {
          setVoiceRecord({ resource: "invoice", record: event.invoice });
        } else if (event.type === "record_ready") {
          setVoiceRecord(event.record);
        } else if (event.type === "pending_action") {
          pendingActionSummary = event.summary;
          setMessages((items) => {
            const result = [...items];
            const last = result.length - 1;
            const pendingAction = {
              actionId: event.action_id,
              rationale: event.rationale,
              ...(isOrderDraft ? { orderDraft: true } : {}),
            };
            const content = isOrderDraft
              ? `${event.summary}\n${(ORDER_DRAFT_PROMPTS[language] || ORDER_DRAFT_PROMPTS.en).review}`
              : `ERP action ready for confirmation:\n${event.summary}`;
            const message = {
              role: "assistant",
              content,
              pendingAction,
              withSirDelay: true,
            };
            if (last >= 0 && result[last]?.role === "assistant") result[last] = message;
            else result.push(message);
            return result;
          });
        }
      };

      if (orderDraftFlow) {
        const update = await orderDraftRequest;
        const nextDraft = {
          customer_name: typeof update?.customer_name === "string"
            ? update.customer_name
            : orderDraftBaseline.customer_name || "",
          notes: typeof update?.notes === "string"
            ? update.notes
            : orderDraftBaseline.notes || "",
          items: Array.isArray(update?.items)
            ? update.items.map((item) => ({
              category: normalizeAssistantOrderCategory(item.category || ""),
              size: item.size || "",
              qty: Number(item.qty) > 0 ? Number(item.qty) : "",
            }))
            : (orderDraftBaseline.items || []).map((item) => ({
              category: normalizeAssistantOrderCategory(item.category || ""),
              size: item.size || "",
              qty: Number(item.qty) > 0 ? Number(item.qty) : "",
            })),
        };
        updateOrderDraftSnapshot(nextDraft);
        const readiness = getAssistantOrderDraftReadiness({
          customerName: nextDraft.customer_name,
          items: nextDraft.items,
        });
        setOrderDraftMissing(readiness.missing);
        const prompts = ORDER_DRAFT_PROMPTS[language] || ORDER_DRAFT_PROMPTS.en;
        const itemSummary = nextDraft.items
          .map((item) => `${Number(item.qty) > 0 ? `${item.qty} x ` : ""}${[item.category, item.size].filter(Boolean).join(" ")}`)
          .filter(Boolean)
          .join("; ");
        const details = [
          nextDraft.customer_name ? `cliente ${nextDraft.customer_name}` : "",
          itemSummary ? `prodotti ${itemSummary}` : "",
        ].filter(Boolean).join("; ");
        if (!readiness.ready) {
          setOrderDraftStage("collecting");
          assistantReply = `${details ? `Bozza ordine: ${details}. ` : ""}${prompts.missing(readiness.missing)}`;
          spokenReply = assistantReply;
          append(assistantReply);
        } else if (!isAssistantOrderSubmitRequest(msg)) {
          setOrderDraftStage("ready");
          const recognizedChanges = Object.keys(update || {}).length > 0;
          assistantReply = recognizedChanges
            ? `${details ? `Bozza ordine: ${details}. ` : ""}${prompts.updated}`
            : prompts.noChange;
          spokenReply = assistantReply;
          append(assistantReply);
        } else {
          setOrderDraftStage("ready");
          assistantReply = prompts.review;
          spokenReply = assistantReply;
          append(assistantReply);
        }
      } else if (invoiceDraftFlow) {
        const update = await invoiceDraftRequest;
        const changedFields = getAssistantInvoiceDraftChangedFields(invoiceDraftBaseline, update);
        assistantReply = changedFields.length
          ? `Ho inserito nella bozza i dati riconosciuti: ${changedFields.join(", ")}. Controlla il modulo e dimmi cosa correggere; non invierò la fattura senza la tua conferma.`
          : createsInvoiceDraft
            ? "Ho aperto la bozza della fattura. Dimmi cliente, preparatore e almeno un prodotto con misura e quantità; puoi indicare tutto insieme. Se avevi già fornito qualche dato, ripeti solo quello che non vedi nel modulo. Non invierò la fattura senza la tua conferma."
            : "Non ho riconosciuto nuovi dati in questa frase. Non invierò la fattura; ripeti solo il dato che vuoi aggiungere o correggere.";
        spokenReply = assistantReply;
        append(assistantReply);
      } else if (fastPath) {
        if (fastPath.type === "greeting") {
          assistantReply = /^(hi|hello|hey)\b/i.test(msg.trim()) ? "Hello." : "Ciao.";
          spokenReply = assistantReply;
          append(assistantReply);
        } else {
          let toolResult = fastToolResult;
          toolResult.events.forEach(applyToolEvent);
          if (fastPath.type === "stock_target") {
            const normalizeStockText = (value) => String(value || "")
              .toLocaleLowerCase("it-IT")
              .replace(/\s+/g, "")
              .replace("×", "x");
            const searchError = typeof toolResult.result === "string"
              ? toolResult.result
              : "";
            const matches = (toolResult.result?.stock || []).filter((item) =>
              normalizeStockText(item.product) === normalizeStockText(fastPath.arguments.product)
              && normalizeStockText(item.size) === normalizeStockText(fastPath.arguments.size)
            );
            if (searchError) {
              assistantReply = searchError;
              spokenReply = assistantReply;
              append(assistantReply);
            } else if (matches.length !== 1) {
              assistantReply = matches.length
                ? "Ho trovato più prodotti con lo stesso nome e misura: specifica quale intendi."
                : `Non ho trovato ${fastPath.arguments.product} ${fastPath.arguments.size} nello stock.`;
              spokenReply = assistantReply;
              append(assistantReply);
            } else {
              const stock = matches[0];
              const difference = fastPath.arguments.target_quantity - Number(stock.current || 0);
              if (difference === 0) {
                assistantReply = `${stock.product} ${stock.size} è già a ${stock.current}.`;
                spokenReply = assistantReply;
                append(assistantReply);
              } else {
                toolResult = await api.post("/assistant/local/tool", {
                  session_id: prepared.session_id,
                  name: "stock_movement",
                  arguments: {
                    stock_id: stock.id,
                    type: difference > 0 ? "adjustment_in" : "adjustment_out",
                    quantity: Math.abs(difference),
                  },
                });
                toolResult.events.forEach(applyToolEvent);
              }
            }
          }
          const pendingAction = toolResult.events.find((event) => event.type === "pending_action");
          if (pendingAction) {
            assistantReply = `ERP action ready for confirmation:\n${pendingAction.summary}`;
            spokenReply = `Azione pronta per la conferma: ${pendingAction.summary}.`;
          } else if (!assistantReply) {
            if (fastPath.type === "price_list") {
              setVoiceRecord({ resource: "price_list", record: toolResult.result });
            }
            assistantReply = formatAssistantFastPathResult(fastPath, toolResult.result)
              || String(toolResult.result);
            spokenReply = fastPath.type === "price_list"
              ? "Ho mostrato nel pannello la lista completa dei prezzi per le zone 1 e 2."
              : assistantReply;
            append(assistantReply);
          }
        }
      } else {
        await streamBackendAssistant({
          message: msg,
          sessionId: sid,
          voiceMode: voice,
          language,
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === "session") {
              setSid(event.session_id);
            } else if (event.type === "agent_status") {
              setAgentStatus({
                status: event.status,
                step: event.step,
                maxSteps: event.max_steps,
                ...(event.tool ? { tool: event.tool } : {}),
                ...(event.done ? { done: true } : {}),
              });
            } else if (event.type === "status") {
              setAgentStatus({
                status: event.content,
                step: 1,
                maxSteps: MAX_LOCAL_TOOL_ROUNDS,
              });
            } else if (event.type === "delta") {
              append(event.content);
              assistantReply += event.content;
              spokenReply += event.content;
            } else if (["report_ready", "invoice_ready", "record_ready", "pending_action"].includes(event.type)) {
              applyToolEvent(event);
            }
          },
        });
      }

      if (prepared) {
        await api.post("/assistant/local/complete", {
          session_id: prepared.session_id,
          content: assistantReply,
        });
      }
      setAgentStatus({ status: "Task complete", step: MAX_LOCAL_TOOL_ROUNDS, maxSteps: MAX_LOCAL_TOOL_ROUNDS, done: true });
      void loadSessions({ showLoading: false });
      if (voice && voiceModeRef.current) {
        busyRef.current = false;
        setBusy(false);
        const voiceParts = [spokenReply.trim()];
        if (pendingActionSummary) {
          const prompts = VOICE_CONFIRMATION_PROMPTS[language] || VOICE_CONFIRMATION_PROMPTS.en;
          voiceParts.push(prompts.pending);
        }
        await speakText(voiceParts.filter(Boolean).join(" "));
      }
    } catch (e) {
      if (e?.name === "AbortError" || e?.name === "CanceledError" || e?.code === "ERR_CANCELED") {
        if (preparedSessionId) {
          try {
            await api.post("/assistant/local/complete", {
              session_id: preparedSessionId,
              content: assistantReply,
            });
            void loadSessions({ showLoading: false });
          } catch (saveError) {
            toast.error(`Risposta interrotta, ma non salvata: ${apiError(saveError)}`);
          }
        }
        setAgentStatus({ status: "Risposta interrotta", done: true });
        if (voice && voiceModeRef.current) setVoiceStatus("ready");
      } else {
        setMessages((m) => m.slice(0, -1));
        toast.error(e.message);
        setInput(msg);
        if (voice && voiceModeRef.current) await speakText(`Si è verificato un errore: ${e.message}`);
      }
    } finally {
      if (sendGenerationRef.current === requestId) {
        generationAbortRef.current = null;
        busyRef.current = false;
        setBusy(false);
      }
    }
  };
  sendRef.current = send;

  const stopGeneration = () => {
    generationAbortRef.current?.abort();
    invoiceDraftAbortRef.current?.abort();
  };

  const handleVoiceTranscript = async (transcript) => {
    const normalized = transcript
      .toLocaleLowerCase("it-IT")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[.,!?;:]/g, "")
      .trim()
      .replace(/\s+/g, " ");
    if (invoiceDraftOpen && classifyAssistantInvoiceConfirmation(transcript)) {
      await sendRef.current?.(transcript, { voice: true });
      return;
    }
    const pending = [...messagesRef.current].reverse().find((message) => message.pendingAction)?.pendingAction;
    if (pending) {
      const approve = new Set(["si", "conferma", "confermo", "approva", "approvo", "procedi", "esegui", "yes", "confirm", "approve", "go ahead", "submit", "submit order", "invia ordine", "salva ordine", "manda ordine", "conferma ordine", "confirm order", "haan", "ji", "منظور", "ہاں", "جی", "تصدیق"]);
      const cancel = new Set(["no", "annulla", "annullo", "cancella", "rifiuta", "cancel", "stop", "non confermo", "annulla ordine", "cancel order", "nahi", "nahin", "nahi karo", "نہیں", "منسوخ", "رد"]);
      if (approve.has(normalized)) {
        busyRef.current = true;
        setBusy(true);
        setVoiceStatus("thinking");
        try {
          await confirmActionRef.current?.(pending.actionId, true);
        } finally {
          busyRef.current = false;
          setBusy(false);
        }
        return;
      }
      if (cancel.has(normalized)) {
        busyRef.current = true;
        setBusy(true);
        setVoiceStatus("thinking");
        try {
          await cancelActionRef.current?.(pending.actionId, true);
        } finally {
          busyRef.current = false;
          setBusy(false);
        }
        return;
      }
    }
    await sendRef.current?.(transcript, { voice: true });
  };
  handleVoiceTranscriptRef.current = handleVoiceTranscript;
  const voiceStatusLabel = voiceError || ({
    ready: "Parla quando vuoi.",
    listening: "Ti ascolto...",
    thinking: "Sto elaborando la richiesta...",
    speaking: "Sto rispondendo...",
    error: "Modalità vocale non disponibile.",
  }[voiceStatus] || "Modalità vocale attiva.");
  const inputLanguage = Object.values(VOICE_LANGUAGES)
    .find((language) => language.tag === voicePreferences.recognitionLanguage) || VOICE_LANGUAGES.it;
  const inputLanguageVoices = speechVoices.filter((voice) =>
    String(voice.lang || "").toLowerCase().startsWith(inputLanguage.prefix)
  );
  const hasPendingVoiceAction = messages.some((message) => message.pendingAction);
  const showInvoiceDraft = invoiceDraftOpen;
  const showOrderDraft = orderDraftOpen;
  const hasVoiceSidePanel = !!voiceRecord || showInvoiceDraft || showOrderDraft;

  return (
    <div className="mx-auto w-full max-w-7xl">
      <PageHeader title="AI Business Agent" subtitle="Local Ollama · Live ERP data · Confirmed actions" />
      <div className={`grid h-[min(760px,calc(100dvh-13rem))] min-h-[420px] w-full grid-cols-1 gap-4 ${
        showOrderDraft && !voiceMode
          ? "grid-rows-[minmax(0,1fr)_minmax(170px,32vh)] lg:grid-rows-1 lg:grid-cols-[15rem_minmax(0,1fr)_20rem]"
          : "lg:grid-cols-[15rem_minmax(0,1fr)]"
      }`}>
        <div className="hidden min-h-0 lg:block"><SessionList
          sessions={sessionsRequest.items}
          loading={sessionsRequest.loading}
          error={sessionsRequest.error}
          active={sid}
          onPick={pick}
          onNew={() => { setSid(null); setMessages([]); }}
          onDelete={remove}
          onRetry={() => { void loadSessions(); }}
        /></div>
        <Card className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-slate-50/60">
          {busy && agentStatus && (
            <div className="flex items-center gap-3 border-b border-border bg-white px-4 py-2.5" role="status" aria-live="polite">
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-40" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-slate-700">{agentStatus.status}</p>
                {agentStatus.tool && <p className="truncate text-[10px] text-slate-400">Using ERP tool: {agentStatus.tool}</p>}
              </div>
              <span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-500">
                Step {agentStatus.step}/{agentStatus.maxSteps}
              </span>
            </div>
          )}
          <div className="flex-1 overflow-y-auto p-5 space-y-4" data-testid="chat-messages">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center">
                <div className="h-14 w-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-4"><Sparkles size={26} /></div>
                <p className="font-bold text-slate-800 font-display">What should the ERP agent investigate or prepare?</p>
                <p className="text-xs text-slate-400 mt-1 mb-5">The agent checks live ERP data, compares records and prepares changes for explicit confirmation.</p>
                <div className="mb-5 flex max-w-xl flex-wrap justify-center gap-1.5">
                  {AGENT_SKILLS.map((skill) => (
                    <span key={skill} className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-500">
                      {skill}
                    </span>
                  ))}
                </div>
                <div className="grid sm:grid-cols-2 gap-2 max-w-xl w-full">
                  {SUGGESTIONS.map((s, i) => <button key={s} onClick={() => send(s)} className="text-left text-sm rounded-xl border border-border bg-white px-4 py-3 hover:border-primary transition-colors" data-testid={`chat-suggestion-${i}`}>{s}</button>)}
                </div>
              </div>
            ) : messages.map((m, i) => <Bubble key={i} m={m} idx={i} onConfirmAction={confirmAction} onCancelAction={cancelAction} />)}
            <div ref={endRef} />
          </div>
          <form onSubmit={(e) => { e.preventDefault(); send(); }} className="border-t border-border bg-white p-3 flex gap-2">
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask about debtors, stock, orders, invoices..." disabled={busy}
              className="flex-1 rounded-lg border border-input px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary/30" data-testid="chat-input" />
            {busy && !voiceMode ? (
              <Btn type="button" variant="outline" onClick={stopGeneration} data-testid="assistant-stop-btn" aria-label="Stop assistant response">
                <Square size={16} /><span>Stop</span>
              </Btn>
            ) : (
              <Btn type="button" variant="outline" onClick={openVoiceMode} disabled={busy} data-testid="assistant-voice-btn" aria-label="Open voice mode">
                <Mic size={16} /><span className="hidden sm:inline">Voice</span>
              </Btn>
            )}
            <Btn type="submit" disabled={busy || !input.trim()} data-testid="chat-send-btn"><Send size={16} /> {busy ? "..." : "Send"}</Btn>
          </form>
        </Card>
        {showOrderDraft && !voiceMode && (
          <Card className="min-h-0 min-w-0 overflow-y-auto bg-slate-50/60 p-3 lg:p-4" data-testid="assistant-order-preview-panel">
            <OrderDraftPreview
              draft={orderDraftSnapshot}
              missing={orderDraftMissing}
              processing={orderDraftProcessing}
              submitting={orderDraftSubmitting || busy}
              stage={orderDraftStage}
              onSubmit={handleSubmitOrderDraft}
              onCancelDraft={closeOrderDraft}
            />
          </Card>
        )}
        {showInvoiceDraft && !voiceMode && (
          <div className="fixed inset-0 z-50 flex items-stretch justify-start bg-slate-950/40 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="assistant-invoice-title" data-testid="assistant-invoice-draft-dialog">
            <Card className="flex h-full w-full max-w-2xl flex-col overflow-hidden bg-white shadow-2xl" data-testid="assistant-invoice-draft-panel">
              <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
                <div>
                  <h2 id="assistant-invoice-title" className="font-bold text-slate-800">Bozza invoice</h2>
                  <p className="text-xs text-slate-500" role={invoiceDraftProcessing ? "status" : undefined}>
                    {invoiceDraftProcessing ? "Sto interpretando i dati..." : "Non viene salvata finché non confermi l’invio."}
                  </p>
                </div>
                <Btn type="button" variant="outline" className="px-2.5" onClick={closeInvoiceDraft} aria-label="Close invoice draft">
                  <X size={15} />
                </Btn>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                <InvoiceEditor
                  embedded
                  initialAssistantDraft={invoiceDraftSnapshot}
                  assistantDraftCommand={invoiceDraftCommand}
                  assistantReviewMode={["review", "submitting", "additional_confirmation"].includes(invoiceDraftStage)}
                  assistantSubmitRequest={invoiceDraftSubmitRequest}
                  assistantVoiceFlow={voiceMode}
                  onAssistantDraftChange={updateInvoiceDraftSnapshot}
                  onAssistantDraftReadinessChange={handleInvoiceDraftReadinessChange}
                  onAssistantDraftSubmitRequest={requestInvoiceDraftSubmission}
                  onAssistantDraftSubmitState={handleInvoiceDraftSubmitState}
                  onAssistantDraftSubmitted={handleInvoiceDraftSubmitted}
                  onAssistantReviewEdit={() => setInvoiceDraftStage("ready")}
                />
              </div>
            </Card>
          </div>
        )}
      </div>
      {voiceMode && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="assistant-voice-title"
          data-testid="assistant-voice-dialog"
        >
          <div className={`relative flex h-[min(90vh,780px)] w-full ${hasVoiceSidePanel ? "max-w-[1500px]" : "max-w-xl"} flex-col overflow-hidden rounded-3xl border border-cyan-300/20 bg-[#07111c] text-center text-white shadow-[0_0_80px_rgba(27,190,255,0.2)] md:flex-row md:text-left`}>
            <button
              type="button"
              onClick={closeVoiceMode}
              className="absolute right-4 top-4 z-10 rounded-full border border-white/10 bg-white/5 p-2 text-cyan-100 hover:bg-white/15"
              aria-label="Close voice mode"
              data-testid="assistant-voice-close"
            >
              <X size={20} />
            </button>
            <section className={`flex shrink-0 flex-col items-center justify-center border-b border-cyan-300/10 px-6 py-5 md:border-b-0 md:border-r ${hasVoiceSidePanel ? "md:w-[38%]" : "w-full"}`}>
              <div className="mb-1 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.3em] text-cyan-200/75">
                <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_12px_#67e8f9]" />
                AI business agent
              </div>
              <h2 id="assistant-voice-title" className="text-xl font-semibold tracking-wide text-white">Modalità vocale</h2>
              <p className="mt-1 text-center text-xs text-slate-400">Il microfono va in pausa mentre rispondo, per evitare che senta la mia voce.</p>
              <div className="my-4 flex w-full max-w-[390px] items-center justify-center" aria-label={voiceStatusLabel}>
                <VoiceOrb status={voiceStatus} />
                {voiceStatus === "thinking" && <LoaderCircle size={20} className="absolute animate-spin text-cyan-100" />}
              </div>
              <p className="min-h-6 text-sm font-medium text-cyan-100" role="status" aria-live="polite">{voiceStatusLabel}</p>
              {voiceSpeaking && (
                <Btn
                  type="button"
                  variant="outline"
                  className="mt-3 border-cyan-200/30 bg-cyan-200/10 text-cyan-50 hover:bg-cyan-200/20"
                  onClick={interruptSpeech}
                  data-testid="assistant-voice-interrupt"
                >
                  <Mic size={16} /> Interrompi e ascolta
                </Btn>
              )}
              {voiceError && <p className="mt-2 text-sm text-red-300" role="alert">{voiceError}</p>}
              {hasPendingVoiceAction && (
                <p className="mt-4 max-w-sm rounded-xl border border-amber-200/20 bg-amber-200/10 px-3 py-2 text-xs text-amber-100">
                  Per approvare l’azione in attesa, dì “conferma”; per rifiutarla, dì “annulla”.
                </p>
              )}
              <details className="mt-4 w-full max-w-sm rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-left">
                <summary className="cursor-pointer text-xs font-semibold text-cyan-100">Personalizza la voce</summary>
                <div className="mt-3 space-y-3">
                  <label className="block text-xs text-slate-300">
                    Lingua di ascolto
                    <select
                      value={voicePreferences.recognitionLanguage}
                      onChange={(event) => setVoicePreferences((current) => ({
                        ...current,
                        recognitionLanguage: event.target.value,
                      }))}
                      disabled={voiceSpeaking}
                      className="mt-1 w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-xs text-white outline-none focus:ring-2 focus:ring-cyan-300/50"
                      data-testid="assistant-voice-language"
                    >
                      {Object.values(VOICE_LANGUAGES).map((language) => (
                        <option key={language.tag} value={language.tag}>{language.label}</option>
                      ))}
                    </select>
                  </label>
                  {inputLanguageVoices.length > 1 ? (
                    <label className="block text-xs text-slate-300">
                      Voce {inputLanguage.label}
                      <select
                        value={voicePreferences.voiceURI}
                        onChange={(event) => setVoicePreferences((current) => ({ ...current, voiceURI: event.target.value }))}
                        disabled={voiceSpeaking}
                        className="mt-1 w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-xs text-white outline-none focus:ring-2 focus:ring-cyan-300/50"
                        data-testid="assistant-voice-selection"
                      >
                        {inputLanguageVoices.map((voice) => (
                          <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} · {voice.lang}</option>
                        ))}
                      </select>
                    </label>
                  ) : inputLanguageVoices.length === 1 ? (
                    <p className="text-xs text-slate-300">Voce: {inputLanguageVoices[0].name} · {inputLanguageVoices[0].lang}</p>
                  ) : (
                    <p className="text-xs text-slate-400">
                      Nessuna voce {inputLanguage.label} installata. La risposta vocale potrebbe non essere disponibile.
                    </p>
                  )}
                  <label className="block text-xs text-slate-300">
                    Velocità <span className="float-right tabular-nums">{voicePreferences.rate.toFixed(2)}×</span>
                    <input
                      type="range"
                      min="0.7"
                      max="1.3"
                      step="0.01"
                      value={voicePreferences.rate}
                      onChange={(event) => setVoicePreferences((current) => ({ ...current, rate: Number(event.target.value) }))}
                      disabled={voiceSpeaking}
                      className="mt-1 w-full accent-cyan-300"
                      aria-label="Velocità della voce"
                      data-testid="assistant-voice-rate"
                    />
                  </label>
                  <label className="block text-xs text-slate-300">
                    Tono <span className="float-right tabular-nums">{voicePreferences.pitch.toFixed(2)}</span>
                    <input
                      type="range"
                      min="0.7"
                      max="1.4"
                      step="0.01"
                      value={voicePreferences.pitch}
                      onChange={(event) => setVoicePreferences((current) => ({ ...current, pitch: Number(event.target.value) }))}
                      disabled={voiceSpeaking}
                      className="mt-1 w-full accent-cyan-300"
                      aria-label="Tono della voce"
                      data-testid="assistant-voice-pitch"
                    />
                  </label>
                  <label className="block text-xs text-slate-300">
                    Volume <span className="float-right tabular-nums">{Math.round(voicePreferences.volume * 100)}%</span>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={voicePreferences.volume}
                      onChange={(event) => setVoicePreferences((current) => ({ ...current, volume: Number(event.target.value) }))}
                      disabled={voiceSpeaking}
                      className="mt-1 w-full accent-cyan-300"
                      aria-label="Volume della voce"
                      data-testid="assistant-voice-volume"
                    />
                  </label>
                  <p className="text-[11px] text-slate-400">Le preferenze vengono salvate in questo browser.</p>
                </div>
              </details>
              <Btn variant="outline" className="mt-5 border-white/15 bg-white/5 text-white hover:bg-white/10" onClick={closeVoiceMode} data-testid="assistant-voice-close-btn">
                <X size={16} /> Chiudi
              </Btn>
            </section>
            {showInvoiceDraft ? (
              <section className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-white p-3 text-left sm:p-5" aria-label="Invoice draft form">
                <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-cyan-100 bg-cyan-50 px-3 py-2">
                  <div>
                    <p className="font-bold text-slate-800">Bozza invoice</p>
                    <p className="text-xs text-slate-600" role={invoiceDraftProcessing ? "status" : undefined}>
                      {invoiceDraftProcessing ? "Sto interpretando i dati..." : "Non viene salvata finché non confermi l’invio."}
                    </p>
                  </div>
                  <Btn type="button" variant="outline" className="px-2.5" onClick={closeInvoiceDraft} aria-label="Close invoice draft">
                    <X size={15} />
                  </Btn>
                </div>
                <InvoiceEditor
                  embedded
                  initialAssistantDraft={invoiceDraftSnapshot}
                  assistantDraftCommand={invoiceDraftCommand}
                  assistantReviewMode={["review", "submitting", "additional_confirmation"].includes(invoiceDraftStage)}
                  assistantSubmitRequest={invoiceDraftSubmitRequest}
                  assistantVoiceFlow={voiceMode}
                  onAssistantDraftChange={updateInvoiceDraftSnapshot}
                  onAssistantDraftReadinessChange={handleInvoiceDraftReadinessChange}
                  onAssistantDraftSubmitRequest={requestInvoiceDraftSubmission}
                  onAssistantDraftSubmitState={handleInvoiceDraftSubmitState}
                  onAssistantDraftSubmitted={handleInvoiceDraftSubmitted}
                  onAssistantReviewEdit={() => setInvoiceDraftStage("ready")}
                />
              </section>
            ) : showOrderDraft ? (
              <section className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-slate-50 p-3 text-left sm:p-5" aria-label="Order draft">
                <OrderDraftPreview
                  draft={orderDraftSnapshot}
                  missing={orderDraftMissing}
                  processing={orderDraftProcessing}
                  submitting={orderDraftSubmitting || busy}
                  stage={orderDraftStage}
                  onSubmit={handleSubmitOrderDraft}
                  onCancelDraft={closeOrderDraft}
                />
              </section>
            ) : voiceRecord ? (
              <section className="min-h-0 min-w-0 flex-1 p-3 text-left sm:p-5" aria-label="ERP record shown by voice assistant">
                <ErpRecordPreview result={voiceRecord} />
              </section>
            ) : (
              <aside className="hidden flex-1 flex-col justify-end p-8 text-left md:flex">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-200/60">
                  {invoiceDraftOpen ? "Preparing invoice" : "Ready"}
                </p>
                <p className="mt-2 max-w-sm text-lg leading-relaxed text-slate-200">
                  {invoiceDraftOpen
                    ? "Dimmi il cliente, i prodotti e le quantità da inserire nella fattura."
                    : "Chiedimi di cercare una fattura, controllare lo stock o preparare un’azione nel gestionale."}
                </p>
                {!invoiceDraftOpen && <p className="mt-3 text-sm text-slate-400">Le modifiche al gestionale richiedono sempre la tua conferma.</p>}
              </aside>
            )}
          </div>
        </div>
      )}
      <Modal
        open={invoiceDraftProcessing && !invoiceDraftOpen}
        onClose={stopGeneration}
        title="Aggiornamento bozza invoice"
      >
        <div className="flex flex-col items-center gap-4 py-4 text-center">
          <LoaderCircle size={32} className="animate-spin text-primary" aria-hidden="true" />
          <p className="text-sm text-slate-600">Sto interpretando i dettagli e aggiornando la form. La fattura non verrà salvata automaticamente.</p>
          <Btn type="button" variant="outline" onClick={stopGeneration}>Interrompi</Btn>
        </div>
      </Modal>
    </div>
  );
}
