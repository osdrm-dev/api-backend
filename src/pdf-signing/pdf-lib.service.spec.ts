import { PDFDocument } from 'pdf-lib';
import * as crypto from 'crypto';
import {
  PdfLibService,
  SIGNATURE_BLOCKS_PER_PAGE,
  formatSignedAt,
} from './pdf-lib.service';

async function makePdf(pages = 1): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return Buffer.from(await doc.save());
}
const pageCount = async (b: Buffer) =>
  (await PDFDocument.load(b)).getPageCount();
const block = (index: number, name = 'Jean Dupont') => ({
  name,
  email: 'jean@example.com',
  signedAt: new Date('2026-11-28T11:05:00Z'),
  index,
});

describe('PdfLibService.appendSignatureBlock', () => {
  const svc = new PdfLibService();

  it('formats date in Antananarivo time', () => {
    expect(formatSignedAt(new Date('2026-11-28T11:05:00Z'))).toBe(
      'Signé le 28/11/2026 à 14:05',
    );
  });

  it('appends a page for index 0', async () => {
    const { signedBuffer } = await svc.appendSignatureBlock(
      await makePdf(),
      block(0),
    );
    expect(await pageCount(signedBuffer)).toBe(2);
  });

  it('reuses the last page for chained signatures', async () => {
    const first = await svc.appendSignatureBlock(await makePdf(), block(0));
    const second = await svc.appendSignatureBlock(first.signedBuffer, block(1));
    expect(await pageCount(second.signedBuffer)).toBe(2);
  });

  it('adds a new page when the signature page is full', async () => {
    const { signedBuffer } = await svc.appendSignatureBlock(
      await makePdf(2),
      block(SIGNATURE_BLOCKS_PER_PAGE),
    );
    expect(await pageCount(signedBuffer)).toBe(3);
  });

  it('handles non-WinAnsi characters', async () => {
    await expect(
      svc.appendSignatureBlock(await makePdf(), block(0, 'Hérina O’Ñeil 🙂')),
    ).resolves.toBeDefined();
  });

  it('returns sha256 of the output', async () => {
    const { signedBuffer, hashAfter } = await svc.appendSignatureBlock(
      await makePdf(),
      block(0),
    );
    expect(hashAfter).toBe(
      crypto.createHash('sha256').update(signedBuffer).digest('hex'),
    );
  });

  it('rejects a non-PDF buffer', async () => {
    await expect(
      svc.appendSignatureBlock(Buffer.from('nope'), block(0)),
    ).rejects.toBeDefined();
  });
});
