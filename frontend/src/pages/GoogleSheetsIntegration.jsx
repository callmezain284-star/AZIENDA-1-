import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  CheckCircle2,
  CircleAlert,
  CircleCheck,
  FileSpreadsheet,
  Link2,
  RefreshCw,
  Save,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { Badge, Btn, Card, Input, PageHeader } from "@/components/common";

const CATEGORIES = [
  ["customers", "Customers"],
  ["invoices", "Invoices"],
  ["payments_received", "Payments Received"],
  ["outstanding_balance", "Outstanding Balance"],
  ["expenses", "Expenses"],
  ["grv", "GRV"],
  ["stock", "Stock"],
];
const SCOPES = [
  ["accounting", "Accounting"],
  ["stock", "Stock"],
  ["all", "Sync All"],
];
const COUNT_LABELS = [
  ["found", "Records found"],
  ["new", "New"],
  ["existing", "Already existing"],
  ["modified", "Modified"],
  ["conflicts", "Conflicts"],
  ["invalid", "Invalid"],
];

const humanize = (value) => String(value || "").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const statusClass = (status) => ({
  success: "bg-emerald-50 text-emerald-800 border-emerald-200",
  preview: "bg-blue-50 text-blue-800 border-blue-200",
  partial: "bg-amber-50 text-amber-800 border-amber-200",
  failed: "bg-red-50 text-red-800 border-red-200",
  conflict: "bg-red-50 text-red-800 border-red-200",
  invalid: "bg-red-50 text-red-800 border-red-200",
  modified: "bg-amber-50 text-amber-800 border-amber-200",
  new: "bg-emerald-50 text-emerald-800 border-emerald-200",
  existing: "bg-slate-100 text-slate-600 border-slate-200",
}[status] || "bg-slate-100 text-slate-600 border-slate-200");

