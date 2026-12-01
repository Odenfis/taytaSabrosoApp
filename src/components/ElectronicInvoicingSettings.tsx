import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../lib/api';
import { usePOS } from '../context/POSContext';
import { uuid } from '../lib/productCatalog';

/** Configuración y seguimiento de la emisión real ante SUNAT, por empresa. Solo administradores. */
type Profile = {
  mode: 'production'; ruc: string; name: string; tradeName: string; phone?: string; address: string; ubigeo: string; establishment: string;
  invoiceSeries: string; receiptSeries: string; invoiceCreditSeries: string; receiptCreditSeries: string;
  firstNumbers: { invoice: number; receipt: number; invoiceCredit: number; receiptCredit: number };
  rateBasisPoints: number; effectiveFrom: string; effectiveTo: string; signatureAlgorithm: 'rsa-sha256' | 'rsa-sha1';
};
type ProfileView = { profile: Profile | null; version: number; enabled: boolean; documentsIssued: number };
type Pending = { orderId: string; billId: string | null; paidAt: string; code: string; message: string };
type Doc = { id: string; number: string; documentType: string; state: string; issueDate: string; totalCents: number; referenceId?: string | null; responseMessage?: string | null };
type Delivery = {
  target: 'beta' | 'production' | null; ruc: string; solConfigured: boolean; states: Record<string, number>;
  certificate: { configured: boolean; subject?: string; validTo?: string; daysLeft?: number; error?: string };
};
const CREDIT_REASONS = [['01', 'Anulación de la operación'], ['02', 'Error en el RUC (solo facturas)'], ['06', 'Devolución total']] as const;
const CREDITABLE = ['prepared', 'signed', 'sending', 'outcome_unknown', 'accepted'];

const STATE_LABEL: Record<string, string> = { prepared: 'Pendiente de firma', signed: 'Firmado, en cola de envío', sending: 'Enviando', outcome_unknown: 'Sin respuesta: consultar', accepted: 'Aceptado', rejected: 'Rechazado', review_required: 'Requiere revisión' };
const defaults = (ruc: string, tradeName: string, address: string): Profile => ({
  mode: 'production', ruc, name: '', tradeName, phone: '', address, ubigeo: '200501', establishment: '0000',
  invoiceSeries: 'FF02', receiptSeries: 'BF02', invoiceCreditSeries: 'FC02', receiptCreditSeries: 'BC02',
  firstNumbers: { invoice: 1, receipt: 1, invoiceCredit: 1, receiptCredit: 1 },
  rateBasisPoints: 1050, effectiveFrom: '2026-01-01', effectiveTo: '2026-12-31', signatureAlgorithm: 'rsa-sha256',
});

