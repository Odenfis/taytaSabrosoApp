import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupDni } from '../src/services/document-lookup.service.js';

test('consulta DNI normaliza solo nombre y comprueba el número devuelto', async () => {
  const original = process.env.MIAPI_TOKEN;
  process.env.MIAPI_TOKEN = 'token-de-prueba';
  try {
    const fetcher: typeof fetch = async (_url, options) => {
      assert.equal((options?.headers as Record<string, string>).Authorization, 'Bearer token-de-prueba');
      return new Response(JSON.stringify({ success: true, datos: { dni: '01234567', nombres: 'ANA', ape_paterno: 'PEREZ', ape_materno: 'RUIZ', fecha_nacimiento: 'privado' } }));
    };
    assert.deepEqual(await lookupDni('01234567', fetcher), { dni: '01234567', name: 'ANA PEREZ RUIZ' });
    await assert.rejects(lookupDni('123', fetcher), /ocho dígitos/);
    await assert.rejects(lookupDni('12345678', fetcher), /manualmente/);
    await assert.rejects(lookupDni('01234567', async () => new Response('', { status: 429 })), /manualmente/);
    await assert.rejects(lookupDni('01234567', async () => { throw new Error('red'); }), /no respondió/);
  } finally { if (original === undefined) delete process.env.MIAPI_TOKEN; else process.env.MIAPI_TOKEN = original; }
});
