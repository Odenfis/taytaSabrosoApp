import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { apiClient } from '../lib/api';
import { usePermission } from '../lib/usePermission';
import { uuid } from '../lib/productCatalog';
import { downloadFiscalFile, fiscalPrintWindow, shareFiscalFile, type FiscalFile } from '../lib/fiscalFile';
import { ANONYMOUS_ID, ANONYMOUS_NAME, receiptNeedsSave, stateTone, type FiscalDocumentType as DocumentType, type ReceiptFields } from '../lib/fiscalReceipt';

/**
 * Comprobante electrónico real (SUNAT). Solo aparece si la empresa tiene la emisión activa.
 * No interviene en el cobro: guarda los datos del cliente y muestra el comprobante que el
 * servidor prepara después del cobro (automáticamente o con «Emitir ahora»).
 */
type ProductionDocument = { id: string; number: string; documentType: DocumentType | '07'; state: string; responseCode?: string | null; responseMessage?: string | null };
type Recipient = { documentType: DocumentType; name: string; id: string; address: string; origin: 'intent' | 'bill' | 'default' };
type SourceStatus = {
  enabled: boolean;
  paid: boolean;
  intent: { documentType: DocumentType; recipientName: string; recipientId: string; recipientAddress: string; version: number } | null;
  expected: Recipient;
  document: ProductionDocument | null;
  creditNote: ProductionDocument | null;
};
export type SaveResult = 'saved' | 'unchanged' | 'skipped' | 'failed';
export type ElectronicReceiptHandle = { saveIfNeeded: () => Promise<SaveResult> };
type PanelProps = {
  companyId: string; orderId: string; billId?: string; paid: boolean; total?: number;
  /** card: tarjeta propia; plain: sin marco, cuando el contenedor ya lo tiene. */
  variant?: 'card' | 'plain';
  /** Avisa si el panel se muestra (módulo y empresa activos, y permiso). */
  onAvailability?: (available: boolean) => void;
  /** Cobro: los datos se guardan al confirmar el pago, sin botón propio. */
  saveOnConfirm?: boolean;
};
type Message = { text: string; tone: 'ok' | 'error' | 'info' };

const ANONYMOUS_LIMIT = 700;
const TYPE_LABEL: Record<DocumentType | '07', string> = { '01': 'Factura', '03': 'Boleta', '07': 'Nota de crédito' };
const STATE_LABEL: Record<string, string> = {
  prepared: 'Preparado: pendiente de firma y envío a SUNAT',
  signed: 'Firmado: en cola de envío a SUNAT',
  sending: 'Enviando a SUNAT',
  outcome_unknown: 'Envío sin respuesta: se consultará a SUNAT',
  accepted: 'Aceptado por SUNAT',
  rejected: 'Rechazado por SUNAT',
  review_required: 'Requiere revisión',
};

const ring = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-edge-brand-2 focus-visible:ring-offset-1 focus-visible:ring-offset-panel';
const btnBase = `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3.5 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${ring}`;
const btnPrimary = `${btnBase} bg-surface-brand-solid text-ink-on-solid shadow-sm hover:bg-surface-brand-hover`;
const btnSecondary = `${btnBase} border border-edge-outline-3 bg-panel-3 text-ink-body hover:bg-panel-17`;
const btnQuiet = `${btnBase} text-ink-brand hover:bg-panel-3`;
const labelClass = 'block space-y-1.5 text-[12px] font-semibold text-ink-muted-2';
const inputClass = 'w-full min-h-11 rounded-xl border border-edge-outline-3 bg-panel-16 px-3 text-[14px] font-normal text-ink-body placeholder:text-ink-muted-3 focus:border-edge-brand focus:outline-none disabled:opacity-60';
const Icon = ({ name, className = '' }: { name: string; className?: string }) => <span aria-hidden="true" className={`material-symbols-outlined text-[18px] leading-none ${className}`}>{name}</span>;

export const ElectronicReceiptPanel = forwardRef<ElectronicReceiptHandle, PanelProps>(function ElectronicReceiptPanel(props, ref) {
  return <ElectronicReceiptForm key={`${props.companyId}:${props.orderId}:${props.billId ?? ''}`} ref={ref} {...props} />;
});

