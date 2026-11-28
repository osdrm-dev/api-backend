import { PdfSigningProcessor } from './pdf-signing.processor';
import { SigningStatus } from '@prisma/client';
import { PDF_SIGNING_JOB } from './pdf-signing.service';

const ATTACHMENT_ID = 'att-1';
const SIGNER_ID = 7;
const SIGNED_AT = '2026-11-28T10:00:00.000Z';

const baseAttachment = { id: ATTACHMENT_ID, fileId: 10, versions: null };
const jobData = {
  attachmentId: ATTACHMENT_ID,
  signerId: SIGNER_ID,
  signedAt: SIGNED_AT,
};

const makeJob = (name: string = PDF_SIGNING_JOB, data: any = jobData) =>
  ({ name, data, id: 'j-1' }) as any;

describe('PdfSigningProcessor', () => {
  let processor: PdfSigningProcessor;
  let prisma: any;
  let fileStorage: any;
  let pdfLib: any;

  beforeEach(() => {
    prisma = {
      attachment: {
        update: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue(baseAttachment),
      },
      user: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ name: 'Jean Signataire', email: 'j@x.mg' }),
      },
    };
    fileStorage = {
      getBuffer: jest.fn().mockResolvedValue(Buffer.from('pdf-content')),
      getById: jest.fn().mockResolvedValue({ originalName: 'dap.pdf' }),
      upload: jest.fn().mockResolvedValue({ id: 99, url: '/files/99' }),
    };
    pdfLib = {
      appendSignatureBlock: jest.fn().mockResolvedValue({
        signedBuffer: Buffer.from('signed-pdf'),
        hashAfter: 'hash-after',
      }),
    };
    processor = new PdfSigningProcessor(prisma, fileStorage, pdfLib);
  });

  it('does nothing for an unknown job name', async () => {
    await processor.process(makeJob('other-job'));
    expect(prisma.attachment.update).not.toHaveBeenCalled();
    expect(pdfLib.appendSignatureBlock).not.toHaveBeenCalled();
  });

  it('skips silently when the attachment no longer exists', async () => {
    prisma.attachment.findUnique.mockResolvedValue(null);
    await expect(processor.process(makeJob())).resolves.toBeUndefined();
    expect(fileStorage.upload).not.toHaveBeenCalled();
    expect(prisma.attachment.update).not.toHaveBeenCalled();
  });

  it('rethrows the original error even if the FAILED update fails', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.attachment.update
      .mockResolvedValueOnce({}) // PROCESSING
      .mockRejectedValue(new Error('P2025')); // FAILED
    await expect(processor.process(makeJob())).rejects.toThrow(
      'Signer 7 not found',
    );
  });

  it('signs the original file with the validator identity and stores the version', async () => {
    await processor.process(makeJob());

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: SIGNER_ID },
      select: { name: true, email: true },
    });
    expect(fileStorage.getBuffer).toHaveBeenCalledWith(10);
    expect(pdfLib.appendSignatureBlock).toHaveBeenCalledWith(
      Buffer.from('pdf-content'),
      {
        name: 'Jean Signataire',
        email: 'j@x.mg',
        signedAt: new Date(SIGNED_AT),
        index: 0,
      },
    );
    expect(fileStorage.upload).toHaveBeenCalledWith(
      expect.objectContaining({
        mimetype: 'application/pdf',
        originalname: 'signed-dap.pdf',
      }),
      { userId: SIGNER_ID, skipOptimization: true },
    );
    expect(prisma.attachment.update).toHaveBeenNthCalledWith(1, {
      where: { id: ATTACHMENT_ID },
      data: { signingStatus: SigningStatus.PROCESSING },
    });
    expect(prisma.attachment.update).toHaveBeenLastCalledWith({
      where: { id: ATTACHMENT_ID },
      data: {
        signingStatus: SigningStatus.DONE,
        signedHash: 'hash-after',
        signedAt: new Date(SIGNED_AT),
        versions: {
          signatures: [
            {
              fileId: 99,
              fileUrl: '/files/99',
              signerId: SIGNER_ID,
              signedBy: 'Jean Signataire',
              signerEmail: 'j@x.mg',
              signedAt: SIGNED_AT,
              signedHash: 'hash-after',
            },
          ],
        },
      },
    });
  });

  it('chains on the last version and uses the existing count as index', async () => {
    const prev = [
      { fileId: 41, signerId: 1, signedAt: 'a' },
      { fileId: 42, signerId: 2, signedAt: 'b' },
    ];
    prisma.attachment.findUnique.mockResolvedValue({
      ...baseAttachment,
      versions: { signatures: prev },
    });

    await processor.process(makeJob());

    expect(fileStorage.getBuffer).toHaveBeenCalledWith(42);
    expect(pdfLib.appendSignatureBlock).toHaveBeenCalledWith(
      expect.any(Buffer),
      expect.objectContaining({ index: 2 }),
    );
    const last = prisma.attachment.update.mock.calls.at(-1)[0];
    expect(last.data.versions.signatures).toHaveLength(3);
  });

  it('is idempotent: already signed for this signer and instant', async () => {
    prisma.attachment.findUnique.mockResolvedValue({
      ...baseAttachment,
      versions: {
        signatures: [{ fileId: 41, signerId: SIGNER_ID, signedAt: SIGNED_AT }],
      },
    });

    await processor.process(makeJob());

    expect(fileStorage.upload).not.toHaveBeenCalled();
    expect(pdfLib.appendSignatureBlock).not.toHaveBeenCalled();
    expect(prisma.attachment.update).toHaveBeenLastCalledWith({
      where: { id: ATTACHMENT_ID },
      data: { signingStatus: SigningStatus.DONE },
    });
  });

  it('marks FAILED and rethrows when appendSignatureBlock rejects', async () => {
    pdfLib.appendSignatureBlock.mockRejectedValue(new Error('pdf-lib crash'));

    await expect(processor.process(makeJob())).rejects.toThrow('pdf-lib crash');
    expect(prisma.attachment.update).toHaveBeenLastCalledWith({
      where: { id: ATTACHMENT_ID },
      data: { signingStatus: SigningStatus.FAILED },
    });
  });

  it('marks FAILED when the signer is not found', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(processor.process(makeJob())).rejects.toThrow('not found');
    expect(prisma.attachment.update).toHaveBeenLastCalledWith({
      where: { id: ATTACHMENT_ID },
      data: { signingStatus: SigningStatus.FAILED },
    });
  });

  it('marks FAILED when the attachment has no file', async () => {
    prisma.attachment.findUnique.mockResolvedValue({
      ...baseAttachment,
      fileId: null,
    });

    await expect(processor.process(makeJob())).rejects.toThrow();
    expect(prisma.attachment.update).toHaveBeenLastCalledWith({
      where: { id: ATTACHMENT_ID },
      data: { signingStatus: SigningStatus.FAILED },
    });
  });
});
