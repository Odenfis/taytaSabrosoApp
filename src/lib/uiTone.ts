/**
 * Tonos y clases compartidas del sistema visual del POS (solo tokens de tema, sin colores directos).
 * Origen: rediseño del comprobante electrónico; reutilizado por Transformaciones y Sobres de ahorro.
 */
export type Tone = 'success' | 'info' | 'warning' | 'danger';

/** Píldoras y avisos con tono: fondo, texto y borde. */
export const TONES: Record<Tone, string> = {
  success: 'bg-surface-success-strong text-ink-success-2 border-edge-success',
  info: 'bg-panel-3 text-ink-info border-edge-info',
  warning: 'bg-surface-warning-strong-4 text-ink-warning border-edge-warning-3',
  danger: 'bg-surface-danger-solid-3 text-ink-danger border-edge-danger',
};

/** Rellenos sólidos para barras (proporciones, balance, stock). Legibles en claro y oscuro. */
export const BAR_FILLS = {
  brand: 'bg-surface-brand-solid',
  gold: 'bg-surface-gold-solid',
  success: 'bg-surface-success-3',
  info: 'bg-surface-info-2',
  warning: 'bg-surface-warning-4',
  danger: 'bg-surface-danger-5',
  track: 'bg-panel-17',
} as const;

/** Rellenos rotativos para segmentos de varios resultados. */
export const SERIES_FILLS = [BAR_FILLS.brand, BAR_FILLS.gold, BAR_FILLS.success, BAR_FILLS.info] as const;

export const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-edge-brand-2 focus-visible:ring-offset-1 focus-visible:ring-offset-panel';
export const btnBase = `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3.5 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`;
export const btnPrimary = `${btnBase} bg-surface-brand-solid text-ink-on-solid shadow-sm enabled:hover:bg-surface-brand-hover`;
export const btnSecondary = `${btnBase} border border-edge-outline-3 bg-panel-3 text-ink-body enabled:hover:bg-panel-17`;
export const btnQuiet = `${btnBase} text-ink-brand enabled:hover:bg-panel-3`;
export const btnDanger = `${btnBase} border border-edge-danger-6 text-ink-danger-2 enabled:hover:bg-surface-danger-3`;
export const labelClass = 'block min-w-0 space-y-1.5 text-[12px] font-semibold text-ink-muted-2';
export const inputClass =
  'block w-full min-w-0 min-h-11 rounded-xl border border-edge-outline-3 bg-panel-16 px-3 text-[14px] font-normal text-ink-body tabular-nums placeholder:text-ink-muted-3 focus:border-edge-brand focus:outline-none disabled:opacity-60';
/** Tarjeta de sección (mismo marco que el comprobante en modo tarjeta). */
export const cardClass = 'min-w-0 rounded-2xl border border-edge-outline-3 bg-panel-13 p-4 shadow-sm';

/** Clases de un botón dentro de un control segmentado. */
export const segmentClass = (selected: boolean) =>
  `inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold transition-colors ${focusRing} ${
    selected ? 'bg-surface-brand-solid text-ink-on-solid shadow-sm' : 'text-ink-muted-2 hover:bg-panel-3 hover:text-ink-body'
  }`;
export const segmentGroupClass = 'inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-edge-outline-3 bg-panel-16 p-1';

/** Porcentaje acotado a 0–100 para anchos de barra. */
export const clampPct = (value: number) => (Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0);
