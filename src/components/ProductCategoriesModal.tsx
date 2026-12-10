import React, { useEffect, useState } from 'react';
import type { ProductCategoryDef } from '../types';
import { Dialog, Icon, Notice, Pill } from './ui';
import { btnPrimary, btnQuiet, btnSecondary, inputClass } from '../lib/uiTone';
import { createProductCategory, loadProductCategories, reorderProductCategories, updateProductCategory, useProductCategories } from '../lib/productCategories';

const iconButton = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted-2 hover:bg-panel-3 hover:text-ink-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-edge-brand-2 disabled:cursor-not-allowed disabled:opacity-40';
const errorText = (err: unknown, fallback: string) => err instanceof Error && err.message ? err.message : fallback;

/**
 * Mantenimiento del catálogo global de categorías de productos.
 * Crear solo agrega una opción; renombrar, ordenar o desactivar afecta a ambas empresas
 * y requiere un usuario sin restricción de empresa (el servidor lo vuelve a validar).
 */
export function ProductCategoriesModal({ onClose, canEditExisting, online }: { onClose: () => void; canEditExisting: boolean; online: boolean }) {
  const categories = useProductCategories();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<{ code: string; name: string } | null>(null);
  const [confirmOff, setConfirmOff] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => { void loadProductCategories().finally(() => setLoading(false)); }, []);

  const run = async (task: () => Promise<string>) => {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { setNotice(await task()); }
    catch (err) { setError(errorText(err, 'No se pudo guardar el cambio. Revise la conexión e intente de nuevo.')); }
    finally { setBusy(false); }
  };

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) { setError('Escriba el nombre de la nueva categoría.'); return; }
    void run(async () => {
      const created = await createProductCategory(name);
      setNewName('');
      return `Categoría «${created.name}» agregada. Ya puede elegirla en los productos.`;
    });
  };

  const saveName = (category: ProductCategoryDef) => {
    const name = renaming?.name.trim() ?? '';
    if (!name) { setError('El nombre no puede quedar vacío.'); return; }
    if (name === category.name) { setRenaming(null); return; }
    void run(async () => {
      await updateProductCategory(category, { name });
      setRenaming(null);
      return `Se renombró a «${name}». Los productos conservan su categoría.`;
    });
  };

  const setActive = (category: ProductCategoryDef, active: boolean) => void run(async () => {
    await updateProductCategory(category, { active });
    setConfirmOff(null);
    return active ? `«${category.name}» está activa otra vez.` : `«${category.name}» se desactivó y ya no aparece en el POS.`;
  });

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= categories.length) return;
    const codes = categories.map((c) => c.code);
    [codes[index], codes[target]] = [codes[target], codes[index]];
    void run(async () => { await reorderProductCategories(codes); return 'Orden actualizado. Así se verán las pestañas del POS.'; });
  };

  const locked = busy || !online;
  const close = () => { if (!busy) onClose(); };

  return <Dialog title="Categorías de productos" icon="category" labelId="product-categories-title" size="lg" onClose={close} closeDisabled={busy}
    footer={<button type="button" onClick={close} disabled={busy} className={btnSecondary}>Cerrar</button>}>
    <div className="space-y-4">
      <p className="text-[13px] text-ink-muted-3">Las categorías son las mismas para ambas empresas y definen las pestañas de Toma de pedido.</p>
      {!online && <Notice tone="warning" icon="cloud_off">Sin conexión con el servidor. Las categorías se pueden consultar, pero los cambios requieren conexión.</Notice>}
      {online && !canEditExisting && <Notice tone="info">Puede agregar categorías. Para renombrar, ordenar o desactivar se necesita un usuario con acceso a ambas empresas.</Notice>}
      {error && <Notice tone="danger">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}

      <form onSubmit={add} className="flex flex-wrap items-end gap-2">
        <label className="block min-w-0 flex-1 basis-56 space-y-1.5 text-[12px] font-semibold text-ink-muted-2">
          <span>Nueva categoría</span>
          <input id="new-category-name" value={newName} maxLength={60} disabled={locked} placeholder="Ej.: Ceviches" autoFocus
            onChange={(e) => setNewName(e.target.value)} className={inputClass} />
        </label>
        <button id="btn-add-category" type="submit" disabled={locked || !newName.trim()} className={btnPrimary}><Icon name="add" />Agregar</button>
      </form>

      <ul aria-label="Categorías" aria-busy={loading || busy} className="divide-y divide-edge-outline-6 overflow-hidden rounded-xl border border-edge-outline-3">
        {categories.map((category, index) => {
          const count = category.productCount;
          const isRenaming = renaming?.code === category.code;
          const blocked = (count ?? 0) > 0;
          return <li key={category.code} data-category-code={category.code} className={`bg-panel-13 px-3 py-2.5 ${category.active ? '' : 'opacity-70'}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-6 shrink-0 text-center text-[12px] font-bold tabular-nums text-ink-muted-4">{index + 1}</span>
              {isRenaming
                ? <form className="flex min-w-0 flex-1 basis-52 items-center gap-2" onSubmit={(e) => { e.preventDefault(); saveName(category); }}>
                    <input aria-label={`Nuevo nombre para ${category.name}`} value={renaming.name} maxLength={60} autoFocus disabled={locked}
                      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setRenaming(null); } }}
                      onChange={(e) => setRenaming({ code: category.code, name: e.target.value })} className={`${inputClass} !min-h-9`} />
                    <button type="submit" disabled={locked} aria-label="Guardar nombre" className={iconButton}><Icon name="check" /></button>
                    <button type="button" disabled={busy} aria-label="Cancelar" onClick={() => setRenaming(null)} className={iconButton}><Icon name="close" /></button>
                  </form>
                : <div className="min-w-0 flex-1 basis-40">
                    <p className="truncate text-[14px] font-semibold text-ink-body">{category.name}</p>
                    <p className="text-[11px] text-ink-muted-4">{count === undefined ? 'Productos: —' : `${count} ${count === 1 ? 'producto' : 'productos'}`}</p>
                  </div>}
              <Pill tone={category.active ? 'success' : 'neutral'}>{category.active ? 'Activa' : 'Inactiva'}</Pill>
              {canEditExisting && !isRenaming && <div className="flex items-center">
                <button type="button" aria-label={`Subir ${category.name}`} disabled={locked || index === 0} onClick={() => move(index, -1)} className={iconButton}><Icon name="arrow_upward" /></button>
                <button type="button" aria-label={`Bajar ${category.name}`} disabled={locked || index === categories.length - 1} onClick={() => move(index, 1)} className={iconButton}><Icon name="arrow_downward" /></button>
                <button type="button" aria-label={`Renombrar ${category.name}`} disabled={locked} onClick={() => { setConfirmOff(null); setRenaming({ code: category.code, name: category.name }); }} className={iconButton}><Icon name="edit" /></button>
                {category.active
                  ? <button type="button" aria-label={`Desactivar ${category.name}`} disabled={locked} onClick={() => { setRenaming(null); setConfirmOff(category.code); }} className={iconButton}><Icon name="visibility_off" /></button>
                  : <button type="button" aria-label={`Activar ${category.name}`} disabled={locked} onClick={() => setActive(category, true)} className={iconButton}><Icon name="visibility" /></button>}
              </div>}
            </div>
            {confirmOff === category.code && <Notice tone="warning" className="mt-2"
              action={<>
                <button type="button" onClick={() => setConfirmOff(null)} disabled={busy} className={btnQuiet}>Cancelar</button>
                {!blocked && <button type="button" onClick={() => setActive(category, false)} disabled={locked} className={btnPrimary}>Desactivar</button>}
              </>}>
              {blocked
                ? <>No se puede desactivar: {count} {count === 1 ? 'producto usa' : 'productos usan'} «{category.name}». Cámbielos de categoría primero.</>
                : <>«{category.name}» dejará de aparecer en el POS y al crear productos. Podrá activarla de nuevo cuando quiera.</>}
            </Notice>}
          </li>;
        })}
      </ul>
      {loading && <p role="status" className="text-[12px] text-ink-muted-4">Actualizando lista…</p>}
    </div>
  </Dialog>;
}
