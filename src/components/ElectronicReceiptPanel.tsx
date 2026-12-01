import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../lib/api';
import { usePermission } from '../lib/usePermission';
import { uuid } from '../lib/productCatalog';
import { downloadFiscalFile, fiscalPrintWindow, shareFiscalFile, type FiscalFile } from '../lib/fiscalFile';

/**
 * Comprobante electrónico real (SUNAT). Solo aparece si la empresa tiene la emisión activa.
 * No interviene en el cobro: guarda los datos del cliente y muestra el comprobante que el
 * servidor prepara después del cobro (automáticamente o con «Emitir ahora»).
 */
type DocumentType = '01' | '03';
type Recipient = { documentType: DocumentType; name: string; id: string; address: string; origin: 'intent' | 'bill' | 'default' };
type ProductionDocument = { id: string; number: string; documentType: DocumentType | '07'; state: string; responseCode?: string | null; responseMessage?: string | null };
type SourceStatus = {
  enabled: boolean;
  paid: boolean;
  intent: { documentType: DocumentType; recipientName: string; recipientId: string; recipientAddress: string; version: number } | null;
  expected: Recipient;
  document: ProductionDocument | null;
  creditNote: ProductionDocument | null;
};

const ANONYMOUS_ID = '00000000';
const ANONYMOUS_NAME = 'CLIENTES VARIOS';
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

export function ElectronicReceiptPanel(props: { companyId: string; orderId: string; billId?: string; paid: boolean; total?: number }) {
  return <ElectronicReceiptForm key={`${props.companyId}:${props.orderId}:${props.billId ?? ''}`} {...props} />;
}

