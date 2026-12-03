/** Reglas de presentación y guardado del panel «Comprobante electrónico» (sin React, testeables). */
export type FiscalDocumentType = '01' | '03';
export type ReceiptFields = { documentType: FiscalDocumentType; recipientId: string; recipientName: string; recipientAddress: string };
export type StateTone = { label: string; icon: string; className: string; spin?: boolean };

export const ANONYMOUS_ID = '00000000';
export const ANONYMOUS_NAME = 'CLIENTES VARIOS';

const TONES = {
  success: 'bg-surface-success-strong text-ink-success-2 border-edge-success',
  info: 'bg-panel-3 text-ink-info border-edge-info',
  warning: 'bg-surface-warning-strong-4 text-ink-warning border-edge-warning-3',
  danger: 'bg-surface-danger-solid-3 text-ink-danger border-edge-danger',
};

/** Etiqueta corta, icono Material y tono de color de cada estado del comprobante. */
export function stateTone(state: string): StateTone {
  switch (state) {
    case 'accepted': return { label: 'Aceptado por SUNAT', icon: 'verified', className: TONES.success };
    case 'prepared': return { label: 'Pendiente de firma y envío', icon: 'schedule', className: TONES.info };
    case 'signed': return { label: 'Firmado, en cola de envío', icon: 'schedule', className: TONES.info };
    case 'sending': return { label: 'Enviando a SUNAT', icon: 'progress_activity', className: TONES.info, spin: true };
    case 'outcome_unknown': return { label: 'Sin respuesta: se consultará', icon: 'help', className: TONES.warning };
    case 'review_required': return { label: 'Requiere revisión', icon: 'help', className: TONES.warning };
    case 'rejected': return { label: 'Rechazado por SUNAT', icon: 'error', className: TONES.danger };
    default: return { label: state, icon: 'info', className: TONES.info };
  }
}

const normalize = (f: ReceiptFields) => {
  const anonymous = f.documentType === '03' && !f.recipientId.trim();
  return {
    documentType: f.documentType,
    recipientId: anonymous ? ANONYMOUS_ID : f.recipientId.trim(),
    recipientName: anonymous ? (f.recipientName.trim() || ANONYMOUS_NAME) : f.recipientName.trim(),
    recipientAddress: f.recipientAddress.trim(),
  };
};

/**
 * ¿Hay que guardar los datos al confirmar el cobro? Sin intención guardada, solo si difieren de la
 * boleta a «clientes varios» (lo que el servidor emite por defecto); con intención, si cambió algo.
 */
export function receiptNeedsSave(fields: ReceiptFields, saved: ReceiptFields | null): boolean {
  const current = normalize(fields);
  const base = normalize(saved ?? { documentType: '03', recipientId: '', recipientName: '', recipientAddress: '' });
  return (Object.keys(current) as (keyof typeof current)[]).some(key => current[key] !== base[key]);
}
