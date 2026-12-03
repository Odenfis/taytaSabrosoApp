/**
 * Reglas de presentación de Transformaciones (sin React, testeables).
 * Solo describen lo que ya calcula `portionBalance`; no validan ni sustituyen al servidor.
 */
import { BAR_FILLS, SERIES_FILLS, type Tone } from './uiTone';

export type BalanceLike = { totals: number[]; usefulQuantity: number; calculatedWaste: number; wasteQuantity: number; difference: number };
export type Segment = { key: string; label: string; value: number; pct: number; fill: string };
export type BalanceView = { segments: Segment[]; state: 'empty' | 'balanced' | 'missing' | 'excess'; difference: number; excess: number };

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * Segmentos de la barra apilada: un resultado por color, merma en ámbar y diferencia en rojo.
 * La escala es el mayor entre lo consumido y lo asignado, para que el exceso se vea.
 */
export function balanceSegments(consumed: number, balance: BalanceLike | null, names: string[]): BalanceView {
  if (!balance || !(consumed > 0)) return { segments: [], state: 'empty', difference: 0, excess: 0 };
  const waste = Math.max(0, balance.wasteQuantity);
  const missing = Math.max(0, balance.difference);
  const assigned = balance.usefulQuantity + waste;
  const scale = Math.max(consumed, assigned) || 1;
  const pct = (v: number) => Math.round((v / scale) * 1000) / 10;
  const segments: Segment[] = balance.totals.map((value, i) => ({
    key: 'out-' + i, label: names[i] ?? `Resultado ${i + 1}`, value, pct: pct(value), fill: SERIES_FILLS[i % SERIES_FILLS.length],
  }));
  if (waste > 0) segments.push({ key: 'waste', label: 'Merma', value: round4(waste), pct: pct(waste), fill: BAR_FILLS.warning });
  if (missing > 0) segments.push({ key: 'missing', label: 'Sin asignar', value: round4(missing), pct: pct(missing), fill: BAR_FILLS.danger });
  const state = balance.difference === 0 && balance.calculatedWaste >= 0 ? 'balanced' : balance.difference > 0 ? 'missing' : 'excess';
  const excess = round4(Math.max(0, -balance.difference, -balance.calculatedWaste));
  return { segments: segments.filter(s => s.value > 0), state, difference: balance.difference, excess };
}

/** Parte del stock disponible que consumiría la ejecución. */
export function stockUsage(quantity: string | number, stock: number): { pct: number; insufficient: boolean; remaining: number | null } {
  const q = Number(quantity);
  const valid = String(quantity).trim() !== '' && Number.isFinite(q) && q > 0;
  const insufficient = stock <= 0 || (valid && q > stock);
  if (!valid) return { pct: 0, insufficient, remaining: null };
  return { pct: stock > 0 ? Math.min(100, Math.round((q / stock) * 1000) / 10) : 100, insufficient, remaining: round4(stock - q) };
}

export type ReadinessItem = { key: string; label: string; ok: boolean };

/** Requisitos para calcular: explican por qué el botón está deshabilitado. */
export function readiness(input: { template: boolean; quantity: string; stockOk: boolean; balanceOk: boolean; outputsFilled: boolean }): ReadinessItem[] {
  const q = Number(input.quantity);
  const hasQuantity = input.quantity.trim() !== '' && Number.isFinite(q) && q > 0;
  return [
    { key: 'template', label: 'Ficha seleccionada', ok: input.template },
    { key: 'quantity', label: 'Cantidad consumida mayor que cero', ok: hasQuantity },
    { key: 'stock', label: 'Stock suficiente del insumo base', ok: input.template && hasQuantity && input.stockOk },
    { key: 'outputs', label: 'Porciones y equivalencias completas', ok: input.template && input.outputsFilled },
    { key: 'balance', label: 'Balance cuadrado (resultados + merma = consumo)', ok: hasQuantity && input.balanceOk },
  ];
}

/** Rendimiento estimado (útil / consumido) en porcentaje con un decimal. */
export function estimatedYield(consumed: string | number, useful: number | undefined): number | null {
  const c = Number(consumed);
  if (!(c > 0) || useful === undefined || !Number.isFinite(useful)) return null;
  return Math.round((useful / c) * 1000) / 10;
}

/** Tono del rendimiento: verde desde 80 %, ámbar desde 50 %, rojo debajo. */
export function yieldTone(pct: number): Tone {
  return pct >= 80 ? 'success' : pct >= 50 ? 'warning' : 'danger';
}
