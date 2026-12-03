import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { usePOS } from '../context/POSContext';
import { ApiError, apiClient } from '../lib/api';
import { currency, DRAWER_NAME, envelopeShare, movementStyle, transferPreview, TRANSFER_WARNING_TEXT } from '../lib/envelopeView';
import { BAR_FILLS, btnDanger, btnPrimary, btnQuiet, btnSecondary, cardClass, inputClass, labelClass, segmentClass, segmentGroupClass, TONES, type Tone } from '../lib/uiTone';
import { Dialog, EmptyState, Icon, Meter, Notice, Pill, StatCard } from './ui';

type Envelope = { id: string; name: string; balance: number; active: boolean };
type Summary = { drawer: number; openedUtc: string | null; envelopes: Envelope[] };
type Movement = {
  id: string;
  createdAt: string;
  authorName: string;
  kind: string;
  sourceName: string;
  targetName: string;
  sourceBalance: number | null;
  targetBalance: number;
  reason: string;
  amount: number;
};
type Request = { path: 'open' | 'transfer'; body: Record<string, string | null> };
type Message = { text: string; tone: Tone };
const KINDS = ['Apertura', 'Caja a sobre', 'Sobre a caja', 'Entre sobres'];
const smallButton = 'min-h-10 !px-3';

