export function normalizePriceLabText(value) {
  return String(value || "").trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

export function productLineKey(value, size) {
  return `${normalizePriceLabText(value)}|${normalizePriceLabText(size).replace(/\s/g, "").replace(/×/g, "x")}`;
}

export function isPriceLabLineForProduct(line, product) {
  if (!line || !product) return false;
  const productName = product.product || product.category || product.name;
  const productSize = product.size || product.dimensions;
  const lineName = line.product || line.category || line.name || line.description;
  const lineSize = line.size || line.dimensions;
  return productLineKey(lineName, lineSize) === productLineKey(productName, productSize);
}

export function uniquePriceLabInvoices(invoices = []) {
  const seen = new Set();
  return invoices.filter((invoice) => {
    const id = invoice?.id || invoice?.number;
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function median(values) {
  const sorted = values.slice().sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function solveLinearSystem(matrix, target) {
  const size = target.length;
  const augmented = matrix.map((row, index) => [...row, target[index]]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    if (Math.abs(augmented[pivot][column]) < 1e-10) return null;
    [augmented[column], augmented[pivot]] = [augmented[pivot], augmented[column]];
    const divisor = augmented[column][column];
    for (let index = column; index <= size; index += 1) augmented[column][index] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = augmented[row][column];
      for (let index = column; index <= size; index += 1) {
        augmented[row][index] -= factor * augmented[column][index];
      }
    }
  }
  return augmented.map((row) => row[size]);
}

export function estimateObservedPriceElasticity(lines = []) {
  const groups = new Map();
  for (const line of lines) {
    const quantity = Number(line.quantity);
    const price = Number(line.unitPrice);
    const month = String(line.date || "").slice(0, 7);
    const customer = line.customerId || line.customer;
    if (!customer || !/^\d{4}-\d{2}$/.test(month) || quantity <= 0 || price <= 0
      || !Number.isFinite(quantity) || !Number.isFinite(price)) continue;
    const key = `${customer}\u0000${month}`;
    const observation = groups.get(key) || { customer: String(customer), month, quantity: 0, revenue: 0 };
    observation.quantity += quantity;
    observation.revenue += quantity * price;
    groups.set(key, observation);
  }
  const observations = [...groups.values()].map((item) => ({
    ...item,
    price: item.revenue / item.quantity,
  }));
  const customers = [...new Set(observations.map((item) => item.customer))];
  const priceLevelsByCustomer = new Map();
  observations.forEach((item) => {
    const levels = priceLevelsByCustomer.get(item.customer) || new Set();
    levels.add(item.price.toFixed(2));
    priceLevelsByCustomer.set(item.customer, levels);
  });
  const varyingCustomers = [...priceLevelsByCustomer.values()].filter((levels) => levels.size >= 2).length;
  const base = {
    method: "log-log customer and calendar-month fixed-effects regression with customer-clustered errors",
    observations: observations.length,
    customers: customers.length,
    months: new Set(observations.map((item) => item.month)).size,
    varyingCustomers,
    excludedOutliers: 0,
    confidence: "insufficient evidence",
    elasticity: null,
    interval95: null,
  };
  if (observations.length < 30 || customers.length < 10 || varyingCustomers < 10) return base;

  const logPrices = observations.map((item) => Math.log(item.price));
  const logQuantities = observations.map((item) => Math.log(item.quantity));
  const priceMedian = median(logPrices);
  const quantityMedian = median(logQuantities);
  const priceMad = median(logPrices.map((value) => Math.abs(value - priceMedian)));
  const quantityMad = median(logQuantities.map((value) => Math.abs(value - quantityMedian)));
  const isOutlier = observations.map((_, index) => (
    (priceMad > 0 && Math.abs(logPrices[index] - priceMedian) > 4.5 * 1.4826 * priceMad)
    || (quantityMad > 0 && Math.abs(logQuantities[index] - quantityMedian) > 4.5 * 1.4826 * quantityMad)
  ));
  const retained = observations.filter((_, index) => !isOutlier[index]);
  base.excludedOutliers = observations.length - retained.length;
  const retainedCustomers = [...new Set(retained.map((item) => item.customer))];
  const retainedMonths = [...new Set(retained.map((item) => item.month))];
  const customerIndex = new Map(retainedCustomers.map((value, index) => [value, index]));
  const monthIndex = new Map(retainedMonths.map((value, index) => [value, index]));
  const featureCount = 1 + 1 + Math.max(0, retainedCustomers.length - 1) + Math.max(0, retainedMonths.length - 1);
  if (retained.length < Math.max(30, featureCount + 5) || retainedCustomers.length < 10) return base;
  const features = retained.map((item) => {
    const row = [1, Math.log(item.price)];
    for (let index = 1; index < retainedCustomers.length; index += 1) {
      row.push(customerIndex.get(item.customer) === index ? 1 : 0);
    }
    for (let index = 1; index < retainedMonths.length; index += 1) {
      row.push(monthIndex.get(item.month) === index ? 1 : 0);
    }
    return row;
  });
  const target = retained.map((item) => Math.log(item.quantity));
  const crossProduct = Array.from({ length: featureCount }, () => Array(featureCount).fill(0));
  const crossTarget = Array(featureCount).fill(0);
  features.forEach((row, rowIndex) => {
    row.forEach((value, left) => {
      crossTarget[left] += value * target[rowIndex];
      row.forEach((other, right) => { crossProduct[left][right] += value * other; });
    });
  });
  const coefficients = solveLinearSystem(crossProduct, crossTarget);
  if (!coefficients || !Number.isFinite(coefficients[1])) return base;
  const residuals = features.map((row, index) => {
    const predicted = row.reduce((total, value, column) => total + value * coefficients[column], 0);
    return target[index] - predicted;
  });
  const degreesOfFreedom = retained.length - featureCount;
  if (degreesOfFreedom <= 0) return base;
  const inverse = Array.from({ length: featureCount }, () => Array(featureCount).fill(0));
  for (let column = 0; column < featureCount; column += 1) {
    const inverseColumn = solveLinearSystem(
      crossProduct,
      crossProduct.map((_, index) => index === column ? 1 : 0),
    );
    if (!inverseColumn) return base;
    inverseColumn.forEach((value, row) => { inverse[row][column] = value; });
  }
  const clusterScores = new Map();
  features.forEach((row, index) => {
    const customer = retained[index].customer;
    const score = clusterScores.get(customer) || Array(featureCount).fill(0);
    row.forEach((value, column) => { score[column] += value * residuals[index]; });
    clusterScores.set(customer, score);
  });
  if (clusterScores.size < 10) return base;
  const meat = Array.from({ length: featureCount }, () => Array(featureCount).fill(0));
  clusterScores.forEach((score) => {
    score.forEach((left, row) => score.forEach((right, column) => {
      meat[row][column] += left * right;
    }));
  });
  let variance = 0;
  for (let row = 0; row < featureCount; row += 1) {
    for (let left = 0; left < featureCount; left += 1) {
      for (let right = 0; right < featureCount; right += 1) {
        variance += inverse[1][left] * meat[left][right] * inverse[right][1];
      }
    }
  }
  const clusterCount = clusterScores.size;
  const finiteSampleCorrection = (clusterCount / (clusterCount - 1))
    * ((retained.length - 1) / degreesOfFreedom);
  const standardError = Math.sqrt(Math.max(0, variance * finiteSampleCorrection));
  if (!Number.isFinite(standardError)) return base;
  const criticalValue = clusterCount < 30 ? 2.262 : 1.96;
  const lower = coefficients[1] - criticalValue * standardError;
  const upper = coefficients[1] + criticalValue * standardError;
  return {
    ...base,
    observations: retained.length,
    excludedOutliers: base.excludedOutliers,
    elasticity: roundTo(coefficients[1], 3),
    interval95: [roundTo(lower, 3), roundTo(upper, 3)],
    confidence: lower > 0 || upper < 0 ? "observational association detected" : "uncertain; interval includes zero",
  };
}

export function summarizePriceLabLines(invoices, product) {
  const uniqueInvoices = uniquePriceLabInvoices(invoices);
  const lines = [];
  for (const invoice of uniqueInvoices) {
    for (const line of invoice.items || []) {
      const quantity = Number(line.qty ?? line.quantity);
      const price = Number(line.unit_price ?? line.price);
      if (!isPriceLabLineForProduct(line, product) || !Number.isFinite(quantity) || quantity <= 0
        || !Number.isFinite(price) || price < 0) continue;
      lines.push({
        invoiceId: invoice.id || invoice.number,
        invoiceNumber: invoice.number || invoice.reference || invoice.id,
        date: invoice.date || "",
        customerId: invoice.customer_id || "",
        customer: invoice.customer_name || "Customer not recorded",
        quantity,
        unitPrice: price,
        revenue: quantity * price,
        zone: invoice.zone,
      });
    }
  }
  return lines.sort((left, right) => left.date.localeCompare(right.date)
    || left.invoiceNumber.localeCompare(right.invoiceNumber));
}

function roundTo(value, decimalPlaces) {
  const scale = 10 ** decimalPlaces;
  return Math.round((value + Number.EPSILON) * scale) / scale;
}

export function calculatePriceLabScenarios({
  proposedPrice,
  baselineQuantity,
  baselineRevenue,
  unitCost = null,
  demandAdjustments,
}) {
  const price = Number(proposedPrice);
  const quantity = Number(baselineQuantity);
  const revenueBaseline = Number(baselineRevenue);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity < 0) {
    throw new Error("Enter a valid proposed price and historical quantity.");
  }
  if (!Number.isFinite(revenueBaseline) || revenueBaseline < 0) {
    throw new Error("Historical revenue is unavailable for this period.");
  }
  return ["conservative", "realistic", "optimistic"].map((scenario) => {
    const rawAdjustment = demandAdjustments[scenario];
    if (rawAdjustment === null || rawAdjustment === undefined
      || (typeof rawAdjustment === "string" && rawAdjustment.trim() === "")) {
      throw new Error("Enter a demand assumption for each scenario.");
    }
    const adjustment = Number(rawAdjustment);
    if (!Number.isFinite(adjustment) || adjustment < -100 || adjustment > 500) {
      throw new Error("Demand assumptions must be between -100% and +500%.");
    }
    const estimatedQuantity = roundTo(quantity * (1 + adjustment / 100), 3);
    const revenue = roundTo(price * estimatedQuantity, 2);
    const grossProfit = Number.isFinite(unitCost) && unitCost >= 0
      ? roundTo((price - unitCost) * estimatedQuantity, 2)
      : null;
    return {
      id: scenario,
      proposedPrice: price,
      estimatedQuantity,
      revenue,
      revenueDifference: roundTo(revenue - revenueBaseline, 2),
      grossProfit,
      demandAdjustment: adjustment,
    };
  });
}
