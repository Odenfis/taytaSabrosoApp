import { useEffect, useState, type FormEvent } from 'react';
import { usePOS } from '../context/POSContext';
import { ApiError, apiClient } from '../lib/api';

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
const currency = (amount: number) => 'S/ ' + amount.toFixed(2);
const panel =
  'min-w-0 rounded-xl border border-edge-outline-2 bg-panel-2 p-4 space-y-3 [overflow-wrap:anywhere]';
const labelStyle = 'grid min-w-0 gap-1 text-[13px] font-semibold text-ink-muted-2';
const field =
  'block min-h-10 min-w-0 w-full rounded-lg border border-edge-outline-2 bg-panel-4 px-3 py-2 text-ink-strong';
const control =
  'min-h-10 rounded-lg px-3 py-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-edge-brand disabled:opacity-50 disabled:cursor-not-allowed';
const button = control + ' border border-edge-outline-2 bg-panel-2 enabled:hover:bg-panel-19';
const primary = control + ' bg-surface-brand-solid text-ink-on-brand';
export function EnvelopeScreen() {
  const { activeCompanyId, currentUser, offlineState } = usePOS();
  if (activeCompanyId === 'todas')
    return <p className="p-5">Seleccione una empresa para gestionar sus sobres.</p>;
  if (currentUser?.role !== 'Administrador') return null;
  return (
    <CompanyEnvelopes
      key={currentUser.id + activeCompanyId}
      company={activeCompanyId}
      connected={offlineState.isOnline && !offlineState.isSimulatedOffline}
      user={currentUser.id}
    />
  );
}
function CompanyEnvelopes({
  company,
  user,
  connected,
}: {
  key?: string;
  company: string;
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
    [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [revision, refresh] = useState(0);
  const [pending, setPending] = useState<Request | null>(() =>
    JSON.parse(localStorage.getItem(key) ?? 'null'),
  );
  const [editing, setEditing] = useState(''),
    [renaming, rename] = useState('');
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
        if (live) setMessage(e.message);
      });
    return () => {
      live = false;
    };
  }, [scope, revision, id, kind, date, page]);
  const active = data?.envelopes.filter((e) => e.active) ?? [];
  async function submit(req: Request) {
    if (busy || !online) return;
    setBusy(true);
    setMessage('');
    try {
      localStorage.setItem(key, JSON.stringify(req));
      setPending(req);
      const receipt = await apiClient.post<Movement>('/envelopes/' + req.path + scope, req.body);
      if (receipt?.id !== req.body.id)
        throw new Error('El servidor no confirmó la referencia. Verifique el movimiento.');
      localStorage.removeItem(key);
      setPending(null);
      setMessage('Movimiento registrado.');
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
      setMessage(e instanceof Error ? e.message : 'No se pudo confirmar el movimiento.');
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
      setMessage('Sobre actualizado.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'No se pudo guardar.');
    } finally {
      refresh((n) => n + 1);
      setBusy(false);
    }
  }
  const options = active.map((e) => (
    <option key={e.id} value={e.id}>
      {e.name}
    </option>
  ));
  return (
    <main className="flex-1 overflow-y-auto bg-panel-4 p-4 text-sm text-ink-strong space-y-4">
      <h1 className="text-xl font-bold">Sobres de ahorro</h1>
      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        <div>
          <dt className="text-[13px] text-ink-muted-2">Caja confirmada</dt>
          <dd className="text-lg font-bold tabular-nums">
            {data ? (data.openedUtc ? currency(data.drawer) : 'Sin turno registrado') : '…'}
          </dd>
        </div>
        <div>
          <dt className="text-[13px] text-ink-muted-2">Efectivo en sobres</dt>
          <dd className="text-lg font-bold tabular-nums">
            {data ? currency(data.envelopes.reduce((s, e) => s + e.balance, 0)) : '…'}
          </dd>
        </div>
      </dl>
      <p className="text-[13px] text-ink-muted-2">
        Los saldos incluyen las operaciones recibidas por el servidor. Las terminales con operaciones
        pendientes pueden cambiarlos al sincronizar.
      </p>
      <p role="status">
        {message}
        {!online && ' Sin conexión.'}
      </p>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className={panel}>
          <h2 className="font-bold">Mis sobres</h2>
          {data?.envelopes.length === 0 && <p>Aún no hay sobres en esta empresa.</p>}
          {data?.envelopes.map((e) => (
            <div key={e.id} className="border-t border-edge-outline-2 py-2 space-y-2">
              <div className="@container">
                <div className="flex flex-col gap-1 @sm:flex-row @sm:items-center @sm:justify-between @sm:gap-4">
                  <strong className="min-w-0">
                    {e.name}
                    {!e.active && ' · Inactivo'}
                  </strong>
                  <dl className="shrink-0 @sm:text-right">
                    <dt className="text-xs text-ink-muted-2">Saldo actual</dt>
                    <dd className="whitespace-nowrap text-xl font-bold tabular-nums text-ink-gold">{currency(e.balance)}</dd>
                  </dl>
                </div>
              </div>
              {editing === e.id ? (
                <form
                  onSubmit={(v) => {
                    v.preventDefault();
                    void edit(e, { name: renaming });
                  }}
                >
                  <label className={labelStyle}>
                    Nombre
                    <input
                      className={field}
                      required
                      maxLength={100}
                      value={renaming}
                      onChange={(v) => rename(v.target.value)}
                    />
                  </label>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button className={primary} disabled={busy || !online}>
                      Guardar
                    </button>
                    <button className={button} type="button" onClick={() => setEditing('')}>
                      Cancelar
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap gap-3">
                  <button
                    className={button}
                    onClick={() => {
                      setEditing(e.id);
                      rename(e.name);
                    }}
                  >
                    Renombrar
                  </button>
                  <button
                    className={button}
                    disabled={busy || !online}
                    onClick={() => void edit(e, { active: !e.active })}
                  >
                    {e.active ? 'Desactivar' : 'Reactivar'}
                  </button>
                  <button
                    className={button + ' text-ink-danger-2'}
                    disabled={busy || !online || e.balance !== 0}
                    onClick={() => {
                      if (window.confirm('¿Eliminar este sobre y conservar su historial?'))
                        void edit(e, { deleted: true });
                    }}
                  >
                    Eliminar
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
        <section className={panel}>
          <div
            role="group"
            aria-label="Operaciones de sobres"
            className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-edge-outline-2 bg-panel-14 p-1"
          >
            {(['transfer', 'open'] as const).map((m) => (
              <button
                className={mode === m ? primary : control + ' text-ink-muted-2 hover:bg-panel-19'}
                key={m}
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
              >
                {m === 'open' ? 'Crear sobre' : 'Transferencia interna'}
              </button>
            ))}
          </div>
          {pending ? (
            <div className="grid justify-items-start gap-3">
              <p>Movimiento pendiente de verificar. Reintente con la misma referencia.</p>
              <button disabled={busy || !online} className={button} onClick={() => void submit(pending)}>
                Verificar movimiento
              </button>
            </div>
          ) : (
            <form key={mode} className="grid gap-3" onSubmit={prepare}>
              {mode === 'open' ? (
                <>
                  <label className={labelStyle}>
                    Nombre del sobre
                    <input className={field} name="name" required maxLength={100} />
                  </label>
                  <p>
                    Registre únicamente efectivo que ya está separado de caja. Para separar dinero de la
                    gaveta, abra el sobre en cero y haga una transferencia.
                  </p>
                </>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {(['Origen', 'Destino'] as const).map((label, i) => (
                    <label key={label} className={labelStyle}>
                      {label}
                      <select
                        className={field}
                        aria-label={label}
                        value={i ? target : source}
                        onChange={(e) => (i ? setTarget(e.target.value) : setSource(e.target.value))}
                      >
                        <option value="">Caja general</option>
                        {options}
                      </select>
                    </label>
                  ))}
                </div>
              )}
              <label className={labelStyle}>
                {mode === 'open' ? 'Saldo inicial' : 'Importe'} (S/)
                <input
                  className={field}
                  name="amount"
                  required
                  type="number"
                  min={mode === 'open' ? 0 : 0.01}
                  max="9999999999.99"
                  step=".01"
                  defaultValue={mode === 'open' ? '0' : ''}
                />
              </label>
              <label className={labelStyle}>
                Motivo
                <input className={field} required name="reason" maxLength={300} />
              </label>
              <button
                className={primary + ' mt-1 justify-self-start'}
                disabled={
                  !data ||
                  busy ||
                  !online ||
                  (mode === 'transfer' && (source === target || ((!source || !target) && !data.openedUtc)))
                }
              >
                {mode === 'open' ? 'Guardar apertura' : 'Registrar transferencia'}
              </button>
            </form>
          )}
        </section>
      </div>
      <section className={panel}>
        <h2 className="font-bold">Historial de movimientos</h2>
        <div className="grid items-end gap-3 sm:max-w-3xl sm:grid-cols-3">
          <label className={labelStyle}>
            Sobre
            <select
              className={field}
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
          <label className={labelStyle}>
            Fecha en Lima
            <input
              className={field}
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setPage(0);
              }}
            />
          </label>
          <label className={labelStyle}>
            Tipo
            <select
              className={field}
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                setPage(0);
              }}
            >
              <option value="">Todos</option>
              {['Apertura', 'Caja a sobre', 'Sobre a caja', 'Entre sobres'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
        </div>
        {history.map((m) => (
          <article key={m.id} className="border-t border-edge-outline-2 py-2">
            <strong>
              {m.kind} · {currency(m.amount)}
            </strong>
            <p>
              {m.sourceName} → {m.targetName} · {m.reason}
            </p>
            <p>
              Saldo de origen {m.sourceBalance === null ? '—' : currency(m.sourceBalance)} · Saldo de
              destino {currency(m.targetBalance)}
            </p>
            <small>
              {m.authorName} · {new Date(m.createdAt).toLocaleString('es-PE', { timeZone: 'America/Lima' })}
            </small>
          </article>
        ))}
        {!history.length && <p>Sin movimientos para esta selección.</p>}
        <div className="flex flex-wrap gap-2 border-t border-edge-outline-2 pt-4">
          <button className={button} disabled={!page} onClick={() => setPage(page - 1)}>
            Anterior
          </button>
          <button className={button} disabled={history.length < 50} onClick={() => setPage(page + 1)}>
            Siguiente
          </button>
        </div>
      </section>
    </main>
  );
}
