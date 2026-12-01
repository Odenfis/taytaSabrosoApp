import { AppError } from '../lib/utils.js';

/** El proveedor y sus respuestas quedan aislados de los formularios del POS. */
export async function lookupDni(dni: string, transport: typeof fetch = fetch) {
  if (!/^\d{8}$/.test(dni)) throw new AppError('El DNI debe tener ocho dígitos.', 400, 'INVALID_DNI');
  const token = process.env.MIAPI_TOKEN;
  if (!token) throw new AppError('La consulta de DNI no está configurada. Ingrese el nombre manualmente.', 503, 'LOOKUP_UNAVAILABLE');
  let response: Response;
  try {
    response = await transport(`https://miapi.cloud/v1/dni/${dni}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new AppError('La consulta de DNI no respondió. Ingrese el nombre manualmente.', 503, 'LOOKUP_UNAVAILABLE');
  }
  if (response.status === 404 || response.status === 422) throw new AppError('No se encontraron datos para este DNI. Verifique el número o ingrese el nombre manualmente.', 404, 'DNI_NOT_FOUND');
  if (!response.ok) throw new AppError('La consulta de DNI no está disponible. Ingrese el nombre manualmente.', 503, 'LOOKUP_UNAVAILABLE');
  let body: { success?: boolean; datos?: { dni?: string; nombres?: string; ape_paterno?: string; ape_materno?: string } };
  try { body = await response.json() as typeof body; } catch { throw new AppError('La consulta de DNI devolvió una respuesta inválida. Ingrese el nombre manualmente.', 503, 'LOOKUP_UNAVAILABLE'); }
  const data = body?.datos;
  if (!body?.success || data?.dni !== dni || !data.nombres?.trim() || !data.ape_paterno?.trim()) throw new AppError('No se obtuvo un nombre completo. Ingréselo manualmente.', 503, 'LOOKUP_UNAVAILABLE');
  const name = [data.nombres, data.ape_paterno, data.ape_materno].filter(Boolean).join(' ').trim();
  if (name.length > 200) throw new AppError('El nombre consultado es demasiado largo. Ingréselo manualmente.', 503, 'LOOKUP_UNAVAILABLE');
  return { dni, name };
}
