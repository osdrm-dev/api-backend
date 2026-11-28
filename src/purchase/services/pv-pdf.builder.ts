import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import {
  PVAnswers,
  PV_CRITERIA_SECTIONS,
  PVCriterionKey,
} from '../utils/pv-criteria';
import { formatAmount, toWinAnsi, wrap } from './bc-pdf.builder';

export { PV_CRITERIA_SECTIONS };

export interface PVPdfData {
  reference: string;
  year?: string | null;
  site?: string | null;
  chronoNumber?: string | null;
  sequentialNumber?: string | null;
  natureObjet?: string | null;
  dateEvaluation?: Date | null;
  decisionFinale?: string | null;
  suppliers: {
    supplierId: string | null;
    name: string;
    rang?: number | null;
    offreFinanciere?: number | null;
    items: {
      designation: string;
      quantity: number;
      unitPrice: number;
      amount: number;
      isSelected: boolean;
    }[];
  }[];
  evaluations: {
    evaluatorName: string;
    answers: PVAnswers; // keyed by Supplier.id
    criteriaComments: Record<string, string>;
  }[];
}

const MARGIN = 30;
const PAGE: [number, number] = [841.89, 595.28]; // A4 landscape
const SIZE = 8;
const LINE = 10;
const LABEL_W = 200;
const MAX_COLS = 12; // grid columns per block, evaluators are chunked beyond this
const BLACK = rgb(0, 0, 0);
const GREY = rgb(0.4, 0.4, 0.4);
const LIGHT = rgb(0.92, 0.92, 0.92);

type TextOpts = {
  f?: PDFFont;
  size?: number;
  color?: typeof BLACK;
  align?: 'c';
  w?: number;
};

