import { DAValidationService } from './validation.service';

describe('DAValidationService.validateDA signing', () => {
  const order: string[] = [];
  let validationAction: any;
  let pdfSigning: any;
  let service: DAValidationService;

  beforeEach(() => {
    order.length = 0;
    validationAction = {
      validate: jest.fn().mockImplementation(async () => {
        order.push('validate');
        return { wasCompleted: false, nextStatus: 'PUBLISHED' };
      }),
    };
    pdfSigning = {
      enqueueForStep: jest.fn().mockImplementation(async () => {
        order.push('enqueue');
        return 1;
      }),
    };
    service = new DAValidationService(
      {
        getUserAndCheckAuthorization: jest
          .fn()
          .mockResolvedValue({ user: { email: 'a@b.c' }, userRole: 'OM' }),
      } as any,
      {
        findById: jest
          .fn()
          .mockResolvedValue({ currentStep: 'BC', reference: 'R' }),
      } as any,
      {} as any,
      {} as any,
      validationAction,
      { validator: { findFirst: jest.fn().mockResolvedValue(null) } } as any,
      { stopActiveReminders: jest.fn(), createNotification: jest.fn() } as any,
      pdfSigning,
    );
  });

  it('does not wait for the signing enqueue', async () => {
    pdfSigning.enqueueForStep.mockImplementation(() => new Promise(() => {}));
    await service.validateDA('p1', 7, {} as any);
    expect(pdfSigning.enqueueForStep).toHaveBeenCalledTimes(1);
  });

  it('enqueues signing for the captured step after validate', async () => {
    await service.validateDA('p1', 7, {} as any);
    expect(pdfSigning.enqueueForStep).toHaveBeenCalledTimes(1);
    expect(pdfSigning.enqueueForStep).toHaveBeenCalledWith('p1', 'BC', 7);
    expect(order).toEqual(['validate', 'enqueue']);
  });

  it('does not enqueue when validate throws', async () => {
    validationAction.validate.mockRejectedValue(new Error('boom'));
    await expect(service.validateDA('p1', 7, {} as any)).rejects.toThrow(
      'boom',
    );
    expect(pdfSigning.enqueueForStep).not.toHaveBeenCalled();
  });
});
