import { saveBlob } from "@/lib/projectWork";

/**
 * Turns the printable document on the page (the `.print-sheet`) into an A4 PDF in the browser, so it can be
 * shared as a file. The sheet is laid out at desktop width whatever the screen, and pages break between
 * rows and blocks (not through a line of text) where possible.
 */
export async function sheetToPdf(sheet: HTMLElement): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")]);
  const WIDTH = 794; // A4 width at 96 dpi
  let breaks: number[] = [];
  let height = 0;
  const canvas = await html2canvas(sheet, {
    scale: 2,
    backgroundColor: "#ffffff",
    useCORS: true,
    logging: false,
    windowWidth: 1280,
    onclone: (doc, el) => {
      // Light theme, the document alone, at a fixed paper-like width.
      doc.documentElement.classList.remove("dark");
      doc.documentElement.style.colorScheme = "light";
      doc.body.innerHTML = "";
      doc.body.style.background = "#fff";
      doc.body.appendChild(el);
      Object.assign(el.style, { width: `${WIDTH}px`, maxWidth: "none", margin: "0", boxShadow: "none", border: "0", borderRadius: "0", padding: "32px" });
      doc.querySelectorAll(".print\\:hidden").forEach((n) => (n as HTMLElement).remove());
      const top = el.getBoundingClientRect().top;
      height = el.getBoundingClientRect().height;
      // Where a page may end: above or below a row or block that isn't inside one that must stay whole.
      const blocks = el.querySelectorAll("tr, .print-keep, p, li, h1, h2, h3, h4, section, table, img, figure");
      const points = new Set<number>();
      blocks.forEach((b) => {
        const parentKeep = b.parentElement?.closest("tr, .print-keep");
        if (parentKeep && el.contains(parentKeep)) return;
        const r = b.getBoundingClientRect();
        points.add(Math.round(r.top - top));
        // Never end a page straight after a heading.
        if (!/^H[1-4]$/.test(b.tagName)) points.add(Math.round(r.bottom - top));
      });
      breaks = [...points].sort((a, b) => a - b);
    },
  });

  const pdf = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const margin = 10;
  const pageW = 210 - margin * 2;
  const pageH = 297 - margin * 2 - 6; // room for the page number
  const scale = canvas.width / WIDTH; // canvas px per CSS px
  const cssPerPage = (pageH / pageW) * WIDTH;
  const total = height || canvas.height / scale;

  // Choose page ends in CSS px.
  const ends: number[] = [];
  let start = 0;
  while (start < total - 1) {
    let end = Math.min(start + cssPerPage, total);
    if (end < total) {
      const fit = breaks.filter((b) => b > start + cssPerPage * 0.5 && b <= end);
      if (fit.length) end = fit[fit.length - 1];
    }
    ends.push(end);
    start = end;
  }

  let from = 0;
  ends.forEach((end, i) => {
    const sliceH = Math.max(1, Math.round((end - from) * scale));
    const part = document.createElement("canvas");
    part.width = canvas.width;
    part.height = sliceH;
    const g = part.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, part.width, part.height);
    g.drawImage(canvas, 0, Math.round(from * scale), canvas.width, sliceH, 0, 0, canvas.width, sliceH);
    if (i > 0) pdf.addPage();
    pdf.addImage(part.toDataURL("image/jpeg", 0.85), "JPEG", margin, margin, pageW, (sliceH / canvas.width) * pageW);
    if (ends.length > 1) {
      pdf.setFontSize(8);
      pdf.setTextColor(120);
      pdf.text(`Page ${i + 1} of ${ends.length}`, 105, 297 - margin + 2, { align: "center" });
    }
    from = end;
  });
  return pdf.output("blob");
}

/** A file name without characters that phones or WhatsApp dislike. */
export const pdfName = (name: string) => `${name.replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "document"}.pdf`;

/**
 * Opens the phone's share sheet with the PDF (WhatsApp, Gmail, Drive…). Where files can't be shared
 * (most desktop browsers), the PDF is downloaded instead. Returns what happened.
 */
export async function sharePdf(blob: Blob, fileName: string, title: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], fileName, { type: "application/pdf" });
  if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
      // Some browsers refuse after a slow build (the tap no longer counts): fall back to a download.
    }
  }
  await saveBlob(blob, fileName);
  return "downloaded";
}
