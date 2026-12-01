import { X509Certificate, createPrivateKey, type KeyObject } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Credenciales de emisión real, siempre fuera del repositorio y de SQL:
 * - Certificado Digital Tributario en `FISCAL_PROD_KEYS_DIR/<RUC>.cert.pem` y su clave
 *   PKCS#8 cifrada en `<RUC>.key.pem` (contraseña en `FISCAL_PROD_KEY_PASSPHRASE`).
 *   Se generan desde el .p12 con `scripts/fiscal-import-cert.ts`.
 * - Usuario SOL secundario en `FISCAL_SOL_<RUC>_USER` / `FISCAL_SOL_<RUC>_PASSWORD` (solo producción).
 */
export type FiscalTarget = 'beta' | 'production';
export type FiscalCertificate = { key: KeyObject; certificatePem: string; subject: string; validFrom: Date; validTo: Date; serialNumber: string };
export type FiscalCertificateInfo = { configured: boolean; subject?: string; validFrom?: string; validTo?: string; daysLeft?: number; serialNumber?: string; error?: string };

export class FiscalCredentialError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

const RUC = /^\d{11}$/;
const cache = new Map<string, { loadedAt: number; value: FiscalCertificate }>();
const CACHE_MS = 10 * 60_000;

/** Destino del envío. Sin valor explícito no se envía nada (los comprobantes quedan firmados). */
export function fiscalTarget(): FiscalTarget | null {
  const value = process.env.FISCAL_PROD_TARGET;
  return value === 'beta' || value === 'production' ? value : null;
}

/** El RUC debe figurar en el sujeto del certificado (OU y organizationIdentifier NTRPE-<RUC>). */
export function certificateMatchesRuc(subject: string, ruc: string) {
  return RUC.test(ruc) && new RegExp(`(^|[^0-9])${ruc}([^0-9]|$)`).test(subject);
}

export function parseFiscalCertificate(ruc: string, keyPem: string, certificatePem: string, passphrase: string | undefined, now = new Date()): FiscalCertificate {
  let certificate: X509Certificate;
  try { certificate = new X509Certificate(certificatePem); } catch { throw new FiscalCredentialError('Certificado ilegible.', 'FISCAL_CERT_INVALID'); }
  let key: KeyObject;
  try { key = createPrivateKey({ key: keyPem, format: 'pem', ...(passphrase ? { passphrase } : {}) }); }
  catch { throw new FiscalCredentialError('No se pudo abrir la clave privada. Verifique FISCAL_PROD_KEY_PASSPHRASE.', 'FISCAL_KEY_INVALID'); }
  if (key.asymmetricKeyType !== 'rsa' || !certificate.checkPrivateKey(key)) throw new FiscalCredentialError('La clave privada no corresponde al certificado.', 'FISCAL_KEY_MISMATCH');
  if (!certificateMatchesRuc(certificate.subject, ruc)) throw new FiscalCredentialError(`El certificado no pertenece al RUC ${ruc}.`, 'FISCAL_CERT_RUC_MISMATCH');
  const validFrom = new Date(certificate.validFrom), validTo = new Date(certificate.validTo);
  if (now < validFrom || now > validTo) throw new FiscalCredentialError('El certificado no está vigente.', 'FISCAL_CERT_EXPIRED');
  return { key, certificatePem, subject: certificate.subject, validFrom, validTo, serialNumber: certificate.serialNumber };
}

export async function loadFiscalCertificate(ruc: string, now = new Date()): Promise<FiscalCertificate> {
  if (!RUC.test(ruc)) throw new FiscalCredentialError('RUC inválido.', 'FISCAL_CERT_INVALID');
  const cached = cache.get(ruc);
  if (cached && now.getTime() - cached.loadedAt < CACHE_MS && now <= cached.value.validTo) return cached.value;
  const directory = process.env.FISCAL_PROD_KEYS_DIR;
  if (!directory) throw new FiscalCredentialError('Falta FISCAL_PROD_KEYS_DIR con el certificado de la empresa.', 'FISCAL_CERT_MISSING');
  let keyPem: string, certificatePem: string;
  try { [keyPem, certificatePem] = await Promise.all([readFile(join(directory, `${ruc}.key.pem`), 'utf8'), readFile(join(directory, `${ruc}.cert.pem`), 'utf8')]); }
  catch { throw new FiscalCredentialError(`No se encontró el certificado del RUC ${ruc}.`, 'FISCAL_CERT_MISSING'); }
  const value = parseFiscalCertificate(ruc, keyPem, certificatePem, process.env.FISCAL_PROD_KEY_PASSPHRASE, now);
  cache.set(ruc, { loadedAt: now.getTime(), value });
  return value;
}

export function clearFiscalCredentialCache() { cache.clear(); }

/** Resumen sin secretos para la pantalla de administración. */
export async function fiscalCertificateInfo(ruc: string, now = new Date()): Promise<FiscalCertificateInfo> {
  try {
    const c = await loadFiscalCertificate(ruc, now);
    return { configured: true, subject: c.subject, validFrom: c.validFrom.toISOString(), validTo: c.validTo.toISOString(), serialNumber: c.serialNumber, daysLeft: Math.floor((c.validTo.getTime() - now.getTime()) / 86_400_000) };
  } catch (e) {
    return { configured: false, error: (e as Error).message };
  }
}

export type SolCredentials = { username: string; password: string };
/** Beta usa el usuario público MODDATOS; producción exige el usuario SOL secundario de la empresa. */
export function solCredentials(ruc: string, target: FiscalTarget): SolCredentials {
  if (!RUC.test(ruc)) throw new FiscalCredentialError('RUC inválido.', 'FISCAL_SOL_MISSING');
  if (target === 'beta') return { username: `${ruc}MODDATOS`, password: 'MODDATOS' };
  const user = process.env[`FISCAL_SOL_${ruc}_USER`]?.trim(), password = process.env[`FISCAL_SOL_${ruc}_PASSWORD`];
  if (!user || !password || !/^[A-Za-z0-9]{1,20}$/.test(user)) throw new FiscalCredentialError(`Falta el usuario SOL secundario del RUC ${ruc}.`, 'FISCAL_SOL_MISSING');
  return { username: `${ruc}${user.toUpperCase()}`, password };
}

export function solConfigured(ruc: string) {
  try { solCredentials(ruc, 'production'); return true; } catch { return false; }
}
