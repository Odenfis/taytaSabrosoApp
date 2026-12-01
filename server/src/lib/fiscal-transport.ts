import { DOMParser } from '@xmldom/xmldom';
import { zipSync, strToU8 } from 'fflate';
import { BETA_ENDPOINT, fiscalArchiveName, parseBetaResponse } from './fiscal-beta.js';
import { xmlEscape } from './fiscal-artifacts.js';
import type { FiscalTarget, SolCredentials } from './fiscal-credentials.js';

/**
 * Envío individual a SUNAT (SEE-Del Contribuyente): sendBill y getStatusCdr.
 * Destinos fijos; nunca una URL configurable. Sin redirecciones, con tiempo y tamaño limitados.
 */
export const ENDPOINTS = {
  beta: { bill: BETA_ENDPOINT, consult: null },
  production: {
    bill: 'https://e-factura.sunat.gob.pe/ol-ti-itcpfegem/billService',
    consult: 'https://e-factura.sunat.gob.pe/ol-it-wsconscpegem/billConsultService',
  },
} as const;

const SOAP = 'http://schemas.xmlsoap.org/soap/envelope/';
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 45_000;

export type DocumentRef = { ruc: string; type: string; number: string };
/**
 * accepted/rejected: definitivo (con CDR).
 * retry: SUNAT no recibió el comprobante (falla temporal); puede reenviarse más tarde.
 * review_required: no recibido por un problema que debe corregirse (credenciales, formato).
 * outcome_unknown: no se sabe si llegó; consultar antes de reenviar.
 * not_found: la consulta confirma que SUNAT no lo tiene; puede reenviarse.
 */
export type TransportResult =
  | { state: 'accepted' | 'rejected'; code: string; message: string; cdr: Buffer }
  | { state: 'retry' | 'review_required' | 'outcome_unknown' | 'not_found'; code: string; message: string };

const security = (c: SolCredentials) => `<soap:Header><wsse:Security><wsse:UsernameToken><wsse:Username>${xmlEscape(c.username)}</wsse:Username><wsse:Password>${xmlEscape(c.password)}</wsse:Password></wsse:UsernameToken></wsse:Security></soap:Header>`;
const envelope = (c: SolCredentials, body: string) => `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="${SOAP}" xmlns:ser="http://service.sunat.gob.pe" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">${security(c)}<soap:Body>${body}</soap:Body></soap:Envelope>`;

export function sendBillEnvelope(doc: DocumentRef, signedXml: string, credentials: SolCredentials) {
  const name = fiscalArchiveName(doc.ruc, doc.type, doc.number);
  if (Buffer.byteLength(signedXml) > MAX_BYTES) throw new Error('Documento demasiado grande.');
  const zip = zipSync({ [name + '.xml']: strToU8(signedXml) });
  return envelope(credentials, `<ser:sendBill><fileName>${name}.zip</fileName><contentFile>${Buffer.from(zip).toString('base64')}</contentFile></ser:sendBill>`);
}

export function statusCdrEnvelope(doc: DocumentRef, credentials: SolCredentials) {
  fiscalArchiveName(doc.ruc, doc.type, doc.number);
  const [serie, correlative] = doc.number.split('-');
  return envelope(credentials, `<ser:getStatusCdr><rucComprobante>${doc.ruc}</rucComprobante><tipoComprobante>${doc.type}</tipoComprobante><serieComprobante>${serie}</serieComprobante><numeroComprobante>${correlative}</numeroComprobante></ser:getStatusCdr>`);
}

