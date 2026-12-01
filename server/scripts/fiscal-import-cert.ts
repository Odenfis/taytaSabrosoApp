// Convierte el Certificado Digital Tributario (.p12/.pfx) al formato que usa el servidor.
// Uso (la contraseña nunca va como argumento):
//   FISCAL_P12_PIN=… FISCAL_PROD_KEY_PASSPHRASE=… npx tsx scripts/fiscal-import-cert.ts <archivo.p12> <carpeta-destino> [RUC]
// Escribe <RUC>.cert.pem y <RUC>.key.pem (PKCS#8 cifrada AES-256) con permisos 600. No imprime secretos.
import { createPrivateKey } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseFiscalCertificate } from '../src/lib/fiscal-credentials.js';

const [file, outDir, expectedRuc] = process.argv.slice(2);
if (!file || !outDir) { console.error('Uso: scripts/fiscal-import-cert.ts <archivo.p12> <carpeta-destino> [RUC]'); process.exit(2); }
const pin = process.env.FISCAL_P12_PIN, passphrase = process.env.FISCAL_PROD_KEY_PASSPHRASE;
if (!pin) { console.error('Defina FISCAL_P12_PIN con el PIN del certificado.'); process.exit(2); }
if (!passphrase || passphrase.length < 16) { console.error('Defina FISCAL_PROD_KEY_PASSPHRASE (16+ caracteres) para cifrar la clave.'); process.exit(2); }

// Los .p12 de RENIEC usan cifrado antiguo (RC2-40): OpenSSL 3 lo abre solo con -legacy.
function pkcs12(args: string[]) {
  const run = (legacy: boolean) => execFileSync('openssl', ['pkcs12', ...(legacy ? ['-legacy'] : []), '-in', file, '-passin', 'env:FISCAL_P12_PIN', ...args], { env: { ...process.env, FISCAL_P12_PIN: pin }, stdio: ['ignore', 'pipe', 'pipe'] }).toString('utf8');
  try { return run(true); } catch { return run(false); }
}
let keyPem: string, certificatePem: string;
try {
  keyPem = /-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA )?PRIVATE KEY-----/.exec(pkcs12(['-nocerts', '-nodes']))?.[0] ?? '';
  certificatePem = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(pkcs12(['-nokeys', '-clcerts']))?.[0] ?? '';
} catch { console.error('No se pudo abrir el archivo: PIN incorrecto o formato no soportado.'); process.exit(1); }
if (!keyPem || !certificatePem) { console.error('El archivo no contiene clave y certificado.'); process.exit(1); }

const encrypted = createPrivateKey(keyPem).export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase }) as string;
const ruc = expectedRuc ?? /(\d{11})/.exec(/OU=(\d{11})/.exec(execFileSync('openssl', ['x509', '-noout', '-subject'], { input: certificatePem }).toString())?.[0] ?? '')?.[1];
if (!ruc) { console.error('No se encontró el RUC en el certificado; indíquelo como tercer argumento.'); process.exit(1); }
// Mismas comprobaciones que el servidor: RUC, vigencia y correspondencia clave/certificado.
const parsed = parseFiscalCertificate(ruc, encrypted, certificatePem + '\n', passphrase);
await mkdir(outDir, { recursive: true, mode: 0o700 });
await writeFile(join(outDir, `${ruc}.cert.pem`), certificatePem + '\n', { mode: 0o600 });
await writeFile(join(outDir, `${ruc}.key.pem`), encrypted, { mode: 0o600 });
await chmod(join(outDir, `${ruc}.key.pem`), 0o600);
console.log(`RUC ${ruc}: certificado importado.`);
console.log(`  Titular: ${parsed.subject.split('\n').find(l => l.startsWith('O='))?.slice(2) ?? ''}`);
console.log(`  Vigente hasta: ${parsed.validTo.toISOString().slice(0, 10)} · serie ${parsed.serialNumber}`);