export function ElectronicInvoicingSettings() {
  const { companies } = usePOS();
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? '');
  const company = companies.find(c => c.id === companyId);
  const [view, setView] = useState<ProfileView | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [annul, setAnnul] = useState<{ id: string; code: '01' | '02' | '06'; reason: string; key: string } | null>(null);
  const query = `?companyId=${encodeURIComponent(companyId)}`;
  // Al cambiar de empresa, una respuesta anterior no debe pisar el formulario.
  const latest = useRef(0);

  const load = useCallback(async () => {
    if (!companyId) return;
    const request = ++latest.current;
    const [v, p, d, s] = await Promise.all([
      apiClient.get<ProfileView>('/fiscal-production/profile' + query),
      apiClient.get<Pending[]>('/fiscal-production/pending' + query),
      apiClient.get<Doc[]>('/fiscal-production/documents' + query),
      apiClient.get<Delivery>('/fiscal-production/delivery' + query).catch(() => null),
    ]);
    if (request !== latest.current) return;
    setView(v); setPending(p); setDocs(d); setDelivery(s);
    setProfile(v.profile ?? defaults(company?.ruc ?? '', company?.tradeName ?? '', company?.address ?? ''));
  }, [companyId, query, company?.ruc, company?.tradeName, company?.address]);

  useEffect(() => { setMessage(''); setProfile(null); setAnnul(null); load().catch(e => setMessage((e as Error).message)); }, [load]);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setMessage('');
    try { await fn(); } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  };
  if (!profile) return <p role="status" className="text-ink-body">{message || 'Cargando…'}</p>;

  const locked = (view?.documentsIssued ?? 0) > 0;
  const set = <K extends keyof Profile>(key: K, value: Profile[K]) => setProfile({ ...profile, [key]: value });
  const input = 'w-full min-h-11 rounded-lg border border-edge-outline bg-panel p-2 text-ink-body disabled:opacity-60';
  const text = (key: 'ruc' | 'name' | 'tradeName' | 'phone' | 'address' | 'ubigeo' | 'establishment', label: string, lock = false) => (
    <label className="block text-sm">{label}
      <input className={input} required={key !== 'phone'} disabled={busy || (lock && locked)} value={profile[key] ?? ''} onChange={e => set(key, e.target.value)} />
    </label>
  );
  const byId = new Map<string, Doc>(docs.map(d => [d.id, d] as const));
  const creditOf = new Map<string, Doc>(docs.filter(d => d.documentType === '07' && d.referenceId).map(d => [d.referenceId!, d] as const));
  const series = [['invoiceSeries', 'invoice', 'Serie factura'], ['receiptSeries', 'receipt', 'Serie boleta'], ['invoiceCreditSeries', 'invoiceCredit', 'Serie NC de factura'], ['receiptCreditSeries', 'receiptCredit', 'Serie NC de boleta']] as const;

  return (
    <section className="space-y-6 text-ink-body" aria-label="Facturación electrónica">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm">Empresa
          <select className={input} value={companyId} onChange={e => setCompanyId(e.target.value)}>
            {companies.map(c => <option key={c.id} value={c.id}>{c.tradeName ?? c.name}</option>)}
          </select>
        </label>
        <p role="status" className={`rounded-lg px-3 py-2 text-sm font-bold ${view?.enabled ? 'bg-surface-success-solid text-ink-on-accent-2' : 'border border-edge-outline'}`}>
          {view?.enabled ? 'Emisión activa' : 'Emisión apagada'}
        </p>
      </div>

      <form className="grid gap-3 md:grid-cols-2" onSubmit={e => { e.preventDefault(); void run(async () => {
        const saved = await apiClient.patch<{ version: number }>('/fiscal-production/profile' + query, { profile: { ...profile, phone: profile.phone?.trim() || undefined }, expectedVersion: view?.version ?? 0 });
        await load(); setMessage(`Configuración guardada (versión ${saved.version}).`);
      }); }}>
        {text('ruc', 'RUC', true)}{text('name', 'Razón social')}{text('tradeName', 'Nombre comercial')}{text('phone', 'Teléfono')}
        {text('address', 'Dirección fiscal')}{text('ubigeo', 'Ubigeo')}{text('establishment', 'Código de establecimiento', true)}
        {series.map(([key, first, label]) => (
          <div key={key} className="grid grid-cols-2 gap-2">
            <label className="block text-sm">{label}
              <input className={input} disabled={busy || locked} value={profile[key]} onChange={e => set(key, e.target.value.toUpperCase())} />
            </label>
            <label className="block text-sm">Primer correlativo
              <input className={input} type="number" min={1} disabled={busy || locked} value={profile.firstNumbers[first]} onChange={e => set('firstNumbers', { ...profile.firstNumbers, [first]: Number(e.target.value) })} />
            </label>
          </div>
        ))}
        <label className="block text-sm">Tasa IGV (%)
          <input className={input} type="number" step="0.01" min={0.01} disabled={busy} value={profile.rateBasisPoints / 100} onChange={e => set('rateBasisPoints', Math.round(Number(e.target.value) * 100))} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm">Vigente desde<input className={input} type="date" disabled={busy} value={profile.effectiveFrom} onChange={e => set('effectiveFrom', e.target.value)} /></label>
          <label className="block text-sm">Vigente hasta<input className={input} type="date" disabled={busy} value={profile.effectiveTo} onChange={e => set('effectiveTo', e.target.value)} /></label>
        </div>
        <label className="block text-sm">Firma
          <select className={input} disabled={busy} value={profile.signatureAlgorithm} onChange={e => set('signatureAlgorithm', e.target.value as Profile['signatureAlgorithm'])}>
            <option value="rsa-sha256">RSA-SHA256 (predeterminada)</option>
            <option value="rsa-sha1">RSA-SHA1 (como el sistema anterior)</option>
          </select>
        </label>
        {locked && <p className="text-xs md:col-span-2">Ya hay comprobantes emitidos: RUC, establecimiento, series y correlativos iniciales no se pueden cambiar.</p>}
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <button type="submit" disabled={busy} className="min-h-11 rounded-lg border px-3">Guardar configuración</button>
          {view?.profile && (
            <button type="button" disabled={busy} className={`min-h-11 rounded-lg px-3 ${view.enabled ? 'border' : 'bg-surface-brand-solid text-ink-on-brand'}`} onClick={() => {
              const enable = !view.enabled;
              if (enable && !window.confirm('Desde ahora el POS emitirá los comprobantes de cada cobro de esta empresa. El sistema anterior no debe emitir para esas ventas. ¿Activar?')) return;
              void run(async () => { await apiClient.post('/fiscal-production/enabled' + query, { enabled: enable, expectedVersion: view.version }); await load(); });
            }}>{view.enabled ? 'Apagar emisión' : 'Activar emisión'}</button>
          )}
          <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => void run(load)}>Actualizar</button>
        </div>
      </form>
      {message && <p role="status" className="text-sm">{message}</p>}

      {delivery && (
        <div className="rounded-xl border border-edge-outline p-3 space-y-1 text-sm" aria-label="Firma y envío a SUNAT">
          <h3 className="font-bold">Firma y envío a SUNAT</h3>
          <p>
            Destino:{' '}
            {delivery.target === 'production' ? <strong>PRODUCCIÓN (comprobantes con validez)</strong>
              : delivery.target === 'beta' ? <strong className="text-ink-warning">BETA de SUNAT (pruebas, sin validez tributaria)</strong>
              : <strong className="text-ink-danger">sin definir (FISCAL_PROD_TARGET): los comprobantes se firman pero no se envían</strong>}
          </p>
          <p>
            Certificado digital ({delivery.ruc}):{' '}
            {delivery.certificate.configured
              ? <>vigente hasta {new Date(delivery.certificate.validTo!).toLocaleDateString('es-PE')}{' '}
                  <span className={(delivery.certificate.daysLeft ?? 0) < 60 ? 'font-bold text-ink-danger' : ''}>({delivery.certificate.daysLeft} días)</span></>
              : <strong className="text-ink-danger">{delivery.certificate.error ?? 'no configurado'}</strong>}
          </p>
          {delivery.target !== 'beta' && <p>Usuario SOL secundario: {delivery.solConfigured ? 'configurado' : <strong className="text-ink-danger">falta configurarlo</strong>}</p>}
          <p className="text-xs">{Object.entries(delivery.states).map(([s, n]) => `${STATE_LABEL[s] ?? s}: ${n}`).join(' · ') || 'Sin comprobantes.'}</p>
        </div>
      )}

      <div>
        <h3 className="font-bold mb-2">Cobros sin comprobante ({pending.length})</h3>
        {pending.length === 0 ? <p className="text-sm">No hay pendientes.</p> : (
          <ul className="space-y-1 text-sm max-h-64 overflow-auto">
            {pending.map(p => (
              <li key={p.billId ?? p.orderId} className="border-t border-edge-outline-2 py-1">
                {new Date(p.paidAt).toLocaleString('es-PE', { timeZone: 'America/Lima' })} · {p.billId ? 'Cuenta' : 'Venta'} · {p.message}
                {!['WAITING', 'QUEUED', 'FISCAL_RECIPIENT_REQUIRED'].includes(p.code) && <span className="font-bold"> (requiere revisión)</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs mt-1">Para completar el DNI o RUC, abra el ticket desde el Libro de Caja → «Comprobante».</p>
      </div>

      <div>
        <h3 className="font-bold mb-2">Últimos comprobantes</h3>
        {docs.length === 0 ? <p className="text-sm">Aún no hay comprobantes.</p> : (
          <ul className="space-y-1 text-sm max-h-80 overflow-auto">
            {docs.map(d => {
              const credit = creditOf.get(d.id);
              const canAnnul = d.documentType !== '07' && !credit && CREDITABLE.includes(d.state);
              return (
                <li key={d.id} className="border-t border-edge-outline-2 py-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span><strong>{d.number}</strong> · {d.issueDate} · S/ {(d.totalCents / 100).toFixed(2)} · {STATE_LABEL[d.state] ?? d.state}{d.responseMessage ? ` · ${d.responseMessage}` : ''}</span>
                    {d.documentType === '07' && d.referenceId && <span className="font-semibold">Nota de crédito de {byId.get(d.referenceId)?.number ?? 'otro comprobante'}</span>}
                    {credit && <span className="font-semibold">Anulado con {credit.number}</span>}
                    {(d.state === 'review_required' || (d.state === 'outcome_unknown' && delivery?.target === 'beta') || ['prepared', 'signed'].includes(d.state)) && (
                      <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => void run(async () => {
                        const r = await apiClient.post<Doc>(`/fiscal-production/documents/${d.id}/${['prepared', 'signed'].includes(d.state) ? 'deliver' : 'retry'}${query}`, {});
                        await load(); setMessage(`${r.number}: ${STATE_LABEL[r.state] ?? r.state}.`);
                      })}>{['prepared', 'signed'].includes(d.state) ? 'Enviar ahora' : 'Reintentar envío'}</button>
                    )}
                    {canAnnul && annul?.id !== d.id && (
                      <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => { setMessage(''); setAnnul({ id: d.id, code: '01', reason: '', key: uuid() }); }}>Anular con nota de crédito</button>
                    )}
                  </div>
                  {annul?.id === d.id && (
                    <form className="grid gap-2 md:grid-cols-[1fr_2fr_auto_auto] items-end" onSubmit={e => {
                      e.preventDefault();
                      if (!window.confirm(`Se emitirá una nota de crédito por el total de ${d.number} y no se emitirá otro comprobante. La venta y la caja no cambian. ¿Continuar?`)) return;
                      void run(async () => {
                        const result = await apiClient.post<{ creditNote: Doc }>(`/fiscal-production/documents/${d.id}/credit-note${query}`, { reasonCode: annul.code, reason: annul.reason.trim(), requestKey: annul.key });
                        setAnnul(null); await load(); setMessage(`Nota de crédito ${result.creditNote.number} preparada para ${d.number}.`);
                      });
                    }}>
                      <label className="block text-sm">Motivo
                        <select className={input} disabled={busy} value={annul.code} onChange={e => setAnnul({ ...annul, code: e.target.value as '01' | '02' | '06', key: uuid() })}>
                          {CREDIT_REASONS.filter(([c]) => c !== '02' || d.documentType === '01').map(([c, label]) => <option key={c} value={c}>{label}</option>)}
                        </select>
                      </label>
                      <label className="block text-sm">Detalle
                        <input className={input} disabled={busy} required minLength={5} maxLength={250} value={annul.reason} onChange={e => setAnnul({ ...annul, reason: e.target.value, key: uuid() })} />
                      </label>
                      <button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-surface-brand-solid text-ink-on-brand px-3">Emitir nota</button>
                      <button type="button" disabled={busy} className="min-h-11 rounded-lg border px-3" onClick={() => setAnnul(null)}>Cancelar</button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
