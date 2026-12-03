# Facturación de prueba: implementación y verificación

Actualizado el 2026-11-22. **No habilitado para producción.** El sistema anterior debe continuar emitiendo los comprobantes reales.

## Implementado

- Perfil versionado por empresa: emisor, establecimiento, series de prueba, tasa y vigencia. Cálculo entero por línea y ejemplos anonimizados al 10,5 %. La tasa definitiva debe confirmarse con el contador.
- Migraciones `0015` y `0016`: documentos inmutables y datos fiscales previos al cobro. Numeración separada de tickets, bloqueo SQL por empresa, exclusión por origen y petición, auditoría transaccional.
- Cobro directo: guardar en línea tipo/receptor antes del cobro; preparar después de que el servidor confirme el pago. El guardado fiscal tiene botón explícito y no sustituye el botón de cobrar. No se cambia el contrato firmado de pagos offline.
- Tickets de cuentas saldadas y Libro de Caja: preparación, estado y descargas PDF/XML/CDR. Cada cuenta mantiene su documento independiente de la cantidad de abonos. El servidor comprueba el origen saldado; una confirmación optimista/offline no basta.
- Configuración → Preparación fiscal (prueba): perfil, preparación posterior al cobro, firma/validación, envío aislado, estados y conciliación manual auditada. El laboratorio lista los últimos 100 orígenes de cada clase y 200 documentos; la consulta por origen desde caja no depende de ese límite.
- XML UBL 2.1, firma RSA-SHA256 con clave/certificado coincidentes y vigentes, comprobación criptográfica local y XSD con esquemas OASIS originales incluidos. `xmllint --nonet` impide descargar dependencias durante la validación. Esto no implementa todas las reglas tributarias de SUNAT.
- Transporte SOAP/ZIP con endpoint beta fijo, credenciales públicas MODDATOS, tiempo y tamaño limitados, sin redirecciones. La CDR debe corresponder al número y RUC; se rechazan entidades XML, estructuras ambiguas y archivos inesperados. Se admite la carpeta vacía que entrega beta.
- El envío se reserva antes de contactar a SUNAT. Concurrencia/reintentos no duplican el envío. Timeout, respuesta no interpretable o reinicio dejan resultado incierto; no hay reenvío automático. Un envío de más de un minuto puede recuperarse a ese estado.
- Conciliación: un administrador puede importar la respuesta SOAP beta recuperada. Se conserva la CDR y se identifica el resultado como **conciliación manual de prueba** en respuesta y auditoría. No constituye validación de firma de una CDR de producción. No se pueden reemplazar resultados definitivos por respuestas diferentes.
- Notas de prueba: crédito 07 causal 01 (anulación total) y débito 08 causal 02 (aumento), vinculadas a un documento beta aceptado; numeración independiente, firma/XSD, auditoría y reintentos. Solo una nota por documento original en esta etapa. No modifican la venta ni caja. Se validan códigos e importes del subconjunto soportado, sin afirmar cobertura tributaria completa.
- Solicitud administrativa de revisión de baja: conserva motivo y responsable con auditoría e idempotencia. Es una solicitud interna pendiente de reglas; no genera ni envía una baja a SUNAT.
- PDF fiscal: descarga, visor para impresión y compartir con alternativa de descarga desde el documento de venta o cuenta.
- XML firmado y CDR se almacenan en SQL; PDF se regenera desde el snapshot. Las anulaciones fiscales siguen bloqueadas: ninguna ruta de este módulo borra una venta ni declara anulado un comprobante.

## Activación y aislamiento

Por defecto `FISCAL_TEST_ENABLED` está deshabilitado. Habilitarlo solo tras aplicar las migraciones en la instalación destinada a pruebas. Esta entrega no aplica migraciones a la base operativa ni al cliente.

Certificados exclusivos de prueba fuera del repositorio: `FISCAL_TEST_KEYS_DIR`, archivos `<companyId>.key.pem` y `<companyId>.cert.pem`. Nunca configurar certificados reales para estas pruebas.

El envío desde API exige además `FISCAL_BETA_SEND_ENABLED=true` y una base temporal con nombre `tayta_users_test_<32 caracteres hex>` o `tayta_fiscal_test_<32 caracteres hex>`. El emisor y receptor del snapshot deben estar identificados como PRUEBA. No existe opción de endpoint productivo.

