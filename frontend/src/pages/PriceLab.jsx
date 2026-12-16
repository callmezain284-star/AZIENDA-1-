import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import {
  Activity, ArrowDownRight, ArrowUpRight, BarChart3, Bookmark, Building2,
  Check, ChevronDown, Clock3, Download, FileText, FlaskConical, Info,
  Lightbulb, LoaderCircle, Package, ShieldCheck, Sparkles, Users,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { api, apiError } from "@/lib/api";
import { companyProfileName } from "@/lib/company";
import { fmtMoney, today } from "@/lib/format";
import {
  calculatePriceLabScenarios,
  estimateObservedPriceElasticity,
  isPriceLabLineForProduct,
  productLineKey,
  summarizePriceLabLines,
  uniquePriceLabInvoices,
} from "@/lib/priceLab.mjs";
import "@/price-lab.css";

const periods = [
  ["1M", "1 month"],
  ["3M", "3 months"],
  ["6M", "6 months"],
  ["12M", "12 months"],
  ["custom", "Custom range"],
];
const scenarioNames = {
  conservative: "Conservative",
  realistic: "Realistic",
  optimistic: "Optimistic",
};
const defaultDemand = { conservative: -10, realistic: 0, optimistic: 10 };
const inputClass = "pl-input";

function subtractMonths(monthCount) {
  const end = new Date(`${today()}T12:00:00`);
  end.setMonth(end.getMonth() - monthCount);
  return end.toISOString().slice(0, 10);
}

function formatPercent(value) {
  const number = Number(value);
  return `${number > 0 ? "+" : ""}${number.toFixed(1)}%`;
}

function priceLineMatches(price, product, zone) {
  const category = product.category || product.product;
  return normalize(price.category) === normalize(category)
    && normalize(price.size) === normalize(product.size || product.dimensions)
    && price.active !== false
    && price.archived !== true
    && price.confirmed === true
    && (zone == null || price.zone === zone)
    && Number.isFinite(Number(price.price))
    && Number(price.price) > 0;
}

function normalize(value) {
  return String(value || "").trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

function transactionProductLabel(line) {
  const name = line.product || line.category || line.description || "Unlabelled product";
  const size = line.size || line.dimensions;
  return `${name}${size ? ` · ${size}` : ""}`;
}

function productLabel(product) {
  const size = product?.size || product?.dimensions;
  return `${size ? `${size} ` : ""}${product?.product || "Select product"}`;
}

function makeMonthLabel(key) {
  return new Date(`${key}-01T12:00:00`).toLocaleDateString("en-ZA", { month: "short", year: "2-digit" });
}

function scenarioForDisplay(scenario) {
  if (!scenario) return scenario;
  return {
    id: scenario.id,
    proposedPrice: scenario.proposed_price,
    estimatedQuantity: scenario.estimated_quantity,
    revenue: scenario.revenue,
    revenueDifference: scenario.revenue_difference,
    grossProfit: scenario.gross_profit,
    demandAdjustment: scenario.demand_adjustment,
  };
}

function ProductPicker({ products, selected, onSelect, onSearch, searching, searchError }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open || query.trim().length < 2) return undefined;
    const timer = window.setTimeout(() => onSearch(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [onSearch, open, query]);
  const matches = products.filter((product) => {
    const text = `${product.product} ${product.product_id} ${product.sku} ${product.category} ${product.size || product.dimensions}`;
    return normalize(text).includes(normalize(query));
  }).slice(0, 12);
  return (
    <div className="pl-picker">
      <label htmlFor="price-lab-product">Select Product</label>
      <div className="pl-picker-control">
        <Package size={18} />
        <input
          id="price-lab-product"
          value={open ? query : selected ? productLabel(selected) : ""}
          onFocus={() => { setOpen(true); setQuery(""); }}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
            if (event.key === "Enter" && matches[0]) {
              event.preventDefault();
              onSelect(matches[0]);
              setOpen(false);
            }
          }}
          placeholder="Search name, code, category or size"
          role="combobox"
          aria-expanded={open}
          aria-controls="price-lab-product-options"
          aria-autocomplete="list"
          autoComplete="off"
        />
        <button type="button" aria-label="Show product options" onClick={() => setOpen((value) => !value)}><ChevronDown size={16} /></button>
      </div>
      {open && (
        <div className="pl-picker-options" id="price-lab-product-options" role="listbox">
          {matches.map((product) => (
            <button type="button" key={product.key} role="option" aria-selected={selected?.key === product.key} onClick={() => { onSelect(product); setOpen(false); }}>
              <span>{product.product} <small>{product.size || product.dimensions || product.category}</small></span>
              <small>{product.product_id || "ERP product"}</small>
            </button>
          ))}
          {!matches.length && <p>No ERP products match this search.</p>}
          {searching && <p>Searching the ERP product catalog…</p>}
          {searchError && <p role="alert">{searchError}</p>}
        </div>
      )}
    </div>
  );
}

