import { ErrorCode } from 'src/common/errors';
import {
  PdfSigningService,
  PDF_SIGNING_JOB,
  SIGNING_JOB_OPTIONS,
} from './pdf-signing.service';

describe('PdfSigningService', () => {
  let service: PdfSigningService;
  let mockQueue: { add: jest.Mock; getFailed: jest.Mock };
  let mockPrisma: {
    attachment: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
    };
  };

  beforeEach(() => {
    mockQueue = { add: jest.fn(), getFailed: jest.fn() };
    mockPrisma = {
      attachment: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
      },
    };
    service = new PdfSigningService(mockQueue as any, mockPrisma as any);
  });

  describe('enqueueForStep', () => {
    const d = new Date('2026-11-28T10:00:00.000Z');

    it('enqueues one job per PDF and marks it PENDING', async () => {
      mockPrisma.attachment.findMany.mockResolvedValue([{ id: 'a1' }]);
      mockQueue.add.mockResolvedValue({ id: 'j1' });

      const n = await service.enqueueForStep('p1', 'QR' as any, 7, d);

      expect(n).toBe(1);
      expect(mockPrisma.attachment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            purchaseId: 'p1',
            type: { in: ['QUOTE'] },
            mimeType: 'application/pdf',
          },
        }),
      );
      const jobId = `sign-a1-7-${d.getTime()}`;
      expect(mockQueue.add).toHaveBeenCalledWith(
        'sign',
        { attachmentId: 'a1', signerId: 7, signedAt: d.toISOString() },
        { ...SIGNING_JOB_OPTIONS, jobId },
      );
      expect(jobId).not.toContain(':');
      expect(mockPrisma.attachment.update).toHaveBeenCalledWith({
        where: { id: 'a1' },
        data: { signingStatus: 'PENDING', jobId: 'j1' },
      });
    });

    it('returns 0 for a step without signed types', async () => {
      expect(await service.enqueueForStep('p1', 'BR' as any, 7, d)).toBe(0);
      expect(mockPrisma.attachment.findMany).not.toHaveBeenCalled();
    });

    it('returns 0 when no attachment matches', async () => {
      mockPrisma.attachment.findMany.mockResolvedValue([]);
      expect(await service.enqueueForStep('p1', 'QR' as any, 7, d)).toBe(0);
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('never throws when the queue rejects', async () => {
      mockPrisma.attachment.findMany.mockResolvedValue([{ id: 'a1' }]);
      mockQueue.add.mockRejectedValue(new Error('redis down'));
      const spy = jest
        .spyOn((service as any).logger, 'error')
        .mockImplementation();

      expect(await service.enqueueForStep('p1', 'QR' as any, 7, d)).toBe(0);
      expect(spy).toHaveBeenCalled();
    });
  });

  describe('retryExhaustedJobs', () => {
    it('retries recent exhausted jobs only', async () => {
      const recent = {
        attemptsMade: 5,
        timestamp: Date.now(),
        retry: jest.fn(),
      };
      const old = {
        attemptsMade: 5,
        timestamp: Date.now() - 8 * 24 * 3600 * 1000,
        retry: jest.fn(),
      };
      mockQueue.getFailed.mockResolvedValue([recent, old]);

      expect(await service.retryExhaustedJobs()).toBe(1);
      expect(recent.retry).toHaveBeenCalled();
      expect(old.retry).not.toHaveBeenCalled();
    });
  });

  describe('retry resilience', () => {
    it('retryExhaustedJobs continues after a failing retry', async () => {
      const bad = {
        attemptsMade: 5,
        timestamp: Date.now(),
        retry: jest.fn().mockRejectedValue(new Error('x')),
      };
      const good = { attemptsMade: 5, timestamp: Date.now(), retry: jest.fn() };
      mockQueue.getFailed.mockResolvedValue([bad, good]);
      expect(await service.retryExhaustedJobs()).toBe(1);
      expect(good.retry).toHaveBeenCalled();
    });

    it('retryAttachment continues after a failing retry', async () => {
      mockPrisma.attachment.findUnique.mockResolvedValue({ id: 'a1' });
      const bad = {
        data: { attachmentId: 'a1' },
        retry: jest.fn().mockRejectedValue(new Error('x')),
      };
      const good = { data: { attachmentId: 'a1' }, retry: jest.fn() };
      mockQueue.getFailed.mockResolvedValue([bad, good]);
      expect(await service.retryAttachment('a1')).toEqual({ retried: 1 });
      expect(good.retry).toHaveBeenCalled();
    });
  });

  describe('retryAttachment', () => {
    it('throws 404 for an unknown attachment', async () => {
      mockPrisma.attachment.findUnique.mockResolvedValue(null);
      await expect(service.retryAttachment('x')).rejects.toMatchObject({
        status: 404,
      });
    });

    it('retries failed jobs of that attachment', async () => {
      mockPrisma.attachment.findUnique.mockResolvedValue({ id: 'a1' });
      const mine = { data: { attachmentId: 'a1' }, retry: jest.fn() };
      const other = { data: { attachmentId: 'a2' }, retry: jest.fn() };
      mockQueue.getFailed.mockResolvedValue([mine, other]);

      expect(await service.retryAttachment('a1')).toEqual({ retried: 1 });
      expect(other.retry).not.toHaveBeenCalled();
    });
  });

  describe('getStatus', () => {
    it('returns signingStatus and jobId for a known attachment', async () => {
      mockPrisma.attachment.findUnique.mockResolvedValue({
        signingStatus: 'DONE',
        jobId: 'job-42',
      });

      const result = await service.getStatus('att-1');

      expect(result.signingStatus).toBe('DONE');
      expect(result.jobId).toBe('job-42');
    });

    it('returns null signingStatus for an unsigned attachment', async () => {
      mockPrisma.attachment.findUnique.mockResolvedValue({
        signingStatus: null,
        jobId: null,
      });

      const result = await service.getStatus('att-1');

      expect(result.signingStatus).toBeNull();
      expect(result.jobId).toBeNull();
    });

    it('throws NOT_FOUND when attachment does not exist', async () => {
      mockPrisma.attachment.findUnique.mockResolvedValue(null);

      await expect(service.getStatus('att-unknown')).rejects.toMatchObject({
        code: ErrorCode.NOT_FOUND,
      });
    });

    it('queries by the correct attachmentId', async () => {
      mockPrisma.attachment.findUnique.mockResolvedValue({
        signingStatus: 'PENDING',
        jobId: null,
      });

      await service.getStatus('att-specific');

      expect(mockPrisma.attachment.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'att-specific' } }),
      );
    });
  });
});
