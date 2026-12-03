/** Reglas de presentación de «Sobres de ahorro» (sin React, testeables). No reemplazan las validaciones del servidor. */
import type { Tone } from './uiTone';

export type EnvelopeLite = { id: string; name: string; balance: number; active: boolean };
export type EnvelopeSummaryLite = { drawer: number; openedUtc: string | null; envelopes: EnvelopeLite[] };

export const DRAWER_NAME = 'Caja general';
export const currency = (amount: number) => 'S/ ' + amount.toFixed(2);
const cents = (value: number) => Math.round(value * 100);

export type MovementStyle = { icon: string; tone: Tone | 'gold'; direction: 'in' | 'out' | 'move' };

/** Icono y tono por tipo de movimiento del historial. */
export function movementStyle(kind: string): MovementStyle {
  switch (kind) {
    case 'Apertura': return { icon: 'add_card', tone: 'info', direction: 'in' };
    case 'Caja a sobre': return { icon: 'savings', tone: 'gold', direction: 'in' };
    case 'Sobre a caja': return { icon: 'point_of_sale', tone: 'success', direction: 'out' };
    case 'Entre sobres': return { icon: 'swap_horiz', tone: 'info', direction: 'move' };
    default: return { icon: 'sync_alt', tone: 'info', direction: 'move' };
  }
}

/** Porcentaje (0–100) que representa un sobre sobre el total de efectivo en sobres. */
export function envelopeShare(balance: number, total: number): number {
  if (!(total > 0) || !(balance > 0)) return 0;
  return Math.min(100, Math.round((balance / total) * 1000) / 10);
}

export type TransferWarning = 'same' | 'noShift' | 'insufficient';
export type TransferSide = { name: string; before: number | null; after: number | null };
export type TransferPreview = { source: TransferSide; target: TransferSide; amount: number | null; warnings: TransferWarning[] };

/**
 * Saldos antes/después de una transferencia ('' = Caja general).
 * `null` en saldos cuando no se puede calcular (sin turno o importe inválido).
 */
export function transferPreview(summary: EnvelopeSummaryLite | null, source: string, target: string, rawAmount: string): TransferPreview {
  const balanceOf = (id: string): number | null => {
    if (!summary) return null;
    if (!id) return summary.openedUtc ? summary.drawer : null;
    return summary.envelopes.find(e => e.id === id)?.balance ?? null;
  };
  const nameOf = (id: string) => (id ? summary?.envelopes.find(e => e.id === id)?.name ?? 'Sobre' : DRAWER_NAME);
  const parsed = rawAmount.trim() === '' ? NaN : Number(rawAmount);
  const amount = Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  const sourceBefore = balanceOf(source), targetBefore = balanceOf(target);
  const warnings: TransferWarning[] = [];
  if (source === target) warnings.push('same');
  if (summary && !summary.openedUtc && (!source || !target)) warnings.push('noShift');
  if (amount !== null && sourceBefore !== null && cents(amount) > cents(sourceBefore)) warnings.push('insufficient');
  const move = (before: number | null, sign: 1 | -1) =>
    before === null || amount === null || source === target ? null : (cents(before) + sign * cents(amount)) / 100;
  return {
    source: { name: nameOf(source), before: sourceBefore, after: move(sourceBefore, -1) },
    target: { name: nameOf(target), before: targetBefore, after: move(targetBefore, 1) },
    amount,
    warnings,
  };
}

export const TRANSFER_WARNING_TEXT: Record<TransferWarning, string> = {
  same: 'El origen y el destino deben ser distintos.',
  noShift: 'Para mover efectivo de la caja general primero registre la apertura del turno.',
  insufficient: 'El importe supera el saldo confirmado del origen. El servidor rechazará la transferencia.',
};
