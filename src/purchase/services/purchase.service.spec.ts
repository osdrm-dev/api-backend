import { PurchaseService } from './purchase.service';

describe('PurchaseService.publishPurchaseForValidation signing', () => {
  it('enqueues DA signing after the workflow is created', async () => {
    const order: string[] = [];
    const prisma: any = {
      purchase: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'p1',
          reference: 'R',
          creatorId: 3,
          status: 'DRAFT',
          currentStep: 'DA',
          items: [{ amount: 10 }],
        }),
        update: jest.fn(),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ name: 'n', email: 'e' }),
      },
      validationWorkflow: {
        create: jest.fn().mockImplementation(async () => {
          order.push('workflow');
          return { validators: [] };
        }),
      },
    };
    const pdfSigning = {
      enqueueForStep: jest.fn().mockImplementation(async () => {
        order.push('enqueue');
        return 1;
      }),
    };
    const svc = new PurchaseService(
      prisma,
      {} as any,
      { getRequireValidators: jest.fn().mockReturnValue(['DEMANDEUR']) } as any,
      {} as any,
      {} as any,
      {} as any,
      pdfSigning as any,
      { info: jest.fn() } as any,
    );

    await svc.publishPurchaseForValidation('p1', 3);

    expect(pdfSigning.enqueueForStep).toHaveBeenCalledWith('p1', 'DA', 3);
    expect(order).toEqual(['workflow', 'enqueue']);
  });
});