function ElectronicReceiptForm({ companyId, orderId, billId, paid, total }: React.ComponentProps<typeof ElectronicReceiptPanel>) {
  const can = usePermission();
  const [status, setStatus] = useState<SourceStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [fields, setFields] = useState({ documentType: '03' as DocumentType, recipientId: '', recipientName: '', recipientAddress: '' });
  const [correcting, setCorrecting] = useState(false);
  const [reason, setReason] = useState({ code: '01' as '01' | '02', text: '' });
  const correctionKey = useRef<{ body: string; key: string } | null>(null);
  const live = useRef(true);
  const [target, setTarget] = useState<'beta' | 'production' | null>(null);
  const query = `?companyId=${encodeURIComponent(companyId)}`;
  const sourceUrl = `/fiscal-production/source${query}&orderId=${encodeURIComponent(orderId)}${billId ? `&billId=${encodeURIComponent(billId)}` : ''}`;

  const load = useCallback(async () => {
    const companyStatus = await apiClient.get<{ companyEnabled: boolean; target?: 'beta' | 'production' | null }>(`/fiscal-production/status${query}`);
    if (!companyStatus.companyEnabled || !live.current) return;
    setTarget(companyStatus.target ?? null);
    const source = await apiClient.get<SourceStatus>(sourceUrl);
    if (!live.current) return;
    setStatus(source);
    const r = source.intent
      ? { documentType: source.intent.documentType, recipientId: source.intent.recipientId, recipientName: source.intent.recipientName, recipientAddress: source.intent.recipientAddress }
      : { documentType: source.expected.documentType, recipientId: source.expected.id === ANONYMOUS_ID ? '' : source.expected.id, recipientName: source.expected.id === ANONYMOUS_ID ? '' : source.expected.name, recipientAddress: source.expected.address };
    setFields(r);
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

  if (!status?.enabled || !can('payments.read')) return null;

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setMessage('');
    try { await fn(); } catch (e) { if (live.current) setMessage((e as Error).message); } finally { if (live.current) setBusy(false); }
  };
  const anonymous = fields.documentType === '03' && !fields.recipientId.trim();
  const needsDni = anonymous && total !== undefined && total > ANONYMOUS_LIMIT;
  const payload = () => ({
    orderId, ...(billId ? { billId } : {}), expectedVersion: status.intent?.version ?? 0,
    documentType: fields.documentType,
    recipientId: anonymous ? ANONYMOUS_ID : fields.recipientId.trim(),
    recipientName: anonymous ? (fields.recipientName.trim() || ANONYMOUS_NAME) : fields.recipientName.trim(),
    recipientAddress: fields.recipientAddress.trim(),
  });
  const save = () => run(async () => {
    await apiClient.patch('/fiscal-production/intent' + query, payload());
    await load();
    if (live.current) setMessage('Datos del comprobante guardados.');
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
    if (live.current) setMessage(`${result.number}: ${STATE_LABEL[result.state] ?? result.state}.`);
  });
  const beta = target !== 'production';
  const fileTitle = beta ? 'Comprobante BETA (sin validez)' : 'Comprobante electrónico';
  const fileUrl = (id: string, format: string) => `/fiscal-production/documents/${id}/file${query}&format=${format}`;
  const openPdf = (id: string, format: 'ticket' | 'a4') => {
    let view: ReturnType<typeof fiscalPrintWindow>;
    try { view = fiscalPrintWindow(fileTitle); } catch (e) { setMessage((e as Error).message); return; }
    void run(async () => {
      try {
        const file = await apiClient.get<FiscalFile>(fileUrl(id, format));
        if (!live.current) { view.close(); return; }
        view.load(file);
        setMessage(format === 'ticket' ? 'Ticket abierto. Imprime en la térmica con papel 80 mm y escala 100 %.' : 'PDF abierto. Usa Imprimir en el visor.');
      } catch (e) { view.close(); throw e; }
    });
  };
  const download = (id: string, format: 'xml' | 'cdr') => run(async () => { downloadFiscalFile(await apiClient.get<FiscalFile>(fileUrl(id, format))); });
  const share = (id: string) => run(async () => { const file = await apiClient.get<FiscalFile>(fileUrl(id, 'a4')); if (live.current) setMessage(await shareFiscalFile(file, fileTitle)); });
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
      setMessage(result.creditNote ? `Se anuló ${doc!.number} con la nota ${result.creditNote.number} y se emitió ${result.document.number}.` : `Se emitió ${result.document.number}.`);
    }
  });
  const lookupDni = () => run(async () => {
    const result = await apiClient.post<{ name: string }>('/documents/dni', { dni: fields.recipientId.trim() });
    if (live.current) setFields(f => ({ ...f, recipientName: result.name }));
  });

  const input = 'w-full min-h-11 rounded-lg border border-edge-outline bg-panel p-2 text-ink-body';
  const doc = status.document;
  const credit = status.creditNote;
  // Vigente: se reemplaza con nota de crédito. Anulado o rechazado: solo se emite uno nuevo.
  const replacing = !!doc && !credit && doc.state !== 'rejected';
  const recipientFields = (
    <>
      <label className="block">Tipo
        <select className={input} disabled={busy} value={fields.documentType} onChange={e => setFields({ ...fields, documentType: e.target.value as DocumentType })}>
          <option value="03">Boleta</option>
          <option value="01">Factura</option>
        </select>
      </label>
      <label className="block">{fields.documentType === '01' ? 'RUC' : 'DNI o RUC (opcional)'}
        <div className="flex gap-2">
          <input className={input} inputMode="numeric" disabled={busy} required={fields.documentType === '01'} pattern={fields.documentType === '01' ? '\\d{11}' : '\\d{8}|\\d{11}'} value={fields.recipientId} onChange={e => setFields({ ...fields, recipientId: e.target.value.replace(/\D/g, '').slice(0, 11) })} />
          {/^\d{8}$/.test(fields.recipientId) && <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3 shrink-0" onClick={() => void lookupDni()}>Buscar</button>}
        </div>
      </label>
      <label className="block">{fields.documentType === '01' ? 'Razón social' : 'Nombre'}
        <input className={input} disabled={busy} required={!anonymous} placeholder={anonymous ? ANONYMOUS_NAME : ''} value={fields.recipientName} onChange={e => setFields({ ...fields, recipientName: e.target.value })} />
      </label>
      {fields.documentType === '01' && (
        <label className="block">Dirección
          <input className={input} disabled={busy} value={fields.recipientAddress} onChange={e => setFields({ ...fields, recipientAddress: e.target.value })} />
        </label>
      )}
    </>
  );
  return (
    <section className="print:hidden rounded-xl border border-edge-outline p-3 space-y-3 text-ink-body" aria-label="Comprobante electrónico">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold">Comprobante electrónico</h3>
        {target === 'beta' && <span className="rounded-md bg-surface-warning px-2 py-0.5 text-xs font-bold text-ink-warning">BETA · sin validez tributaria</span>}
      </div>
      {doc ? (
        <>
          <p role="status" className="font-semibold">{TYPE_LABEL[doc.documentType]} {doc.number}</p>
          <p className="text-sm">{STATE_LABEL[doc.state] ?? doc.state}</p>
          {doc.responseMessage && <p className="text-sm">{doc.responseMessage}</p>}
          {credit && <p role="alert" className="text-sm font-semibold">Anulado con la nota de crédito {credit.number} ({STATE_LABEL[credit.state] ?? credit.state}).</p>}
          {doc.state !== 'prepared' && (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} className="min-h-11 rounded-lg bg-surface-brand-solid text-ink-on-brand px-3" onClick={() => openPdf(doc.id, 'ticket')}>Ver ticket 80 mm / Imprimir</button>
              <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => openPdf(doc.id, 'a4')}>PDF A4</button>
              <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => void share(doc.id)}>Compartir PDF</button>
              <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => void download(doc.id, 'xml')}>XML</button>
              {['accepted', 'rejected'].includes(doc.state) && <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => void download(doc.id, 'cdr')}>CDR</button>}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => void run(load)}>Actualizar estado</button>
            {['prepared', 'signed'].includes(doc.state) && can('payments.collect') && (
              <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => void deliver(doc.id)}>Enviar ahora a SUNAT</button>
            )}
            {(doc.state === 'review_required' || (doc.state === 'outcome_unknown' && beta)) && can('fiscal.correct') && (
              <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => void deliver(doc.id, true)}>Reintentar envío</button>
            )}
            {can('fiscal.correct') && !correcting && (
              <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => {
                setCorrecting(true); setMessage('');
                if (replacing && doc.documentType === '03') setFields(f => ({ ...f, documentType: '01', recipientId: '', recipientName: '', recipientAddress: '' }));
              }}>{replacing ? 'Corregir comprobante' : 'Emitir nuevo comprobante'}</button>
            )}
          </div>
          {correcting && (
            <form className="space-y-3 border-t border-edge-outline-2 pt-3" onSubmit={e => {
              e.preventDefault();
              if (replacing && !window.confirm(`Se anulará ${doc.number} con una nota de crédito y se emitirá un comprobante nuevo con los mismos importes. ¿Continuar?`)) return;
              void correct();
            }}>
              {replacing && <p className="text-xs">Se emite una nota de crédito por el total de {doc.number} y un comprobante nuevo con los datos indicados. La venta y la caja no cambian.</p>}
              {recipientFields}
              {replacing && (
                <>
                  <label className="block">Motivo
                    <select className={input} disabled={busy} value={reason.code} onChange={e => setReason({ ...reason, code: e.target.value as '01' | '02' })}>
                      <option value="01">Anulación de la operación (cambio de tipo o cliente)</option>
                      {doc.documentType === '01' && <option value="02">Error en el RUC</option>}
                    </select>
                  </label>
                  <label className="block">Detalle (opcional)
                    <input className={input} disabled={busy} maxLength={250} placeholder="Ej.: cliente solicita factura" value={reason.text} onChange={e => setReason({ ...reason, text: e.target.value })} />
                  </label>
                </>
              )}
              {needsDni && <p role="alert" className="text-sm">Boletas mayores a S/ 700 requieren DNI del cliente.</p>}
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy || needsDni} className="min-h-11 rounded-lg bg-surface-brand-solid text-ink-on-brand px-3">{replacing ? 'Anular y emitir nuevo' : 'Emitir'}</button>
                <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => { setCorrecting(false); correctionKey.current = null; }}>Cancelar</button>
              </div>
            </form>
          )}
        </>
      ) : can('payments.collect') ? (
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); void save(); }}>
          {waitingConfirmation && <p role="status" className="text-xs">Esperando la confirmación del cobro en el servidor…</p>}
          <p className="text-xs">
            {paid && status.paid
              ? 'Si no completa nada, se emitirá automáticamente una boleta a «clientes varios» en unos minutos.'
              : 'Indique factura o datos del cliente antes de cobrar. Se emite después del cobro.'}
          </p>
          {recipientFields}
          {needsDni && <p role="alert" className="text-sm">Boletas mayores a S/ 700 requieren DNI del cliente.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="min-h-11 rounded-lg border px-3">Guardar datos</button>
            {paid && status.paid && (
              <button type="button" disabled={busy || needsDni} className="min-h-11 rounded-lg bg-surface-brand-solid text-ink-on-brand px-3" onClick={() => void emitNow()}>Emitir ahora</button>
            )}
          </div>
        </form>
      ) : <p className="text-sm">Comprobante pendiente de emisión.</p>}
      {message && <p role="status" className="text-sm">{message}</p>}
    </section>
  );
}
