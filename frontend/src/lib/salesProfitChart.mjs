const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function salesProfitChartData(daily, period) {
  const rows = (Array.isArray(daily) ? daily : [])
    .filter((day) => typeof day.date === "string")
    .map((day) => ({
      month: day.date.slice(0, 7),
      date: day.date.slice(5),
      payments: Number(day.payments_received || 0),
      expenses: Number(day.expenses || 0),
      invoiced: Number(day.sales_revenue || 0),
      grv: Number(day.grv || 0),
    }));

  if (period !== "year") return rows.map(({ date, payments, expenses, invoiced, grv }) => ({
    date, payments, expenses, invoiced, grv,
  }));

  const monthly = new Map();
  for (const row of rows) {
    const monthNumber = Number(row.month.slice(5, 7));
    if (monthNumber < 1 || monthNumber > 12) continue;
    const month = monthly.get(row.month) || {
      date: MONTHS[monthNumber - 1],
      payments: 0,
      expenses: 0,
      invoiced: 0,
      grv: 0,
    };
    month.payments += row.payments;
    month.expenses += row.expenses;
    month.invoiced += row.invoiced;
    month.grv += row.grv;
    monthly.set(row.month, month);
  }

  return [...monthly.values()].filter((month) => (
    month.payments !== 0 || month.expenses !== 0 || month.invoiced !== 0 || month.grv !== 0
  )).map(({ date, payments, expenses, invoiced, grv }) => ({
    date, payments, expenses, invoiced, grv,
  }));
}

export function hasFinancialActivity(data) {
  return Array.isArray(data) && data.some((item) => (
    item
    && (item.payments !== 0 || item.expenses !== 0 || item.invoiced !== 0 || item.grv !== 0)
  ));
}
