import { DOMParser } from '@xmldom/xmldom';

const UNITS = ['', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISEIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE', 'VEINTIUNO', 'VEINTIDOS', 'VEINTITRES', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISEIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
const TENS = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const HUNDREDS = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

/** 0..999. `apocope` convierte UNO→UN y VEINTIUNO→VEINTIUN delante de MIL/MILLONES. */
function hundreds(n: number, apocope: boolean): string {
  if (n === 100) return 'CIEN';
  const h = Math.floor(n / 100), rest = n % 100;
  let words: string;
  if (rest < 30) words = UNITS[rest];
  else words = TENS[Math.floor(rest / 10)] + (rest % 10 ? ' Y ' + UNITS[rest % 10] : '');
  if (apocope) words = words.replace(/UNO$/, 'UN');
  return [HUNDREDS[h], words].filter(Boolean).join(' ');
}

function integerWords(n: number): string {
  if (n === 0) return 'CERO';
  const millions = Math.floor(n / 1_000_000), thousands = Math.floor((n % 1_000_000) / 1000), rest = n % 1000;
  const parts: string[] = [];
  if (millions) parts.push(millions === 1 ? 'UN MILLON' : `${integerWords(millions).replace(/UNO$/, 'UN')} MILLONES`);
  if (thousands) parts.push(thousands === 1 ? 'MIL' : `${hundreds(thousands, true)} MIL`);
  if (rest) parts.push(hundreds(rest, false));
  return parts.join(' ');
}

/** Leyenda 1000 de SUNAT: «CIENTO NOVENTA Y UNO CON 00/100 SOLES». */
export function amountInWords(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 999_999_999_999) throw new Error('Importe inválido para leyenda.');
  const soles = Math.floor(cents / 100), fraction = String(cents % 100).padStart(2, '0');
  return `${integerWords(soles)} CON ${fraction}/100 SOLES`;
}

/** Hora y fecha de emisión en Lima (YYYY-MM-DD, HH:mm:ss). */
export function limaDateTime(now = new Date()): { date: string; time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}` };
}

/** DigestValue de la firma: es el «hash» que se imprime en la representación impresa. */
export function fiscalDigestValue(signedXml: string): string {
  if (/<!DOCTYPE|<!ENTITY/i.test(signedXml)) throw new Error('XML no permitido.');
  const doc = new DOMParser({ onError: () => { throw new Error('XML mal formado.'); } }).parseFromString(signedXml, 'text/xml');
  const nodes = doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'DigestValue');
  if (nodes.length !== 1 || !nodes[0].textContent) throw new Error('Firma sin DigestValue único.');
  return nodes[0].textContent.trim();
}

export type FiscalQrInput = { ruc: string; documentType: string; number: string; taxCents: number; totalCents: number; date: string; recipientId: string; digest: string };
/** Contenido del QR de la representación impresa (formato SUNAT separado por «|»). */
export function fiscalQrPayload(q: FiscalQrInput): string {
  const match = /^([FB][A-Z0-9]{3})-([1-9]\d{0,7})$/.exec(q.number);
  if (!match || !/^\d{11}$/.test(q.ruc) || !/^\d{4}-\d{2}-\d{2}$/.test(q.date)) throw new Error('Datos de QR inválidos.');
  const recipientType = q.recipientId.length === 11 ? '6' : '1';
  return [q.ruc, q.documentType, match[1], match[2], (q.taxCents / 100).toFixed(2), (q.totalCents / 100).toFixed(2), q.date, recipientType, q.recipientId, q.digest].join('|') + '|';
}
