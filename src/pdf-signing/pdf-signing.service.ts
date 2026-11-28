import { Injectable, HttpStatus, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from 'prisma/prisma.service';
import { AttachmentType, PurchaseStep, SigningStatus } from '@prisma/client';
import { AppException, ErrorCode } from 'src/common/errors';

export const PDF_SIGNING_QUEUE = 'pdf-signing';
export const PDF_SIGNING_JOB = 'sign';

// PV row is added with AttachmentType.PV (Task 6).
export const STEP_SIGNED_TYPES: Partial<
  Record<PurchaseStep, AttachmentType[]>
> = {
  DA: [AttachmentType.DA_ATTACHMENT],
  QR: [AttachmentType.QUOTE],
  BC: [AttachmentType.PURCHASE_ORDER],
  INVOICE: [AttachmentType.INVOICE],
  DAP: [AttachmentType.DAP],
};

export const SIGNING_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: true,
};

const MAX_RETRY_AGE_MS = 7 * 24 * 3600 * 1000;

@Injectable()
export class PdfSigningService {
  constructor(
    @InjectQueue(PDF_SIGNING_QUEUE) private readonly queue: Queue,
    private readonly prisma: PrismaService,
  ) {}

  private readonly logger = new Logger(PdfSigningService.name);

  /** Enqueues signing of the step's PDFs. Never throws. */
  async enqueueForStep(
    purchaseId: string,
    step: PurchaseStep,
    signerId: number,
    signedAt: Date = new Date(),
  ): Promise<number> {
    const types = STEP_SIGNED_TYPES[step];
    if (!types) return 0;
    try {
      const attachments = await this.prisma.attachment.findMany({
        where: { purchaseId, type: { in: types }, mimeType: 'application/pdf' },
        select: { id: true },
      });
      for (const { id } of attachments) {
        const job = await this.queue.add(
          PDF_SIGNING_JOB,
          { attachmentId: id, signerId, signedAt: signedAt.toISOString() },
          {
            ...SIGNING_JOB_OPTIONS,
            jobId: `sign-${id}-${signerId}-${signedAt.getTime()}`,
          },
        );
        await this.prisma.attachment.update({
          where: { id },
          data: { signingStatus: SigningStatus.PENDING, jobId: String(job.id) },
        });
      }
      return attachments.length;
    } catch (err) {
      this.logger.error(
        `Failed to enqueue signing for purchase ${purchaseId} step ${step}: ${(err as Error).message}`,
      );
      return 0;
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async retryExhaustedJobs(): Promise<number> {
    const failed = await this.queue.getFailed();
    const limit = Date.now() - MAX_RETRY_AGE_MS;
    let n = 0;
    for (const job of failed) {
      if (
        job.attemptsMade >= SIGNING_JOB_OPTIONS.attempts &&
        job.timestamp >= limit
      ) {
        await job.retry();
        n++;
      }
    }
    return n;
  }

  async retryAttachment(attachmentId: string): Promise<{ retried: number }> {
    await this.getStatus(attachmentId); // 404 if unknown
    const failed = await this.queue.getFailed();
    const mine = failed.filter((j) => j.data?.attachmentId === attachmentId);
    for (const job of mine) await job.retry();
    return { retried: mine.length };
  }

  /** @deprecated removed with signStep (Task 4) */
  async enqueue(
    attachmentId: string,
    params: {
      signedById: number;
      specimenId: number;
      pageNumber: number;
      positionX: number;
      positionY: number;
      signatureWidth: number;
    },
  ): Promise<string> {
    const job = await this.queue.add(PDF_SIGNING_JOB, {
      attachmentId,
      ...params,
    });
    return String(job.id);
  }

  async getStatus(
    attachmentId: string,
  ): Promise<{ signingStatus: SigningStatus | null; jobId: string | null }> {
    const attachment = await this.prisma.attachment.findUnique({
      where: { id: attachmentId },
      select: { signingStatus: true, jobId: true },
    });

    if (!attachment) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Attachment not found',
      );
    }

    return {
      signingStatus: attachment.signingStatus,
      jobId: attachment.jobId,
    };
  }
}