Para el ensayo externo independiente, `server/scripts/test-fiscal-beta.ts` requiere `FISCAL_BETA_LIVE=true` y dos RUC separados por coma en `FISCAL_BETA_TEST_RUCS`. Genera cuatro documentos completamente ficticios; no lee ventas ni la base. Conserva XML/respuestas en una carpeta temporal y elimina la clave privada al terminar. No usar para carga ni repetición automática.

## Verificaciones realizadas

- Servidor: 83 pruebas unitarias/HTTP aprobadas. Frontend: 81 pruebas aprobadas; TypeScript y compilaciones aprobadas.
- `npm run test:fiscal:sql --prefix server`: migraciones desde cero en base efímera, empresa/versiones, datos previos al cobro, rollback de auditoría, snapshots, firma/XSD, cuentas saldadas, numeración concurrente, envío concurrente/reintento, respuesta perdida, recuperación de envío interrumpido y conciliación idempotente.
- `npm run test:fiscal:sql --prefix server -- --browser`: Chrome contra SQL temporal, laboratorio, temas claro/oscuro y ancho estrecho; cobro directo con datos conservados tras error de conexión, un solo pago en SQL y mesa liberada, preparación posterior, visor PDF, compartir con descarga alternativa y recuperación de documento de cuenta desde Libro de Caja. Se corrigió una carrera: el ticket consulta periódicamente la confirmación del cobro antes de habilitar la preparación fiscal; dispone también de actualización manual. No se ha probado una impresora física ni compartir nativo en teléfonos.
- Suite existente `test:orders:sql -- --roles`: 31 escenarios SQL/API/realtime y 151 rechazos por permisos; jornada en dos empresas, pagos directos/divididos, caja, usuarios, archivo, cambios de rol y protección de caché aprobados.
- `npm run backup:verify --prefix server`: respaldo local restaurado en base temporal, migraciones 0015/0016 sobre la copia, DBCC CHECKDB y contenido de 31 tablas conservado. **Base original sin migrar.** Respaldo en SQL Server: `/var/opt/mssql/data/tayta_backup_d460eef29493466db050f56043f75895.bak`.
- Imagen `tayta-sabroso:fiscal-test` construida con esquemas y `libxml2-utils`, sin reemplazar contenedores del cliente. Contenedor efímero sin red verificó un XML firmado con los XSD empaquetados.

## Resultado externo SUNAT beta — 3 de noviembre de 2026

Con productos, receptores, dirección y certificado ficticios, en las ejecuciones posteriores del 3 de noviembre se observaron estos resultados:

| RUC | Factura FT99-1 | Boleta BT99-1 | Crédito FC99-1 | Débito FD99-1 |
| --- | --- | --- | --- | --- |
| 20613333755 | Código 0 | Código 0 | Código 0 | Código 0 |
| 20606766972 | Código 0 | Código 0 | Código 0 | Código 0 |

El HTTP 401 de las boletas en la primera ejecución no se reprodujo; no se ha determinado su causa. La aceptación posterior sustituye el pendiente de obtener una CDR de boleta. No se enviaron ventas reales ni certificados del cliente. Estos números no reservan series productivas.

Las respuestas beta contienen marcadores de certificado/clave no disponibles. Se verificaron correspondencia de documento/RUC y código, **no una firma CDR válida de producción**. Los archivos se generaron en carpetas temporales (`tayta-beta-kG3kAX` y `tayta-beta-NquxJK`), que pueden desaparecer al reiniciar; no son un archivo fiscal duradero ni se incorporaron documentos personales al repositorio. Los resultados se observaron durante las ejecuciones, no se recrearon constancias.

Para ensayar notas con el script independiente se añade `FISCAL_BETA_NOTES=true`; la ejecución ordinaria genera facturas y boletas. No repetir envíos como prueba de carga.

## Pendientes y límites reales

