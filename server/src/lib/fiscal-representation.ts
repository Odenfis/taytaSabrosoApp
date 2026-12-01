import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { FiscalSnapshot } from './fiscal-artifacts.js';
import { amountInWords, fiscalQrPayload } from './fiscal-text.js';

/** Página oficial del Estado peruano para consultar la validez de un comprobante. */
export const FISCAL_CONSULTATION_URL = 'https://www.gob.pe/7311-consultar-la-validez-de-un-comprobante-de-pago';
export const ANONYMOUS_ID = '00000000';

const TITLES: Record<FiscalSnapshot['documentType'], string> = {
  '01': 'FACTURA ELECTRÓNICA', '03': 'BOLETA DE VENTA ELECTRÓNICA', '07': 'NOTA DE CRÉDITO ELECTRÓNICA', '08': 'NOTA DE DÉBITO ELECTRÓNICA',
};
const money = (cents: number) => (cents / 100).toFixed(2);
const TEST_STATES: Record<string, string> = { prepared: 'Preparado', sending: 'Enviando a beta', outcome_unknown: 'Respuesta incierta', accepted: 'Aceptado en beta', rejected: 'Rechazado en beta', review_required: 'Requiere revisión' };

export type FiscalPrintOptions = { state?: string; digest?: string };
export type FiscalRepresentation = ReturnType<typeof fiscalRepresentation>;

/** Datos de la representación impresa, comunes al ticket de 80 mm y al A4. */
export function fiscalRepresentation(s: FiscalSnapshot, options: FiscalPrintOptions = {}) {
  const test = s.mode !== 'production';
  if (!test && !options.digest) throw new Error('La representación impresa requiere el documento firmado.');
  const [serie, correlative] = s.number.split('-');
  const totalCents = s.calculation.totalCents, taxCents = s.calculation.taxCents;
  const [y, m, d] = s.date.split('-');
  const anonymous = s.recipient.id === ANONYMOUS_ID;
  const title = TITLES[s.documentType];
  return {
    test,
    state: options.state ? (TEST_STATES[options.state] ?? options.state) : undefined,
    tradeName: s.emitter.tradeName || s.emitter.name,
    legalName: s.emitter.name,
    address: s.emitter.address,
    phone: s.emitter.phone,
    ruc: s.emitter.ruc,
    title,
    number: `${serie}-${correlative.padStart(6, '0')}`,
    date: `${d}/${m}/${y}`,
    time: s.time,
    cashier: s.cashier,
    recipient: { label: s.recipient.id.length === 11 ? 'RUC' : 'DNI', id: s.recipient.id, name: s.recipient.name, address: s.recipient.address, anonymous },
    reference: s.reference ? { number: s.reference.number, title: TITLES[s.reference.documentType], reason: s.reference.reason } : undefined,
    lines: s.calculation.lines.map(l => ({
      quantity: l.quantity, description: l.description, code: l.code ?? '',
      unitValue: (l.unitPriceCents / (10000 + s.calculation.rateBasisPoints) * 100).toFixed(3), unitPrice: (l.unitPriceCents / 100).toFixed(3),
      base: money(l.baseCents), total: money(l.totalCents),
    })),
    base: money(s.calculation.baseCents), tax: money(taxCents), total: money(totalCents),
    rate: `${(s.calculation.rateBasisPoints / 100).toFixed(1).replace(/\.0$/, '')}%`,
    words: amountInWords(totalCents),
    payments: (s.payments ?? []).map(p => ({ method: p.method, amount: money(p.amountCents) })),
    digest: options.digest,
    qr: options.digest ? fiscalQrPayload({ ruc: s.emitter.ruc, documentType: s.documentType, number: s.number, taxCents, totalCents, date: s.date, recipientId: s.recipient.id, digest: options.digest }) : undefined,
    legend: test
      ? 'DOCUMENTO DE PRUEBA SIN VALIDEZ TRIBUTARIA. No acredita emisión ni aceptación de SUNAT.'
      : `Representación impresa de la ${title}. Consulte su validez en:`,
    consultationUrl: test ? undefined : FISCAL_CONSULTATION_URL,
    internalTicket: s.source.ticketNumber,
  };
}

