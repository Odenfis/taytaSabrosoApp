import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8, unzipSync, strFromU8 } from 'fflate';
import { fiscalArchiveName } from '../src/lib/fiscal-beta.js';
import {
  certificateMatchesRuc, clearFiscalCredentialCache, fiscalTarget, loadFiscalCertificate, parseFiscalCertificate, solCredentials,
} from '../src/lib/fiscal-credentials.js';
import {
  ENDPOINTS, classifyFault, parseSendBillResponse, parseStatusCdrResponse, sendBillEnvelope, statusCdrEnvelope,
} from '../src/lib/fiscal-transport.js';
import { signFiscalXml } from '../src/lib/fiscal-signature.js';

const RUC = '20000000001';
async function ephemeralCertificate(subject: string, days = 2) {
  const dir = await mkdtemp(join(tmpdir(), 'tayta-sunat-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', String(days), '-subj', subject], { stdio: 'ignore' });
    const [key, cert] = await Promise.all([readFile(join(dir, 'k.pem'), 'utf8'), readFile(join(dir, 'c.pem'), 'utf8')]);
    return { key, cert };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
const encrypt = (pem: string, passphrase: string) => createPrivateKey(pem).export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase }) as string;

test('certificado: RUC en el sujeto, clave cifrada, coincidencia y errores claros', async () => {
  const { key, cert } = await ephemeralCertificate(`/C=PE/O=EMPRESA PRUEBA/OU=${RUC}/CN=||USO TRIBUTARIO|| EMPRESA PRUEBA CDT ${RUC}`);
  const encrypted = encrypt(key, 'clave-de-prueba-segura');
  const parsed = parseFiscalCertificate(RUC, encrypted, cert, 'clave-de-prueba-segura');
  assert.ok(parsed.validTo > new Date());
  assert.throws(() => parseFiscalCertificate('20000000002', encrypted, cert, 'clave-de-prueba-segura'), { code: 'FISCAL_CERT_RUC_MISMATCH' });
  assert.throws(() => parseFiscalCertificate(RUC, encrypted, cert, 'otra'), { code: 'FISCAL_KEY_INVALID' });
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  assert.throws(() => parseFiscalCertificate(RUC, other, cert, undefined), { code: 'FISCAL_KEY_MISMATCH' });
  assert.throws(() => parseFiscalCertificate(RUC, encrypted, cert, 'clave-de-prueba-segura', new Date('2100-01-01')), { code: 'FISCAL_CERT_EXPIRED' });
  assert.equal(certificateMatchesRuc(`OU=${RUC}0`, RUC), false, 'no acepta un RUC contenido en otro número');

  // Carga desde carpeta y firma con KeyObject.
  const dir = await mkdtemp(join(tmpdir(), 'tayta-keys-'));
  const env = { ...process.env };
  try {
    await writeFile(join(dir, `${RUC}.key.pem`), encrypted); await writeFile(join(dir, `${RUC}.cert.pem`), cert);
    process.env.FISCAL_PROD_KEYS_DIR = dir; process.env.FISCAL_PROD_KEY_PASSPHRASE = 'clave-de-prueba-segura';
    clearFiscalCredentialCache();
    const loaded = await loadFiscalCertificate(RUC);
    const signed = signFiscalXml('<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ExtensionContent/></Invoice>', loaded.key, loaded.certificatePem);
    assert.match(signed, /<ds:X509Certificate>/);
    await assert.rejects(loadFiscalCertificate('20000000009'), { code: 'FISCAL_CERT_MISSING' });
  } finally { process.env = env; clearFiscalCredentialCache(); await rm(dir, { recursive: true, force: true }); }
});

test('destino y usuario SOL: beta usa MODDATOS; producción exige el usuario secundario', () => {
  const env = { ...process.env };
  try {
    delete process.env.FISCAL_PROD_TARGET; assert.equal(fiscalTarget(), null);
    process.env.FISCAL_PROD_TARGET = 'otro'; assert.equal(fiscalTarget(), null);
    process.env.FISCAL_PROD_TARGET = 'beta'; assert.equal(fiscalTarget(), 'beta');
    assert.deepEqual(solCredentials(RUC, 'beta'), { username: `${RUC}MODDATOS`, password: 'MODDATOS' });
    assert.throws(() => solCredentials(RUC, 'production'), { code: 'FISCAL_SOL_MISSING' });
    process.env[`FISCAL_SOL_${RUC}_USER`] = 'posemite'; process.env[`FISCAL_SOL_${RUC}_PASSWORD`] = 'x';
    assert.equal(solCredentials(RUC, 'production').username, `${RUC}POSEMITE`);
  } finally { process.env = env; }
});