1. Resúmenes de boletas y comunicaciones de baja: generación y envío aún no implementados. La descarga oficial de esquemas SUNAT devuelve HTTP 403 (verificado nuevamente el 4 de noviembre); los XSD OASIS validan los documentos UBL soportados pero no sustituyen los esquemas SUNAT específicos. El WSDL beta distingue `sendSummary` y consulta por ticket `getStatus`; no debe confundirse con el envío individual ya probado.
2. Confirmar con el contador las reglas aplicables y ampliar los casos de notas, descuentos, crédito y tributos cuando correspondan. Actualmente solo se soportan operaciones gravadas, cantidades enteras, PEN, unidades NIU y las dos causales de nota indicadas. La solicitud de revisión de baja no anula una venta ni un comprobante.
3. Validación de la representación con el contador y pruebas de impresora física/compartir nativo en las terminales reales. El visor PDF y la descarga alternativa sí se comprobaron en Chrome.
4. Antes de activar producción: SEE/OSE por RUC, tasa/vigencia/redondeo, descuentos/crédito, establecimiento, series/correlativos reales, certificado y usuario SOL secundario, reglas de contingencia y primera emisión supervisada. La aceptación beta no sustituye estos requisitos. Producción continúa bloqueada.

## Camino a producción — revisión del 22 de noviembre de 2026

Comparación con comprobantes reales del sistema anterior (USQAY, FF01/BF01 de ambos RUC): UBL 2.1 generado con Greenter y firmado RSA-SHA1/C14N con el Certificado Digital Tributario de cada RUC (SEE-Del Contribuyente, vigente hasta abril de 2028). Tasa 10,5 % con desglose por línea; nuestro cálculo reproduce exactamente sus importes por línea. Su cabecera de IGV queda un céntimo por debajo de la suma de subtotales; el POS mantiene cabecera y líneas consistentes.

Decisiones: envío directo a SUNAT, **series nuevas** (propuesta FF02/BF02) y **piloto con El Tayta** antes de Sabroso Norte. Plan detallado F1–F8: preparación del XML, modelo productivo (migración aditiva 0022), credenciales fuera del repositorio, transporte productivo con `getStatusCdr`, emisión automática posterior al cobro, ticket de 80 mm con QR/hash, nota de crédito y luego bajas/resúmenes, y puesta en producción supervisada.

**F1 aplicada (solo código, sin migración ni cambio de flujos):** hora de emisión, leyenda 1000 con monto en letras, nombre comercial opcional, dirección del receptor, código de ítem opcional, boleta a «clientes varios» (`00000000`) limitada a S/ 700, firma configurable `rsa-sha256` (predeterminada) o `rsa-sha1` como el sistema anterior, utilidades de hash (DigestValue) y contenido del QR. Se retiró el desglose obsoleto al 18 % que no tenía usos. Prueba «golden» con los importes de dos comprobantes aceptados. La nota «DOCUMENTO DE PRUEBA» se mantiene en modo prueba.

Verificación de F1: `npm run test:fiscal:sql --prefix server` aprobada el 22 de noviembre en base temporal eliminada al terminar (los errores de auditoría del registro son los fallos forzados de las pruebas de rollback). Pendiente: nuevo ensayo beta con los campos añadidos.

**F2 aplicada (migración aditiva `0022_fiscal_production`):** tablas nuevas `FiscalProductionProfile` (configuración por empresa, `enabled` apagado por defecto) y `FiscalDocument` (comprobante real, con hash, intentos, próximo reintento y referencia para notas). No modifica tablas existentes ni las de prueba. Servicio `fiscal-production.service.ts` y rutas `/api/fiscal-production` (`status`, `profile`, `enabled`), solo con `FISCAL_PROD_ENABLED=true`. Compose lo fuerza a `false` hasta la puesta en producción supervisada.
- Perfil: el RUC debe coincidir con el de la empresa (la configuración inicial del cliente debe tener los RUC reales), series distintas para factura, boleta y sus notas de crédito, correlativo inicial por serie, tasa con vigencia y firma `rsa-sha256`/`rsa-sha1`. Activar exige tasa vigente.
- Después del primer comprobante no cambian RUC, establecimiento, series ni correlativos iniciales; teléfono y nombre comercial sí.
- Numeración `fiscal:<serie>`, separada de `fiscal-test:`; arranca en el correlativo inicial configurado.
- Verificado: migraciones en base temporal sin diferencias respecto del esquema para las tablas nuevas; `test:fiscal:sql` (prueba existente + nueva `fiscal-production.sql.ts`); `test:orders:sql -- --roles` (185 rechazos por permisos, flujos de ambas empresas y Chrome); `backup:verify` con 0022 sobre copia restaurada, CHECKDB y 40 tablas preservadas. La base de desarrollo original sigue sin 0022.

