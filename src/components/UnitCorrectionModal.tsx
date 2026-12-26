import React, { useEffect, useMemo, useState } from 'react';
import { usePOS } from '../context/POSContext';
import { apiClient, ApiError } from '../lib/api';
import { unitCostText } from '../lib/format';
import { inventoryButton, inventoryPrimary } from '../lib/inventoryUi';
import { uuid } from '../lib/productCatalog';
import { type CorrectionMode, type UnitCorrectionBody, type UnitCorrectionContext, convertCost, convertQuantity, costLosesPrecision, unitFactor } from '../lib/unitCorrection';
import { useDialogFocus } from '../lib/useDialogFocus';
import { INSUMO_UNITS, correctRecipe } from '../../server/src/lib/unit-correction';
import type { Insumo } from '../types';
import { NumericInput } from './NumericInput';

const field = 'inventory-field min-h-11 w-full bg-panel-12 border border-edge-outline-2 rounded-xl px-3 py-2 text-sm text-ink-strong disabled:opacity-50';
const heading = 'text-xs font-bold uppercase tracking-wide text-ink-muted-3 border-t border-edge-outline-2 pt-4';
const text = (n: number) => Number.isFinite(n) ? String(n) : '';
const valid = (n: number) => Number.isFinite(n) && n >= 0 && n <= 99999999.9999 && Math.abs(n * 10000 - Math.round(n * 10000)) < 1e-5;

function ModeChoice({ name, legend, value, onChange, example }: { name: string; legend: string; value?: CorrectionMode; onChange: (mode: CorrectionMode) => void; example: (mode: CorrectionMode) => string }) {
  return <fieldset><legend className="text-sm font-semibold text-ink-strong mb-2">{legend}</legend>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {([['label', 'Los números están bien'], ['convert', 'Hay que convertirlos']] as const).map(([mode, title]) =>
        <label key={mode} className={`flex gap-2 rounded-xl border p-3 cursor-pointer text-sm ${value === mode ? 'border-edge-brand bg-panel-19' : 'border-edge-outline-2'}`}>
          <input type="radio" name={name} checked={value === mode} onChange={() => onChange(mode)} className="mt-1 h-4 w-4 shrink-0 appearance-none rounded-full border border-edge-outline checked:border-[5px] checked:border-edge-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-edge-brand"/>
          <span><span className="font-semibold text-ink-strong">{title}</span><span className="block text-xs text-ink-muted-2">{example(mode)}</span></span>
        </label>)}
    </div></fieldset>;
}