export function EnvelopeScreen() {
  const { activeCompanyId, activeCompany, currentUser, offlineState } = usePOS();
  if (activeCompanyId === 'todas')
    return (
      <main className="flex-1 overflow-y-auto bg-panel-20 p-4 md:p-6">
        <EmptyState icon="savings" title="Seleccione una empresa para gestionar sus sobres.">
          Los sobres de ahorro se administran por empresa.
        </EmptyState>
      </main>
    );
  if (currentUser?.role !== 'Administrador') return null;
  return (
    <CompanyEnvelopes
      key={currentUser.id + activeCompanyId}
      company={activeCompanyId}
      companyName={activeCompany?.tradeName ?? ''}
      connected={offlineState.isOnline && !offlineState.isSimulatedOffline}
      user={currentUser.id}
    />
  );
}
function CompanyEnvelopes({
  company,
  companyName,
  user,
  connected,
}: {
  key?: string;
  company: string;
  companyName: string;
  user: string;
  connected: boolean;
}) {
  const scope = '?companyId=' + encodeURIComponent(company);
  const key = 'envelope-pending:' + user + ':' + company;
  const [data, setData] = useState<Summary | null>(null),
    [history, setHistory] = useState<Movement[]>([]);
  const [id, setId] = useState(''),
    [date, setDate] = useState(''),
    [kind, setKind] = useState(''),
    [page, setPage] = useState(0);
  const [mode, setMode] = useState<'transfer' | 'open'>('transfer'),
    [source, setSource] = useState(''),
    [target, setTarget] = useState(''),
    [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState<Message | null>(null),
    [revision, refresh] = useState(0);
  const [pending, setPending] = useState<Request | null>(() =>
    JSON.parse(localStorage.getItem(key) ?? 'null'),
  );
  const [editing, setEditing] = useState(''),
    [renaming, rename] = useState('');
  const [deleting, setDeleting] = useState<Envelope | null>(null);
  const [focusAmount, setFocusAmount] = useState(0);
  const amountRef = useRef<HTMLInputElement>(null);
  const [browserOnline, setOnline] = useState(navigator.onLine);
  const online = connected && browserOnline;
  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
      refresh((n) => n + 1);
    };
    window.addEventListener('focus', update);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) refresh((n) => n + 1);
    }, 30000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', update);
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  useEffect(() => {
    let live = true;
    const params = new URLSearchParams({
      skip: String(page * 50),
      ...(id && { id }),
      ...(kind && { kind }),
      ...(date && { date }),
    });
    Promise.all([
      apiClient.get<Summary>('/envelopes/summary' + scope),
      apiClient.get<Movement[]>('/envelopes/history' + scope + '&' + params),
    ])
      .then(([s, h]) => {
        if (live) {
          setData(s);
          setHistory(h);
        }
      })
      .catch((e) => {
        if (live) setMessage({ text: e.message, tone: 'danger' });
      });
    return () => {
      live = false;
    };
  }, [scope, revision, id, kind, date, page]);
  useEffect(() => {
    if (focusAmount) amountRef.current?.focus();
  }, [focusAmount]);
  const active = data?.envelopes.filter((e) => e.active) ?? [];
  const total = data ? data.envelopes.reduce((s, e) => s + e.balance, 0) : 0;
  async function submit(req: Request) {
    if (busy || !online) return;
    setBusy(true);
    setMessage(null);
    try {
      localStorage.setItem(key, JSON.stringify(req));
      setPending(req);
      const receipt = await apiClient.post<Movement>('/envelopes/' + req.path + scope, req.body);
      if (receipt?.id !== req.body.id)
        throw new Error('El servidor no confirmó la referencia. Verifique el movimiento.');
      localStorage.removeItem(key);
      setPending(null);
      setMessage({ text: 'Movimiento registrado.', tone: 'success' });
      setAmount('');
      setPage(0);
    } catch (e) {
      if (
        e instanceof ApiError &&
        [400, 403, 404, 409, 422].includes(e.status) &&
        e.code !== 'SESSION_CHANGED'
      ) {
        localStorage.removeItem(key);
        setPending(null);
      }
      setMessage({ text: e instanceof Error ? e.message : 'No se pudo confirmar el movimiento.', tone: 'danger' });
    } finally {
      refresh((n) => n + 1);
      setBusy(false);
    }
  }
  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const body = {
      id: crypto.randomUUID(),
      amount: String(values.get('amount')),
      reason: String(values.get('reason')),
    };
    void submit({
      path: mode,
      body:
        mode === 'open'
          ? { ...body, name: String(values.get('name')) }
          : {
              ...body,
              source: source || null,
              target: target || null,
              expectedOpening: data?.openedUtc ?? null,
            },
    });
  }
  async function edit(envelope: Envelope, body: object) {
    setBusy(true);
    try {
      await apiClient.patch('/envelopes/' + envelope.id + scope, body);
      setEditing('');
      setDeleting(null);
      setMessage({ text: 'Sobre actualizado.', tone: 'success' });
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : 'No se pudo guardar.', tone: 'danger' });
    } finally {
      refresh((n) => n + 1);
      setBusy(false);
    }
  }
  /** Acciones rápidas: dejan lista la transferencia y llevan el foco al importe. */
  function quickTransfer(from: string, to: string) {
    setMode('transfer');
    setSource(from);
    setTarget(to);
    setFocusAmount((n) => n + 1);
  }
  const options = active.map((e) => (
    <option key={e.id} value={e.id}>
      {e.name}
    </option>
  ));
  const preview = transferPreview(data, source, target, amount);
  const filtered = !!(id || date || kind);
  return (
    <main className="flex-1 overflow-y-auto bg-panel-20 text-sm text-ink-body">
      {/* Encabezado oficial (patrón Kardex / Libro de Caja) */}
      <header className="border-b border-edge-outline-2 bg-panel-21 px-4 py-4 md:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <Icon name="savings" className="text-[26px] text-ink-brand" />
          <h1 className="text-[22px] font-black tracking-tight text-ink-brand">Sobres de ahorro</h1>
          {companyName && <Pill tone="gold">{companyName}</Pill>}
        </div>
        <p className="mt-0.5 text-[13px] text-ink-muted-5">
          Separa efectivo de la caja en sobres con destino propio. Cada movimiento queda auditado.
        </p>
        <dl className="mt-4 grid gap-3 sm:grid-cols-3">
          <StatCard
            label="Caja confirmada"
            icon="point_of_sale"
            accent={data && !data.openedUtc ? 'warning' : 'info'}
            value={data ? (data.openedUtc ? currency(data.drawer) : 'Sin turno registrado') : '…'}
            caption={data && !data.openedUtc ? 'Abra el turno para mover efectivo de caja' : 'Efectivo del turno vigente'}
          />
          <StatCard
            label="Efectivo en sobres"
            icon="savings"
            accent="gold"
            value={data ? currency(total) : '…'}
            caption="Suma de saldos confirmados"
          />
          <StatCard
            label="Sobres activos"
            icon="inventory_2"
            accent="brand"
            value={data ? `${active.length} de ${data.envelopes.length}` : '…'}
            caption={data && data.envelopes.length > active.length ? `${data.envelopes.length - active.length} inactivo(s)` : 'Todos disponibles para transferir'}
          />
        </dl>
        <p className="mt-3 flex items-start gap-1.5 text-[12px] text-ink-muted-3">
          <Icon name="sync" className="mt-px text-[15px]" />
          <span>
            Los saldos incluyen las operaciones recibidas por el servidor. Las terminales con operaciones
            pendientes pueden cambiarlos al sincronizar.
          </span>
        </p>
      </header>

      <div className="space-y-4 p-4 md:p-6">
        {(message || !online) && (
          <div className="space-y-2">
            {message && (
              <Notice tone={message.tone} role="status">
                {message.text}
              </Notice>
            )}
            {!online && (
              <Notice tone="warning" role="status" icon="cloud_off">
                Sin conexión. Los sobres requieren conexión para registrar movimientos.
              </Notice>
            )}
          </div>
        )}

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          {/* Mis sobres */}
          <section className={cardClass + ' space-y-3 [overflow-wrap:anywhere]'}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[15px] font-bold text-ink-body">
                <Icon name="account_balance_wallet" className="text-[20px] text-ink-brand" />
                Mis sobres
              </h2>
              {data && data.envelopes.length > 0 && (
                <span className="text-[12px] text-ink-muted-3">{data.envelopes.length} en total</span>
              )}
            </div>
            {data?.envelopes.length === 0 && (
              <EmptyState icon="savings" title="Aún no hay sobres en esta empresa.">
                Usa «Crear sobre» para abrir el primero.
              </EmptyState>
            )}
            <div className="grid gap-3">
              {data?.envelopes.map((e) => {
                const share = envelopeShare(e.balance, total);
                return (
                  <div
                    key={e.id}
                    className={`grid grid-cols-1 gap-x-3 gap-y-3 rounded-xl border p-3 sm:grid-cols-[auto_minmax(0,1fr)] ${
                      e.active ? 'border-edge-outline-3 bg-panel-9' : 'border-dashed border-edge-outline-3 bg-panel-3'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`hidden h-10 w-10 items-center justify-center rounded-xl border sm:flex ${
                        e.active ? 'border-edge-gold-4 bg-surface-gold-3 text-ink-gold' : 'border-edge-outline-3 bg-panel-17 text-ink-muted-3'
                      }`}
                    >
                      <Icon name="savings" className="text-[22px]" fill={e.active} />
                    </span>
                    <div className="@container min-w-0">
                      <div className="flex flex-col gap-1 @sm:flex-row @sm:items-center @sm:justify-between @sm:gap-4">
                        <strong className={`min-w-0 text-[14px] ${e.active ? 'text-ink-body' : 'text-ink-muted-3'}`}>
                          {e.name}
                          {!e.active && (
                            <>
                              <span className="sr-only"> · </span>
                              <span className={`ml-2 inline-flex rounded-full border px-2 py-0.5 align-middle text-[11px] font-bold ${TONES.warning}`}>
                                Inactivo
                              </span>
                            </>
                          )}
                        </strong>
                        <dl className="shrink-0 @sm:text-right">
                          <dt className="text-[11px] font-semibold uppercase text-ink-muted-3">Saldo actual</dt>
                          <dd className="whitespace-nowrap text-xl font-black tabular-nums text-ink-gold">{currency(e.balance)}</dd>
                        </dl>
                      </div>
                      {e.active && total > 0 && (
                        <div className="mt-2 flex items-center gap-2">
                          <Meter pct={share} fill={BAR_FILLS.gold} className="h-1.5" />
                          <span className="shrink-0 text-[11px] tabular-nums text-ink-muted-3">{share}% del total</span>
                        </div>
                      )}
                    </div>
                    {editing === e.id ? (
                      <form
                        className="sm:col-span-2"
                        onSubmit={(v) => {
                          v.preventDefault();
                          void edit(e, { name: renaming });
                        }}
                      >
                        <label className={labelClass}>
                          Nombre
                          <input
                            className={inputClass}
                            required
                            maxLength={100}
                            value={renaming}
                            onChange={(v) => rename(v.target.value)}
                          />
                        </label>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button className={btnPrimary + ' ' + smallButton} disabled={busy || !online}>
                            <Icon name="check" />
                            Guardar
                          </button>
                          <button className={btnSecondary + ' ' + smallButton} type="button" onClick={() => setEditing('')}>
                            Cancelar
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                        {e.active && (
                          <>
                            <button
                              type="button"
                              className={btnPrimary + ' ' + smallButton}
                              disabled={busy || !online || !!pending}
                              onClick={() => quickTransfer('', e.id)}
                              title="Pasar efectivo de la caja general a este sobre"
                            >
                              <Icon name="south_east" />
                              Depositar
                            </button>
                            <button
                              type="button"
                              className={btnSecondary + ' ' + smallButton}
                              disabled={busy || !online || !!pending || e.balance <= 0}
                              onClick={() => quickTransfer(e.id, '')}
                              title="Devolver efectivo de este sobre a la caja general"
                            >
                              <Icon name="north_west" />
                              Retirar
                            </button>
                          </>
                        )}
                        <span className="flex flex-wrap gap-1 sm:ml-auto">
                          <button
                            type="button"
                            className={btnQuiet + ' ' + smallButton}
                            onClick={() => {
                              setEditing(e.id);
                              rename(e.name);
                            }}
                          >
                            <Icon name="edit" />
                            Renombrar
                          </button>
                          <button
                            type="button"
                            className={btnQuiet + ' ' + smallButton}
                            disabled={busy || !online}
                            onClick={() => void edit(e, { active: !e.active })}
                          >
                            <Icon name={e.active ? 'pause_circle' : 'play_circle'} />
                            {e.active ? 'Desactivar' : 'Reactivar'}
                          </button>
                          <button
                            type="button"
                            className={btnQuiet + ' ' + smallButton + ' !text-ink-danger-2'}
                            disabled={busy || !online || e.balance !== 0}
                            title={e.balance !== 0 ? 'Devuelva el saldo antes de eliminar el sobre' : undefined}
                            onClick={() => setDeleting(e)}
                          >
                            <Icon name="delete" />
                            Eliminar
                          </button>
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Operaciones */}
          <section className={cardClass + ' space-y-4 lg:sticky lg:top-0'}>
            <div role="group" aria-label="Operaciones de sobres" className={segmentGroupClass}>
              {(['transfer', 'open'] as const).map((m) => (
                <button className={segmentClass(mode === m)} key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
                  <Icon name={m === 'open' ? 'add_card' : 'swap_horiz'} className="text-[17px]" />
                  {m === 'open' ? 'Crear sobre' : 'Transferencia interna'}
                </button>
              ))}
            </div>
            {pending ? (
              <Notice
                tone="warning"
                role="none"
                icon="hourglass_top"
                action={
                  <button disabled={busy || !online} className={btnSecondary} onClick={() => void submit(pending)}>
                    <Icon name="fact_check" />
                    Verificar movimiento
                  </button>
                }
              >
                Movimiento pendiente de verificar. Reintente con la misma referencia.
              </Notice>
            ) : (
              <form key={mode} className="grid gap-4" onSubmit={prepare}>
                {mode === 'open' ? (
                  <>
                    <label className={labelClass}>
                      Nombre del sobre
                      <input className={inputClass} name="name" required maxLength={100} placeholder="Ej.: Ahorro de personal" />
                    </label>
                    <Notice tone="info" role="none">
                      Registre únicamente efectivo que ya está separado de caja. Para separar dinero de la
                      gaveta, abra el sobre en cero y haga una transferencia.
                    </Notice>
                  </>
                ) : (
                  <div className="grid items-stretch gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
                    {(['Origen', 'Destino'] as const).map((label, i) => {
                      const side = i ? preview.target : preview.source;
                      return (
                        <label
                          key={label}
                          className={`${labelClass} rounded-xl border border-edge-outline-3 bg-panel-3 p-3 ${i ? 'sm:order-3' : 'sm:order-1'}`}
                        >
                          <span className="flex items-center gap-1.5">
                            <Icon name={i ? 'login' : 'logout'} className="text-[16px] text-ink-brand" />
                            {label}
                          </span>
                          <select
                            className={inputClass}
                            aria-label={label}
                            value={i ? target : source}
                            onChange={(e) => (i ? setTarget(e.target.value) : setSource(e.target.value))}
                          >
                            <option value="">{DRAWER_NAME}</option>
                            {options}
                          </select>
                          <span className="block text-[12px] font-normal text-ink-muted-3">
                            Disponible:{' '}
                            <span className="font-bold tabular-nums text-ink-body">
                              {side.before === null ? (data && !data.openedUtc && !(i ? target : source) ? 'sin turno' : '—') : currency(side.before)}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                    <button
                      type="button"
                      className={btnSecondary + ' !min-h-10 self-center justify-self-center !rounded-full !px-2.5 sm:order-2'}
                      aria-label="Intercambiar origen y destino"
                      title="Intercambiar origen y destino"
                      onClick={() => {
                        setSource(target);
                        setTarget(source);
                      }}
                    >
                      <Icon name="swap_horiz" className="rotate-90 text-[20px] sm:rotate-0" />
                    </button>
                  </div>
                )}
                <label className={labelClass}>
                  {mode === 'open' ? 'Saldo inicial' : 'Importe'} (S/)
                  <span className="relative block">
                    <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[15px] font-bold text-ink-muted-3">
                      S/
                    </span>
                    <input
                      ref={mode === 'transfer' ? amountRef : undefined}
                      className={inputClass + ' !pl-10 !text-[18px] font-bold'}
                      name="amount"
                      required
                      type="number"
                      inputMode="decimal"
                      min={mode === 'open' ? 0 : 0.01}
                      max="9999999999.99"
                      step=".01"
                      placeholder="0.00"
                      {...(mode === 'open'
                        ? { defaultValue: '0' }
                        : { value: amount, onChange: (e: ChangeEvent<HTMLInputElement>) => setAmount(e.target.value) })}
                    />
                  </span>
                </label>
                <label className={labelClass}>
                  Motivo
                  <input className={inputClass} required name="reason" maxLength={300} placeholder="¿Para qué se separa este efectivo?" />
                </label>
                {mode === 'transfer' && (
                  <>
                    {preview.warnings.map((w) => (
                      <Notice key={w} tone={w === 'insufficient' ? 'danger' : 'warning'} role="status">
                        {TRANSFER_WARNING_TEXT[w]}
                      </Notice>
                    ))}
                    {preview.source.after !== null && preview.target.after !== null && preview.warnings.length === 0 && (
                      <div className="rounded-xl border border-edge-gold-5 bg-surface-gold-3 p-3">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-ink-muted-3">Después de la transferencia</p>
                        <dl className="mt-1.5 grid gap-1.5 text-[13px] sm:grid-cols-2">
                          {[preview.source, preview.target].map((side, i) => (
                            <div key={i} className="flex min-w-0 items-baseline justify-between gap-2 sm:block">
                              <dt className="truncate text-ink-muted-2">{side.name}</dt>
                              <dd className={`font-bold tabular-nums ${i ? 'text-ink-success' : 'text-ink-body'}`}>
                                {currency(side.after!)}
                                <span className="ml-1 text-[11px] font-semibold text-ink-muted-3">
                                  ({i ? '+' : '−'}
                                  {currency(preview.amount!)})
                                </span>
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    )}
                  </>
                )}
                <button
                  className={btnPrimary + ' mt-1 justify-self-start'}
                  disabled={
                    !data ||
                    busy ||
                    !online ||
                    (mode === 'transfer' && (source === target || ((!source || !target) && !data.openedUtc)))
                  }
                >
                  <Icon name={mode === 'open' ? 'add_card' : 'send_money'} />
                  {mode === 'open' ? 'Guardar apertura' : 'Registrar transferencia'}
                </button>
              </form>
            )}
          </section>
        </div>

        {/* Historial */}
        <section className={cardClass + ' space-y-3 [overflow-wrap:anywhere]'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-bold text-ink-body">
              <Icon name="history" className="text-[20px] text-ink-brand" />
              Historial de movimientos
            </h2>
            {filtered && (
              <button
                type="button"
                className={btnQuiet + ' ' + smallButton}
                onClick={() => {
                  setId('');
                  setDate('');
                  setKind('');
                  setPage(0);
                }}
              >
                <Icon name="filter_alt_off" />
                Limpiar filtros
              </button>
            )}
          </div>
          <div className="grid items-end gap-3 rounded-xl border border-edge-outline-2 bg-panel-3 p-3 sm:grid-cols-3">
            <label className={labelClass}>
              Sobre
              <select
                className={inputClass}
                value={id}
                onChange={(e) => {
                  setId(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">Todos</option>
                {data?.envelopes.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelClass}>
              Fecha en Lima
              <input
                className={inputClass}
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setPage(0);
                }}
              />
            </label>
            <label className={labelClass}>
              Tipo
              <select
                className={inputClass}
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">Todos</option>
                {KINDS.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          </div>
          <ol className="space-y-2">
            {history.map((m) => {
              const style = movementStyle(m.kind);
              const iconTone = style.tone === 'gold' ? 'bg-surface-gold-3 text-ink-gold border-edge-gold-4' : TONES[style.tone];
              return (
                <li key={m.id}>
                  <article className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 rounded-xl border border-edge-outline-2 bg-panel-9 p-3">
                    <span aria-hidden="true" className={`flex h-9 w-9 items-center justify-center rounded-xl border ${iconTone}`}>
                      <Icon name={style.icon} className="text-[19px]" />
                    </span>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <strong className="text-[14px] text-ink-body">{m.kind}</strong>
                        <span className="text-[15px] font-black tabular-nums text-ink-gold">{currency(m.amount)}</span>
                      </div>
                      <p className="font-semibold text-ink-body">
                        {m.sourceName} → {m.targetName}
                      </p>
                      {m.reason && <p className="text-[13px] text-ink-muted-2">«{m.reason}»</p>}
                      <p className="text-[12px] text-ink-muted-3">
                        Saldo de origen {m.sourceBalance === null ? '—' : currency(m.sourceBalance)} · Saldo de
                        destino {currency(m.targetBalance)}
                      </p>
                      <p className="flex flex-wrap items-center gap-1 text-[11px] text-ink-muted-3">
                        <Icon name="person" className="text-[14px]" />
                        {m.authorName} · {new Date(m.createdAt).toLocaleString('es-PE', { timeZone: 'America/Lima' })}
                      </p>
                    </div>
                  </article>
                </li>
              );
            })}
          </ol>
          {!history.length && (
            <EmptyState icon="receipt_long" title="Sin movimientos para esta selección.">
              {filtered ? 'Prueba con otros filtros.' : 'Los movimientos aparecerán aquí al crear o transferir.'}
            </EmptyState>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t border-edge-outline-2 pt-4">
            <button className={btnSecondary + ' ' + smallButton} disabled={!page} onClick={() => setPage(page - 1)}>
              <Icon name="chevron_left" />
              Anterior
            </button>
            <span className="px-1 text-[12px] font-semibold text-ink-muted-3">Página {page + 1}</span>
            <button className={btnSecondary + ' ' + smallButton} disabled={history.length < 50} onClick={() => setPage(page + 1)}>
              Siguiente
              <Icon name="chevron_right" />
            </button>
          </div>
        </section>
      </div>

      {deleting && (
        <Dialog
          labelId="envelope-delete-title"
          title="Eliminar sobre"
          icon="delete"
          tone="danger"
          alert
          closeDisabled={busy}
          onClose={() => setDeleting(null)}
          footer={
            <>
              <button type="button" className={btnSecondary} disabled={busy} onClick={() => setDeleting(null)}>
                Cancelar
              </button>
              <button type="button" className={btnDanger} disabled={busy || !online} onClick={() => void edit(deleting, { deleted: true })}>
                <Icon name="delete" />
                Eliminar sobre
              </button>
            </>
          }
        >
          ¿Eliminar «{deleting.name}»? El sobre deja de mostrarse y su historial se conserva.
        </Dialog>
      )}
    </main>
  );
}