**F6 aplicada (representación impresa):** `server/src/lib/fiscal-representation.ts` genera desde el snapshot un PDF de **ticket de 80 mm** (largo ajustado al contenido) y un **PDF A4**, con el diseño de los comprobantes actuales: nombre comercial, razón social, RUC, dirección, teléfono, tipo y serie-correlativo, fecha y hora, cajero, cliente (se omite «clientes varios» en el ticket), detalle, operaciones gravadas, IGV, total, medios de pago, forma de pago, monto en letras, leyenda de representación impresa, enlace de consulta, QR vectorial con el formato SUNAT y hash. Producción exige el documento firmado; en prueba se imprime «PRUEBA - SIN VALIDEZ TRIBUTARIA», sin enlace ni QR si no está firmado. El laboratorio de pruebas usa el mismo diseño (`format=ticket` y A4) y el panel fiscal tiene «Ver ticket 80 mm / Imprimir». Dependencia nueva del servidor: `qrcode@1.5.4` (auditoría sin vulnerabilidades).
- Enlace de consulta impreso: página oficial `gob.pe/7311` (consultar la validez de un comprobante); la URL exacta del consultor SUNAT no se pudo confirmar. Confirmar con el contador si prefiere otra.
- Verificado: los QR de las muestras se decodificaron con el contenido esperado; 101 pruebas del servidor, 83 del frontend, suite fiscal SQL con navegador (el ticket abre en el visor) y revisión visual de ticket y A4. Pendiente: impresión física en la térmica del cliente (papel 80 mm, escala 100 %) y que `cashier`/`payments` se llenen al emitir (F5).

**F5 aplicada (emisión posterior al cobro, sin firma ni envío todavía):** `fiscal-emission.service.ts` prepara un comprobante por venta cobrada (sin cuentas) o por cuenta por comensal saldada. No modifica los servicios de cobro: lee lo ya cobrado en su propia transacción.
- **Solo cobros posteriores a la activación** (`enabledAt`, nueva columna en 0022; se fija al activar). Las ventas anteriores corresponden al sistema anterior y nunca se toman: evita doble emisión.
- Ciclo automático cada 30 s en el servidor (solo con `FISCAL_PROD_ENABLED=true`), con margen tras el cobro (`FISCAL_EMISSION_GRACE_SECONDS`, 180 s) para completar datos de factura; «Emitir ahora» desde el ticket. Idempotente por venta/cuenta; numeración bajo bloqueo por empresa.
- Cliente: datos guardados en el panel «Comprobante electrónico» (antes o después del cobro) → datos pedidos en la cuenta por comensal → boleta a «CLIENTES VARIOS». Factura sin RUC o boleta > S/ 700 sin DNI quedan en «Cobros sin comprobante» con su motivo; al completar los datos se emiten.
- El snapshot guarda hora del cobro, cajero (auditoría del cobro) y medios de pago (transacciones); totales que no cuadran o cantidades no enteras quedan para revisión.
- Interfaz: panel «Comprobante electrónico» en pantalla de cobro, ticket, cuenta por comensal y Libro de Caja («Comprobante»); pestaña de administración «Facturación electrónica» (perfil, activar/apagar con confirmación, pendientes con motivo, últimos comprobantes). Todo oculto si el servidor o la empresa no tienen la emisión activa.
- Los documentos quedan en `prepared` hasta F3/F4 (firma con el certificado del cliente y envío a SUNAT). La impresión del comprobante requiere la firma.
- Verificado: suite `fiscal-emission.sql.ts` (activación, margen, clientes varios, factura por datos previos y por cuenta, pagos y cajero, pendientes, concurrencia, apagado, cobros intactos); prueba de navegador con la emisión encendida (configurar, activar, pedir factura, cobrar, «Emitir ahora», seguimiento); regresión completa de pedidos/roles (190 rechazos por permisos) y `backup:verify`. Se corrigieron durante la prueba una respuesta tardía que mostraba el RUC de otra empresa y la espera de confirmación del cobro en el ticket.
- Corregido después: el ticket interno, la comanda y la pantalla de cobro calculaban y rotulaban el IGV al 18 %. Ahora el desglose usa 10,5 % por línea (`orderTotals.ts`, cliente y servidor), igual que el comprobante; el rótulo sale de los montos guardados, así un ticket anterior reimpreso sigue diciendo 18 %. Compras a proveedores siguen al 18 %. El total cobrado no cambia.