type Doc = InstanceType<typeof PDFDocument>;
/** QR vectorial: nítido en impresoras térmicas, sin imágenes intermedias. */
function drawQr(doc: Doc, payload: string, x: number, y: number, size: number) {
  const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const count = qr.modules.size, quiet = 2, cell = size / (count + quiet * 2);
  doc.save().fillColor('black');
  for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) {
    if (qr.modules.get(r, c)) doc.rect(x + (c + quiet) * cell, y + (r + quiet) * cell, cell, cell);
  }
  doc.fill().restore();
}

const TICKET_WIDTH = 226.77; // 80 mm
const TICKET_MARGIN = 10;

/** Dibuja el ticket y devuelve la altura usada; se ejecuta dos veces para ajustar el largo del papel. */
function drawTicket(doc: Doc, r: FiscalRepresentation): number {
  const left = TICKET_MARGIN, width = TICKET_WIDTH - TICKET_MARGIN * 2;
  let y = TICKET_MARGIN;
  const text = (value: string, opts: { size?: number; bold?: boolean; align?: 'left' | 'center' | 'right'; x?: number; w?: number } = {}) => {
    doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(opts.size ?? 8);
    const w = opts.w ?? width, x = opts.x ?? left;
    const h = doc.heightOfString(value, { width: w, align: opts.align ?? 'left' });
    doc.text(value, x, y, { width: w, align: opts.align ?? 'left' });
    return h;
  };
  const line = () => { y += 3; doc.save().dash(1.5, { space: 1.5 }).moveTo(left, y).lineTo(left + width, y).lineWidth(0.5).stroke().undash().restore(); y += 4; };
  const pair = (label: string, value: string, bold = false, size = 8) => {
    const h = Math.max(text(label, { bold, size, w: width * 0.6 }), text(value, { bold, size, align: 'right', x: left + width * 0.6, w: width * 0.4 }));
    y += h + 1;
  };
  if (r.test) { y += text('*** PRUEBA - SIN VALIDEZ TRIBUTARIA ***', { bold: true, align: 'center', size: 9 }) + 3; }
  y += text(r.tradeName, { size: 13, bold: true, align: 'center' }) + 2;
  y += text(r.legalName, { size: 7.5, align: 'center' }) + 1;
  y += text(`RUC ${r.ruc}`, { size: 8, align: 'center' }) + 1;
  y += text(r.address, { size: 7.5, align: 'center' }) + 1;
  if (r.phone) y += text(r.phone, { size: 7.5, align: 'center' }) + 1;
  line();
  y += text(r.title, { bold: true, align: 'center', size: 9 }) + 1;
  y += text(r.number, { bold: true, align: 'center', size: 9 }) + 1;
  line();
  pair('Emisión:', `${r.date} ${r.time ?? ''}`.trim());
  pair('Moneda:', 'Soles');
  if (r.cashier) pair('Cajero:', r.cashier);
  if (!r.recipient.anonymous) {
    line();
    pair(`${r.recipient.label}:`, r.recipient.id);
    y += text(r.recipient.name, { bold: true }) + 1;
    if (r.recipient.address) y += text(r.recipient.address, { size: 7.5 }) + 1;
  }
  if (r.reference) { line(); y += text(`Documento que modifica: ${r.reference.number}`, { size: 7.5 }) + 1; y += text(`Motivo: ${r.reference.reason}`, { size: 7.5 }) + 1; }
  line();
  const qtyW = 22, totalW = 44, descW = width - qtyW - totalW;
  const row = (q: string, desc: string, total: string, bold = false) => {
    const h = Math.max(text(q, { bold, w: qtyW }), text(desc, { bold, x: left + qtyW, w: descW - 4 }), text(total, { bold, align: 'right', x: left + qtyW + descW, w: totalW }));
    y += h + 2;
  };
  row('Cant', 'Descripción', 'Total', true);
  for (const l of r.lines) row(String(l.quantity), l.description, l.total);
  line();
  pair('Op. Gravadas:', `S/ ${r.base}`);
  pair(`I.G.V. (${r.rate}):`, `S/ ${r.tax}`);
  y += 1;
  pair('TOTAL:', `S/ ${r.total}`, true, 10);
  line();
  for (const p of r.payments) pair(p.method, `S/ ${p.amount}`);
  pair('Forma de pago:', 'AL CONTADO');
  y += 2;
  y += text(`SON: ${r.words}`, { bold: true, size: 8 }) + 3;
  line();
  y += text(r.legend, { size: 7, align: 'center' }) + 1;
  if (r.consultationUrl) y += text(r.consultationUrl, { size: 6.5, align: 'center' }) + 2;
  if (r.qr) { const size = 110; drawQr(doc, r.qr, left + (width - size) / 2, y, size); y += size + 3; }
  if (r.digest) y += text(`Hash: ${r.digest}`, { size: 6.5, align: 'center' }) + 2;
  y += text(`Ticket interno: ${r.internalTicket}`, { size: 6.5, align: 'center' }) + 1;
  if (r.test && r.state) y += text(`Estado de prueba: ${r.state}`, { size: 6.5, align: 'center' }) + 1;
  return y + TICKET_MARGIN;
}