const fieldsFromIntent = (intent: NonNullable<SourceStatus['intent']>): ReceiptFields => {
  const anonymous = intent.recipientId === ANONYMOUS_ID;
  return { documentType: intent.documentType, recipientId: anonymous ? '' : intent.recipientId, recipientName: anonymous ? '' : intent.recipientName, recipientAddress: intent.recipientAddress };
};

const ElectronicReceiptForm = forwardRef<ElectronicReceiptHandle, PanelProps>(function ElectronicReceiptForm({ companyId, orderId, billId, paid, total, variant = 'card', onAvailability, saveOnConfirm }, ref) {
  const can = usePermission();
  const [status, setStatus] = useState<SourceStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessageState] = useState<Message | null>(null);
  const [fields, setFields] = useState<ReceiptFields>({ documentType: '03', recipientId: '', recipientName: '', recipientAddress: '' });
  const [correcting, setCorrecting] = useState(false);
  const [reason, setReason] = useState({ code: '01' as '01' | '02', text: '' });
  const correctionKey = useRef<{ body: string; key: string } | null>(null);
  const live = useRef(true);
  const [target, setTarget] = useState<'beta' | 'production' | null>(null);
  const query = `?companyId=${encodeURIComponent(companyId)}`;
  const sourceUrl = `/fiscal-production/source${query}&orderId=${encodeURIComponent(orderId)}${billId ? `&billId=${encodeURIComponent(billId)}` : ''}`;
  const setMessage = (text: string, tone: Message['tone'] = 'info') => setMessageState(text ? { text, tone } : null);

  const load = useCallback(async () => {
    const companyStatus = await apiClient.get<{ companyEnabled: boolean; target?: 'beta' | 'production' | null }>(`/fiscal-production/status${query}`);
    if (!companyStatus.companyEnabled || !live.current) return;
    setTarget(companyStatus.target ?? null);
    const source = await apiClient.get<SourceStatus>(sourceUrl);
    if (!live.current) return;
    setStatus(source);
    setFields(source.intent
      ? fieldsFromIntent(source.intent)
      : { documentType: source.expected.documentType, recipientId: source.expected.id === ANONYMOUS_ID ? '' : source.expected.id, recipientName: source.expected.id === ANONYMOUS_ID ? '' : source.expected.name, recipientAddress: source.expected.address });
  }, [query, sourceUrl]);

  useEffect(() => {
    live.current = true;
    load().catch(() => { /* Sin conexión o módulo apagado: el cobro sigue igual. */ });
    return () => { live.current = false; };
  }, [load]);

  // El cobro se confirma en segundo plano: se vuelve a consultar hasta que el servidor lo registre.
  const attempts = useRef(0);
  const waitingConfirmation = paid && !!status?.enabled && !status.paid && !status.document;
  useEffect(() => {
    if (!waitingConfirmation || attempts.current >= 20) return;
    const timer = setTimeout(() => { attempts.current++; load().catch(() => {}); }, 1500);
    return () => clearTimeout(timer);
  }, [waitingConfirmation, status, load]);

  const available = !!status?.enabled && can('payments.read');
  useEffect(() => { onAvailability?.(available); }, [available, onAvailability]);

  const anonymous = fields.documentType === '03' && !fields.recipientId.trim();
  const needsDni = anonymous && total !== undefined && total > ANONYMOUS_LIMIT;
  const payload = () => ({
    orderId, ...(billId ? { billId } : {}), expectedVersion: status?.intent?.version ?? 0,
    documentType: fields.documentType,
    recipientId: anonymous ? ANONYMOUS_ID : fields.recipientId.trim(),
    recipientName: anonymous ? (fields.recipientName.trim() || ANONYMOUS_NAME) : fields.recipientName.trim(),
    recipientAddress: fields.recipientAddress.trim(),
  });

  useImperativeHandle(ref, () => ({
    saveIfNeeded: async () => {
      if (!available || !status || status.document || !can('payments.collect')) return 'skipped';
      if (!receiptNeedsSave(fields, status.intent ? fieldsFromIntent(status.intent) : null)) return 'unchanged';
      try {
        await apiClient.patch('/fiscal-production/intent' + query, payload());
        return 'saved';
      } catch (e) {
        if (live.current) setMessage(`No se guardaron los datos del comprobante: ${(e as Error).message}`, 'error');
        return 'failed';
      }
    },
  }));

  if (!available || !status) return null;

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setMessage('');
    try { await fn(); } catch (e) { if (live.current) setMessage((e as Error).message, 'error'); } finally { if (live.current) setBusy(false); }
  };
  const save = () => run(async () => {
    await apiClient.patch('/fiscal-production/intent' + query, payload());
    await load();
    if (live.current) setMessage('Datos del comprobante guardados.', 'ok');
  });
  const emitNow = () => run(async () => {
    await apiClient.patch('/fiscal-production/intent' + query, payload());
    const created = await apiClient.post<ProductionDocument>('/fiscal-production/documents' + query, { orderId, ...(billId ? { billId } : {}) });
    // Firma y envío inmediatos; si falla (sin internet, SUNAT caído) el ciclo automático lo reintenta.
    await apiClient.post(`/fiscal-production/documents/${created.id}/deliver${query}`, {}).catch(() => {});
    await load();
  });
  const deliver = (id: string, retry = false) => run(async () => {
    const result = await apiClient.post<ProductionDocument>(`/fiscal-production/documents/${id}/${retry ? 'retry' : 'deliver'}${query}`, {});
    await load();
    if (live.current) setMessage(`${result.number}: ${STATE_LABEL[result.state] ?? result.state}.`, result.state === 'rejected' ? 'error' : 'ok');
  });
  const beta = target !== 'production';
  const fileTitle = beta ? 'Comprobante BETA (sin validez)' : 'Comprobante electrónico';
  const fileUrl = (id: string, format: string) => `/fiscal-production/documents/${id}/file${query}&format=${format}`;
  const openPdf = (id: string, format: 'ticket' | 'a4') => {
    let view: ReturnType<typeof fiscalPrintWindow>;
    try { view = fiscalPrintWindow(fileTitle); } catch (e) { setMessage((e as Error).message, 'error'); return; }
    void run(async () => {
      try {
        const file = await apiClient.get<FiscalFile>(fileUrl(id, format));
        if (!live.current) { view.close(); return; }
        view.load(file);
        setMessage(format === 'ticket' ? 'Ticket abierto. Imprime en la térmica con papel 80 mm y escala 100 %.' : 'PDF abierto. Usa Imprimir en el visor.', 'ok');
      } catch (e) { view.close(); throw e; }
    });
  };
  const download = (id: string, format: 'xml' | 'cdr') => run(async () => { downloadFiscalFile(await apiClient.get<FiscalFile>(fileUrl(id, format))); });
  const share = (id: string) => run(async () => { const file = await apiClient.get<FiscalFile>(fileUrl(id, 'a4')); if (live.current) setMessage(await shareFiscalFile(file, fileTitle), 'ok'); });
  const correct = () => run(async () => {
    const { recipientId, recipientName, recipientAddress } = payload();
    const body = {
      reasonCode: reason.code, reason: reason.text.trim() || (replacing ? 'CORRECCIÓN DE DATOS DEL COMPROBANTE' : 'EMISIÓN DE NUEVO COMPROBANTE'),
      recipient: { documentType: fields.documentType, recipientId, recipientName, recipientAddress },
    };
    // Reintentar la misma corrección reusa su clave: el servidor no duplica la nota ni el comprobante.
    const serialized = JSON.stringify(body);
    if (correctionKey.current?.body !== serialized) correctionKey.current = { body: serialized, key: uuid() };
    const result = await apiClient.post<{ creditNote: ProductionDocument | null; document: ProductionDocument }>(`/fiscal-production/documents/${doc!.id}/correction${query}`, { ...body, requestKey: correctionKey.current.key });
    correctionKey.current = null;
    await load();
    if (live.current) {
      setCorrecting(false); setReason({ code: '01', text: '' });
      setMessage(result.creditNote ? `Se anuló ${doc!.number} con la nota ${result.creditNote.number} y se emitió ${result.document.number}.` : `Se emitió ${result.document.number}.`, 'ok');
    }
  });
  const lookupDni = () => run(async () => {
    const result = await apiClient.post<{ name: string }>('/documents/dni', { dni: fields.recipientId.trim() });
    if (live.current) setFields(f => ({ ...f, recipientName: result.name }));
  });

  const doc = status.document;
  const credit = status.creditNote;
  // Vigente: se reemplaza con nota de crédito. Anulado o rechazado: solo se emite uno nuevo.
  const replacing = !!doc && !credit && doc.state !== 'rejected';
  const factura = fields.documentType === '01';

  const typeSwitch = (
    <div role="radiogroup" aria-label="Tipo de comprobante" className="grid grid-cols-2 gap-1 rounded-xl border border-edge-outline-3 bg-panel-16 p-1">
      {(['03', '01'] as const).map(type => {
        const selected = fields.documentType === type;
        return (
          <button key={type} type="button" role="radio" aria-checked={selected} disabled={busy}
            onClick={() => setFields({ ...fields, documentType: type })}
            className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition-colors ${ring} ${selected ? 'bg-surface-brand-solid text-ink-on-solid shadow-sm' : 'text-ink-muted-2 hover:bg-panel-3 hover:text-ink-body'}`}>
            <Icon name={type === '03' ? 'receipt' : 'apartment'} className="text-[16px]" />
            {TYPE_LABEL[type]}
          </button>
        );
      })}
    </div>
  );
  const recipientFields = (
    <div className="space-y-3">
      {typeSwitch}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <label className={labelClass}>
          <span>{factura ? 'RUC' : 'DNI o RUC'} {!factura && <span className="font-normal text-ink-muted-3">(opcional)</span>}</span>
          <span className="flex gap-2">
            <input className={`${inputClass} font-mono tracking-wide`} inputMode="numeric" disabled={busy} required={factura} placeholder={factura ? '11 dígitos' : '8 u 11 dígitos'}
              pattern={factura ? '\\d{11}' : '\\d{8}|\\d{11}'} value={fields.recipientId}
              onChange={e => setFields({ ...fields, recipientId: e.target.value.replace(/\D/g, '').slice(0, 11) })} />
            {/^\d{8}$/.test(fields.recipientId) && (
              <button type="button" disabled={busy} aria-label="Buscar nombre por DNI" title="Buscar nombre por DNI" className={`${btnSecondary} shrink-0 px-3`} onClick={() => void lookupDni()}>
                <Icon name="search" />
              </button>
            )}
          </span>
        </label>
        <label className={labelClass}>
          <span>{factura ? 'Razón social' : 'Nombre'}</span>
          <input className={inputClass} disabled={busy} required={!anonymous} placeholder={anonymous ? ANONYMOUS_NAME : ''} value={fields.recipientName} onChange={e => setFields({ ...fields, recipientName: e.target.value })} />
        </label>
      </div>
      {factura && (
        <label className={labelClass}>
          <span>Dirección <span className="font-normal text-ink-muted-3">(opcional)</span></span>
          <input className={inputClass} disabled={busy} value={fields.recipientAddress} onChange={e => setFields({ ...fields, recipientAddress: e.target.value })} />
        </label>
      )}
      {needsDni && <Notice icon="badge">Las boletas mayores a S/ 700 requieren DNI del cliente.</Notice>}
    </div>
  );

  const tone = doc ? stateTone(doc.state) : null;
  const frame = variant === 'card' ? 'rounded-2xl border border-edge-outline-3 bg-panel-13 p-4 shadow-sm' : '';

  return (
    <section className={`print:hidden space-y-4 text-ink-body ${frame}`} aria-label="Comprobante electrónico">
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="flex items-center gap-2 text-[14px] font-bold text-ink-body">
            <Icon name="receipt_long" className="text-ink-brand" />
            Comprobante electrónico
          </h3>
          {target === 'beta' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-edge-warning-3 bg-surface-warning-strong-4 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-warning">
              <Icon name="science" className="text-[13px]" />
              Beta · sin validez tributaria
            </span>
          )}
        </div>
        {doc && (
          <button type="button" disabled={busy} aria-label="Actualizar estado" title="Actualizar estado" onClick={() => void run(load)}
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted-2 transition-colors hover:bg-panel-3 hover:text-ink-brand disabled:opacity-50 ${ring}`}>
            <Icon name="refresh" className={busy ? 'animate-spin' : ''} />
          </button>
        )}
      </header>

      {doc && tone ? (
        <>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="status" className="text-[18px] font-extrabold tracking-tight text-ink-body">
                <span className="mr-1.5 text-[12px] font-semibold uppercase tracking-wider text-ink-muted-3">{TYPE_LABEL[doc.documentType]}</span>
                {doc.number}
              </p>
              <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-semibold ${tone.className}`}>
                <Icon name={tone.icon} className={`text-[15px] ${tone.spin ? 'animate-spin' : ''}`} />
                {tone.label}
              </span>
            </div>
            {doc.responseMessage && <p className="text-[12px] leading-relaxed text-ink-muted-3">{doc.responseMessage}</p>}
            {credit && <Notice icon="undo">Anulado con la nota de crédito {credit.number} ({STATE_LABEL[credit.state] ?? credit.state}).</Notice>}
          </div>

          {doc.state !== 'prepared' && (
            <div className="space-y-2">
              <button type="button" disabled={busy} className={`${btnPrimary} w-full text-[14px]`} onClick={() => openPdf(doc.id, 'ticket')}>
                <Icon name="print" /> Imprimir ticket 80 mm
              </button>
              <div className={`grid gap-2 ${['accepted', 'rejected'].includes(doc.state) ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
                <button type="button" disabled={busy} className={btnSecondary} onClick={() => openPdf(doc.id, 'a4')}><Icon name="picture_as_pdf" />PDF A4</button>
                <button type="button" disabled={busy} className={btnSecondary} onClick={() => void share(doc.id)}><Icon name="share" />Compartir</button>
                <button type="button" disabled={busy} className={btnSecondary} onClick={() => void download(doc.id, 'xml')}><Icon name="code" />XML</button>
                {['accepted', 'rejected'].includes(doc.state) && <button type="button" disabled={busy} className={btnSecondary} onClick={() => void download(doc.id, 'cdr')}><Icon name="task" />CDR</button>}
              </div>
            </div>
          )}

          {(['prepared', 'signed'].includes(doc.state) && can('payments.collect')) || ((doc.state === 'review_required' || (doc.state === 'outcome_unknown' && beta)) && can('fiscal.correct')) || (can('fiscal.correct') && !correcting) ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-edge-outline-2 pt-3">
              {['prepared', 'signed'].includes(doc.state) && can('payments.collect') && (
                <button type="button" disabled={busy} className={btnSecondary} onClick={() => void deliver(doc.id)}><Icon name="send" />Enviar ahora a SUNAT</button>
              )}
              {(doc.state === 'review_required' || (doc.state === 'outcome_unknown' && beta)) && can('fiscal.correct') && (
                <button type="button" disabled={busy} className={btnSecondary} onClick={() => void deliver(doc.id, true)}><Icon name="replay" />Reintentar envío</button>
              )}
              {can('fiscal.correct') && !correcting && (
                <button type="button" disabled={busy} className={`${btnQuiet} ml-auto`} onClick={() => {
                  setCorrecting(true); setMessage('');
                  if (replacing && doc.documentType === '03') setFields(f => ({ ...f, documentType: '01', recipientId: '', recipientName: '', recipientAddress: '' }));
                }}><Icon name="edit_document" />{replacing ? 'Corregir comprobante' : 'Emitir nuevo comprobante'}</button>
              )}
            </div>
          ) : null}

          {correcting && (
            <form className="space-y-3 rounded-xl border border-edge-outline-2 bg-panel-3 p-3" onSubmit={e => {
              e.preventDefault();
              if (replacing && !window.confirm(`Se anulará ${doc.number} con una nota de crédito y se emitirá un comprobante nuevo con los mismos importes. ¿Continuar?`)) return;
              void correct();
            }}>
              <p className="text-[13px] font-bold text-ink-body">{replacing ? `Corregir ${doc.number}` : 'Emitir nuevo comprobante'}</p>
              {replacing && <Notice icon="info">Se emite una nota de crédito por el total de {doc.number} y un comprobante nuevo con los datos indicados. La venta y la caja no cambian.</Notice>}
              {recipientFields}
              {replacing && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className={labelClass}>
                    <span>Motivo</span>
                    <select className={inputClass} disabled={busy} value={reason.code} onChange={e => setReason({ ...reason, code: e.target.value as '01' | '02' })}>
                      <option value="01">Anulación de la operación (cambio de tipo o cliente)</option>
                      {doc.documentType === '01' && <option value="02">Error en el RUC</option>}
                    </select>
                  </label>
                  <label className={labelClass}>
                    <span>Detalle <span className="font-normal text-ink-muted-3">(opcional)</span></span>
                    <input className={inputClass} disabled={busy} maxLength={250} placeholder="Ej.: cliente solicita factura" value={reason.text} onChange={e => setReason({ ...reason, text: e.target.value })} />
                  </label>
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" disabled={busy} className={btnSecondary} onClick={() => { setCorrecting(false); correctionKey.current = null; }}>Cancelar</button>
                <button type="submit" disabled={busy || needsDni} className={btnPrimary}><Icon name="check" />{replacing ? 'Anular y emitir nuevo' : 'Emitir'}</button>
              </div>
            </form>
          )}
        </>
      ) : can('payments.collect') ? (
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (paid && status.paid) void emitNow(); else void save(); }}>
          {waitingConfirmation && (
            <p role="status" className="flex items-center gap-2 text-[12px] text-ink-muted-3"><Icon name="progress_activity" className="animate-spin text-[15px]" />Esperando la confirmación del cobro en el servidor…</p>
          )}
          <p className="text-[12px] leading-relaxed text-ink-muted-3">
            {paid && status.paid
              ? 'Si no completa nada, se emitirá automáticamente una boleta a «clientes varios» en unos minutos.'
              : saveOnConfirm
                ? 'Se guarda al confirmar el pago y se emite después del cobro. Sin datos sale boleta a «clientes varios».'
                : 'Indique factura o datos del cliente. Se emite después del cobro.'}
          </p>
          {recipientFields}
          {paid && status.paid ? (
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <button type="button" disabled={busy} className={btnSecondary} onClick={() => void save()}><Icon name="save" />Guardar datos</button>
              <button type="submit" disabled={busy || needsDni} className={`${btnPrimary} flex-1 text-[14px]`}><Icon name="bolt" />Emitir ahora</button>
            </div>
          ) : !saveOnConfirm && (
            <button type="submit" disabled={busy} className={btnSecondary}><Icon name="save" />Guardar datos</button>
          )}
        </form>
      ) : <p className="text-[13px] text-ink-muted-3">Comprobante pendiente de emisión.</p>}

      {message && (
        <p role={message.tone === 'error' ? 'alert' : 'status'} className={`flex items-start gap-1.5 text-[12px] leading-relaxed ${message.tone === 'error' ? 'text-ink-danger' : message.tone === 'ok' ? 'text-ink-success-2' : 'text-ink-muted-2'}`}>
          <Icon name={message.tone === 'error' ? 'error' : message.tone === 'ok' ? 'check_circle' : 'info'} className="mt-px text-[15px]" />
          <span>{message.text}</span>
        </p>
      )}
    </section>
  );
});

function Notice({ icon, children }: { icon: string; children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-lg border border-edge-warning-3 bg-surface-warning-strong-4 px-3 py-2 text-[12px] leading-relaxed text-ink-warning">
      <Icon name={icon} className="mt-px text-[15px]" />
      <span>{children}</span>
    </p>
  );
}