const doc = { ruc: RUC, type: '01', number: 'FF02-7' };
function cdrBase64(code = '0', number = doc.number) {
  const xml = `<ApplicationResponse xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"><cac:ReceiverParty><cac:PartyIdentification><cbc:ID>${RUC}</cbc:ID></cac:PartyIdentification></cac:ReceiverParty><cac:DocumentResponse><cac:Response><cbc:ResponseCode>${code}</cbc:ResponseCode><cbc:Description>La Factura numero ${number}, ha sido aceptada</cbc:Description></cac:Response><cac:DocumentReference><cbc:ID>${number}</cbc:ID></cac:DocumentReference></cac:DocumentResponse></ApplicationResponse>`;
  return Buffer.from(zipSync({ ['R-' + fiscalArchiveName(RUC, doc.type, doc.number) + '.xml']: strToU8(xml) })).toString('base64');
}
const fault = (code: string, text: string) => `<soap-env:Envelope xmlns:soap-env="http://schemas.xmlsoap.org/soap/envelope/"><soap-env:Body><soap-env:Fault><faultcode>soap-env:Client.${code}</faultcode><faultstring>${text}</faultstring></soap-env:Fault></soap-env:Body></soap-env:Envelope>`;

test('sobres: endpoints fijos, credenciales escapadas y ZIP con nombre SUNAT', () => {
  assert.match(ENDPOINTS.production.bill, /^https:\/\/e-factura\.sunat\.gob\.pe\/ol-ti-itcpfegem\/billService$/);
  assert.match(ENDPOINTS.production.consult, /billConsultService$/);
  const envelope = sendBillEnvelope(doc, '<x/>', { username: `${RUC}USER`, password: 'a<b' });
  assert.match(envelope, /<wsse:Username>20000000001USER<\/wsse:Username><wsse:Password>a&lt;b<\/wsse:Password>/);
  assert.match(envelope, /<fileName>20000000001-01-FF02-7\.zip<\/fileName>/);
  const zip = unzipSync(Buffer.from(/<contentFile>([^<]+)/.exec(envelope)![1], 'base64'));
  assert.equal(strFromU8(zip['20000000001-01-FF02-7.xml']), '<x/>');
  assert.match(statusCdrEnvelope(doc, { username: 'u', password: 'p' }), /<serieComprobante>FF02<\/serieComprobante><numeroComprobante>7<\/numeroComprobante>/);
});

test('clasificación de respuestas: aceptado, observado, rechazado, temporal, duplicado y configuración', () => {
  const ok = parseSendBillResponse(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><applicationResponse>${cdrBase64()}</applicationResponse></s:Body></s:Envelope>`, doc);
  assert.equal(ok.state, 'accepted');
  assert.equal(parseSendBillResponse(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><applicationResponse>${cdrBase64('4252')}</applicationResponse></s:Body></s:Envelope>`, doc).state, 'accepted');
  assert.equal(parseSendBillResponse(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><applicationResponse>${cdrBase64('2800')}</applicationResponse></s:Body></s:Envelope>`, doc).state, 'rejected');
  assert.equal(parseSendBillResponse(fault('2335', 'El documento electrónico ingresado ha sido alterado'), doc).state, 'rejected');
  assert.equal(parseSendBillResponse(fault('1033', 'El comprobante fue registrado previamente con otros datos'), doc).state, 'outcome_unknown');
  assert.equal(parseSendBillResponse(fault('0109', 'El sistema no puede responder'), doc).state, 'retry');
  assert.equal(parseSendBillResponse(fault('0102', 'Usuario o contraseña incorrectos'), doc).state, 'review_required');
  assert.equal(classifyFault('soap-env:Server', '0130 servicio no disponible').state, 'retry');
  assert.throws(() => parseSendBillResponse('<!DOCTYPE x><x/>', doc));
});

test('consulta de CDR: constancia existente, inexistente y falla', () => {
  const found = parseStatusCdrResponse(`<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><ns2:getStatusCdrResponse xmlns:ns2="http://service.sunat.gob.pe"><statusCdr><content>${cdrBase64()}</content><statusCode>0004</statusCode><statusMessage>La constancia existe</statusMessage></statusCdr></ns2:getStatusCdrResponse></S:Body></S:Envelope>`, doc);
  assert.equal(found.state, 'accepted');
  assert.ok('cdr' in found && found.cdr.length > 0);
  assert.throws(() => parseStatusCdrResponse(`<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><statusCdr><content>${cdrBase64('0', 'FF02-8')}</content><statusCode>0004</statusCode></statusCdr></S:Body></S:Envelope>`, doc), 'CDR de otro comprobante');
  assert.equal(parseStatusCdrResponse(`<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><statusCdr><statusCode>0011</statusCode><statusMessage>El comprobante de pago electrónico no existe</statusMessage></statusCdr></S:Body></S:Envelope>`, doc).state, 'not_found');
  assert.equal(parseStatusCdrResponse(fault('0109', 'no disponible'), doc).state, 'outcome_unknown');
});
