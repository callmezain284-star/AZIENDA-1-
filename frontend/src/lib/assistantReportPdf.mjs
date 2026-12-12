const NAVY = [20, 55, 92];
const TEXT = [35, 45, 55];
const MUTED = [100, 116, 139];
const BORDER = [203, 213, 225];

const safeText = (value) => {
  if (value === null || value === undefined || value === "") return "-";
  return String(value).replace(/[^\t\n\r\x20-\x7E\u00A0-\uFFFF]/g, "");
};

const filenameFromTitle = (title) => {
  const base = safeText(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return `${base || "erp-report"}-${new Date().toISOString().slice(0, 10)}.pdf`;
};

export async function downloadAssistantReportPdf(report) {
  if (!report?.title || !Array.isArray(report.sections)) {
    throw new Error("ERP report data is not available.");
  }
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({
    orientation: report.orientation === "landscape" ? "landscape" : "portrait",
    unit: "mm",
    format: "a4",
  });
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  const margin = 12;

  const addHeader = () => {
    pdf.setFillColor(...NAVY);
    pdf.roundedRect(margin, 9, width - margin * 2, 24, 2, 2, "F");
    pdf.setTextColor(255, 255, 255);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(16);
    pdf.text(safeText(report.company_name || "ERP Report"), margin + 5, 19);
    pdf.setFontSize(9);
    pdf.setFont("helvetica", "normal");
    pdf.text(safeText(report.title), margin + 5, 27);
  };

  addHeader();
  pdf.setTextColor(...MUTED);
  pdf.setFontSize(8);
  pdf.text(`Generated: ${safeText(report.generated_at)}`, margin, 39);
  pdf.text(`Page 1`, width - margin, 39, { align: "right" });

  let y = 46;
  for (const section of report.sections) {
    if (y > height - 25) {
      pdf.addPage();
      addHeader();
      y = 39;
    }
    pdf.setTextColor(...NAVY);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(10);
    pdf.text(safeText(section.title).toUpperCase(), margin, y);
    y += 6;

    const headers = Array.isArray(section.headers) ? section.headers : [];
    const rows = Array.isArray(section.rows) ? section.rows : [];
    if (!headers.length) continue;
    const columnWidth = (width - margin * 2) / headers.length;

    pdf.setFillColor(...NAVY);
    pdf.rect(margin, y, width - margin * 2, 7, "F");
    pdf.setTextColor(255, 255, 255);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(7);
    headers.forEach((header, index) => {
      pdf.text(safeText(header), margin + index * columnWidth + 2, y + 4.5);
    });
    y += 7;

    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7);
    for (const row of rows) {
      const values = headers.map((_, index) => safeText(row[index]));
      const wrapped = values.map((value) => pdf.splitTextToSize(value, columnWidth - 4));
      const rowHeight = Math.max(7, ...wrapped.map((lines) => lines.length * 3.2 + 2));
      if (y + rowHeight > height - 12) {
        pdf.addPage();
        addHeader();
        y = 39;
        pdf.setFillColor(...NAVY);
        pdf.rect(margin, y, width - margin * 2, 7, "F");
        pdf.setTextColor(255, 255, 255);
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(7);
        headers.forEach((header, index) => {
          pdf.text(safeText(header), margin + index * columnWidth + 2, y + 4.5);
        });
        y += 7;
        pdf.setFont("helvetica", "normal");
      }
      pdf.setDrawColor(...BORDER);
      pdf.setLineWidth(0.1);
      pdf.line(margin, y + rowHeight, width - margin, y + rowHeight);
      pdf.setTextColor(...TEXT);
      wrapped.forEach((lines, index) => {
        pdf.text(lines, margin + index * columnWidth + 2, y + 4);
      });
      y += rowHeight;
    }
    y += 5;
  }

  const pageCount = pdf.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page);
    pdf.setTextColor(...MUTED);
    pdf.setFontSize(7);
    pdf.text(`Page ${page} of ${pageCount}`, width - margin, height - 7, { align: "right" });
  }
  pdf.save(filenameFromTitle(report.title));
}
