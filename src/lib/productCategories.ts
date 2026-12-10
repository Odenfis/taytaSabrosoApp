import { useEffect, useSyncExternalStore } from 'react';
import type { ProductCategoryDef } from '../types';
import { apiClient } from './api';

/** Respaldo cuando aún no hay respuesta del servidor ni caché (instalación sin la migración 0023 o primer arranque sin red). */
export const DEFAULT_PRODUCT_CATEGORIES: readonly ProductCategoryDef[] = [
  { code: 'platos', name: 'Platos de fondo', order: 1, active: true, version: 1 },
  { code: 'entradas', name: 'Entradas', order: 2, active: true, version: 1 },
  { code: 'brasas', name: 'Brasas', order: 3, active: true, version: 1 },
  { code: 'bebidas', name: 'Bebidas', order: 4, active: true, version: 1 },
  { code: 'postres', name: 'Postres', order: 5, active: true, version: 1 },
];

export const PRODUCT_CATEGORIES_CHANGED = 'pos:product-categories-changed';
const CACHE_KEY = 'pos:product-categories';

const sortCategories = (list: readonly ProductCategoryDef[]) =>
  [...list].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'es'));

function isCategory(value: unknown): value is ProductCategoryDef {
  const c = value as ProductCategoryDef;
  return !!c && typeof c.code === 'string' && typeof c.name === 'string' && typeof c.order === 'number' && typeof c.active === 'boolean';
}

function readCache(): readonly ProductCategoryDef[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
    if (Array.isArray(parsed) && parsed.length && parsed.every(isCategory)) return sortCategories(parsed);
  } catch { /* caché dañada: se usa el respaldo */ }
  return DEFAULT_PRODUCT_CATEGORIES;
}

let current: readonly ProductCategoryDef[] = typeof localStorage === 'undefined' ? DEFAULT_PRODUCT_CATEGORIES : readCache();
const listeners = new Set<() => void>();

export function setProductCategories(list: readonly ProductCategoryDef[]) {
  const clean = sortCategories(list.filter(isCategory).map((c) => ({
    code: c.code, name: c.name, order: c.order, active: c.active, version: c.version ?? 1,
    ...(typeof c.productCount === 'number' ? { productCount: c.productCount } : {}),
  })));
  if (!clean.length) return;
  current = clean;
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(clean)); } catch { /* sin espacio: solo memoria */ }
  listeners.forEach((fn) => fn());
}

export const getProductCategories = () => current;

let inFlight: Promise<readonly ProductCategoryDef[]> | null = null;
/** Descarga el catálogo. Si falla (sin red o servidor antiguo) conserva la lista actual. */
export function loadProductCategories(): Promise<readonly ProductCategoryDef[]> {
  inFlight ??= apiClient.get<ProductCategoryDef[]>('/catalogs/product-categories')
    .then((list) => { setProductCategories(list); return current; })
    .catch(() => current)
    .finally(() => { inFlight = null; });
  return inFlight;
}

if (typeof window !== 'undefined') {
  window.addEventListener(PRODUCT_CATEGORIES_CHANGED, () => { void loadProductCategories(); });
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Lista completa (activas e inactivas), ordenada como las pestañas del POS. */
export function useProductCategories(options: { refresh?: boolean } = {}): readonly ProductCategoryDef[] {
  const list = useSyncExternalStore(subscribe, getProductCategories, getProductCategories);
  useEffect(() => { if (options.refresh) void loadProductCategories(); }, [options.refresh]);
  return list;
}

export const activeCategories = (list: readonly ProductCategoryDef[]) => list.filter((c) => c.active);

/** Nombre visible; si el código ya no está en la lista se muestra el propio código. */
export function categoryLabel(list: readonly ProductCategoryDef[], code: string): string {
  return list.find((c) => c.code.toLowerCase() === code.toLowerCase())?.name ?? code;
}

/** Opciones para un selector: las activas y, si el valor actual está desactivado, también ese. */
export function categoryOptions(list: readonly ProductCategoryDef[], selected?: string): ProductCategoryDef[] {
  return list.filter((c) => c.active || (selected !== undefined && c.code.toLowerCase() === selected.toLowerCase()));
}

export const defaultCategoryCode = (list: readonly ProductCategoryDef[]) => activeCategories(list)[0]?.code ?? 'platos';

// ---- Mantenimiento (requiere conexión) ----
export async function createProductCategory(name: string) {
  const created = await apiClient.post<ProductCategoryDef>('/catalogs/product-categories', { name });
  await loadProductCategories();
  return created;
}

export async function updateProductCategory(category: ProductCategoryDef, changes: { name?: string; active?: boolean }) {
  try {
    return await apiClient.patch<ProductCategoryDef>(`/catalogs/product-categories/${encodeURIComponent(category.code)}`,
      { ...changes, expectedVersion: category.version });
  } finally {
    await loadProductCategories();
  }
}

export async function reorderProductCategories(codes: string[]) {
  try {
    const list = await apiClient.post<ProductCategoryDef[]>('/catalogs/product-categories/order', { codes });
    setProductCategories(list);
    return list;
  } catch (err) {
    await loadProductCategories();
    throw err;
  }
}
