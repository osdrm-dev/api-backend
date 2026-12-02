import { OSDRM_PROCESS_EVENT as E } from './constants/notification.constants';

const STEP_LABELS: Record<string, string> = {
  BC: 'BC',
  BR: 'bon de réception',
  INVOICE: 'facture',
  PROOF_OF_PAYMENT: 'preuve de paiement',
  DONE: 'clôture',
};

export function buildNotificationTitle(
  type: string,
  data: Record<string, any>,
  ref: string,
): string {
  switch (type) {
    case E.DA_CREATED:
      return `Validation requise : DA ${ref}`;
    case E.BC_UPLOADED: {
      const label = STEP_LABELS[data?.step];
      return label
        ? `Validation ${label} requise : ${ref}`
        : `Validation requise : ${ref}`;
    }
    case E.PV_UPLOADED:
      return `Signature PV requise : ${ref}`;
    case E.PV_EVALUATION_REQUESTED:
      return `Évaluation PV requise : ${ref}`;
    case E.PV_EVALUATIONS_COMPLETE:
      return `Évaluations PV terminées : ${ref}`;
    case E.PV_EVALUATION_WAIVED:
      return `Évaluation PV dispensée : ${ref}`;
    case E.QR_UPLOADED:
      return `Réponse Q&R en attente : ${ref}`;
    case E.DAP_CREATED:
      return `Validation DAP requise : ${ref}`;
    case E.PURCHASE_COMMENT_ADDED:
      return `Nouveau commentaire sur la DA ${ref}`;
    default:
      return `Notification : ${ref}`;
  }
}

export function buildNotificationMessage(
  type: string,
  data: Record<string, any>,
  purchaseTitle?: string | null,
): string | null {
  let detail = '';
  if (type === E.PURCHASE_COMMENT_ADDED) {
    detail = [data.authorName, data.commentExcerpt].filter(Boolean).join(' : ');
  } else if (type === E.PV_EVALUATION_WAIVED) {
    detail = [data.evaluateur, data.reason].filter(Boolean).join(' — ');
  }
  const montant =
    data.montant != null && data.montant !== ''
      ? Number(data.montant).toLocaleString('fr-FR')
      : '';
  const text = [
    purchaseTitle ?? data.purchaseTitle,
    detail,
    data.fournisseur,
    montant,
  ]
    .filter(Boolean)
    .join(' · ');
  return text || null;
}