export function UnitCorrectionModal({ insumo, onClose, onSaved }: { insumo: Insumo; onClose: () => void; onSaved: (message: string) => void }) {
  const { correctInsumoUnit, companies } = usePOS();
  const dialogRef = useDialogFocus();
  const [operationId] = useState(uuid);
  const [context, setContext] = useState<UnitCorrectionContext | null>(null);
  const [error, setError] = useState(''); const [stale, setStale] = useState(false); const [saving, setSaving] = useState(false);
  const [unit, setUnit] = useState<Insumo['unit'] | ''>(''); const [reason, setReason] = useState('');
  const [manualFactor, setManualFactor] = useState('');
  const [recipeMode, setRecipeMode] = useState<CorrectionMode>(); const [stockMode, setStockMode] = useState<CorrectionMode>(); const [costMode, setCostMode] = useState<CorrectionMode>();
  // Valores escritos a mano; si faltan, se usa el calculado.
  const [edits, setEdits] = useState<Record<string, string>>({});

  const load = async () => {
    setError(''); setContext(null); setStale(false); setEdits({});
    try { setContext(await apiClient.get<UnitCorrectionContext>(`/catalogs/insumos/${encodeURIComponent(insumo.id)}/unit-correction`)); }
    catch (err) { setError((err as Error).message); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !saving) { event.preventDefault(); onClose(); } }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [saving]);

  const from = context?.insumo.unit ?? insumo.unit;
  const auto = unit ? unitFactor(from, unit) : undefined;
  const converts = [recipeMode, stockMode, costMode].includes('convert');
  const factor = auto ?? Number(manualFactor);
  const factorReady = Number.isFinite(factor) && factor > 0;
  // Un cambio de unidad o de modo invalida lo escrito a mano.
  const choose = <T,>(set: (value: T) => void, keep: (key: string) => boolean) => (value: T) => { set(value); setEdits((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => keep(key)))); };
  const setCell = (key: string, value: string) => setEdits((prev) => ({ ...prev, [key]: value }));
  const cell = (key: string, mode: CorrectionMode | undefined, original: number, convert: typeof convertQuantity) =>
    key in edits ? (edits[key] === '' ? NaN : Number(edits[key])) : !mode || (mode === 'convert' && !factorReady) ? NaN : convert(original, mode, factor);

  const view = useMemo(() => {
    if (!context) return null;
    const { insumo: row, recipes, sold } = context;
    const mustCount = sold || row.currentStock < 0;
    const stock = mustCount && !('stock' in edits) ? NaN : cell('stock', stockMode, row.currentStock, convertQuantity);
    const min = cell('min', stockMode, row.minStock, convertQuantity);
    const cost = cell('cost', costMode, row.costPerUnit, convertCost);
    const plates = recipes.map((recipe) => {
      const quantities = Object.fromEntries(recipe.ingredients.map((i) => [i.id, cell(i.id, recipeMode, i.quantity, convertQuantity)]));
      const ready = valid(cost) && Object.values(quantities).every((q) => valid(q) && q > 0);
      return { recipe, quantities, ready, next: ready ? correctRecipe(recipe, quantities, cost) : null };
    });
    return { mustCount, stock, min, cost, plates, ready: valid(stock) && valid(min) && valid(cost) && plates.every((p) => p.ready) };
  }, [context, edits, recipeMode, stockMode, costMode, factor]);

  const blocked = !!context?.transformations.length;
  const ready = !!unit && !blocked && !stale && reason.trim().length >= 3 && !!view?.ready;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (!ready || !context || !view || !unit) return;
    setSaving(true); setError('');
    const body: UnitCorrectionBody = { id: operationId, expectedVersion: context.insumo.version, unit, reason: reason.trim(),
      currentStock: view.stock, minStock: view.min, costPerUnit: view.cost, physicalCount: view.mustCount,
      ingredients: view.plates.flatMap((p) => p.recipe.ingredients.map((i) => ({ id: i.id, quantity: p.quantities[i.id] }))) };
    try { await correctInsumoUnit(insumo.id, body); onSaved(`Unidad de ${insumo.name} corregida: ${from} → ${unit}. Fichas actualizadas: ${view.plates.length}.`); onClose(); }
    catch (err) {
      setError((err as Error).message);
      setStale(err instanceof ApiError && ['INSUMO_VERSION_CONFLICT', 'INSUMO_RECIPES_CHANGED', 'INSUMO_COUNT_REQUIRED'].includes(err.code));
    } finally { setSaving(false); }
  };
  const sample = (value: number, cost = false) => (mode: CorrectionMode) => {
    if (mode === 'label') return cost ? `S/ ${unitCostText(value)} por ${from} pasa a S/ ${unitCostText(value)} por ${unit}` : `${value} ${from} pasa a ${value} ${unit}`;
    if (!factorReady) return 'Indique abajo la equivalencia';
    return cost ? `S/ ${unitCostText(value)} por ${from} pasa a S/ ${unitCostText(convertCost(value, mode, factor))} por ${unit}` : `${value} ${from} pasa a ${convertQuantity(value, mode, factor)} ${unit}`;
  };

  return <div className="fixed inset-0 bg-surface-scrim backdrop-blur-sm z-50 flex items-center justify-center p-4">
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-label="Corregir unidad" className="bg-panel-14 border border-edge-outline rounded-2xl w-full max-w-3xl p-5 shadow-2xl max-h-[90vh] overflow-y-auto">
      <div className="flex items-start justify-between gap-3 mb-4"><div><h3 className="text-lg font-bold text-ink-brand">Corregir unidad de {insumo.name}</h3>
        <p className="text-sm text-ink-muted-2">Ajusta juntos el insumo y sus platos. Las compras, ventas y movimientos anteriores no se modifican.</p></div>
        <button type="button" onClick={onClose} aria-label="Cerrar corrección" className={inventoryButton + ' !p-2 min-w-11'} disabled={saving}>✕</button></div>
      {!context && !error && <p role="status" className="text-sm text-ink-muted-2">Cargando datos actuales…</p>}
      {context && view && <form onSubmit={submit}><fieldset disabled={saving} className="space-y-4">
        {blocked && <p role="alert" className="text-sm text-ink-warning border border-edge-warning rounded-xl p-3">Este insumo se usa en fichas de Transformaciones: {context.transformations.join(', ')}. Desactívelas primero; después de corregir la unidad, revíselas y vuelva a guardarlas.</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div><label htmlFor="uc-unit">Unidad correcta (ahora: {from})</label><select id="uc-unit" required value={unit} onChange={(e) => { choose(setUnit, () => false)(e.target.value as Insumo['unit'] | ''); setManualFactor(''); }} className={field}><option value="">Seleccione…</option>{INSUMO_UNITS.filter((u) => u !== from).map((u) => <option key={u}>{u}</option>)}</select></div>
          <div><label htmlFor="uc-reason">Motivo</label><input id="uc-reason" required minLength={3} maxLength={150} placeholder="Ej. Se registró en kg y era en g" value={reason} onChange={(e) => setReason(e.target.value)} className={field}/></div>
        </div>
        {unit && <>
          <h4 className={heading}>¿Qué pasó con los números?</h4>
          {context.recipes.length > 0 && <ModeChoice name="uc-recipes" legend="Cantidades en los platos" value={recipeMode} onChange={choose(setRecipeMode, (key) => ['stock', 'min', 'cost'].includes(key))} example={sample(context.recipes[0].ingredients[0].quantity)}/>}
          <ModeChoice name="uc-stock" legend={view.mustCount ? 'Stock mínimo' : 'Stock actual y mínimo'} value={stockMode} onChange={choose(setStockMode, (key) => !['min', ...(view.mustCount ? [] : ['stock'])].includes(key))} example={sample(view.mustCount ? context.insumo.minStock : context.insumo.currentStock || context.insumo.minStock)}/>
          <ModeChoice name="uc-cost" legend="Costo por unidad" value={costMode} onChange={choose(setCostMode, (key) => key !== 'cost')} example={sample(context.insumo.costPerUnit, true)}/>
          {converts && auto === undefined && <div><label htmlFor="uc-factor">Equivalencia: 1 {from} = ¿cuántos {unit}?</label><NumericInput id="uc-factor" type="number" min="0.0001" step="any" required value={manualFactor} onChange={(e) => { setManualFactor(e.target.value); setEdits((prev) => 'stock' in prev && view.mustCount ? { stock: prev.stock } : {}); }} className={field}/></div>}

          <h4 className={heading}>Resultado en el insumo</h4>
          {view.mustCount && <p className="text-sm text-ink-warning border border-edge-warning rounded-xl p-3">{context.sold ? 'Este insumo ya tiene ventas, que pudieron descontar mal el stock.' : 'El stock actual es negativo.'} Cuente lo que hay físicamente e ingréselo en {unit}. No haga ventas con este insumo mientras cuenta.</p>}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {([['stock', view.mustCount ? 'Conteo físico' : 'Stock actual', view.stock, `${context.insumo.currentStock} ${from}`, unit], ['min', 'Stock mínimo', view.min, `${context.insumo.minStock} ${from}`, unit], ['cost', 'Costo', view.cost, `S/ ${unitCostText(context.insumo.costPerUnit)} por ${from}`, `S/ por ${unit}`]] as const).map(([key, label, value, before, suffix]) =>
              <div key={key}><label htmlFor={`uc-${key}`}>{label} ({suffix})</label><NumericInput id={`uc-${key}`} type="number" min="0" max="99999999.9999" step="0.0001" required value={edits[key] ?? text(value)} onChange={(e) => setCell(key, e.target.value)} className={field}/><p className="text-xs text-ink-muted-2 mt-1">Antes: {before}</p></div>)}
          </div>
          {costMode === 'convert' && !('cost' in edits) && factorReady && costLosesPrecision(context.insumo.costPerUnit, factor) && <p className="text-sm text-ink-warning">El costo por {unit} es tan pequeño que se redondea a cuatro decimales. Revise el valor antes de confirmar.</p>}

          {view.plates.length > 0 && <><h4 className={heading}>Resultado en los platos ({view.plates.length})</h4>
            <p className="text-xs text-ink-muted-2">El precio de venta no cambia. Las líneas de este insumo se costean con el costo de arriba.</p>
            <ul className="space-y-2">{view.plates.map(({ recipe, quantities, next }) => <li key={recipe.id} className="rounded-xl border border-edge-outline-2 p-3">
              <p className="font-semibold text-ink-strong text-sm">{recipe.productName} <span className="font-normal text-xs text-ink-muted-2">{companies.find((c) => c.id === recipe.companyId)?.tradeName}</span></p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2 items-end">
                <div className="space-y-2">{recipe.ingredients.map((line) => <div key={line.id}><label htmlFor={`uc-${line.id}`} className="text-xs">Cantidad ({unit}) · antes {line.quantity} {line.unit}</label><NumericInput id={`uc-${line.id}`} aria-label={`Cantidad en ${recipe.productName}`} type="number" min="0.0001" max="99999999.9999" step="0.0001" required value={edits[line.id] ?? text(quantities[line.id])} onChange={(e) => setCell(line.id, e.target.value)} className={field}/></div>)}</div>
                <p className="text-sm text-ink-muted-2">Costo del plato: S/ {recipe.totalCost.toFixed(2)} ({recipe.foodCostPct}%) → <strong className={next && next.foodCostPct > 100 ? 'text-ink-danger-2' : 'text-ink-strong'}>{next ? `S/ ${next.totalCost.toFixed(2)} (${next.foodCostPct}%)` : '—'}</strong>{next && next.foodCostPct > 100 && <span className="block text-ink-danger-2">Cuesta más que su precio de venta. Revise.</span>}</p>
              </div></li>)}</ul></>}
        </>}
        <div className="flex flex-wrap justify-end gap-3 border-t border-edge-outline-2 pt-4"><button type="button" onClick={onClose} className={inventoryButton}>Cancelar</button><button type="submit" disabled={!ready} className={inventoryPrimary}>{saving ? 'Corrigiendo…' : 'Confirmar corrección'}</button></div>
      </fieldset></form>}
      {error && <div role="alert" className="mt-4 text-sm text-ink-danger-2 border border-edge-danger-6 rounded-xl p-3">{error}{(stale || !context) && <button type="button" className="underline ml-2" onClick={() => void load()}>Volver a cargar</button>}</div>}
    </section>
  </div>;
}
