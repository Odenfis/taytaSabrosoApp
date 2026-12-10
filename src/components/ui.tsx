/** Piezas visuales compartidas del POS: icono, aviso con tono, píldora, tarjeta KPI y diálogo. */
import React, { useEffect, useRef } from 'react';
import { useDialogFocus } from '../lib/useDialogFocus';
import { isBackdropClick, type BackdropPress } from '../lib/modalGesture';
import { TONES, type Tone } from '../lib/uiTone';

export function Icon({ name, className = '', fill = false }: { name: string; className?: string; fill?: boolean }) {
  return <span aria-hidden="true" className={`material-symbols-outlined leading-none ${fill ? 'fill' : ''} ${className || 'text-[18px]'}`}>{name}</span>;
}

const NOTICE_ICON: Record<Tone, string> = { success: 'check_circle', info: 'info', warning: 'warning', danger: 'error' };

/** Aviso con icono y tono. Error → role="alert"; el resto → role="status" (salvo que se indique). */
export function Notice({ tone, icon, role, children, action, className = '' }: {
  key?: React.Key; tone: Tone; icon?: string; role?: 'alert' | 'status' | 'none'; children: React.ReactNode; action?: React.ReactNode; className?: string;
}) {
  const resolved = role ?? (tone === 'danger' ? 'alert' : 'status');
  return (
    <div role={resolved === 'none' ? undefined : resolved}
      className={`flex flex-wrap items-start gap-x-2 gap-y-2 rounded-xl border px-3 py-2.5 text-[13px] leading-relaxed ${TONES[tone]} ${className}`}>
      <Icon name={icon ?? NOTICE_ICON[tone]} className="mt-0.5 text-[18px]" />
      <div className="min-w-0 flex-1 basis-48">{children}</div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

export function Pill({ tone, icon, children, className = '' }: { tone: Tone | 'neutral' | 'gold'; icon?: string; children: React.ReactNode; className?: string }) {
  const tones = tone === 'neutral' ? 'bg-panel-3 text-ink-muted-2 border-edge-outline-3'
    : tone === 'gold' ? 'bg-surface-tinted text-ink-gold border-edge-gold-5' : TONES[tone];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${tones} ${className}`}>
      {icon && <Icon name={icon} className="text-[14px]" />}{children}
    </span>
  );
}

const STAT_ACCENT = {
  gold: { box: 'bg-surface-gold-3 text-ink-gold border-edge-gold-4', value: 'text-ink-gold', card: 'border-edge-gold-5' },
  info: { box: 'bg-surface-info-3 text-ink-info border-edge-info-3', value: 'text-ink-info', card: 'border-edge-outline-3' },
  success: { box: 'bg-surface-success-strong-6 text-ink-success border-edge-success', value: 'text-ink-success', card: 'border-edge-outline-3' },
  brand: { box: 'bg-surface-brand-solid-3 text-ink-brand border-edge-brand-3', value: 'text-ink-strong', card: 'border-edge-outline-3' },
  warning: { box: 'bg-surface-warning-strong-4 text-ink-warning border-edge-warning-3', value: 'text-ink-warning', card: 'border-edge-outline-3' },
} as const;

/** Tarjeta KPI con caja de icono, como en el Libro de Caja. */
export function StatCard({ label, value, caption, icon, accent }: {
  label: string; value: React.ReactNode; caption?: React.ReactNode; icon: string; accent: keyof typeof STAT_ACCENT;
}) {
  const a = STAT_ACCENT[accent];
  return (
    <div className={`min-w-0 rounded-2xl border bg-panel-9 p-3 shadow-sm sm:p-3.5 ${a.card}`}>
      <div className="flex items-start justify-between gap-2">
        <dt className="text-[12px] font-semibold text-ink-muted-2">{label}</dt>
        <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${a.box}`}><Icon name={icon} className="text-[20px]" /></span>
      </div>
      <dd className={`mt-1 text-[22px] font-black leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere] ${a.value}`}>{value}</dd>
      {caption && <dd className="mt-0.5 text-[11px] text-ink-muted-3">{caption}</dd>}
    </div>
  );
}

/** Barra de progreso simple (ancho en %). */
export function Meter({ pct, fill, label, className = 'h-2' }: { pct: number; fill: string; label?: string; className?: string }) {
  const width = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
  return (
    <div className={`w-full overflow-hidden rounded-full bg-panel-17 ${className}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <div className={`h-full rounded-full transition-[width] duration-300 ${fill}`} style={{ width: `${width}%` }} />
    </div>
  );
}

/**
 * Diálogo del POS: fondo atenuado, X, Escape, foco atrapado y cierre con clic en el fondo.
 * `alert` usa role="alertdialog" para confirmaciones.
 */
export function Dialog({ title, icon, tone = 'info', onClose, children, footer, alert = false, closeDisabled = false, labelId, size = 'md' }: {
  title: string; icon?: string; tone?: Tone; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode;
  alert?: boolean; closeDisabled?: boolean; labelId: string; size?: 'md' | 'lg';
}) {
  const ref = useDialogFocus();
  const press = useRef<BackdropPress | null>(null);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !closeDisabled) close.current(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [closeDisabled]);
  const pointer = (event: React.PointerEvent): BackdropPress => ({ pointerId: event.pointerId, x: event.clientX, y: event.clientY, onBackdrop: event.target === event.currentTarget });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface-scrim p-4 backdrop-blur-sm animate-in fade-in duration-200"
      onPointerDown={event => { press.current = pointer(event); }}
      onPointerUp={event => { if (!closeDisabled && isBackdropClick(press.current, pointer(event))) onClose(); press.current = null; }}>
      <section ref={ref as React.RefObject<HTMLElement>} role={alert ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby={labelId}
        className={`flex max-h-[90vh] w-full ${size === 'lg' ? 'max-w-2xl' : 'max-w-md'} flex-col overflow-hidden rounded-2xl border border-edge-outline bg-panel-15 text-ink-body shadow-ui-3 animate-in zoom-in-95 duration-150`}>
        <header className="flex items-start gap-3 border-b border-edge-outline-2 px-5 py-4">
          {icon && <span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${TONES[tone]}`}><Icon name={icon} className="text-[20px]" /></span>}
          <h3 id={labelId} className="min-w-0 flex-1 self-center text-[16px] font-bold text-ink-body">{title}</h3>
          <button type="button" aria-label="Cerrar" disabled={closeDisabled} onClick={onClose}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted-2 hover:bg-panel-3 hover:text-ink-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-edge-brand-2 disabled:opacity-50">
            <Icon name="close" className="text-[20px]" />
          </button>
        </header>
        <div className="overflow-y-auto px-5 py-4 text-[14px] leading-relaxed text-ink-muted-2">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-edge-outline-2 px-5 py-3">{footer}</footer>}
      </section>
    </div>
  );
}

/** Estado vacío con icono grande atenuado. */
export function EmptyState({ icon, title, children, action }: { icon: string; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-edge-outline-3 bg-panel-3 px-4 py-8 text-center">
      <Icon name={icon} className="text-[40px] text-ink-muted-8" />
      <p className="text-[14px] font-bold text-ink-body">{title}</p>
      {children && <div className="max-w-sm text-[13px] text-ink-muted-3">{children}</div>}
      {action}
    </div>
  );
}
