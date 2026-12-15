import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CalendarPlus, ClipboardList, Download, MessageSquare, Plus, Send, Trash2, X } from "lucide-react";
import { api, apiError } from "@/lib/api";
import { Btn, Card, PageHeader, Textarea } from "@/components/common";
import { downloadOrderDraftThenSubmit } from "@/lib/orderSubmission.mjs";

async function downloadAssistantOrderDraftPdf(draft) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const margin = 18;
  const maxWidth = 174;
  let cursorY = 20;

  const addLine = (text) => {
    const lines = pdf.splitTextToSize(String(text), maxWidth);
    const height = lines.length * 6;
    if (cursorY + height > 280) {
      pdf.addPage();
      cursorY = 20;
    }
    pdf.text(lines, margin, cursorY);
    cursorY += height + 2;
  };

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(18);
  addLine("Order draft");
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(11);
  addLine(`Customer: ${draft.customer_name}`);
  addLine(`Destination: ${draft.destination}`);
  addLine(`Date: ${new Date().toLocaleDateString()}`);
  cursorY += 3;
  pdf.setFont("helvetica", "bold");
  addLine("Products");
  pdf.setFont("helvetica", "normal");
  draft.items.forEach((item, index) => {
    const product = [item.category, item.size].filter(Boolean).join(" ");
    addLine(`${index + 1}. ${product} - ${item.qty} units`);
  });

  const customerFileName = String(draft.customer_name || "customer")
    .trim()
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "customer";
  pdf.save(`order-draft-${customerFileName}-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export default function Assistant() {
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState("");
  const [sessionId, setSessionId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [orderMode, setOrderMode] = useState(false);
  const [orderDraft, setOrderDraft] = useState(null);
  const [orderMissing, setOrderMissing] = useState([]);
  const [orderSubmittingAction, setOrderSubmittingAction] = useState(null);
  const [reminderMode, setReminderMode] = useState(false);
  const [reminderDraft, setReminderDraft] = useState(null);
  const [reminderDraftId, setReminderDraftId] = useState(null);
  const endRef = useRef(null);

  const loadSessions = async () => {
    setSessionsLoading(true);
    setSessionsError("");
    try {
      setSessions(await api.getUncached("/assistant/sessions"));
    } catch (error) {
      setSessionsError(apiError(error));
    } finally {
      setSessionsLoading(false);
    }
  };

  useEffect(() => {
    void loadSessions();
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: busy ? "auto" : "smooth" });
  }, [messages, busy]);

  const startNewChat = () => {
    setSessionId(null);
    setMessages([]);
    setInput("");
    setOrderMode(false);
    setOrderDraft(null);
    setOrderMissing([]);
    setOrderSubmittingAction(null);
    setReminderMode(false);
    setReminderDraft(null);
    setReminderDraftId(null);
  };

  const startNewOrder = () => {
    setSessionId(null);
    setMessages([]);
    setInput("");
    setOrderMode(true);
    setOrderDraft(null);
    setOrderMissing([]);
    setOrderSubmittingAction(null);
    setReminderMode(false);
    setReminderDraft(null);
    setReminderDraftId(null);
  };

  const startNewReminder = () => {
    setSessionId(null);
    setMessages([]);
    setInput("");
    setOrderMode(false);
    setOrderDraft(null);
    setOrderMissing([]);
    setOrderSubmittingAction(null);
    setReminderMode(true);
    setReminderDraft(null);
    setReminderDraftId(null);
  };

  const openSession = async (id) => {
    if (busy || id === sessionId) return;
    setMessagesLoading(true);
    try {
      const session = await api.getUncached(`/assistant/sessions/${id}`);
      setSessionId(id);
      setMessages(session.messages || []);
      setOrderMode(false);
      setOrderDraft(null);
      setOrderMissing([]);
      setReminderMode(false);
      setReminderDraft(null);
      setReminderDraftId(null);
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setMessagesLoading(false);
    }
  };

  const deleteSession = async (event, id) => {
    event.stopPropagation();
    try {
      await api.del(`/assistant/sessions/${id}`);
      setSessions((current) => current.filter((session) => session.id !== id));
      if (sessionId === id) startNewChat();
    } catch (error) {
      toast.error(apiError(error));
    }
  };

  const sendMessage = async (event) => {
    event.preventDefault();
    const message = input.trim();
    if (!message || busy) return;
    setMessages((current) => [...current, { role: "user", content: message }]);
    setInput("");
    setBusy(true);
    try {
      let result;
      if (!reminderMode && !orderMode) {
        let streamedAnswer = "";
        let streamedSessionId = null;
        const streamingMessageId = `assistant-stream-${Date.now()}`;
        await api.postStream("/assistant/chat", {
          message,
          session_id: sessionId,
          stream: true,
        }, (event) => {
          if (event.type === "delta" && typeof event.content === "string") {
            streamedAnswer += event.content;
            setMessages((current) => {
              const existingIndex = current.findIndex((item) => item.id === streamingMessageId);
              if (existingIndex < 0) {
                return [...current, {
                  id: streamingMessageId,
                  role: "assistant",
                  content: streamedAnswer,
                }];
              }
              return current.map((item, index) => (
                index === existingIndex ? { ...item, content: streamedAnswer } : item
              ));
            });
          } else if (event.type === "done" && typeof event.session_id === "string") {
            streamedSessionId = event.session_id;
          }
        });
        result = { session_id: streamedSessionId, answer: streamedAnswer.trim() };
        setMessages((current) => current.map((item) => (
          item.id === streamingMessageId ? { ...item, content: result.answer } : item
        )));
      } else {
        result = reminderMode
          ? await api.post("/assistant/reminder-draft", { message })
          : await api.post("/assistant/order-draft", {
            message,
            session_id: sessionId,
            current_draft: orderDraft || {},
          });
      }
      if (!reminderMode) setSessionId(result.session_id);
      if (reminderMode || orderMode) {
        setMessages((current) => [...current, { role: "assistant", content: result.answer }]);
      }
      if (orderMode) {
        setOrderDraft(result.draft);
        setOrderMissing(result.missing_fields || []);
      }
      if (reminderMode) {
        setReminderDraft(result.draft);
        setReminderDraftId(result.draft_id);
      }
      if (!reminderMode && !orderMode) void loadSessions();
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setBusy(false);
    }
  };

  const submitOrder = async ({ downloadPdf = false } = {}) => {
    if (!orderDraft || !sessionId || busy) return;
    setBusy(true);
    setOrderSubmittingAction(downloadPdf ? "download-submit" : "create");
    let downloadError = null;
    try {
      const createOrderRequest = () => api.post("/assistant/orders", {
        session_id: sessionId,
        customer_id: orderDraft.customer_id,
        destination: orderDraft.destination,
        items: orderDraft.items.map(({ category, size, qty }) => ({ category, size, qty })),
      });
      const result = downloadPdf
        ? await downloadOrderDraftThenSubmit(
          () => downloadAssistantOrderDraftPdf(orderDraft),
          createOrderRequest,
          (error) => { downloadError = error; },
        )
        : await createOrderRequest();
      setMessages((current) => [...current, { role: "assistant", content: result.answer }]);
      setOrderMode(false);
      setOrderDraft(null);
      setOrderMissing([]);
      if (downloadError) {
        const detail = downloadError instanceof Error ? downloadError.message : "errore sconosciuto";
        toast.error(`Ordine ${result.order.reference} creato, ma il PDF non è stato scaricato: ${detail}`);
      } else {
        toast.success(`Ordine ${result.order.reference} creato`);
      }
      await loadSessions();
    } catch (error) {
      const createError = apiError(error);
      if (downloadError) {
        const downloadDetail = downloadError instanceof Error ? downloadError.message : "errore sconosciuto";
        toast.error(`Ordine non creato: ${createError}. Anche il download PDF è fallito: ${downloadDetail}`);
      } else {
        toast.error(createError);
      }
    } finally {
      setBusy(false);
      setOrderSubmittingAction(null);
    }
  };

  const cancelOrderDraft = () => {
    setOrderMode(false);
    setOrderDraft(null);
    setOrderMissing([]);
    toast("Bozza ordine annullata; nessun ordine creato");
  };

  const submitReminder = async () => {
    if (!reminderDraft || !reminderDraftId || busy) return;
    setBusy(true);
    try {
      await api.post("/assistant/reminders", reminderDraft, {
        headers: { "Idempotency-Key": reminderDraftId },
      });
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: `Promemoria salvato per Manus: ${reminderDraft.message} (${reminderDraft.target_date}).`,
        },
      ]);
      setReminderDraft(null);
      setReminderDraftId(null);
      window.dispatchEvent(new Event("erp:manus-reminders-updated"));
      toast.success("Promemoria salvato per Manus");
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setBusy(false);
    }
  };

  const orderCanSubmit = Boolean(
    orderDraft?.customer_id
    && orderDraft.destination?.trim()
    && orderDraft.items?.length
    && orderDraft.items.every((item) => item.product_valid && item.category?.trim() && Number(item.qty) > 0),
  );
  const showOrderPreview = orderMode && Boolean(orderDraft);
  const showReminderPreview = reminderMode && Boolean(reminderDraft);
  const showDraftPreview = showOrderPreview || showReminderPreview;

  return (
    <div>
      <PageHeader title="AI Chat" subtitle="Chat testuale, ordini e promemoria per Manus." />
      <div className={`grid min-h-[65vh] gap-4 ${showDraftPreview
        ? "lg:grid-cols-[220px_minmax(0,1.5fr)_minmax(280px,0.85fr)]"
        : orderMode || reminderMode
          ? "lg:grid-cols-[220px_minmax(0,1fr)]"
        : "lg:grid-cols-[260px_minmax(0,1fr)]"}`}>
        <Card className="flex min-h-48 flex-col p-3">
          <Btn type="button" className="mb-3 w-full" onClick={startNewChat} data-testid="new-chat-btn">
            <Plus size={16} /> Nuova chat
          </Btn>
          <Btn type="button" variant="outline" className="mb-3 w-full" onClick={startNewOrder} data-testid="new-order-chat-btn">
            <ClipboardList size={16} /> Nuovo ordine
          </Btn>
          <Btn type="button" variant="outline" className="mb-3 w-full" onClick={startNewReminder} data-testid="new-reminder-chat-btn">
            <CalendarPlus size={16} /> Nuovo promemoria Manus
          </Btn>
          <div className="flex-1 space-y-1 overflow-y-auto">
            {sessionsLoading && <p className="px-2 py-3 text-xs text-slate-400">Caricamento conversazioni…</p>}
            {sessionsError && (
              <div className="space-y-2 px-2 py-3" role="alert">
                <p className="text-xs text-red-700">Impossibile caricare le conversazioni: {sessionsError}</p>
                <Btn type="button" variant="outline" className="px-3 py-1.5 text-xs" onClick={() => void loadSessions()}>
                  Riprova
                </Btn>
              </div>
            )}
            {!sessionsLoading && !sessionsError && sessions.length === 0 && (
              <p className="px-2 py-3 text-xs text-slate-400">Nessuna conversazione.</p>
            )}
            {sessions.map((session) => (
              <div
                key={session.id}
                role="button"
                tabIndex={0}
                onClick={() => void openSession(session.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") void openSession(session.id);
                }}
                className={`group flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm ${
                  sessionId === session.id ? "bg-blue-50 text-primary" : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                <MessageSquare size={14} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">{session.title}</span>
                <button
                  type="button"
                  aria-label="Elimina conversazione"
                  className="text-slate-400 opacity-0 hover:text-red-600 group-hover:opacity-100"
                  onClick={(event) => void deleteSession(event, session.id)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </Card>

        {showOrderPreview && (
          <Card className="order-3 flex min-h-48 flex-col p-4 lg:col-start-3" data-testid="assistant-order-preview">
            <div className="mb-4 flex items-center gap-2">
              <ClipboardList size={18} className="text-primary" />
              <h2 className="font-semibold text-slate-800">Anteprima ordine</h2>
            </div>
            <div className="space-y-3 text-sm">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Cliente</p>
                <p className="mt-1 text-base font-semibold text-slate-800">{orderDraft?.customer_name || "Da indicare in chat"}</p>
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Prodotti e quantità</p>
                <p className="mt-1 text-xs text-slate-500">
                  Per modificare una riga, chiedilo in chat indicando il numero o il prodotto, per esempio:
                  “cambia la quantità della riga 2 a 10”.
                </p>
                {orderDraft?.items?.length ? (
                  <div className="mt-2 overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-left text-sm" data-testid="assistant-order-items-table">
                      <thead className="bg-slate-50 text-xs text-slate-500">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Prodotto</th>
                          <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">Quantità</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orderDraft.items.map((item, index) => (
                          <tr key={`${item.category}-${item.size}-${index}`} className="border-t border-border">
                            <td className="px-3 py-2 font-medium text-slate-700">
                              {[item.category, item.size].filter(Boolean).join(" ") || `Prodotto ${index + 1}`}
                              {!item.product_valid && (
                                <span className="mt-1 block text-xs font-normal text-red-600">
                                  Prodotto non presente nel catalogo
                                </span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-800">
                              {item.qty ?? "?"} pz
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="mt-1 text-slate-500">Aggiungi i prodotti nella chat.</p>}
              </div>
              <div>
                <label htmlFor="assistant-order-destination" className="text-xs font-medium uppercase tracking-wide text-slate-400">
                  Destinazione
                </label>
                <input
                  id="assistant-order-destination"
                  value={orderDraft?.destination || ""}
                  onChange={(event) => {
                    setOrderDraft((current) => current ? { ...current, destination: event.target.value } : current);
                    setOrderMissing((current) => current.filter((field) => field !== "la città o destinazione del cliente"));
                  }}
                  placeholder="Città o destinazione"
                  className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm outline-none focus:border-primary"
                  data-testid="assistant-order-destination"
                />
              </div>
              {orderMissing.length > 0 && (
                <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800" role="status">
                  Da completare: {orderMissing.join(", ")}.
                </p>
              )}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Btn
                type="button"
                variant="outline"
                onClick={cancelOrderDraft}
                disabled={busy}
                data-testid="assistant-cancel-order-btn"
              >
                <X size={15} /> Cancel
              </Btn>
              <Btn
                type="button"
                onClick={() => void submitOrder()}
                disabled={!orderCanSubmit || busy}
                data-testid="assistant-submit-order-btn"
              >
                <Send size={15} /> {orderSubmittingAction === "create" ? "Creating..." : "Create Order"}
              </Btn>
              <Btn
                type="button"
                variant="outline"
                className="col-span-2"
                onClick={() => void submitOrder({ downloadPdf: true })}
                disabled={!orderCanSubmit || busy}
                data-testid="assistant-download-submit-order-btn"
              >
                <Download size={15} />
                {orderSubmittingAction === "download-submit" ? "Downloading and creating..." : "Download and Submit"}
              </Btn>
            </div>
          </Card>
        )}

        {showReminderPreview && (
          <Card className="order-3 flex min-h-48 flex-col p-4 lg:col-start-3" data-testid="assistant-reminder-preview">
            <div className="mb-4 flex items-center gap-2">
              <CalendarPlus size={18} className="text-primary" />
              <h2 className="font-semibold text-slate-800">Anteprima promemoria Manus</h2>
            </div>
            <div className="space-y-3">
              <label htmlFor="assistant-reminder-message" className="block text-xs font-medium uppercase tracking-wide text-slate-400">
                Testo
              </label>
              <Textarea
                id="assistant-reminder-message"
                value={reminderDraft.message}
                onChange={(event) => setReminderDraft((current) => current
                  ? { ...current, message: event.target.value }
                  : current)}
                rows={4}
                maxLength={2000}
                data-testid="assistant-reminder-message"
              />
              <label htmlFor="assistant-reminder-date" className="block text-xs font-medium uppercase tracking-wide text-slate-400">
                Data
              </label>
              <input
                id="assistant-reminder-date"
                type="date"
                value={reminderDraft.target_date}
                onChange={(event) => setReminderDraft((current) => current
                  ? { ...current, target_date: event.target.value }
                  : current)}
                className="w-full rounded-lg border border-input px-3 py-2 text-sm outline-none focus:border-primary"
                data-testid="assistant-reminder-date"
              />
              <p className="text-xs text-slate-500">Verrà salvato nell’ERP per Manus solo dopo la conferma.</p>
            </div>
            <Btn
              type="button"
              className="mt-4 w-full"
              onClick={() => void submitReminder()}
              disabled={!reminderDraft.message.trim() || !reminderDraft.target_date || busy}
              data-testid="assistant-submit-reminder-btn"
            >
              <Send size={15} /> Conferma e salva per Manus
            </Btn>
          </Card>
        )}

        <Card className={`flex min-h-[65vh] min-w-0 flex-col overflow-hidden ${orderMode || reminderMode ? "order-2 lg:col-start-2" : ""}`}>
          <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6" role="log" aria-live="polite">
            {messagesLoading && <p className="text-sm text-slate-500">Caricamento conversazione…</p>}
            {!messagesLoading && messages.length === 0 && (
              <div className="flex h-full min-h-64 flex-col items-center justify-center text-center">
                {orderMode
                  ? <ClipboardList size={34} className="mb-3 text-slate-300" />
                  : reminderMode
                    ? <CalendarPlus size={34} className="mb-3 text-slate-300" />
                    : <MessageSquare size={34} className="mb-3 text-slate-300" />}
                <h2 className="font-semibold text-slate-700">
                  {orderMode ? "Crea un ordine" : reminderMode ? "Crea un promemoria per Manus" : "Come posso aiutarti?"}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {orderMode
                    ? "Scrivi cliente, prodotti e quantità. L’ordine verrà creato solo dopo la conferma."
                    : reminderMode
                      ? "Descrivi il promemoria; controllerai testo e data prima di salvarlo."
                    : "Scrivi una domanda per iniziare una conversazione."}
                </p>
              </div>
            )}
            {messages.map((message, index) => (
              <div key={`${message.created_at || "message"}-${index}`} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                <p className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  message.role === "user"
                    ? "rounded-br-sm bg-primary text-white"
                    : "rounded-bl-sm border border-border bg-white text-slate-700"
                }`}>
                  {message.content}
                </p>
              </div>
            ))}
            {busy && <p className="text-sm text-slate-400" role="status">
              {orderMode ? "Sto preparando la bozza dell’ordine…" : reminderMode ? "Sto preparando la bozza del promemoria…" : "Sto preparando la risposta…"}
            </p>}
            <div ref={endRef} />
          </div>
          <form onSubmit={sendMessage} className="flex items-end gap-3 border-t border-border p-3 sm:p-4">
            <Textarea
              aria-label="Messaggio"
              placeholder={orderMode
                ? "Es. Mario Rossi, 3 Simple 910x100… oppure cambia la quantità della riga 1 a 10"
                : reminderMode
                  ? "Es. Richiamare Mario Rossi il 15 dicembre 2026"
                  : "Scrivi un messaggio…"}
              rows={2}
              className="resize-y"
              value={input}
              disabled={busy}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              data-testid="assistant-message-input"
            />
            <Btn type="submit" className="shrink-0" disabled={busy || !input.trim()} data-testid="assistant-send-btn">
              <Send size={16} /> Invia
            </Btn>
          </form>
        </Card>
      </div>
    </div>
  );
}