**F7 aplicada (nota de crédito 07 de producción, sin envío todavía):** `fiscal-credit.service.ts`. Solo notas por el total del comprobante; sin notas de débito ni devoluciones parciales. No toca venta, caja ni pagos.
- **Corregir comprobante** (permiso `fiscal.correct`: Jefe de restaurante y Administrador; el Cajero no, decidido el 2026-11-22), desde el panel del ticket o del Libro de Caja: nota de crédito por el total (motivo 01 «Anulación de la operación» o 02 «Error en el RUC», solo facturas) y comprobante nuevo con los mismos importes y medios de pago, fechado el día de la corrección. Caso típico: salió boleta a «clientes varios» y el cliente pide factura. No altera la recaudación. «Emitir nuevo comprobante» usa la misma ruta y el mismo permiso. El Cajero conserva `payments.correct` solo para «Corregir medio de pago» en el Libro de Caja.
- **Anular con nota de crédito** (solo Administrador, `security.manage`), desde Configuración → Facturación electrónica: motivos 01, 02 (facturas) o 06 «Devolución total», sin comprobante de reemplazo. Devolver el dinero sigue siendo un movimiento de caja aparte.
- Un comprobante anulado o rechazado por SUNAT puede reemplazarse con «Emitir nuevo comprobante» sin otra nota (un rechazado no tiene validez y no lleva nota).
- Series FC02 (notas de facturas) y BC02 (notas de boletas) del perfil. Una nota por comprobante; cada corrección deja el anterior como historial (`sourceKey` `order:…#02`, `#03`…, hasta 99) y la venta muestra siempre el vigente. La emisión automática no duplica.
- Reintentos con la misma clave no duplican; datos distintos con la misma clave se rechazan; corregir un comprobante ya reemplazado se rechaza (`FISCAL_NOT_CURRENT`).
- **Orden de envío para F4:** el original debe estar aceptado antes de enviar su nota, y la nota antes del reemplazo. Las notas también quedan en `prepared`.
- Verificado: suite `fiscal-credit.sql.ts` (boleta→factura, RUC erróneo, anulación sin reemplazo, reemisión, rechazado sin nota, idempotencia concurrente, aislamiento entre empresas, XML `CreditNote` y representación con «Documento que modifica»); prueba de navegador extendida (corrección desde el ticket y anulación desde Configuración); regresión de pedidos/roles con 194 rechazos por permisos (incluye las dos rutas nuevas).
- **Permisos ajustados el 2026-11-22:** nuevo permiso `fiscal.correct` (Jefe de restaurante y Administrador) para `POST /api/fiscal-production/documents/:id/correction` y el botón del panel «Comprobante electrónico». El Cajero ya no ve «Corregir comprobante» ni «Emitir nuevo comprobante» y la API le responde 403; mantiene estado, «Actualizar estado» e impresión. Sin migración. Verificado: 101 pruebas del servidor (con aserciones del permiso nuevo), pruebas frontend, TypeScript y compilaciones; regresión de pedidos/roles en SQL temporal y Chrome con 195 rechazos por permisos (uno más: Cajero en la corrección); suite fiscal SQL completa, incluida `fiscal-credit.sql.ts`. Bases temporales eliminadas.
- **Para el contador:** confirmar motivos admitidos (01, 02, 06) y el uso de nota de crédito en lugar de comunicación de baja (RA) y resumen diario (RC). RA/RC no están implementados; se agregarán si el contador los requiere.