export default function GoogleSheetsIntegration() {
  const [status, setStatus] = useState(null);
  const [spreadsheetId, setSpreadsheetId] = useState("");
  const [worksheets, setWorksheets] = useState([]);
  const [selectedSheets, setSelectedSheets] = useState({});
  const [history, setHistory] = useState([]);
  const [filters, setFilters] = useState({ start_date: "", end_date: "", user_id: "", sync_type: "", status: "" });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [preview, setPreview] = useState(null);
  const [approved, setApproved] = useState([]);
  const [syncAllAfterApproval, setSyncAllAfterApproval] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const current = await api.getUncached("/settings/google-sheets");
      setStatus(current);
      setSpreadsheetId(current.spreadsheet_id || "");
      setSelectedSheets(current.worksheets || {});
      if (current.connected) {
        const [tabs, runs] = await Promise.all([
          api.getUncached("/settings/google-sheets/worksheets"),
          api.getUncached("/settings/google-sheets/history"),
        ]);
        setWorksheets(tabs);
        setHistory(runs);
      } else {
        setWorksheets([]);
        setHistory(await api.getUncached("/settings/google-sheets/history"));
      }
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const loadHistory = async (nextFilters = filters) => {
    try {
      const query = Object.fromEntries(Object.entries(nextFilters).filter(([, value]) => value));
      setHistory(await api.getUncached("/settings/google-sheets/history", query));
    } catch (error) {
      toast.error(apiError(error));
    }
  };

  const connect = async (event) => {
    event.preventDefault();
    if (!spreadsheetId.trim()) return;
    setBusy("connect");
    try {
      const connected = await api.put("/settings/google-sheets/connection", { spreadsheet_id: spreadsheetId.trim() });
      setStatus(connected);
      setSpreadsheetId(connected.spreadsheet_id);
      setSelectedSheets(connected.worksheets || {});
      setPreview(null);
      setApproved([]);
      setSyncAllAfterApproval(false);
      const [tabs, runs] = await Promise.all([
        api.getUncached("/settings/google-sheets/worksheets"),
        api.getUncached("/settings/google-sheets/history"),
      ]);
      setWorksheets(tabs);
      setHistory(runs);
      toast.success(`Connected to ${connected.spreadsheet_title || "Google Sheets"}`);
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setBusy("");
    }
  };

  const saveWorksheets = async () => {
    setBusy("worksheets");
    try {
      const result = await api.put("/settings/google-sheets/worksheets", { worksheets: selectedSheets });
      setSelectedSheets(result.worksheets);
      setStatus((current) => current ? { ...current, worksheets: result.worksheets } : current);
      toast.success("Worksheet selections saved");
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setBusy("");
    }
  };

  const beginPreview = async (scope, isSyncAll = false) => {
    setBusy(`preview:${scope}`);
    setPreview(null);
    setApproved([]);
    setSyncAllAfterApproval(isSyncAll);
    try {
      const result = await api.post("/settings/google-sheets/preview", { scope });
      setPreview(result);
      await loadHistory();
      toast.success("Preview ready. No ERP data has been changed.");
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setBusy("");
    }
  };

  const exportData = async (scope) => {
    setBusy(`export:${scope}`);
    try {
      const result = await api.post("/settings/google-sheets/export", { scope });
      if (result.errors?.length) {
        toast.error(`${result.records_exported} records exported; ${result.errors.length} worksheet errors. See Sync History.`);
      } else {
        toast.success(`${result.records_exported} records exported`);
      }
      await loadHistory();
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setBusy("");
    }
  };

  const commitImport = async () => {
    if (!preview || busy) return;
    setBusy("commit");
    try {
      const result = await api.post("/settings/google-sheets/commit", {
        preview_id: preview.preview_id,
        approved_ids: approved,
      });
      if (syncAllAfterApproval) {
        if (result.errors?.length) {
          toast.error(`Sync All finished with ${result.errors.length} error(s). See Sync History.`);
        } else {
          toast.success(`Sync All finished: ${result.records_imported} imported, ${result.records_exported} exported`);
        }
      } else if (result.errors?.length) {
        toast.error(`${result.records_imported} records imported; ${result.errors.length} errors. See Sync History.`);
      } else {
        toast.success(`${result.records_imported} records imported`);
      }
      setPreview(null);
      setApproved([]);
      setSyncAllAfterApproval(false);
      await loadHistory();
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setBusy("");
    }
  };

  const toggleApproval = (recordId, checked) => {
    setApproved((current) => checked
      ? [...new Set([...current, recordId])]
      : current.filter((id) => id !== recordId));
  };

  const historyUsers = useMemo(() => [...new Map(
    history.filter((entry) => entry.user_id).map((entry) => [entry.user_id, entry.user_name || entry.user_id]),
  )], [history]);
  const mappedWorksheetCount = CATEGORIES.filter(([key]) => selectedSheets[key]).length;
  const mappingsChanged = CATEGORIES.some(([key]) =>
    (selectedSheets[key] || "") !== (status?.worksheets?.[key] || "")
  );
  const setupSteps = [
    { label: "Server access", complete: Boolean(status?.configured), detail: status?.configured ? "Service account ready" : "Admin setup required" },
    { label: "Spreadsheet", complete: Boolean(status?.connected), detail: status?.connected ? status.spreadsheet_title || "Connected" : "Connect a workbook" },
    { label: "Worksheet mapping", complete: mappedWorksheetCount > 0, detail: `${mappedWorksheetCount} of ${CATEGORIES.length} mapped` },
  ];

  if (loading) {
    return <p className="text-sm text-slate-500" role="status">Loading Google Sheets integration...</p>;
  }

  return (
    <div className="space-y-5" data-testid="google-sheets-integration">
      <PageHeader
        title="Google Sheets"
        subtitle="Manage workbook connections, field mappings and audited data transfers."
      >
        <Btn type="button" variant="outline" onClick={refresh} disabled={Boolean(busy)}>
          <RefreshCw size={16} className={busy === "refresh" ? "animate-spin" : ""} />
          Refresh status
        </Btn>
      </PageHeader>

      <section className="overflow-hidden rounded-xl border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-white shadow-sm">
        <div className="flex flex-col gap-6 p-5 sm:p-7 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <div className="rounded-xl border border-white/15 bg-white/10 p-3 text-emerald-300">
              <FileSpreadsheet size={26} />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-200">Data connection</p>
              <h2 className="mt-1 text-xl font-bold sm:text-2xl">
                {status?.spreadsheet_title || "Connect your spreadsheet"}
              </h2>
              <p className="mt-2 max-w-2xl text-sm text-slate-300">
                Preview every import before approval. ERP data remains the source of truth, and each transfer is recorded in the audit history.
              </p>
            </div>
          </div>
          <Badge cls={status?.connected
            ? "shrink-0 border-emerald-300/30 bg-emerald-300/10 px-3 py-1.5 text-emerald-200"
            : status?.connection_error
              ? "shrink-0 border-red-300/30 bg-red-300/10 px-3 py-1.5 text-red-200"
              : "shrink-0 border-white/20 bg-white/10 px-3 py-1.5 text-slate-200"}
          >
            <span className={`mr-2 inline-block h-2 w-2 rounded-full ${status?.connected ? "bg-emerald-300" : status?.connection_error ? "bg-red-300" : "bg-slate-400"}`} />
            {status?.connected ? "Connected" : status?.connection_error ? "Needs attention" : "Not connected"}
          </Badge>
        </div>
        <div className="grid border-t border-white/10 bg-black/10 sm:grid-cols-3">
          {setupSteps.map((step, index) => {
            const StepIcon = step.complete ? CircleCheck : CircleAlert;
            return (
              <div key={step.label} className={`flex items-center gap-3 px-5 py-3.5 ${index > 0 ? "border-t border-white/10 sm:border-l sm:border-t-0" : ""}`}>
                <StepIcon size={18} className={step.complete ? "shrink-0 text-emerald-300" : "shrink-0 text-amber-300"} />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">{step.label}</p>
                  <p className="truncate text-xs text-slate-400">{step.detail}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <Card className="overflow-hidden">
        <div className="flex items-start gap-3 border-b border-border/70 bg-slate-50/70 p-5">
          <div className="rounded-lg bg-blue-50 p-2 text-blue-700"><Link2 size={19} /></div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-bold text-slate-800">Workbook connection</h2>
              <Badge cls={status?.configured
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-amber-200 bg-amber-50 text-amber-800"}
              >
                {status?.configured ? "Server access ready" : "Admin setup required"}
              </Badge>
            </div>
            <p className="mt-1 text-sm text-slate-500">
              Paste a Google Sheets URL or ID. Service-account credentials stay on the server and are never entered here.
            </p>
            {status?.service_account_email && (
              <p className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-white px-2.5 py-1.5 text-xs text-slate-600 ring-1 ring-slate-200">
                <ShieldCheck size={14} className="text-emerald-700" />
                Share the workbook with <span className="font-mono font-semibold text-slate-800">{status.service_account_email}</span>
              </p>
            )}
          </div>
        </div>
        <div className="space-y-4 p-5">
          {!status?.configured && (
            <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">Google Sheets access is not configured</p>
                <p className="mt-1">Ask the hosting administrator to add <code className="rounded bg-amber-100 px-1">GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON</code> as a protected server secret.</p>
              </div>
            </div>
          )}
          {status?.connection_error && status?.configured && (
            <div className="flex gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
              <CircleAlert size={18} className="mt-0.5 shrink-0" />
              <p>{status.connection_error}</p>
            </div>
          )}
          <form onSubmit={connect} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <Input
                label="Spreadsheet URL or ID"
                value={spreadsheetId}
                onChange={(event) => setSpreadsheetId(event.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                autoComplete="url"
                required
              />
            </div>
            <Btn type="submit" disabled={!status?.configured || Boolean(busy) || !spreadsheetId.trim()} data-testid="connect-google-sheets">
              <CheckCircle2 size={16} />
              {busy === "connect" ? "Connecting..." : status?.connected ? "Update connection" : "Connect workbook"}
            </Btn>
          </form>
        </div>
      </Card>

      <Card className="p-5 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-violet-50 p-2 text-violet-700"><FileSpreadsheet size={19} /></div>
            <div>
              <h2 className="font-bold text-slate-800">Worksheet mapping</h2>
              <p className="mt-1 max-w-3xl text-sm text-slate-500">
                Match each ERP data group to a worksheet. Header names must match ERP fields; stable IDs are used to match records.
              </p>
            </div>
          </div>
          <Badge cls={mappedWorksheetCount
            ? "shrink-0 border-blue-200 bg-blue-50 text-blue-800"
            : "shrink-0 border-slate-200 bg-slate-100 text-slate-600"}
          >
            {mappedWorksheetCount} / {CATEGORIES.length} mapped
          </Badge>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {CATEGORIES.map(([key, label]) => (
            <label key={key} className="rounded-lg border border-border/80 bg-white p-3 text-xs font-semibold text-slate-600 transition-colors focus-within:border-primary/40 focus-within:ring-2 focus-within:ring-primary/10">
              <span className="flex items-center justify-between gap-2">
                {label}
                {selectedSheets[key] && <CircleCheck size={15} className="text-emerald-600" aria-label="Mapped" />}
              </span>
              <select
                value={selectedSheets[key] || ""}
                onChange={(event) => setSelectedSheets((current) => ({ ...current, [key]: event.target.value }))}
                disabled={!status?.connected || Boolean(busy)}
                data-testid={`google-sheets-tab-${key}`}
                className="mt-2 w-full rounded-md border border-input bg-slate-50 px-3 py-2.5 text-sm font-normal text-slate-700 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <option value="">Not mapped</option>
                {worksheets.map((sheet) => <option key={sheet.id} value={sheet.title}>{sheet.title}</option>)}
              </select>
            </label>
          ))}
        </div>
        <div className="flex flex-col gap-3 border-t border-border/70 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">Unmapped categories are skipped. Unknown worksheet columns are never imported.</p>
          <Btn onClick={saveWorksheets} disabled={!status?.connected || Boolean(busy) || !mappingsChanged} data-testid="save-google-sheets-worksheets">
            {mappingsChanged ? <Save size={16} /> : <CheckCircle2 size={16} />}
            {busy === "worksheets" ? "Saving mappings..." : mappingsChanged ? "Save mappings" : "Mappings saved"}
          </Btn>
        </div>
      </Card>

      <section className="space-y-3">
        <div>
          <h2 className="font-bold text-slate-800">Data transfers</h2>
          <p className="mt-1 text-sm text-slate-500">Imports always start with a review. Exports send ERP data to the selected workbook.</p>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="flex flex-col gap-4 p-5">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-blue-50 p-2 text-blue-700"><ArrowLeftRight size={19} /></div>
              <div><h3 className="font-bold text-slate-800">Accounting</h3><p className="mt-1 text-xs text-slate-500">Customers, invoices, payments and expenses.</p></div>
            </div>
            <div className="mt-auto flex flex-wrap gap-2">
              <Btn variant="outline" onClick={() => beginPreview("accounting")} disabled={!status?.connected || Boolean(busy)} data-testid="google-sheets-import-accounting">
                <ArrowDownToLine size={15} /> {busy === "preview:accounting" ? "Preparing..." : "Import"}
              </Btn>
              <Btn variant="outline" onClick={() => exportData("accounting")} disabled={!status?.connected || Boolean(busy)} data-testid="google-sheets-export-accounting">
                <ArrowUpFromLine size={15} /> {busy === "export:accounting" ? "Exporting..." : "Export"}
              </Btn>
            </div>
          </Card>
          <Card className="flex flex-col gap-4 p-5">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-emerald-50 p-2 text-emerald-700"><ArrowLeftRight size={19} /></div>
              <div><h3 className="font-bold text-slate-800">Stock</h3><p className="mt-1 text-xs text-slate-500">Products and quantities, with auditable stock movements.</p></div>
            </div>
            <div className="mt-auto flex flex-wrap gap-2">
              <Btn variant="outline" onClick={() => beginPreview("stock")} disabled={!status?.connected || Boolean(busy)} data-testid="google-sheets-import-stock">
                <ArrowDownToLine size={15} /> {busy === "preview:stock" ? "Preparing..." : "Import"}
              </Btn>
              <Btn variant="outline" onClick={() => exportData("stock")} disabled={!status?.connected || Boolean(busy)} data-testid="google-sheets-export-stock">
                <ArrowUpFromLine size={15} /> {busy === "export:stock" ? "Exporting..." : "Export"}
              </Btn>
            </div>
          </Card>
          <Card className="flex flex-col gap-4 border-primary/20 bg-primary/[0.03] p-5">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-primary/10 p-2 text-primary"><RefreshCw size={19} /></div>
              <div><h3 className="font-bold text-slate-800">Full sync</h3><p className="mt-1 text-xs text-slate-500">Review all import changes before applying them, then export.</p></div>
            </div>
            <div className="mt-auto">
              <Btn onClick={() => beginPreview("all", true)} disabled={!status?.connected || Boolean(busy)} data-testid="google-sheets-sync-all">
                {busy === "preview:all" ? "Preparing review..." : "Review full sync"}
              </Btn>
            </div>
          </Card>
        </div>
        <p className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
          <ShieldCheck size={15} className="mt-0.5 shrink-0 text-emerald-700" />
          Imports do not overwrite standalone financial balances. Stock quantity changes require per-record approval; unit costs and selling prices are excluded.
        </p>
      </section>

      {preview && (
        <Card className="space-y-4 overflow-hidden" data-testid="google-sheets-preview">
          <div className="flex flex-wrap items-start justify-between gap-3 p-5 pb-0">
            <div>
              <h2 className="font-bold text-slate-800">Import preview{syncAllAfterApproval ? " · Sync All" : ""}</h2>
              <p className="mt-1 text-sm text-slate-500">Nothing has been written to the ERP. Select each record you explicitly approve.</p>
            </div>
            <Btn variant="outline" onClick={() => { setPreview(null); setApproved([]); setSyncAllAfterApproval(false); }} disabled={busy === "commit"}>Cancel preview</Btn>
          </div>
          <div className="grid grid-cols-2 gap-2 px-5 sm:grid-cols-3 lg:grid-cols-6">
            {COUNT_LABELS.map(([key, label]) => (
              <div key={key} className="rounded-lg border border-border p-3">
                <p className="text-xs text-slate-500">{label}</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-slate-800">{preview.counts?.[key] || 0}</p>
              </div>
            ))}
          </div>
          {preview.category_errors?.length > 0 && (
            <div className="mx-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              {preview.category_errors.map((item) => <p key={item.category}><b>{humanize(item.category)}:</b> {item.error}</p>)}
            </div>
          )}
          {preview.records.length === 0 ? <p className="px-5 pb-5 text-sm text-slate-500">No records were found in the selected worksheets.</p> : (
            <div className="overflow-x-auto border-y border-border">
              <table className="w-full min-w-[980px] text-sm">
                <thead><tr className="bg-slate-50 text-left text-xs text-slate-500">
                  <th className="w-12 px-4 py-3">Approve</th><th className="px-4 py-3">Category / ID</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Field comparison</th><th className="px-4 py-3">Proposal / Notes</th>
                </tr></thead>
                <tbody>
                  {preview.records.map((record) => (
                    <tr key={record.record_id} className="border-t border-border/60 align-top" data-testid={`google-sheets-preview-${record.record_id}`}>
                      <td className="px-4 py-3">
                        {record.importable && <input
                          type="checkbox"
                          aria-label={`Approve ${humanize(record.category)} ${record.stable_id}`}
                          checked={approved.includes(record.record_id)}
                          onChange={(event) => toggleApproval(record.record_id, event.target.checked)}
                        />}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-700">{humanize(record.category)}</p>
                        <p className="mt-1 font-mono text-xs text-slate-500">{record.stable_id || "Missing stable ID"}</p>
                      </td>
                      <td className="px-4 py-3"><Badge cls={statusClass(record.status)}>{humanize(record.status)}</Badge></td>
                      <td className="px-4 py-3">
                        {record.fields?.length ? <div className="space-y-2">
                          {record.fields.map((field) => (
                            <div key={field.field} className="grid grid-cols-[110px_1fr_1fr] gap-2 text-xs">
                              <b className="text-slate-600">{humanize(field.field)}</b>
                              <span><span className="text-slate-400">ERP:</span> {String(field.erp_value ?? "-")}</span>
                              <span><span className="text-slate-400">Sheets:</span> {String(field.sheets_value ?? "-")}</span>
                              <span className="col-start-2 col-span-2"><span className="text-slate-400">Difference:</span> {String(field.difference ?? "-")}</span>
                            </div>
                          ))}
                        </div> : <span className="text-xs text-slate-400">No field differences</span>}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {record.fields?.length ? record.fields.map((field) => (
                          <p key={field.field}><b>{humanize(field.field)}:</b> {String(field.erp_value ?? "-")} → {String(field.imported_value ?? "-")}</p>
                        )) : null}
                        {record.related_transactions?.length > 0 && (
                          <div className="mt-2 border-t border-border/60 pt-2">
                            <p className="font-semibold text-slate-700">ERP balance contributors:</p>
                            {record.related_transactions.map((transaction) => (
                              <p key={`${transaction.type}:${transaction.id}`} className="mt-1">
                                {humanize(transaction.type)} · {transaction.reference || transaction.id}
                                {transaction.date ? ` · ${transaction.date}` : ""}
                                {transaction.type === "invoice"
                                  ? ` · outstanding R ${transaction.outstanding} · paid R ${transaction.amount_paid}`
                                  : ` · R ${transaction.amount}`}
                                {transaction.status ? ` · ${transaction.status}` : ""}
                              </p>
                            ))}
                          </div>
                        )}
                        {record.message && <p className="mt-1 text-amber-800">{record.message}</p>}
                        {!record.importable && !record.message && <p className="text-slate-400">No action required</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 p-5 pt-0">
            <p className="text-xs text-slate-500">{approved.length} record(s) explicitly approved.</p>
            <Btn onClick={commitImport} disabled={Boolean(busy) || (!approved.length && !syncAllAfterApproval)} data-testid="google-sheets-confirm-import">
              {busy === "commit" ? "Applying approved records..." : syncAllAfterApproval ? "Approve and SYNC ALL" : "Approve selected import"}
            </Btn>
          </div>
        </Card>
      )}

      <Card className="p-5 space-y-4" data-testid="google-sheets-history">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-slate-800">Sync History</h2>
            <p className="mt-1 text-sm text-slate-500">Audited import previews and completed transfers.</p>
          </div>
          <Btn variant="outline" onClick={() => loadHistory()}><RefreshCw size={15} /> Refresh history</Btn>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Input label="From" type="date" value={filters.start_date} onChange={(event) => setFilters({ ...filters, start_date: event.target.value })} />
          <Input label="To" type="date" value={filters.end_date} onChange={(event) => setFilters({ ...filters, end_date: event.target.value })} />
          <label className="text-xs font-semibold text-slate-600">User
            <select value={filters.user_id} onChange={(event) => setFilters({ ...filters, user_id: event.target.value })} className="mt-1.5 w-full rounded-lg border border-input bg-white px-3 py-2.5 text-sm font-normal">
              <option value="">All users</option>
              {historyUsers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Type
            <select value={filters.sync_type} onChange={(event) => setFilters({ ...filters, sync_type: event.target.value })} className="mt-1.5 w-full rounded-lg border border-input bg-white px-3 py-2.5 text-sm font-normal">
              <option value="">All types</option><option value="accounting">Accounting</option><option value="stock">Stock</option><option value="all">Sync All</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Status
            <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className="mt-1.5 w-full rounded-lg border border-input bg-white px-3 py-2.5 text-sm font-normal">
              <option value="">All statuses</option><option value="preview">Preview</option><option value="success">Success</option><option value="partial">Partial</option><option value="failed">Failed</option>
            </select>
          </label>
        </div>
        <div className="flex justify-end"><Btn variant="outline" onClick={() => loadHistory(filters)}>Apply filters</Btn></div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead><tr className="border-b border-border bg-slate-50 text-left text-xs text-slate-500">
              <th className="px-3 py-2">Date and time</th><th className="px-3 py-2">User</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Direction</th><th className="px-3 py-2">Processed / imported / exported</th><th className="px-3 py-2">Conflicts / errors</th><th className="px-3 py-2">Status</th>
            </tr></thead>
            <tbody>{history.length ? history.map((entry) => (
              <tr key={entry.id} className="border-b border-border/60">
                <td className="px-3 py-2 whitespace-nowrap">{entry.created_at ? new Date(entry.created_at).toLocaleString() : "-"}</td>
                <td className="px-3 py-2">{entry.user_name || entry.user_id || "-"}</td>
                <td className="px-3 py-2">{humanize(entry.type)}</td>
                <td className="px-3 py-2 capitalize">{entry.direction}</td>
                <td className="px-3 py-2 tabular-nums">{entry.records_processed || 0} / {entry.records_imported || 0} / {entry.records_exported || 0}</td>
                <td className="px-3 py-2 tabular-nums">
                  {entry.conflicts || 0} / {entry.errors || 0}
                  {entry.error_details?.length > 0 && (
                    <ul className="mt-1 max-w-xs list-inside list-disc whitespace-normal text-xs text-red-700">
                      {entry.error_details.slice(0, 3).map((detail, index) => <li key={`${entry.id}:error:${index}`}>{detail}</li>)}
                    </ul>
                  )}
                </td>
                <td className="px-3 py-2"><Badge cls={statusClass(entry.status)}>{humanize(entry.status)}</Badge></td>
              </tr>
            )) : <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-500">No sync operations match these filters.</td></tr>}</tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
