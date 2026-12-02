import {
  buildNotificationMessage,
  buildNotificationTitle,
} from './notification-text';

describe('buildNotificationTitle', () => {
  it.each([
    ['DA_CREATED', {}, 'Validation requise : DA DA-1'],
    ['BC_UPLOADED', { step: 'BC' }, 'Validation BC requise : DA-1'],
    [
      'BC_UPLOADED',
      { step: 'BR' },
      'Validation bon de réception requise : DA-1',
    ],
    ['BC_UPLOADED', { step: 'INVOICE' }, 'Validation facture requise : DA-1'],
    [
      'BC_UPLOADED',
      { step: 'PROOF_OF_PAYMENT' },
      'Validation preuve de paiement requise : DA-1',
    ],
    ['BC_UPLOADED', { step: 'DONE' }, 'Validation clôture requise : DA-1'],
    ['BC_UPLOADED', {}, 'Validation requise : DA-1'],
    ['PV_UPLOADED', {}, 'Signature PV requise : DA-1'],
    ['PV_EVALUATION_REQUESTED', {}, 'Évaluation PV requise : DA-1'],
    ['PV_EVALUATIONS_COMPLETE', {}, 'Évaluations PV terminées : DA-1'],
    ['PV_EVALUATION_WAIVED', {}, 'Évaluation PV dispensée : DA-1'],
    ['QR_UPLOADED', {}, 'Réponse Q&R en attente : DA-1'],
    ['DAP_CREATED', {}, 'Validation DAP requise : DA-1'],
    ['PURCHASE_COMMENT_ADDED', {}, 'Nouveau commentaire sur la DA DA-1'],
    ['UNKNOWN', {}, 'Notification : DA-1'],
  ])('%s %j', (type, data, expected) => {
    expect(buildNotificationTitle(type, data, 'DA-1')).toBe(expected);
  });
});

describe('buildNotificationMessage', () => {
  it('joins purchase title and comment', () => {
    expect(
      buildNotificationMessage(
        'PURCHASE_COMMENT_ADDED',
        { authorName: 'Rakoto', commentExcerpt: 'Merci' },
        'Fournitures',
      ),
    ).toBe('Fournitures · Rakoto : Merci');
  });
  it('waiver shows evaluator and reason', () => {
    expect(
      buildNotificationMessage(
        'PV_EVALUATION_WAIVED',
        { evaluateur: 'Rabe', reason: 'Absent' },
        null,
      ),
    ).toBe('Rabe — Absent');
  });
  it('falls back to data.purchaseTitle', () => {
    expect(buildNotificationMessage('DA_CREATED', { purchaseTitle: 'X' })).toBe(
      'X',
    );
  });
  it('returns null when nothing to say', () => {
    expect(buildNotificationMessage('DA_CREATED', {}, null)).toBeNull();
  });
});