**Certificados recibidos (2026-12-01):** CDT «USO TRIBUTARIO» emitidos por ECEP-RENIEC CA Class 1 II, RSA 2048, clave coincidente. El Tayta (20613333755) vigente hasta 28-abr-2028; Sabroso Norte (20606766972) hasta 29-abr-2028. Son `.p12` con cifrado antiguo (RC2-40): OpenSSL 3 los abre solo con `-legacy`. Convertidos con `server/scripts/fiscal-import-cert.ts` a `~/.tayta-secrets/fiscal/keys/` (clave PKCS#8 cifrada AES-256 con contraseña propia del servidor, permisos 600; `.p12` copiados a `~/.tayta-secrets/fiscal/p12/`). Nada de esto está en el repositorio.

**F3 y F4 aplicadas (2026-12-01, rama `feature/facturacion-f3-f4`, sin migración):**
- `fiscal-credentials.ts`: carga `<RUC>.cert.pem`/`<RUC>.key.pem` de `FISCAL_PROD_KEYS_DIR` (contraseña `FISCAL_PROD_KEY_PASSPHRASE`); exige que el RUC figure en el certificado, vigencia y coincidencia de la clave. Usuario SOL por `FISCAL_SOL_<RUC>_USER/PASSWORD` (solo producción; beta usa MODDATOS).
- `fiscal-transport.ts`: `sendBill` y `getStatusCdr` con endpoints fijos beta/producción. Clasifica: CDR 0 o 4000+ aceptado; 2000–3999 rechazado; 1033 incierto (consultar); 0100/0109/013x/020x reintento; resto de 0100–1999 revisión (no recibido).
- `fiscal-sunat.service.ts`: `prepared → signed → sending → accepted/rejected/outcome_unknown/review_required`. Reserva antes de la red; concurrencia sin doble envío; reinicio a mitad de envío → incierto; incierto en producción → `getStatusCdr` automático (si SUNAT no lo tiene, vuelve a la cola); reintentos con espera 1/5/15/30/60 min. Orden obligatorio original → nota → reemplazo. El ciclo de 30 s encadena preparar → firmar → enviar.
- `FISCAL_PROD_TARGET=beta|production` obligatorio para enviar (sin valor solo firma). Beta se niega con `NODE_ENV=production`; producción se niega en una base que tuvo envíos beta.
- Rutas: `GET /delivery` (Administrador), `POST /documents/:id/deliver` (caja), `POST /documents/:id/retry` (`fiscal.correct`), `GET /documents/:id/file?format=ticket|a4|xml|cdr`.
- Interfaz: panel «Comprobante electrónico» con ticket 80 mm/A4, compartir, XML, CDR, «Enviar ahora a SUNAT», «Reintentar envío» y distintivo BETA; «Emitir ahora» firma y envía en el acto. Configuración → Facturación electrónica muestra destino, certificado (vence, alerta < 60 días), usuario SOL y conteo por estado.
- Verificado: 106 pruebas del servidor (nuevas `fiscal-sunat.test.ts`), 85 frontend, TypeScript y compilaciones; suite fiscal SQL con navegador (nueva `fiscal-sunat.sql.ts` con SUNAT simulado: orden, reintentos, incierto→consulta, concurrencia, aislamiento beta/producción, sin certificado) y regresión de pedidos/roles en Chrome.

**Prueba desde el sistema contra SUNAT beta con los certificados reales (2026-12-01):** copia aislada de la base de desarrollo (`tayta_fiscal_test_48d9e72bf3214750bd464b5dda2e33c7`, con los RUC reales solo en esa copia), servidor con `FISCAL_PROD_TARGET=beta`. Recorrido por la interfaz: configurar y activar ambas empresas, cobrar mesas y «Emitir ahora».

| Empresa | Comprobante | Caso | Resultado SUNAT beta |
|---|---|---|---|
| El Tayta | BF02-1 | Boleta a clientes varios | Código 0, CDR recibida |
| El Tayta | BC02-1 | Nota de crédito de BF02-1 (cliente pide factura) | Código 0 |
| El Tayta | FF02-1 | Factura de reemplazo | Código 0 |
| El Tayta | FF02-2 | Factura pedida antes del cobro | Código 0 |
| Sabroso Norte | BF02-1 | Boleta a clientes varios | Código 0 |

Los comprobantes que se emitan en demostraciones posteriores sobre la misma copia (siguientes: El Tayta BF02-2/FF02-3, Sabroso Norte BF02-2/FF02-1) deben agregarse a esta tabla.

Orden real de envío: BF02-1 → BC02-1 → FF02-1 → FF02-2. Firma RSA-SHA256 con el CDT real; ticket de 80 mm y A4 con QR y hash generados (marcados PRUEBA por ser beta). Cobros únicos; caja sin cambios. No se envió nada a producción.

**Pendiente para producción (F8):** usuario SOL secundario de cada RUC (#2), fecha de corte (#5, por definir), tasa 2027 (#11, el perfil vence el 31-dic-2026) y revisión del contador. Luego: montar certificados en el servidor del cliente (ver `deploy/client/README.md`), `FISCAL_PROD_TARGET=production` y una primera emisión supervisada de El Tayta verificada en el consultor SUNAT. No se valida la firma de la CDR de producción (solo documento/RUC/código).

### Seguimiento de lo que debe entregar el cliente

Lista única para seguimiento. Consultas enviadas al cliente el 2026-11-22. El 2026-12-01 el cliente confirmó #3 y #4; las preguntas del contador (#11–#14, #16, #17) se enviaron a contabilidad y están en espera. Marcar ✅ al recibir y anotar la fecha. Las credenciales se entregan en persona o por canal seguro: nunca por correo, chat ni repositorio.

**Dueño del negocio / quien administra SOL** (por empresa)

| # | Qué | Bloquea | El Tayta (JCKAM 20613333755) | El Sabroso (Sabroso Norte 20606766972) |
|---|-----|---------|------|------|
| 1 | Certificado Digital Tributario `.pfx` y su contraseña (lo tiene USQAY o quien lo generó; si no aparece, generar uno nuevo en SOL) | F3 firma | ✅ 2026-12-01 (CDT RENIEC, vence 28-abr-2028, clave coincide) | ✅ 2026-12-01 (CDT RENIEC, vence 29-abr-2028, clave coincide) |
| 2 | Usuario SOL secundario con permiso de envío de comprobantes (usuario y clave; no el principal) | F4 envío | ⏳ | ⏳ |
| 3 | Confirmar en SOL que no hay OSE asignada | F4 envío | ✅ 2026-12-01: sin OSE | ✅ 2026-12-01: sin OSE |
| 4 | Aprobar series nuevas FF02/BF02 y notas FC02/BC02 | Configuración | ✅ 2026-12-01: aprobadas | ✅ 2026-12-01: aprobadas |
| 5 | Fecha de corte con USQAY (desde cuándo emite el POS) | F8 piloto | ⏳ por definir (confirmado pendiente 2026-12-01) | ⏳ (después del piloto) |
| 6 | Datos del ticket: nombre comercial, dirección corta y teléfono (los tickets muestran 917877253 / 924404277, distintos a la ficha RUC) | Configuración | ⏳ | ⏳ |
| 7 | Logo para el ticket (opcional) | — | ⏳ | ⏳ |
| 8 | Internet estable en el servidor | F4 envío | ⏳ | |
| 9 | Prueba de impresión en la térmica real (papel 80 mm, escala 100 %) | F8 piloto | ⏳ | |
| 10 | Acceso a USQAY para consultar históricos tras el reemplazo | F8 cierre | ⏳ | ⏳ |

**Contador** (aplica a ambas empresas)

| # | Pregunta | Bloquea | Estado |
|---|----------|---------|--------|
| 11 | Confirmar la tasa de 10,5 % y **la tasa desde el 1 de enero de 2027** (cambiar en el perfil y en `RESTAURANT_IGV_BASIS_POINTS`) | Antes del 2027-01-01 | ⏳ |
| 12 | Productos fuera de la tasa especial (bebidas alcohólicas, para llevar, delivery) | Configuración | ⏳ |
| 13 | Plazo de envío a SUNAT que debe cumplirse | F4 | ⏳ |
| 14 | Anulaciones: ¿bastan las notas de crédito con motivos 01, 02 y 06, o también se necesita comunicación de baja (RA) y resumen diario (RC)? | F7 ampliación | ⏳ |
| 15 | ¿Caja puede «Corregir comprobante» (nota de crédito más reemisión) o solo el administrador? | Permisos | ✅ 2026-11-22: solo Jefe de restaurante y Administrador (decisión del cliente) |
| 16 | Ventas a crédito, descuentos, cortesías | Alcance | ⏳ |
| 17 | Revisar el ticket de 80 mm y el A4 (contenido y leyendas) y el enlace de consulta impreso (`gob.pe/7311`) | F8 piloto | ⏳ |

## Fuentes técnicas

- SUNAT, pautas beta: https://orientacion.sunat.gob.pe/12-pautas-servicio-beta
- SUNAT, guías/esquemas/reglas: https://cpe.sunat.gob.pe/guias-y-manuales
- OASIS UBL 2.1: https://docs.oasis-open.org/ubl/os-UBL-2.1/UBL-2.1.zip

La descarga de XSD desde SUNAT respondió HTTP 403; se incorporaron los esquemas oficiales de OASIS. Su fuente y SHA-256 del archivo original constan en `server/resources/ubl21/README.md`.

### Base de desarrollo unificada (2026-12-01)

A pedido del usuario se dejó un solo espacio de trabajo en esta PC. La copia aislada `tayta_fiscal_test_48d9…` (desarrollo + configuración fiscal con RUC reales + demo beta) se renombró a `TaytaSabroso`; la base anterior quedó como `TaytaSabroso_antes_fiscal_20261201` (21 migraciones, RUC ficticios), con respaldo verificado `/var/opt/mssql/data/TaytaSabroso_antes_unificar_20261201.bak` (COPY_ONLY, CHECKSUM, `RESTORE VERIFYONLY`). `server/.env` (ignorado por Git) tiene ahora `FISCAL_PROD_ENABLED=true`, `FISCAL_PROD_TARGET=beta`, carpeta y contraseña de claves; se arranca con `npm run dev:all` sin variables extra. El acceso de administrador fiscal es el usuario «Admin Beta SUNAT».

Verificado: `prisma migrate status` al día (22), login del administrador, `/api/fiscal-production/delivery` con destino beta, ambos certificados cargados (vencen abr-2028) y 5 + 1 comprobantes aceptados. **Esta base tuvo envíos beta: el sistema rechazará `FISCAL_PROD_TARGET=production` en ella.** La producción corresponde a la base del cliente (F8).

### Rediseño visual del comprobante electrónico (2026-12-02)

Panel «Comprobante electrónico» rediseñado para modo claro y oscuro con los tokens existentes:
- Distintivo BETA legible (antes ámbar oscuro sobre ámbar oscuro en claro).
- Control segmentado Boleta | Factura y tipografía del POS (etiquetas de 12 px, campos de 14 px).
- Estado como píldora con icono por tono; «Imprimir ticket 80 mm» como acción principal; PDF A4, Compartir, XML y CDR como secundarias con icono; «Corregir comprobante» como acción discreta.
- Mensajes de error y de éxito diferenciados.

Cambios por pantalla:
- **Cobro**: el panel pasa al inicio de la columna derecha y el botón «Confirmar Pago» queda fijo al pie. **Se retiró «Guardar datos»**: los datos se guardan al confirmar el pago (`saveIfNeeded`, solo si cambiaron; si falla se pide confirmación para cobrar igual y se completan en el ticket).
- **Pago completado**: dos columnas desde 768 px (comprobante a la izquierda, ticket interno a la derecha) con pie fijo; en pantallas estrechas el comprobante va primero.
- **Libro de Caja**: diálogo con encabezado (hora, detalle e importe), X, Escape y clic fuera.

Verificado: TypeScript, 89 pruebas frontend (nuevas en `tests/fiscalReceipt.test.ts`), compilación y recorrido en Chrome (claro/oscuro, 390, 1366 y 1920 px). Comprobantes beta emitidos en el recorrido, todos con código 0: El Tayta FF02-3 (factura con RUC ingresado en Cobro sin pulsar guardar), BF02-5 y BF02-6. BF02-2 a BF02-4 los emitió el usuario en sus pruebas.
