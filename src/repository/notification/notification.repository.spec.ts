import { NotificationRepository } from './notification.repository';

const notif = {
  id: 'n1',
  type: 'DA_CREATED',
  resourceId: 'p1',
  data: { reference: 'DA-1' },
};

const makeRepo = (notifications: any[], purchases: any[]) => {
  const prisma: any = {
    notification: {
      findMany: jest.fn().mockResolvedValue(notifications),
      count: jest.fn().mockResolvedValue(notifications.length),
    },
    purchase: { findMany: jest.fn().mockResolvedValue(purchases) },
  };
  return { prisma, repo: new NotificationRepository(prisma) };
};

describe('NotificationRepository.findPaginated', () => {
  it('enriches with title, message and purchaseId', async () => {
    const { repo } = makeRepo([notif], [{ id: 'p1', title: 'Fournitures' }]);
    const res = await repo.findPaginated({} as any);
    expect(res.data[0]).toMatchObject({
      title: 'Validation requise : DA DA-1',
      message: 'Fournitures',
      purchaseId: 'p1',
    });
  });

  it('missing purchase gives null message', async () => {
    const { repo } = makeRepo([notif], []);
    const res = await repo.findPaginated({} as any);
    expect(res.data[0].message).toBeNull();
  });

  it('empty page skips purchase lookup', async () => {
    const { repo, prisma } = makeRepo([], []);
    await repo.findPaginated({} as any);
    expect(prisma.purchase.findMany).not.toHaveBeenCalled();
  });
});
