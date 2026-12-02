import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from 'prisma/prisma.service';
import { SigningStatus } from '@prisma/client';
import type { File as MulterFile } from 'multer';
import { FileStorageService } from 'src/storage/services/file-storage.service';
import { PdfLibService } from './pdf-lib.service';
import { PDF_SIGNING_QUEUE, PDF_SIGNING_JOB } from './pdf-signing.service';
import { PdfSigningJobData, SignatureVersion } from './pdf-signing.types';

// versions read-modify-write is only safe when jobs are serialized
@Processor(PDF_SIGNING_QUEUE, { concurrency: 1 })
export class PdfSigningProcessor extends WorkerHost {
  private readonly logger = new Logger(PdfSigningProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fileStorage: FileStorageService,
    private readonly pdfLib: PdfLibService,
  ) {
    super();
  }

  async process(job: Job<PdfSigningJobData>): Promise<void> {
    if (job.name !== PDF_SIGNING_JOB) return;
    const { attachmentId } = job.data;

    const exists = await this.prisma.attachment.findUnique({
      where: { id: attachmentId },
      select: { id: true },
    });
    if (!exists) {
      this.logger.warn(
        `Attachment ${attachmentId} no longer exists, skipping job ${job.id}`,
      );
      return;
    }

    try {
      await this.handleSign(job.data);
    } catch (error) {
      this.logger.error(
        `Job ${job.id} failed for attachment ${attachmentId}: ${error.message}`,
      );
      await this.prisma.attachment
        .update({
          where: { id: attachmentId },
          data: { signingStatus: SigningStatus.FAILED },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  private async handleSign(data: PdfSigningJobData): Promise<void> {
    const { attachmentId, signerId, signedAt } = data;

    await this.prisma.attachment.update({
      where: { id: attachmentId },
      data: { signingStatus: SigningStatus.PROCESSING },
    });

    const attachment = await this.prisma.attachment.findUnique({
      where: { id: attachmentId },
    });
    if (!attachment || !attachment.fileId) {
      throw new Error(
        `Attachment ${attachmentId} is missing required signing data`,
      );
    }

    const signer = await this.prisma.user.findUnique({
      where: { id: signerId },
      select: { name: true, email: true },
    });
    if (!signer) throw new Error(`Signer ${signerId} not found`);

    const signatures =
      (attachment.versions as { signatures?: SignatureVersion[] } | null)
        ?.signatures ?? [];

    // Idempotent: a retried job must not sign twice
    if (
      signatures.some((s) => s.signerId === signerId && s.signedAt === signedAt)
    ) {
      await this.prisma.attachment.update({
        where: { id: attachmentId },
        data: { signingStatus: SigningStatus.DONE },
      });
      return;
    }

    // Base = last signed version, or the original file if none yet
    const baseFileId = signatures.length
      ? signatures[signatures.length - 1].fileId
      : attachment.fileId;
    const pdfBuffer = await this.fileStorage.getBuffer(baseFileId);

    const { signedBuffer, hashAfter } = await this.pdfLib.appendSignatureBlock(
      pdfBuffer,
      {
        name: signer.name,
        email: signer.email,
        signedAt: new Date(signedAt),
        index: signatures.length,
      },
    );

    const originalFile = await this.fileStorage.getById(attachment.fileId);
    const signedFile = await this.fileStorage.upload(
      {
        fieldname: 'file',
        originalname: `signed-${originalFile.originalName}`,
        encoding: '7bit',
        mimetype: 'application/pdf',
        size: signedBuffer.length,
        buffer: signedBuffer,
      } as MulterFile,
      { userId: signerId, skipOptimization: true },
    );

    const entry: SignatureVersion = {
      fileId: signedFile.id,
      fileUrl: signedFile.url,
      signerId,
      signedBy: signer.name,
      signerEmail: signer.email,
      signedAt,
      signedHash: hashAfter,
    };

    await this.prisma.attachment.update({
      where: { id: attachmentId },
      data: {
        signingStatus: SigningStatus.DONE,
        versions: { signatures: [...signatures, entry] } as any,
        signedHash: hashAfter,
        signedAt: new Date(signedAt),
      },
    });

    this.logger.log(
      `Attachment ${attachmentId} signed by ${signerId} -> File #${signedFile.id}`,
    );
  }
}
