/** Piezas presentacionales de Transformaciones (sin estado de negocio). */
import React from 'react';
import { Icon, Meter, Pill } from '../ui';
import { BAR_FILLS, TONES } from '../../lib/uiTone';
import { yieldTone, type BalanceView, type ReadinessItem } from '../../lib/transformationView';

export type PreviewData = {
  previewHash: string; templateName: string;
  source: { name: string; unit: string; quantity: number; unitCost: number; stockBefore: number; stockAfter: number };
  definitionVersion?: number; usefulQuantity?: number; calculatedWaste?: number; wasteEdited?: boolean;
  declaredWaste?: { quantity: number; unit: string } | null; totalCost: number; wasteQuantity: number; yieldPct: number;
  outputs: { insumoId: string; name: string; quantity: number; unit: string; unitCost: number; totalCost: number; averageUnitCost: number; stockAfter: number; yieldPct: number;
    equivalentQuantity?: number; equivalentUnit?: string; equivalentTotal?: number; proposedQuantity?: number; referenceEquivalentQuantity?: number; referenceEquivalentUnit?: string }[];
  actorUserId?: string; deviceId?: string; createdAt?: string;
};

export const money = (n: number) => `S/ ${n.toFixed(2)}`;
const TONE_FILL = { success: BAR_FILLS.success, warning: BAR_FILLS.warning, danger: BAR_FILLS.danger, info: BAR_FILLS.info } as const;

/** Encabezado de paso numerado. El número queda fuera del encabezado para conservar su nombre accesible. */
export function Step({ n, title, icon, aside, children }: { n: number; title: string; icon: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-brand-solid text-[13px] font-black text-ink-on-solid shadow-sm">{n}</span>
        <Icon name={icon} className="text-[18px] text-ink-brand" />
        <h3 className="min-w-0 flex-1 text-[14px] font-bold text-ink-body">{title}</h3>
        {aside}
      </div>
      <div className="min-w-0 space-y-3 sm:pl-9">{children}</div>
    </section>
  );
}

/** Barra apilada del balance: resultados, merma y diferencia, con leyenda. */
export function BalanceBar({ view, unit, label = 'Balance del consumo' }: { view: BalanceView; unit: string; label?: string }) {
  if (view.state === 'empty') return null;
  const status = view.state === 'balanced'
    ? <Pill tone="success" icon="check_circle">Balance cuadrado</Pill>
    : view.state === 'missing'
      ? <Pill tone="danger" icon="error">Faltan {view.difference} {unit}</Pill>
      : <Pill tone="danger" icon="error">Exceso de {view.excess} {unit}</Pill>;
  return (
    <div className="space-y-2 rounded-xl border border-edge-outline-2 bg-panel-3 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-semibold text-ink-muted-2">{label}</span>
        {status}
      </div>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-panel-17" role="img"
        aria-label={view.segments.map(s => `${s.label} ${s.value} ${unit}`).join(', ')}>
        {view.segments.map(s => <div key={s.key} className={`h-full ${s.fill} border-r border-panel-3 last:border-r-0`} style={{ width: `${Math.min(100, s.pct)}%` }} />)}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-muted-2">
        {view.segments.map(s => (
          <li key={s.key} className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${s.fill}`} />
            <span className="min-w-0 break-words">{s.label}</span>
            <span className="font-semibold tabular-nums text-ink-body">{s.value} {unit}</span>
            <span className="tabular-nums text-ink-muted-3">({s.pct}%)</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Lista de requisitos para calcular. */
export function ReadinessList({ items }: { items: ReadinessItem[] }) {
  return (
    <ul className="space-y-1.5" aria-label="Requisitos para calcular">
      {items.map(i => (
        <li key={i.key} className={`flex items-center gap-2 text-[13px] ${i.ok ? 'text-ink-body' : 'text-ink-muted-3'}`}>
          <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${i.ok ? TONES.success : 'border-edge-outline-3 bg-panel-3'}`}>
            {i.ok && <Icon name="check" className="text-[14px]" />}
          </span>
          <span>{i.label}</span>
          <span className="sr-only">{i.ok ? ': cumplido' : ': pendiente'}</span>
        </li>
      ))}
    </ul>
  );
}

/** Indicador de rendimiento con barra y tono. */
export function YieldMeter({ pct, compact = false }: { pct: number; compact?: boolean }) {
  const tone = yieldTone(pct);
  return (
    <div className="space-y-1.5">
      <strong className={`block tabular-nums ${compact ? 'text-[15px]' : 'text-[22px] font-black tracking-tight'} ${tone === 'success' ? 'text-ink-success' : tone === 'warning' ? 'text-ink-warning-3' : 'text-ink-danger-3'}`}>{pct}%</strong>
      <Meter pct={pct} fill={TONE_FILL[tone]} className="h-1.5" />
    </div>
  );
}