function PriceLab({ companyId, profiles, onCompanyChange }) {
  const { user } = useAuth();
  const reduceMotion = useReducedMotion();
  const [period, setPeriod] = useState("12M");
  const [customStart, setCustomStart] = useState(subtractMonths(12));
  const [customEnd, setCustomEnd] = useState(today());
  const [report, setReport] = useState(null);
  const [catalog, setCatalog] = useState([]);
  const [searchedCatalog, setSearchedCatalog] = useState([]);
  const [catalogSearchError, setCatalogSearchError] = useState("");
  const [catalogSearching, setCatalogSearching] = useState(false);
  const [priceList, setPriceList] = useState([]);
  const [stock, setStock] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dataWarnings, setDataWarnings] = useState([]);
  const [selectedProductKey, setSelectedProductKey] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [proposedPrice, setProposedPrice] = useState("");
  const [demandAdjustments, setDemandAdjustments] = useState(defaultDemand);
  const [scenarios, setScenarios] = useState(null);
  const [simulating, setSimulating] = useState(false);
  const [savedSimulations, setSavedSimulations] = useState([]);
  const [loadedRangeKey, setLoadedRangeKey] = useState("");
  const [restoreSimulation, setRestoreSimulation] = useState(null);
  const [restorePriceOnce, setRestorePriceOnce] = useState(false);
  const [saving, setSaving] = useState(false);
  const [communication, setCommunication] = useState("");
  const [showCommunication, setShowCommunication] = useState(false);
  const productSearchSequence = useRef(0);

  const dateRange = useMemo(() => {
    if (period === "custom") return { start_date: customStart, end_date: customEnd };
    const count = Number.parseInt(period, 10) || 12;
    return { start_date: subtractMonths(count), end_date: today() };
  }, [period, customStart, customEnd]);
  const rangeKey = `${dateRange.start_date}:${dateRange.end_date}`;

  useEffect(() => {
    let active = true;
    const invalidRange = !dateRange.start_date || !dateRange.end_date || dateRange.start_date > dateRange.end_date;
    if (invalidRange) {
      setError("Choose a valid date range.");
      setReport(null);
      setScenarios(null);
      setDataWarnings([]);
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    setError("");
    setDataWarnings([]);
    setReport(null);
    setScenarios(null);
    setLoadedRangeKey("");
    const requests = [
      api.getUncached("/price-lab/history", {
        start_date: dateRange.start_date,
        end_date: dateRange.end_date,
        company_id: companyId,
      }),
      api.getUncached("/products", { page: 1, page_size: 100 }),
      api.getUncached("/prices"),
      user?.is_owner ? api.getUncached("/stock") : Promise.resolve([]),
      api.getUncached("/price-lab/simulations", { company_id: companyId }),
    ];
    Promise.allSettled(requests).then((results) => {
      if (!active) return;
      const [reportResult, productsResult, pricesResult, stockResult, simulationsResult] = results;
      const warnings = [];
      if (reportResult.status === "rejected") {
        setError(apiError(reportResult.reason));
      } else {
        setReport(reportResult.value);
        setLoadedRangeKey(`${companyId}:${dateRange.start_date}:${dateRange.end_date}`);
      }
      if (productsResult.status === "fulfilled") setCatalog(productsResult.value?.items || []);
      else warnings.push(`Product catalog unavailable: ${apiError(productsResult.reason)}`);
      if (pricesResult.status === "fulfilled") setPriceList(pricesResult.value || []);
      else warnings.push(`Current ERP price list unavailable: ${apiError(pricesResult.reason)}`);
      if (stockResult.status === "fulfilled") setStock(stockResult.value || []);
      else warnings.push(`Authorized cost data unavailable: ${apiError(stockResult.reason)}`);
      if (simulationsResult.status === "fulfilled") setSavedSimulations(simulationsResult.value || []);
      else warnings.push(`Simulation history unavailable: ${apiError(simulationsResult.reason)}`);
      setDataWarnings(warnings);
      setLoading(false);
    });
    return () => { active = false; };
  }, [companyId, rangeKey, user?.is_owner]);

  const invoices = useMemo(() => uniquePriceLabInvoices(report?.invoices || []), [report]);
  const searchProducts = useCallback(async (query) => {
    const sequence = ++productSearchSequence.current;
    setCatalogSearching(true);
    setCatalogSearchError("");
    try {
      const results = await Promise.allSettled([
        api.getUncached("/products", { q: query, page: 1, page_size: 100 }),
        api.getUncached("/products", { category: query, page: 1, page_size: 100 }),
      ]);
      if (sequence !== productSearchSequence.current) return;
      const unique = new Map();
      results.filter((result) => result.status === "fulfilled")
        .forEach((result) => (result.value?.items || []).forEach((product) => {
        unique.set(product.stock_id || product.id || product.product_id, product);
      }));
      setSearchedCatalog([...unique.values()]);
      const failed = results.find((result) => result.status === "rejected");
      if (failed) setCatalogSearchError(apiError(failed.reason));
    } catch (searchError) {
      if (sequence === productSearchSequence.current) setCatalogSearchError(apiError(searchError));
    } finally {
      if (sequence === productSearchSequence.current) setCatalogSearching(false);
    }
  }, []);
  const products = useMemo(() => {
    const byKey = new Map();
    [...catalog, ...searchedCatalog].forEach((product) => {
      const name = product.product || product.category || product.description;
      const size = product.size || product.dimensions || "";
      const key = productLineKey(name, size);
      if (name && key !== "|") byKey.set(key, {
        ...product,
        key,
        product: name,
        size,
        category: product.category || name,
      });
    });
    invoices.forEach((invoice) => (invoice.items || []).forEach((line) => {
      const name = line.product || line.category || line.description;
      const size = line.size || line.dimensions || "";
      const key = productLineKey(name, size);
      if (name && !byKey.has(key)) {
        byKey.set(key, {
          key, product: name, category: line.category || name, size,
          product_id: line.product_id || "",
          stock_id: line.stock_id || "",
        });
      }
    }));
    return [...byKey.values()].sort((left, right) => left.product.localeCompare(right.product)
      || (left.size || "").localeCompare(right.size || ""));
  }, [catalog, searchedCatalog, invoices]);
  const selectedProduct = products.find((product) => product.key === selectedProductKey) || null;

  useEffect(() => {
    if (!restoreSimulation || loading
      || loadedRangeKey !== `${companyId}:${restoreSimulation.start_date}:${restoreSimulation.end_date}`) return;
    const product = products.find((item) => (
      item.product_id === restoreSimulation.product_id
      || item.stock_id === restoreSimulation.product_id
      || item.key === restoreSimulation.product_id
    ));
    if (product) setSelectedProductKey(product.key);
    setProposedPrice(String(restoreSimulation.proposed_price));
    setDemandAdjustments(restoreSimulation.demand_assumptions || defaultDemand);
    setScenarios(restoreSimulation.scenarios?.map(scenarioForDisplay) || null);
    setRestorePriceOnce(true);
    setRestoreSimulation(null);
  }, [companyId, loadedRangeKey, loading, products, restoreSimulation]);

  useEffect(() => {
    if (!products.length) {
      setSelectedProductKey("");
      return;
    }
    if (!products.some((product) => product.key === selectedProductKey)) {
      setSelectedProductKey(products[0].key);
    }
  }, [products, selectedProductKey]);

  const categories = useMemo(() => [...new Set(products.map((product) => product.category).filter(Boolean))].sort(), [products]);
  const filteredProducts = useMemo(
    () => selectedCategory ? products.filter((product) => product.category === selectedCategory) : products,
    [products, selectedCategory],
  );
  const selectableProducts = useMemo(() => {
    if (!selectedCategory || filteredProducts.some((product) => product.key === selectedProductKey)) return filteredProducts;
    return products;
  }, [filteredProducts, products, selectedCategory, selectedProductKey]);

  useEffect(() => {
    if (selectedCategory && !filteredProducts.some((product) => product.key === selectedProductKey) && filteredProducts[0]) {
      setSelectedProductKey(filteredProducts[0].key);
    }
  }, [filteredProducts, selectedCategory, selectedProductKey]);

  const customerOptions = useMemo(() => {
    const entries = new Map();
    invoices.forEach((invoice) => {
      const id = invoice.customer_id || invoice.customer_name;
      if (id) entries.set(id, { id, name: invoice.customer_name || "Customer not recorded" });
    });
    return [...entries.values()].sort((left, right) => left.name.localeCompare(right.name));
  }, [invoices]);
  const productLines = useMemo(
    () => selectedProduct ? summarizePriceLabLines(invoices, selectedProduct) : [],
    [invoices, selectedProduct],
  );
  const customerInvoices = useMemo(
    () => selectedCustomer
      ? invoices.filter((invoice) => (invoice.customer_id || invoice.customer_name) === selectedCustomer)
      : invoices,
    [invoices, selectedCustomer],
  );
  const selectedCustomerName = customerOptions.find((customer) => customer.id === selectedCustomer)?.name || "";
  const visibleLines = useMemo(() => selectedCustomer
    ? productLines.filter((line) => line.customerId === selectedCustomer || line.customer === selectedCustomerName)
    : productLines, [productLines, selectedCustomer, selectedCustomerName]);
  const historicalQuantity = visibleLines.reduce((sum, line) => sum + line.quantity, 0);
  const historicalRevenue = visibleLines.reduce((sum, line) => sum + line.revenue, 0);
  const historicalAveragePrice = historicalQuantity ? historicalRevenue / historicalQuantity : null;
  const elasticityEstimate = useMemo(
    () => estimateObservedPriceElasticity(visibleLines),
    [visibleLines],
  );
  const baselineInvoiceIds = new Set(visibleLines.map((line) => line.invoiceId));
  const baselineInvoices = customerInvoices.filter((invoice) => baselineInvoiceIds.has(invoice.id || invoice.number));
  const baselineOrderValues = baselineInvoices.map((invoice) => invoice.amount ?? invoice.total);
  const averageOrderValue = baselineOrderValues.length
    && baselineOrderValues.every((value) => value !== null && value !== undefined && Number.isFinite(Number(value)))
    ? baselineOrderValues.reduce((sum, value) => sum + Number(value), 0) / baselineOrderValues.length
    : null;
  const matchingPriceRows = selectedProduct
    ? priceList.filter((price) => priceLineMatches(price, selectedProduct, null))
    : [];
  const latestZone = visibleLines.at(-1)?.zone;
  const currentPriceRecord = latestZone != null
    ? matchingPriceRows.find((price) => price.zone === latestZone)
    : matchingPriceRows.length === 1 ? matchingPriceRows[0] : null;
  const livePrice = currentPriceRecord ? Number(currentPriceRecord.price) : null;
  const lastObservedPrice = visibleLines.at(-1)?.unitPrice ?? null;
  const currentPrice = livePrice ?? lastObservedPrice;
  const currentPriceSource = livePrice == null
    ? lastObservedPrice == null ? "No recorded price" : "Last invoiced price · not the live price list"
    : "Authorized ERP price list";
  const unitCost = useMemo(() => {
    if (!user?.is_owner || !selectedProduct) return null;
    const item = stock.find((record) => (
      (selectedProduct.stock_id && record.id === selectedProduct.stock_id)
      || (normalize(record.product) === normalize(selectedProduct.product)
        && normalize(record.size) === normalize(selectedProduct.size || selectedProduct.dimensions))
    ));
    if (item?.unit_cost === null || item?.unit_cost === undefined || item?.unit_cost === "") return null;
    const cost = Number(item.unit_cost);
    return Number.isFinite(cost) && cost >= 0 ? cost : null;
  }, [selectedProduct, stock, user?.is_owner]);

  useEffect(() => {
    if (restorePriceOnce) {
      setRestorePriceOnce(false);
      return;
    }
    if (currentPrice != null) setProposedPrice(String(currentPrice));
    else setProposedPrice("");
    setScenarios(null);
  }, [selectedProductKey, currentPrice, selectedCustomer, dateRange.start_date, dateRange.end_date, restorePriceOnce]);

  const priceNumber = Number(proposedPrice);
  const priceValid = Number.isFinite(priceNumber) && priceNumber > 0;
  const priceChangePercent = currentPrice > 0 && priceValid ? ((priceNumber / currentPrice) - 1) * 100 : 0;
  const priceDirty = priceValid && currentPrice != null && Math.abs(priceNumber - currentPrice) > 0.0001;
  const lowPrice = currentPrice == null ? 0 : Math.max(0.01, currentPrice * 0.5);
  const highPrice = currentPrice == null ? 1 : currentPrice * 1.8;
  const customerPattern = useMemo(() => {
    if (!selectedCustomer) return null;
    const rows = visibleLines;
    const purchaseDates = [...new Set(rows.map((line) => line.date).filter(Boolean))].sort();
    const intervalDays = [];
    for (let index = 1; index < purchaseDates.length; index += 1) {
      const difference = (new Date(`${purchaseDates[index]}T12:00:00`) - new Date(`${purchaseDates[index - 1]}T12:00:00`)) / 86400000;
      if (Number.isFinite(difference) && difference >= 0) intervalDays.push(difference);
    }
    const baskets = customerInvoices.filter((invoice) => (invoice.items || []).some((line) => isPriceLabLineForProduct(line, selectedProduct)));
    const combinationCounts = new Map();
    baskets.forEach((invoice) => {
      const otherProducts = new Set((invoice.items || [])
        .filter((line) => !isPriceLabLineForProduct(line, selectedProduct))
        .map(transactionProductLabel));
      otherProducts.forEach((name) => combinationCounts.set(name, (combinationCounts.get(name) || 0) + 1));
    });
    const combinations = [...combinationCounts.entries()]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 4)
      .map(([name, count]) => ({ name, count, sampleSize: baskets.length }));
    return {
      rows,
      dates: purchaseDates,
      frequency: intervalDays.length
        ? Math.round(intervalDays.reduce((sum, value) => sum + value, 0) / intervalDays.length)
        : null,
      combinations,
      baskets: baskets.length,
    };
  }, [customerInvoices, selectedCustomer, selectedProduct, visibleLines]);

  const changedTransactions = visibleLines.filter((line, index, rows) => index > 0 && line.unitPrice !== rows[index - 1].unitPrice);
  const latestPriceChange = changedTransactions.at(-1) || null;
  const chartData = useMemo(() => {
    const months = new Map();
    visibleLines.forEach((line) => {
      const month = line.date.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(month)) return;
      const totals = months.get(month) || { revenue: 0, quantity: 0, weightedPrice: 0 };
      totals.revenue += line.revenue;
      totals.quantity += line.quantity;
      totals.weightedPrice += line.unitPrice * line.quantity;
      months.set(month, totals);
    });
    return [...months.entries()].sort(([left], [right]) => left.localeCompare(right))
      .map(([month, values]) => ({
        month: makeMonthLabel(month),
        revenue: values.revenue,
        quantity: values.quantity,
        averagePrice: values.quantity ? values.weightedPrice / values.quantity : 0,
      }));
  }, [visibleLines]);
  const selectedCustomerInvoices = useMemo(() => {
    const productInvoiceIds = new Set(visibleLines.map((line) => line.invoiceId));
    return customerInvoices.filter((invoice) => productInvoiceIds.has(invoice.id || invoice.number));
  }, [customerInvoices, visibleLines]);
  const customerRecentDates = (customerPattern?.dates || []).slice(-3).reverse();

  const handlePriceChange = (value) => {
    setProposedPrice(value);
    setScenarios(null);
  };
  const handleSimulate = () => {
    if (!selectedProduct || !priceValid || !historicalQuantity) {
      toast.error("Select a product with recorded sales and enter a valid proposed price.");
      return;
    }
    setSimulating(true);
    try {
      const values = calculatePriceLabScenarios({
        proposedPrice: priceNumber,
        baselineQuantity: historicalQuantity,
        baselineRevenue: historicalRevenue,
        unitCost,
        demandAdjustments,
      });
      setScenarios(values);
      setSimulating(false);
    } catch (simulationError) {
      setSimulating(false);
      toast.error(simulationError.message);
    }
  };

  const saveScenario = async () => {
    if (!scenarios || !selectedProduct || !priceValid) return;
    setSaving(true);
    try {
      const saved = await api.post("/price-lab/simulations", {
        company_id: companyId,
        product_id: selectedProduct.product_id || selectedProduct.stock_id || selectedProduct.key,
        product_name: selectedProduct.product,
        original_price: currentPrice,
        proposed_price: priceNumber,
        start_date: dateRange.start_date,
        end_date: dateRange.end_date,
        demand_assumptions: demandAdjustments,
        scenarios: scenarios.map((scenario) => ({
          id: scenario.id,
          proposed_price: scenario.proposedPrice,
          estimated_quantity: scenario.estimatedQuantity,
          revenue: scenario.revenue,
          revenue_difference: scenario.revenueDifference,
          gross_profit: scenario.grossProfit,
          demand_adjustment: scenario.demandAdjustment,
        })),
        confidence: elasticityEstimate.elasticity == null
          ? `${elasticityEstimate.confidence}; ${elasticityEstimate.observations} customer-month observations`
          : `${elasticityEstimate.confidence}; 95% interval ${elasticityEstimate.interval95[0]} to ${elasticityEstimate.interval95[1]}; not causal`,
      });
      setSavedSimulations((items) => [saved, ...items.filter((item) => item.id !== saved.id)].slice(0, 100));
      toast.success("Simulation saved. No ERP prices were changed.");
    } catch (saveError) {
      toast.error(`Could not save simulation: ${apiError(saveError)}`);
    } finally {
      setSaving(false);
    }
  };

  const reopenSimulation = (simulation) => {
    setPeriod("custom");
    setCustomStart(simulation.start_date);
    setCustomEnd(simulation.end_date);
    setRestoreSimulation(simulation);
    window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });
  };

  const exportReport = () => {
    const rows = [
      ["Date", "Invoice", "Customer", "Quantity", "Unit price", "Product revenue"],
      ...visibleLines.map((line) => [line.date, line.invoiceNumber, line.customer, line.quantity, line.unitPrice, line.revenue]),
    ];
    if (scenarios) {
      rows.push([], ["Scenario", "Proposed price", "Estimated quantity", "Estimated revenue", "Revenue difference", "Demand assumption"]);
      scenarios.forEach((scenario) => rows.push([
        scenarioNames[scenario.id], scenario.proposedPrice, scenario.estimatedQuantity,
        scenario.revenue, scenario.revenueDifference, `${scenario.demandAdjustment}%`,
      ]));
    }
    const csv = rows.map((row) => row.map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`).join(",")).join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    link.download = `price-lab-${companyId}-${dateRange.start_date}-${dateRange.end_date}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const customerInsight = useMemo(() => {
    if (!selectedCustomer) return "Choose a customer to review their recorded purchasing history.";
    if (!visibleLines.length) return "No purchases for this product were found for this customer in the selected period.";
    const total = visibleLines.length;
    return `${selectedCustomerName} purchased this product on ${total} recorded invoice line${total === 1 ? "" : "s"} in the selected period, totalling ${historicalQuantity.toLocaleString()} units. This is historical evidence only; it does not establish how the customer will respond to a price change.`;
  }, [historicalQuantity, selectedCustomer, selectedCustomerName, visibleLines.length]);
  const pricingInsight = useMemo(() => {
    if (!selectedProduct) return "Select a product to inspect its evidence.";
    if (!visibleLines.length) return "No product sales were found in this period. Demand response and revenue forecasts are unavailable.";
    if (!priceDirty) return `The proposed price matches the ${currentPriceSource.toLocaleLowerCase()}. Historical average selling price was ${fmtMoney(historicalAveragePrice)} across ${visibleLines.length} matched invoice line${visibleLines.length === 1 ? "" : "s"}.`;
    return `The proposed price is ${formatPercent(priceChangePercent)} versus ${fmtMoney(currentPrice)}. Invoice history describes past transactions; it does not prove price elasticity or customer willingness to pay. Review the manual demand assumptions before interpreting estimates.`;
  }, [currentPrice, currentPriceSource, historicalAveragePrice, priceChangePercent, priceDirty, selectedProduct, visibleLines.length]);

  const renderSelectorPanel = () => (
    <section className="pl-selectors">
      <ProductPicker
        products={selectableProducts}
        selected={selectedProduct}
        onSelect={(product) => { setSelectedProductKey(product.key); setScenarios(null); }}
        onSearch={searchProducts}
        searching={catalogSearching}
        searchError={catalogSearchError}
      />
      <label className="pl-company-field">
        <span>Company</span>
        <span className="pl-company-control"><Building2 size={17} />
          <select value={companyId} disabled={profiles.length < 2} onChange={(event) => onCompanyChange(event.target.value)} aria-label="Company">
            {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name || companyProfileName(profile.id)}</option>)}
          </select>
          <ChevronDown size={13} />
        </span>
      </label>
      <div className="pl-current-price">
        <span>Current Price <Info size={12} title={currentPriceSource} /></span>
        <strong>{currentPrice == null ? "Unavailable" : fmtMoney(currentPrice)}</strong>
        <small title={currentPriceSource}>{currentPriceSource}</small>
      </div>
      <div className="pl-adjust-price">
        <div className="pl-adjust-heading">
          <label htmlFor="price-lab-exact-price">Adjust Price <Info size={12} title="Changing this value does not update the ERP price list." /></label>
          <strong>{priceValid ? fmtMoney(priceNumber) : "Enter a price"}
            {priceDirty && <em className={priceChangePercent < 0 ? "is-negative" : "is-positive"}>{formatPercent(priceChangePercent)}</em>}
          </strong>
        </div>
        <input
          id="price-lab-exact-price"
          type="range"
          min={lowPrice}
          max={highPrice}
          step={Math.max(0.01, (highPrice - lowPrice) / 300)}
          value={priceValid ? Math.min(highPrice, Math.max(lowPrice, priceNumber)) : lowPrice}
          onChange={(event) => handlePriceChange(event.target.value)}
          aria-label="Proposed selling price slider"
          disabled={currentPrice == null}
        />
        <div className="pl-range-labels"><span>{fmtMoney(lowPrice)}</span><span>{fmtMoney(highPrice)}</span></div>
        <div className="pl-price-tools">
          <input className={inputClass} type="number" min="0.01" step="0.01" value={proposedPrice} onChange={(event) => handlePriceChange(event.target.value)} aria-label="Enter exact proposed price" placeholder="Exact price" />
          {[-5, 0, 5, 10, 15].map((adjustment) => (
            <button type="button" key={adjustment} onClick={() => currentPrice != null && handlePriceChange((currentPrice * (1 + adjustment / 100)).toFixed(2))} disabled={currentPrice == null}>
              {adjustment > 0 ? "+" : ""}{adjustment}%
            </button>
          ))}
        </div>
      </div>
      <button type="button" className={`pl-simulate ${priceDirty ? "is-ready" : ""}`} onClick={handleSimulate} disabled={!priceDirty || !priceValid || !historicalQuantity || simulating}>
        {simulating ? <LoaderCircle size={19} className="animate-spin" /> : <Sparkles size={19} />}
        <span>SIMULATE<small>{simulating ? "Calculating estimates…" : "Run price impact analysis"}</small></span>
      </button>
    </section>
  );

  const renderHistoryChart = () => (
    <section className="pl-panel pl-chart-panel">
      <div className="pl-panel-heading">
        <div><BarChart3 /><div><h2>Revenue Impact</h2><p>Invoice line value (quantity × recorded unit price) · invoice-level adjustments are not allocated</p></div></div>
        <div className="pl-period-tabs" aria-label="Historical period">
          {periods.map(([id, label]) => <button type="button" key={id} onClick={() => setPeriod(id)} aria-pressed={period === id} title={label}>{id}</button>)}
        </div>
      </div>
      {period === "custom" && (
        <div className="pl-custom-dates">
          <label>From <input className={inputClass} type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} /></label>
          <label>To <input className={inputClass} type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} /></label>
        </div>
      )}
      <div className="pl-chart-legend">
        <span><i className="pl-legend-revenue" />Revenue (historical)</span>
        <span><i className="pl-legend-price" />Average unit price (historical)</span>
        {scenarios && <span><i className="pl-legend-proposed" />Proposed price ({fmtMoney(priceNumber)})</span>}
      </div>
      {chartData.length ? (
        <div className="pl-chart">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 12, right: 12, left: 3, bottom: 4 }}>
              <defs>
                <linearGradient id="plRevenueFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#9b55ff" stopOpacity=".35" />
                  <stop offset="100%" stopColor="#9b55ff" stopOpacity="0" />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="rgba(157,171,205,.1)" vertical={false} />
              <XAxis dataKey="month" tick={{ fill: "#8290aa", fontSize: 10 }} axisLine={false} tickLine={false} />
              <YAxis yAxisId="revenue" tick={{ fill: "#8290aa", fontSize: 9 }} axisLine={false} tickLine={false} tickFormatter={(value) => fmtMoney(value)} width={65} />
              <YAxis yAxisId="price" orientation="right" tick={{ fill: "#8290aa", fontSize: 9 }} axisLine={false} tickLine={false} tickFormatter={(value) => fmtMoney(value)} width={55} />
              <YAxis yAxisId="quantity" hide domain={[0, "dataMax"]} />
              <Tooltip
                contentStyle={{ background: "#111827", border: "1px solid rgba(151,115,255,.35)", borderRadius: 10, color: "#f8fafc" }}
                formatter={(value, name) => [fmtMoney(value), name]}
              />
              <Area yAxisId="revenue" type="monotone" dataKey="revenue" name="Historical revenue" stroke="#a855f7" fill="url(#plRevenueFill)" strokeWidth={2} />
              <Bar yAxisId="quantity" dataKey="quantity" name="Historical quantity" fill="#4297ef" fillOpacity={0.28} barSize={9} radius={[3, 3, 0, 0]} />
              <Line yAxisId="price" type="monotone" dataKey="averagePrice" name="Average unit price" stroke="#49bfff" strokeWidth={2} dot={{ r: 2 }} />
              {scenarios && <Line yAxisId="price" type="monotone" dataKey={() => priceNumber} name="Proposed price" stroke="#34d399" strokeDasharray="5 5" dot={false} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : <div className="pl-empty-chart">{loading ? "Loading verified invoice history…" : "No matched invoice history in this period."}</div>}
      <div className="pl-chart-period"><Clock3 size={12} /> {dateRange.start_date} – {dateRange.end_date} · {visibleLines.length} matched invoice line{visibleLines.length === 1 ? "" : "s"}</div>
    </section>
  );

  const renderCustomerPanel = () => (
    <section className="pl-panel pl-customer-panel">
      <div className="pl-panel-heading">
        <div><Users /><div><h2>Customer Analysis</h2><p>Actual purchasing evidence</p></div></div>
        <span className="pl-live-pill"><i /> Live from ERP</span>
      </div>
      <div className="pl-customer-filter">
        <label htmlFor="pl-customer-select">Customer</label>
        <select id="pl-customer-select" className={inputClass} value={selectedCustomer} onChange={(event) => setSelectedCustomer(event.target.value)}>
          <option value="">All customers</option>
          {customerOptions.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
        </select>
      </div>
      {selectedCustomer ? (
        <>
          <div className="pl-customer-stats">
            <div className="pl-customer-avatar">{selectedCustomerName.slice(0, 1).toUpperCase()}</div>
            <div><strong>{selectedCustomerName}</strong><small>{selectedCustomerInvoices.length} invoice{selectedCustomerInvoices.length === 1 ? "" : "s"} with this product</small></div>
            <div><small>Product quantity</small><strong>{historicalQuantity.toLocaleString()}</strong></div>
            <div><small>Average order value</small><strong>{averageOrderValue == null ? "Unavailable" : fmtMoney(averageOrderValue)}</strong></div>
            <div><small>Avg. purchase interval</small><strong>{customerPattern?.frequency == null ? "Insufficient dates" : `${customerPattern.frequency} days`}</strong></div>
          </div>
          <p className="pl-evidence-copy">{customerInsight}</p>
          <div className="pl-customer-columns">
            <div><h3>Recent invoice dates</h3>
              {customerRecentDates.length ? customerRecentDates.map((date) => <span className="pl-evidence-chip" key={date}>{date}</span>) : <p>No invoice dates available.</p>}
            </div>
            <div><h3>Frequently co-purchased</h3>
              {customerPattern?.combinations.length ? customerPattern.combinations.map((row) => (
                <div className="pl-combination-row" key={row.name}><span>{row.name}</span><b>{row.count}/{row.sampleSize} orders</b></div>
              )) : <p>No repeated combinations in available invoices.</p>}
            </div>
          </div>
        </>
      ) : <p className="pl-evidence-copy">Select a customer to see their recorded quantities, order dates, average order value and products bought together. No customer behavior is inferred when no customer is selected.</p>}
    </section>
  );

  const renderScenarioPanel = () => (
    <section className="pl-panel pl-scenarios-panel">
      <div className="pl-panel-heading">
        <div><FlaskConical /><div><h2>Simulation Results</h2><p>Estimates only · no ERP price changes</p></div></div>
        <span className="pl-sample-count">Based on {visibleLines.length} invoice lines</span>
      </div>
      <div className="pl-scenario-grid">
        {Object.keys(scenarioNames).map((id) => {
          const result = scenarios?.find((scenario) => scenario.id === id);
          return (
            <motion.article
              key={id}
              initial={reduceMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.22, delay: reduceMotion ? 0 : Object.keys(scenarioNames).indexOf(id) * 0.07 }}
              className={`pl-scenario-card pl-scenario-${id}`}
            >
              <div className="pl-scenario-title"><span>{id === "conservative" ? <ArrowDownRight /> : id === "realistic" ? <Activity /> : <ArrowUpRight />}</span><div><h3>{scenarioNames[id]}</h3><p>{id === "realistic" ? "No demand change unless evidence supports it" : "Manual demand assumption"}</p></div></div>
              <div className="pl-assumption">
                <label htmlFor={`demand-${id}`}>Demand assumption</label>
                <div><input id={`demand-${id}`} className={inputClass} type="number" min="-100" max="500" step="1" value={demandAdjustments[id]} onChange={(event) => {
                  setDemandAdjustments((current) => ({ ...current, [id]: event.target.value }));
                  setScenarios(null);
                }} /><span>%</span></div>
              </div>
              <div className="pl-scenario-metric"><span>Proposed unit price</span><strong>{priceValid ? fmtMoney(priceNumber) : "—"}</strong></div>
              <div className="pl-scenario-metric"><span>Estimated quantity</span><strong>{result ? `${result.estimatedQuantity.toLocaleString(undefined, { maximumFractionDigits: 1 })} units` : "Run simulation"}</strong></div>
              <div className="pl-scenario-metric"><span>Estimated revenue</span><strong>{result ? fmtMoney(result.revenue) : "—"}</strong></div>
              <div className="pl-scenario-metric"><span>Revenue difference vs history</span><strong className={result ? (result.revenueDifference >= 0 ? "pl-positive" : "pl-negative") : ""}>
                {result ? fmtMoney(result.revenueDifference) : "—"}
              </strong></div>
              <div className="pl-scenario-metric"><span>Gross profit</span><strong>{unitCost == null ? "Unavailable" : result ? fmtMoney(result.grossProfit) : "Run simulation"}</strong></div>
              <div className="pl-scenario-metric"><span>Forecast confidence</span><strong>Low · manual demand assumption</strong></div>
              <p className="pl-scenario-footnote">Forecast assumes the selected quantity change ({demandAdjustments[id]}%). Not an elasticity estimate.</p>
            </motion.article>
          );
        })}
      </div>
      {scenarios && (
        <div className="pl-simulation-disclaimer"><Check size={14} /> Estimate calculated from {historicalQuantity.toLocaleString()} historical units. The quantity changes are your assumptions, not guaranteed demand or AI predictions.</div>
      )}
    </section>
  );

  const renderInsightsPanel = () => (
    <section className="pl-panel pl-insights-panel">
      <div className="pl-panel-heading">
        <div><Sparkles /><div><h2>PRICE INTELLIGENCE AI</h2><p>Evidence-led interpretation · no unsupported claims</p></div></div>
        <span className="pl-evidence-badge"><ShieldCheck size={12} /> Evidence mode</span>
      </div>
      <div className="pl-insight-item"><span className="pl-insight-icon insight-green"><Activity /></span><div><strong>Customer insight</strong><p>{customerInsight}</p></div></div>
      <div className="pl-insight-item"><span className="pl-insight-icon insight-purple"><Lightbulb /></span><div><strong>Price assessment</strong><p>{pricingInsight}</p></div></div>
      <div className="pl-insight-item"><span className="pl-insight-icon insight-cyan"><Info /></span><div><strong>Forecast limits</strong><p>{elasticityEstimate.elasticity == null
        ? `Reliable price elasticity cannot be estimated: ${elasticityEstimate.observations} customer-month observations across ${elasticityEstimate.customers} customers; at least 30 observations and ten customers with price variation are required. Adjust demand assumptions manually.`
        : `Observed elasticity association: ${elasticityEstimate.elasticity} (customer-cluster-adjusted approximate 95% interval ${elasticityEstimate.interval95[0]} to ${elasticityEstimate.interval95[1]}), from ${elasticityEstimate.observations} customer-month observations and ${elasticityEstimate.customers} customers; ${elasticityEstimate.excludedOutliers} outlier observations excluded. The model controls for customer and month fixed effects, but promotion and product availability data are unavailable; this is not causal evidence or a willingness-to-pay estimate.`}</p></div></div>
      {latestPriceChange && <p className="pl-insight-evidence">Latest observed invoice price change: {fmtMoney(latestPriceChange.unitPrice)} on {latestPriceChange.date} (invoice {latestPriceChange.invoiceNumber}).</p>}
    </section>
  );

  const renderHistory = () => (
    <section className="pl-panel pl-history-panel">
      <div className="pl-panel-heading">
        <div><FileText /><div><h2>Historical invoice transactions</h2><p>Source records supporting the analysis · {dateRange.start_date} – {dateRange.end_date}</p></div></div>
        <button type="button" className="pl-small-action" onClick={exportReport}><Download size={14} /> Export report</button>
      </div>
      <div className="pl-table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Invoice</th><th>Customer</th><th>Quantity</th><th>Unit price</th><th>Product revenue</th></tr></thead>
          <tbody>{visibleLines.slice().reverse().slice(0, 100).map((line, index) => (
            <tr key={`${line.invoiceId}-${line.date}-${index}`}><td>{line.date || "Date unavailable"}</td><td>{line.invoiceNumber}</td><td>{line.customer}</td><td>{line.quantity}</td><td>{fmtMoney(line.unitPrice)}</td><td>{fmtMoney(line.revenue)}</td></tr>
          ))}</tbody>
        </table>
        {!visibleLines.length && <div className="pl-table-empty">{loading ? "Loading invoice history…" : "No verified transactions match the selected product and filters."}</div>}
        {visibleLines.length > 100 && <p className="pl-table-note">Showing the latest 100 of {visibleLines.length} matched invoice lines.</p>}
      </div>
    </section>
  );

  const renderSaved = () => (
    <section className="pl-panel pl-saved-panel">
      <div className="pl-panel-heading">
        <div><Bookmark /><div><h2>Simulation History</h2><p>Saved estimates · never applied to ERP prices</p></div></div>
      </div>
      <div className="pl-saved-list">
        {savedSimulations.slice(0, 8).map((simulation) => (
          <button type="button" key={simulation.id} onClick={() => reopenSimulation(simulation)}>
            <span><strong>{simulation.product_name}</strong><small>{simulation.start_date} – {simulation.end_date} · {new Date(simulation.created_at).toLocaleDateString()}</small></span>
            <span><b>{fmtMoney(simulation.original_price)} → {fmtMoney(simulation.proposed_price)}</b><small>{simulation.confidence}</small></span>
          </button>
        ))}
        {!savedSimulations.length && <p>No saved simulations for this company yet.</p>}
      </div>
    </section>
  );

  const renderCommunication = () => {
    if (!showCommunication) return null;
    const text = `We are reviewing the pricing of ${selectedProduct?.product || "this product"}. The proposed price would change from ${fmtMoney(currentPrice)} to ${fmtMoney(priceNumber)} (${formatPercent(priceChangePercent)}). This adjustment is under review and has not been applied. Please contact us if you would like to discuss this change.`;
    return (
      <div className="pl-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowCommunication(false); }}>
        <motion.section role="dialog" aria-modal="true" aria-labelledby="pl-communication-title" className="pl-communication-modal" initial={reduceMotion ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <div><h2 id="pl-communication-title">Draft price change communication</h2><button type="button" aria-label="Close" onClick={() => setShowCommunication(false)}>×</button></div>
          <p>Editable draft. It includes only the proposed price and change that you selected; it is not sent automatically.</p>
          <textarea value={communication || text} onChange={(event) => setCommunication(event.target.value)} rows={7} />
          <div><button type="button" onClick={() => { void navigator.clipboard.writeText(communication || text).then(() => toast.success("Draft copied to clipboard.")).catch(() => toast.error("Could not copy the draft.")); }}>Copy draft</button><button type="button" onClick={() => setShowCommunication(false)}>Done</button></div>
        </motion.section>
      </div>
    );
  };

  const topResults = selectedProduct ? [
    { label: "Historical avg. price", value: historicalAveragePrice == null ? "Unavailable" : fmtMoney(historicalAveragePrice) },
    { label: "Units sold", value: historicalQuantity.toLocaleString() },
    { label: "Historical revenue", value: fmtMoney(historicalRevenue) },
    { label: "Last recorded change", value: latestPriceChange ? latestPriceChange.date : "No change recorded" },
    { label: "Est. gross margin", value: unitCost != null && historicalAveragePrice > 0 ? `${(((historicalAveragePrice - unitCost) / historicalAveragePrice) * 100).toFixed(1)}%` : "Unavailable" },
  ] : [];

  return (
    <div className="pl-embedded">
        <div className="pl-content">
          <div className="pl-page-heading">
            <div><span className="pl-heading-icon"><FlaskConical /></span><div><h1>NEXUS <b>/ PRICE LAB</b></h1><p>Advanced product pricing intelligence &amp; simulation</p></div></div>
            <span className="pl-demo-badge"><ShieldCheck size={13} /> Authorized ERP data</span>
          </div>
          {selectedCategory !== undefined && (
            <div className="pl-filterbar">
              <label>Product category <select value={selectedCategory} onChange={(event) => setSelectedCategory(event.target.value)}><option value="">All categories</option>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
              <label>Customer <select value={selectedCustomer} onChange={(event) => setSelectedCustomer(event.target.value)}><option value="">All customers</option>{customerOptions.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>
              <span>{dateRange.start_date} – {dateRange.end_date}</span>
            </div>
          )}
          {renderSelectorPanel()}
          {error && <div className="pl-error" role="alert">{error} <button type="button" onClick={() => window.location.reload()}>Reload</button></div>}
          {dataWarnings.map((warning) => <div className="pl-warning" role="status" key={warning}><Info size={13} />{warning}</div>)}
          {loading && <div className="pl-loading" role="status"><LoaderCircle size={17} className="animate-spin" /> Loading authorized ERP history…</div>}
          <section className="pl-metrics">{topResults.map((metric) => <article key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong></article>)}</section>
          <div className="pl-workspace-grid">
            {renderCustomerPanel()}
            {renderScenarioPanel()}
          </div>
          <div className="pl-lower-grid">
            {renderHistoryChart()}
            {renderInsightsPanel()}
          </div>
          <div className="pl-bottom-grid">
            <section className="pl-panel pl-basket-panel">
              <div className="pl-panel-heading"><div><Package /><div><h2>Basket Combination</h2><p>Products observed on the same customer invoice</p></div></div></div>
              {customerPattern?.combinations.length ? (
                <div className="pl-basket-list">
                  {customerPattern.combinations.map((item, index) => <div key={item.name}><span className={`pl-basket-swatch basket-${index}`} />{item.name}<b>{item.count} invoice{item.count === 1 ? "" : "s"}</b></div>)}
                </div>
              ) : <p className="pl-evidence-copy">Select a customer with recorded multi-product invoices to see observed combinations.</p>}
              <div className="pl-basket-total"><span>Product revenue in period</span><strong>{fmtMoney(historicalRevenue)}</strong></div>
            </section>
            <section className="pl-panel pl-actions-panel">
              <div className="pl-panel-heading"><div><Sparkles /><div><h2>Analysis &amp; actions</h2><p>Review and save a read-only estimate</p></div></div></div>
              <p className="pl-safe-note"><ShieldCheck size={15} /> Simulation only — ERP price list unchanged.</p>
              <div className="pl-action-buttons">
                <button type="button" className="pl-small-action" onClick={() => { setCommunication(""); setShowCommunication(true); }} disabled={!priceDirty || !priceValid}><FileText size={14} /> Draft explanation</button>
                <button type="button" className="pl-small-action" onClick={() => void saveScenario()} disabled={!scenarios || saving}><Bookmark size={14} /> {saving ? "Saving…" : "Save scenario"}</button>
                <button type="button" className="pl-small-action" onClick={exportReport}><Download size={14} /> Export report</button>
              </div>
            </section>
          </div>
          {renderHistory()}
          {renderSaved()}
        </div>
      {renderCommunication()}
    </div>
  );
}

export default PriceLab;
