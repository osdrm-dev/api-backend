import { Injectable } from '@nestjs/common';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import * as crypto from 'crypto';
import { toWinAnsi } from 'src/purchase/services/bc-pdf.builder';

export const SIGNATURE_TIME_ZONE = 'Indian/Antananarivo';
export const SIGNATURE_BLOCKS_PER_PAGE = 8;

const PAGE_SIZE: [number, number] = [595.28, 841.89];
const MARGIN = 50;
const BLOCK_HEIGHT = 70;
const BLOCK_GAP = 10;
const FIRST_BLOCK_TOP = 130;

export interface SignatureBlock {
  name: string;
  email: string;
  signedAt: Date;
  index: number; // number of signatures already present
}

export function formatSignedAt(d: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('fr-FR', {
      timeZone: SIGNATURE_TIME_ZONE,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return `Signé le ${parts.day}/${parts.month}/${parts.year} à ${parts.hour}:${parts.minute}`;
}

@Injectable()
export class PdfLibService {
  async appendSignatureBlock(
    pdf: Buffer,
    block: SignatureBlock,
  ): Promise<{ signedBuffer: Buffer; hashAfter: string }> {
    const doc = await PDFDocument.load(pdf);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const slot = block.index % SIGNATURE_BLOCKS_PER_PAGE;

    let page;
    if (slot === 0) {
      page = doc.addPage(PAGE_SIZE);
      const title =
        block.index === 0
          ? 'Signatures électroniques'
          : 'Signatures électroniques (suite)';
      page.drawText(toWinAnsi(title), {
        x: MARGIN,
        y: PAGE_SIZE[1] - 60,
        size: 18,
        font: bold,
      });
      page.drawText(toWinAnsi('Document signé électroniquement dans OSDRM'), {
        x: MARGIN,
        y: PAGE_SIZE[1] - 82,
        size: 10,
        font,
        color: rgb(0.4, 0.4, 0.4),
      });
    } else {
      page = doc.getPages()[doc.getPageCount() - 1];
    }

    const width = PAGE_SIZE[0] - 2 * MARGIN;
    const top =
      PAGE_SIZE[1] - FIRST_BLOCK_TOP - slot * (BLOCK_HEIGHT + BLOCK_GAP);
    page.drawRectangle({
      x: MARGIN,
      y: top - BLOCK_HEIGHT,
      width,
      height: BLOCK_HEIGHT,
      borderColor: rgb(0.6, 0.6, 0.6),
      borderWidth: 1,
    });
    page.drawText(toWinAnsi(block.name), {
      x: MARGIN + 10,
      y: top - 22,
      size: 12,
      font: bold,
    });
    page.drawText(toWinAnsi(block.email), {
      x: MARGIN + 10,
      y: top - 40,
      size: 10,
      font,
    });
    page.drawText(toWinAnsi(formatSignedAt(block.signedAt)), {
      x: MARGIN + 10,
      y: top - 56,
      size: 10,
      font,
    });

    const signedBuffer = Buffer.from(await doc.save());
    const hashAfter = crypto
      .createHash('sha256')
      .update(signedBuffer)
      .digest('hex');
    return { signedBuffer, hashAfter };
  }
}
