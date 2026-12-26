import type { Insumo } from '../types';
import { round4, unitFactor } from '../../server/src/lib/unit-correction';

export type UnitCorrectionBody = { id: string; expectedVersion: number; unit: Insumo['unit']; reason: string; currentStock: number; minStock: number;
  costPerUnit: number; physicalCount: boolean; ingredients: { id: string; quantity: number }[] };
export type UnitCorrectionContext = {
  insumo: { version: number; unit: Insumo['unit']; currentStock: number; minStock: number; costPerUnit: number };
  sold: boolean; transformations: string[];
  recipes: { id: string; companyId: string; productName: string; salePrice: number; totalCost: number; foodCostPct: number;
    ingredients: { id: string; unit: string; quantity: number; subtotalCost: number }[] }[];
};
/** «label»: los números ya estaban en la unidad correcta. «convert»: hay que convertirlos. */
export type CorrectionMode = 'label' | 'convert';
export const convertQuantity = (value: number, mode: CorrectionMode, factor: number) => mode === 'label' ? value : round4(value * factor);
export const convertCost = (value: number, mode: CorrectionMode, factor: number) => mode === 'label' ? value : round4(value / factor);
export { unitFactor };
/** Cuatro decimales no alcanzan para el costo convertido (p. ej. S/ 0.04 por kg en gramos). */
export const costLosesPrecision = (value: number, factor: number) => value > 0 && Math.abs(round4(value / factor) * factor / value - 1) > 0.01;