export async function buildPVPdf(data: PVPdfData): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Tableau de comparaison ${data.reference}`);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const width = PAGE[0] - 2 * MARGIN;

  let page: PDFPage = doc.addPage(PAGE);
  let y = PAGE[1] - MARGIN;

  /** Starts a new page when h does not fit; returns true if it did. */
  const ensure = (h: number) => {
    if (y - h >= MARGIN) return false;
    page = doc.addPage(PAGE);
    y = PAGE[1] - MARGIN;
    return true;
  };
  const text = (s: string, x: number, o: TextOpts = {}, yy = y) => {
    const f = o.f ?? font;
    const size = o.size ?? SIZE;
    const clean = toWinAnsi(s);
    const dx =
      o.align === 'c' ? (o.w! - f.widthOfTextAtSize(clean, size)) / 2 : 0;
    page.drawText(clean, {
      x: x + dx,
      y: yy,
      size,
      font: f,
      color: o.color ?? BLACK,
    });
  };
  const paragraph = (s: string, f: PDFFont, color = BLACK) => {
    for (const l of wrap(s, f, SIZE, width)) {
      ensure(LINE);
      text(l, MARGIN, { f, color });
      y -= LINE;
    }
  };

  // ── Header ───────────────────────────────────────────────────────────
  text('Tableau de comparaison', MARGIN, { f: bold, size: 14 });
  y -= 16;
  const meta = [
    `Référence : ${data.reference}`,
    data.year && `Année : ${data.year}`,
    data.site && `Site : ${data.site}`,
    data.chronoNumber && `N° chrono : ${data.chronoNumber}`,
    data.sequentialNumber && `N° séquentiel : ${data.sequentialNumber}`,
    data.dateEvaluation &&
      `Date : ${data.dateEvaluation.toLocaleDateString('fr-FR')}`,
  ].filter(Boolean) as string[];
  text(meta.join('   |   '), MARGIN);
  y -= LINE + 2;
  if (data.natureObjet) paragraph(`Objet : ${data.natureObjet}`, bold);
  y -= 6;

  // ── Common part: suppliers, rank, offer, selected items ──────────────
  const n = Math.max(data.suppliers.length, 1);
  const colW = width / n;
  ensure(60);
  page.drawRectangle({
    x: MARGIN,
    y: y - 3,
    width,
    height: LINE + 4,
    color: LIGHT,
  });
  data.suppliers.forEach((s, i) =>
    text(s.name, MARGIN + i * colW + 3, { f: bold }),
  );
  y -= LINE + 4;
  data.suppliers.forEach((s, i) => {
    const offer =
      s.offreFinanciere != null ? `${formatAmount(s.offreFinanciere)} Ar` : '-';
    text(`Rang : ${s.rang ?? '-'}   Offre : ${offer}`, MARGIN + i * colW + 3);
  });
  y -= LINE;
  const itemLines = data.suppliers.map((s) =>
    s.items
      .filter((it) => it.isSelected)
      .flatMap((it) =>
        wrap(
          `${it.designation} - ${formatAmount(it.quantity)} x ${formatAmount(it.unitPrice)} = ${formatAmount(it.amount)}`,
          font,
          SIZE,
          colW - 8,
        ),
      ),
  );
  const maxLines = Math.max(0, ...itemLines.map((l) => l.length));
  for (let r = 0; r < maxLines; r++) {
    ensure(LINE);
    itemLines.forEach((l, i) => l[r] && text(l[r], MARGIN + i * colW + 3));
    y -= LINE;
  }
  if (data.decisionFinale) {
    y -= 4;
    paragraph(`Décision finale : ${data.decisionFinale}`, bold);
  }
  y -= 10;

  // ── Criteria grid: label | (evaluator x supplier), chunked by evaluator ──
  const perChunk = Math.max(1, Math.floor(MAX_COLS / n));
  for (let c = 0; c < data.evaluations.length; c += perChunk) {
    const evals = data.evaluations.slice(c, c + perChunk);
    const cw = Math.min(60, (width - LABEL_W) / (evals.length * n));
    const xOf = (e: number, s: number) => MARGIN + LABEL_W + (e * n + s) * cw;
    const nameLines = data.suppliers.map((s) => wrap(s.name, bold, 7, cw - 4));
    const headH =
      LINE * (1 + Math.max(1, ...nameLines.map((l) => l.length))) + 4;

    const header = () => {
      page.drawRectangle({
        x: MARGIN,
        y: y - headH + LINE,
        width,
        height: headH,
        color: LIGHT,
      });
      evals.forEach((ev, e) => {
        text(ev.evaluatorName, xOf(e, 0), { f: bold, w: cw * n, align: 'c' });
        nameLines.forEach((lines, si) =>
          lines.forEach((l, k) =>
            text(l, xOf(e, si) + 2, { f: bold, size: 7 }, y - LINE * (k + 1)),
          ),
        );
      });
      y -= headH + 2;
    };
    ensure(headH + LINE * 3);
    header();

    for (const section of PV_CRITERIA_SECTIONS) {
      if (ensure(LINE * 3)) header();
      text(section.title, MARGIN + 3, { f: bold });
      y -= LINE;
      for (const crit of section.criteria) {
        const lines = wrap(crit.label, font, SIZE, LABEL_W - 8);
        if (ensure(lines.length * LINE + 3)) header();
        lines.forEach((l, k) => text(l, MARGIN + 6, {}, y - k * LINE));
        evals.forEach((ev, e) =>
          data.suppliers.forEach((s, si) => {
            const v = s.supplierId
              ? ev.answers?.[s.supplierId]?.[crit.key]
              : undefined;
            if (v) text(v, xOf(e, si), { w: cw, align: 'c' });
          }),
        );
        y -= lines.length * LINE + 3;
        page.drawLine({
          start: { x: MARGIN, y: y + LINE - 3 },
          end: { x: MARGIN + width, y: y + LINE - 3 },
          thickness: 0.3,
          color: GREY,
        });
      }
    }

    // Comments below the grid
    y -= 8;
    for (const ev of evals)
      for (const sec of PV_CRITERIA_SECTIONS)
        for (const crit of sec.criteria) {
          const comment = ev.criteriaComments?.[crit.key]?.trim();
          if (comment)
            paragraph(`${ev.evaluatorName} - ${crit.label} : ${comment}`, font);
        }
    y -= 10;
  }

  return Buffer.from(await doc.save());
}