/** Resumen de una vista previa o ejecución confirmada. */
export function Summary({ value: p }: { value: PreviewData }) {
  return (
    <div className="space-y-3">
      <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink-muted-3">
        <Icon name="input" className="text-[16px] text-ink-brand" />
        <span className="font-semibold text-ink-body">{p.source.name}</span>· {p.source.quantity} {p.source.unit} consumidos
      </p>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="min-w-0 rounded-xl border border-edge-gold-5 bg-surface-gold-3 p-3">
          <dt className="text-[11px] font-semibold uppercase text-ink-muted-3">Costo consumido</dt>
          <dd className="mt-1 text-[22px] font-black tracking-tight tabular-nums text-ink-gold break-words">{money(p.totalCost)}</dd>
        </div>
        <div className="min-w-0 rounded-xl border border-edge-outline-3 bg-panel-9 p-3">
          <dt className="text-[11px] font-semibold uppercase text-ink-muted-3">Rendimiento</dt>
          <dd className="mt-1"><YieldMeter pct={p.yieldPct} /></dd>
        </div>
        <div className="min-w-0 rounded-xl border border-edge-warning-3 bg-surface-warning-strong-4 p-3">
          <dt className="text-[11px] font-semibold uppercase text-ink-warning">Merma</dt>
          <dd className="mt-1 text-[22px] font-black tracking-tight tabular-nums text-ink-warning break-words">{p.wasteQuantity} {p.source.unit}</dd>
        </div>
      </dl>
      {p.definitionVersion === 3 && (
        <div className="space-y-2 rounded-xl border border-edge-outline-2 bg-panel-3 p-3 text-[13px]">
          <p className="flex flex-wrap items-center gap-2">
            <span>Cantidad útil: <strong className="tabular-nums">{p.usefulQuantity} {p.source.unit}</strong></span>
            <Pill tone={p.wasteEdited ? 'warning' : 'neutral'}>Merma {p.wasteEdited ? 'editada' : 'automática'}: {p.wasteQuantity} {p.source.unit}</Pill>
          </p>
          {p.declaredWaste && <p className="text-ink-muted-2">Declarada: {p.declaredWaste.quantity} {p.declaredWaste.unit} · Calculada: {p.calculatedWaste} {p.source.unit}</p>}
          {p.outputs.map(o => (
            <div key={o.insumoId} className="border-t border-edge-outline-2 pt-2">
              <strong className="break-words">{o.name}</strong>
              <p className="tabular-nums">{o.quantity} porciones × {o.equivalentQuantity} {o.equivalentUnit} = {o.equivalentTotal} {p.source.unit}</p>
              <p className="text-[12px] text-ink-muted-3">Propuesta: {o.proposedQuantity} porciones · Referencia: {o.referenceEquivalentQuantity} {o.referenceEquivalentUnit}/porción</p>
            </div>
          ))}
        </div>
      )}
      <div className="hidden overflow-x-auto rounded-xl border border-edge-outline-2 2xl:block">
        <table className="w-full text-left text-[13px]">
          <caption className="sr-only">Costos y existencias de los resultados</caption>
          <thead className="bg-panel-3 text-[11px] uppercase text-ink-muted-3">
            <tr>{['Resultado', 'Obtenido', 'Asignado', 'Costo obtenido / unidad', 'Promedio final / unidad', 'Stock final'].map(h => <th key={h} scope="col" className="p-3 font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody>
            {p.outputs.map(o => (
              <tr key={o.insumoId} className="border-t border-edge-outline-2">
                <th scope="row" className="p-3 font-semibold">{o.name}<small className="block font-normal text-ink-muted-3">Rendimiento {o.yieldPct}%</small></th>
                {[`${o.quantity} ${o.unit}`, money(o.totalCost), `S/ ${o.unitCost.toFixed(4)}`, `S/ ${o.averageUnitCost.toFixed(4)}`, `${o.stockAfter} ${o.unit}`].map((v, i) =>
                  <td key={i} className={`whitespace-nowrap p-3 tabular-nums ${i === 1 ? 'font-bold text-ink-gold' : ''}`}>{v}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 2xl:hidden">
        {p.outputs.map(o => (
          <div key={o.insumoId} className="min-w-0 rounded-xl border border-edge-outline-2 bg-panel-9 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <strong className="min-w-0 break-words">{o.name}</strong>
              <Pill tone={yieldTone(o.yieldPct)}>{o.yieldPct}%</Pill>
            </div>
            <p className="mt-1 text-[12px] text-ink-muted-3">Obtenido: {o.quantity} {o.unit} · Rendimiento {o.yieldPct}%</p>
            <dl className="mt-3 space-y-2 text-[13px]">
              {[['Costo asignado', money(o.totalCost)], ['Costo obtenido', `S/ ${o.unitCost.toFixed(4)}/${o.unit}`], ['Promedio final', `S/ ${o.averageUnitCost.toFixed(4)}/${o.unit}`], ['Stock final', `${o.stockAfter} ${o.unit}`]].map(([label, value], i) => (
                <div key={label} className="flex flex-wrap justify-between gap-x-3 gap-y-1">
                  <dt className="text-ink-muted-3">{label}</dt>
                  <dd className={`font-semibold tabular-nums ${i === 0 ? 'text-ink-gold' : ''}`}>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </div>
  );
}