function drawA4(doc: Doc, r: FiscalRepresentation) {
  const left = 40, right = 555, width = right - left;
  if (r.test) doc.font('Helvetica-Bold').fontSize(14).fillColor('#b00020').text('PRUEBA - SIN VALIDEZ TRIBUTARIA', left, 20, { width, align: 'center' }).fillColor('black');
  // Emisor y recuadro del comprobante
  doc.font('Helvetica-Bold').fontSize(18).text(r.tradeName, left, 45, { width: 300 });
  doc.font('Helvetica-Bold').fontSize(8.5).text(r.legalName, { width: 300 });
  doc.font('Helvetica').fontSize(8.5).text(r.address, { width: 300 });
  if (r.phone) doc.text(`Teléfono: ${r.phone}`, { width: 300 });
  doc.roundedRect(right - 200, 40, 200, 70, 6).lineWidth(0.8).stroke();
  doc.font('Helvetica-Bold').fontSize(11).text(`RUC ${r.ruc}`, right - 200, 52, { width: 200, align: 'center' })
    .text(r.title, { width: 200, align: 'center' }).text(r.number, { width: 200, align: 'center' });
  // Receptor y datos de emisión
  let y = 125;
  doc.roundedRect(left, y, 330, 70, 6).stroke();
  doc.font('Helvetica-Bold').fontSize(8.5).text('CLIENTE', left + 10, y + 8);
  doc.font('Helvetica').text(`${r.recipient.label}: ${r.recipient.id}`, left + 10, y + 22, { width: 310 })
    .text(`DENOMINACIÓN: ${r.recipient.name}`, { width: 310 }).text(`DIRECCIÓN: ${r.recipient.address || '---'}`, { width: 310 });
  doc.roundedRect(left + 345, y, width - 345, 70, 6).stroke();
  doc.text(`FECHA EMISIÓN: ${r.date} ${r.time ?? ''}`, left + 355, y + 12, { width: width - 365 })
    .text('MONEDA: SOLES', { width: width - 365 }).text('FORMA DE PAGO: AL CONTADO', { width: width - 365 });
  if (r.cashier) doc.text(`CAJERO: ${r.cashier}`, { width: width - 365 });
  y += 85;
  if (r.reference) { doc.font('Helvetica-Bold').text(`DOCUMENTO QUE MODIFICA: ${r.reference.title} ${r.reference.number} · MOTIVO: ${r.reference.reason}`, left, y, { width }); y += 18; }
  // Detalle
  const cols = [{ t: 'CANT.', w: 40, a: 'center' }, { t: 'UM', w: 35, a: 'center' }, { t: 'CÓD.', w: 55, a: 'center' }, { t: 'DESCRIPCIÓN', w: 205, a: 'left' }, { t: 'V/U', w: 60, a: 'right' }, { t: 'P/U', w: 60, a: 'right' }, { t: 'IMPORTE', w: 60, a: 'right' }] as const;
  const drawRow = (cells: string[], bold: boolean) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
    const h = Math.max(...cells.map((c, i) => doc.heightOfString(c, { width: cols[i].w - 8 }))) + 8;
    if (y + h > 760) { doc.addPage(); y = 40; }
    if (bold) doc.rect(left, y, width, h).fill('#f0f0f0').fillColor('black');
    let x = left;
    cells.forEach((c, i) => { doc.text(c, x + 4, y + 4, { width: cols[i].w - 8, align: cols[i].a }); x += cols[i].w; });
    y += h; doc.moveTo(left, y).lineTo(right, y).lineWidth(0.4).strokeColor('#bbbbbb').stroke().strokeColor('black');
  };
  drawRow(cols.map(c => c.t), true);
  for (const l of r.lines) drawRow([String(l.quantity), 'NIU', l.code, l.description, l.unitValue, l.unitPrice, l.base], false);
  // Totales
  y += 12;
  if (y > 560) { doc.addPage(); y = 40; }
  const total = (label: string, value: string, bold = false) => { doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9).text(label, right - 220, y, { width: 130, align: 'right' }).text(value, right - 80, y, { width: 80, align: 'right' }); y += bold ? 18 : 14; };
  total('OP. GRAVADAS', `S/ ${r.base}`);
  total(`IGV (${r.rate})`, `S/ ${r.tax}`);
  total('TOTAL', `S/ ${r.total}`, true);
  for (const p of r.payments) total(p.method, `S/ ${p.amount}`);
  y += 6;
  doc.roundedRect(left, y, width, 24, 6).stroke();
  doc.font('Helvetica-Bold').fontSize(8.5).text('IMPORTE EN LETRAS: ', left + 10, y + 8, { continued: true }).font('Helvetica').text(r.words);
  y += 36;
  const boxH = r.qr ? 120 : 60;
  doc.roundedRect(left, y, width - (r.qr ? 130 : 0), boxH, 6).stroke();
  doc.font('Helvetica-Bold').fontSize(8.5).text('OBSERVACIONES:', left + 10, y + 8);
  doc.font('Helvetica').fontSize(8).text(r.legend, left + 10, y + 24, { width: width - 150 });
  if (r.consultationUrl) doc.fillColor('#0b57d0').text(r.consultationUrl, { width: width - 150, link: r.consultationUrl }).fillColor('black');
  if (r.digest) doc.text(`Hash: ${r.digest}`, { width: width - 150 });
  doc.text(`Ticket interno: ${r.internalTicket}${r.test && r.state ? ` · Estado de prueba: ${r.state}` : ''}`, { width: width - 150 });
  if (r.qr) { doc.roundedRect(right - 120, y, 120, boxH, 6).stroke(); drawQr(doc, r.qr, right - 115, y + 5, 110); }
}

function render(size: [number, number], margin: number, draw: (doc: Doc) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size, margin, info: { Title: 'Comprobante electrónico' } });
    const chunks: Buffer[] = [];
    doc.on('data', c => chunks.push(c)); doc.on('error', reject); doc.on('end', () => resolve(Buffer.concat(chunks)));
    draw(doc); doc.end();
  });
}

/** PDF de la representación impresa: `ticket` (80 mm, largo ajustado) o `a4`. */
export async function fiscalPdf(s: FiscalSnapshot, format: 'ticket' | 'a4', options: FiscalPrintOptions = {}): Promise<Buffer> {
  const r = fiscalRepresentation(s, options);
  if (format === 'a4') return render([595.28, 841.89], 40, doc => drawA4(doc, r));
  // Primera pasada solo mide; la segunda usa el largo exacto del papel.
  const probe = new PDFDocument({ size: [TICKET_WIDTH, 5000], margin: 0 });
  const height = Math.ceil(drawTicket(probe, r));
  probe.end();
  return render([TICKET_WIDTH, height], 0, doc => { drawTicket(doc, r); });
}
