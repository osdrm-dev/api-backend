import { PDFDocument } from 'pdf-lib';
import { PV_CRITERIA_KEYS } from '../utils/pv-criteria';
import { PV_CRITERIA_SECTIONS, PVPdfData, buildPVPdf } from './pv-pdf.builder';

const suppliers = ['s1', 's2', 's3'].map((id, i) => ({
  supplierId: id,
  name: `Fournisseur ${i + 1} SARL`,
  rang: i + 1,
  offreFinanciere: 1000000 * (i + 1),
  items: [
    {
      designation: 'Article A',
      quantity: 2,
      unitPrice: 500,
      amount: 1000,
      isSelected: i === 0,
    },
  ],
}));

const evaluation = (n: number) => ({
  evaluatorName: `Evaluateur ${n}`,
  answers: Object.fromEntries(
    suppliers.map((s) => [
      s.supplierId,
      Object.fromEntries(PV_CRITERIA_KEYS.map((k) => [k, 'Oui'])),
    ]),
  ),
  criteriaComments: { sav: 'ok' },
});

const base = (evals: number, extra: Partial<PVPdfData> = {}): PVPdfData => ({
  reference: 'DA-2026-001',
  year: '2026',
  suppliers,
  evaluations: Array.from({ length: evals }, (_, i) => evaluation(i + 1)),
  ...extra,
});

describe('buildPVPdf', () => {
  it.each([0, 1])('loads with %i evaluation(s)', async (n) => {
    const doc = await PDFDocument.load(await buildPVPdf(base(n)));
    expect(doc.getPageCount()).toBeGreaterThan(0);
  });

  it('is landscape with 4 evaluators x 3 suppliers', async () => {
    const doc = await PDFDocument.load(await buildPVPdf(base(4)));
    for (const p of doc.getPages())
      expect(p.getWidth()).toBeGreaterThan(p.getHeight());
  });

  it('handles a missing supplier key and a 2000-char comment with more pages', async () => {
    const short = await PDFDocument.load(await buildPVPdf(base(1)));
    const e = evaluation(1);
    delete (e.answers as any).s2;
    e.criteriaComments = Object.fromEntries(
      PV_CRITERIA_KEYS.map((k) => [k, 'mot '.repeat(500)]),
    );
    const long = await PDFDocument.load(
      await buildPVPdf(base(0, { evaluations: [e] })),
    );
    expect(long.getPageCount()).toBeGreaterThan(short.getPageCount());
  });

  it('sections cover exactly PV_CRITERIA_KEYS', () => {
    const keys = PV_CRITERIA_SECTIONS.flatMap((s) =>
      s.criteria.map((c) => c.key),
    );
    expect([...keys].sort()).toEqual([...PV_CRITERIA_KEYS].sort());
  });
});