function parseXml(xml: string) {
  if (Buffer.byteLength(xml) > MAX_BYTES || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Respuesta XML no permitida.');
  return new DOMParser({ onError: () => { throw new Error('Respuesta XML mal formada.'); } }).parseFromString(xml, 'text/xml');
}

/** Códigos de excepción 0100–1999: el comprobante no fue recibido. Estos son temporales. */
const TRANSIENT = new Set(['0100', '0109', '0130', '0131', '0132', '0133', '0134', '0135', '0136', '0137', '0138', '0200', '0201', '0202', '0203', '0204', '0250', '0251', '0252', '0253']);

export function classifyFault(faultCode: string, faultString: string): TransportResult {
  const code = /(\d{4})/.exec(faultCode)?.[1] ?? /^\s*(\d{4})\b/.exec(faultString)?.[1] ?? /(\d{4})/.exec(faultString)?.[1] ?? 'SOAP_FAULT';
  const message = `SUNAT ${code}: ${faultString.trim() || faultCode}`.slice(0, 1000);
  const n = Number(code);
  if (code === '1033' || code === '1032') return { state: 'outcome_unknown', code, message }; // ya registrado: consultar
  if (n >= 2000 && n < 4000) return { state: 'rejected', code, message, cdr: Buffer.alloc(0) };
  if (TRANSIENT.has(code)) return { state: 'retry', code, message };
  return { state: 'review_required', code, message };
}

/** Respuesta de sendBill: falla SOAP con código o CDR comprimida. */
export function parseSendBillResponse(body: string, doc: DocumentRef): TransportResult {
  const parsed = parseXml(body);
  if (parsed.documentElement?.namespaceURI !== SOAP || parsed.documentElement?.localName !== 'Envelope') throw new Error('Respuesta SOAP inválida.');
  const faults = parsed.getElementsByTagNameNS(SOAP, 'Fault');
  if (faults.length) {
    const fault = faults[0];
    const text = (name: string) => fault.getElementsByTagName(name)[0]?.textContent ?? '';
    return classifyFault(text('faultcode'), text('faultstring'));
  }
  const result = parseBetaResponse(body, doc);
  if (result.state === 'review_required' || !result.cdr) throw new Error('Respuesta sin CDR.');
  return cdrResult(result.code, result.message, result.cdr);
}

/** En la CDR: 0 aceptado; 4000+ aceptado con observaciones; 2000–3999 rechazado. */
function cdrResult(code: string, message: string, cdr: Buffer): TransportResult {
  const n = Number(code);
  if (n === 0 || n >= 4000) return { state: 'accepted', code, message, cdr };
  if (n >= 2000) return { state: 'rejected', code, message, cdr };
  return { state: 'review_required', code, message };
}

/** Respuesta de getStatusCdr: statusCode, statusMessage y, si existe, la CDR en `content`. */
export function parseStatusCdrResponse(body: string, doc: DocumentRef): TransportResult {
  const parsed = parseXml(body);
  if (parsed.documentElement?.namespaceURI !== SOAP || parsed.documentElement?.localName !== 'Envelope') throw new Error('Respuesta SOAP inválida.');
  const faults = parsed.getElementsByTagNameNS(SOAP, 'Fault');
  if (faults.length) {
    const fault = faults[0];
    const result = classifyFault(fault.getElementsByTagName('faultcode')[0]?.textContent ?? '', fault.getElementsByTagName('faultstring')[0]?.textContent ?? '');
    // Una falla de la consulta no dice nada del comprobante: sigue incierto.
    return result.state === 'retry' || result.state === 'outcome_unknown' ? { state: 'outcome_unknown', code: result.code, message: result.message } : { state: 'review_required', code: result.code, message: result.message };
  }
  const status = parsed.getElementsByTagName('statusCode')[0]?.textContent?.trim() ?? '';
  const statusMessage = (parsed.getElementsByTagName('statusMessage')[0]?.textContent ?? '').trim().slice(0, 900);
  const content = (parsed.getElementsByTagName('content')[0]?.textContent ?? '').replace(/\s/g, '');
  if (content) {
    // Reutiliza la validación de CDR (documento, RUC, archivo único) del envío.
    const wrapped = `<soap:Envelope xmlns:soap="${SOAP}"><soap:Body><applicationResponse>${content}</applicationResponse></soap:Body></soap:Envelope>`;
    const cdr = parseBetaResponse(wrapped, doc);
    if (!cdr.cdr) throw new Error('CDR de consulta inválida.');
    return cdrResult(cdr.code, `Consulta SUNAT: ${cdr.message}`, cdr.cdr);
  }
  if (status === '0011' || status === '0127') return { state: 'not_found', code: status, message: `Consulta SUNAT ${status}: ${statusMessage || 'el comprobante no existe'}` };
  return { state: 'outcome_unknown', code: status || 'CONSULT', message: `Consulta SUNAT ${status}: ${statusMessage}`.slice(0, 1000) };
}

async function post(url: string, action: string, body: string) {
  const response = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: action }, body });
  if (!response.body) throw new Error('Respuesta vacía.');
  const reader = response.body.getReader(); let size = 0; const chunks: Uint8Array[] = [];
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > MAX_BYTES) throw new Error('Respuesta demasiado grande.'); chunks.push(value); } }
  finally { await reader.cancel().catch(() => {}); }
  return { status: response.status, ok: response.ok, body: Buffer.concat(chunks).toString('utf8') };
}

export type FiscalTransport = {
  sendBill(target: FiscalTarget, doc: DocumentRef, signedXml: string, credentials: SolCredentials): Promise<TransportResult>;
  getStatusCdr(target: FiscalTarget, doc: DocumentRef, credentials: SolCredentials): Promise<TransportResult>;
};

export const sunatTransport: FiscalTransport = {
  async sendBill(target, doc, signedXml, credentials) {
    const request = sendBillEnvelope(doc, signedXml, credentials);
    let response: Awaited<ReturnType<typeof post>>;
    try { response = await post(ENDPOINTS[target].bill, 'urn:sendBill', request); }
    catch { return { state: 'outcome_unknown', code: 'NETWORK', message: 'Sin respuesta verificable de SUNAT. Se consultará antes de reenviar.' }; }
    if (!response.ok && !response.body.includes('Fault')) {
      // 401/403 sin cuerpo SOAP: la solicitud fue rechazada antes de procesarse.
      if (response.status === 401 || response.status === 403) return { state: 'retry', code: `HTTP_${response.status}`, message: `SUNAT respondió HTTP ${response.status} (autenticación). Se reintentará.` };
      return { state: 'outcome_unknown', code: `HTTP_${response.status}`, message: `SUNAT respondió HTTP ${response.status}; resultado sin confirmar.` };
    }
    try { return parseSendBillResponse(response.body, doc); }
    catch (e) { return { state: 'outcome_unknown', code: 'PARSE', message: `Respuesta de SUNAT no interpretable: ${(e as Error).message}` }; }
  },
  async getStatusCdr(target, doc, credentials) {
    const url = ENDPOINTS[target].consult;
    if (!url) return { state: 'outcome_unknown', code: 'NO_CONSULT', message: 'El entorno beta no ofrece consulta de CDR.' };
    let response: Awaited<ReturnType<typeof post>>;
    try { response = await post(url, 'urn:getStatusCdr', statusCdrEnvelope(doc, credentials)); }
    catch { return { state: 'outcome_unknown', code: 'NETWORK', message: 'Consulta a SUNAT sin respuesta.' }; }
    try { return parseStatusCdrResponse(response.body, doc); }
    catch (e) { return { state: 'outcome_unknown', code: 'PARSE', message: `Consulta no interpretable: ${(e as Error).message}` }; }
  },
};
