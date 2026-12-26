## 2026-12-26 — Entrega preparada: unidades y platos repetidos

Reúne los dos cambios de abajo. Guía: `deploy/client/ACTUALIZACION-UNIDADES.md`. Sin migraciones: el cliente sigue en 23.

- El `Dockerfile` copia uno por uno los archivos compartidos entre servidor y cliente; faltaba `unit-correction.ts` y la construcción habría fallado en el equipo del cliente. Si se comparte otro archivo de `server/src/lib` con `src/`, hay que añadirlo allí.
- Validación de la entrega: imagen Docker construida (23 migraciones y pantalla nueva dentro), suites SQL de pedidos con recorrido de roles en Chrome, productos y transformaciones.
- `test:users:sql` fallaba desde antes (también en `432ac71`): usaba una empresa que no existía en la base temporal y el cierre de turno la rechazaba antes de comprobar el identificador repetido. Corregida solo la prueba, después de la entrega `16ca873`: cubre ambos casos y la suite pasa completa. Publicar este cambio **después** de actualizar al cliente, porque el `.bat` exige que `main` coincida con el hash entregado.
- **Pendiente:** ejecutar `actualizar-cliente.bat` en el cliente y seguir la aceptación de la guía.

## 2026-12-26 — Platos repetidos después de enviar a cocina

Agregar otra unidad de un plato ya despachado (desde el menú o con «+») sumaba a la línea `en_cocina`, y el siguiente envío no descontaba sus insumos. Ahora las unidades nuevas abren una línea `agregado` propia, con el precio que ya tenía la comanda, y se descuentan al enviarlas. El cobro queda bloqueado hasta despacharlas, como con cualquier plato pendiente.

- Servidor: `addItemToOrder` y `updateItemQuantity` (`order.service.ts`). La línea creada con «+» usa el `clientOpId` como id, igual que el equipo. Sin migración.
- Cliente: misma regla en `src/lib/orderItems.ts`. El descuento local al enviar cuenta solo lo pendiente (antes volvía a restar toda la comanda hasta sincronizar). La comanda muestra lo pendiente al final.
- Un plato repetido aparece en dos líneas en la comanda y en la cuenta; el total no cambia.
- No se corrige el stock de ventas anteriores: requiere conteo físico y ajuste de Kardex.
- Validación: suite SQL de pedidos con un escenario nuevo, recorrido en Chrome (menú, «+», «−» y segundo envío), 108 pruebas de servidor y 108 de frontend, TypeScript y compilación. No se probó el recorrido offline en navegador.

## 2026-12-26 — Corregir la unidad de medida de un insumo ya usado

Pedido del usuario: corregir el error humano de crear un insumo con la unidad equivocada cuando ya tiene platos. Decisiones: solo Administrador (el global si es compartido) y conteo físico obligatorio si hubo ventas. Detalle en `insumos-edicion-baja.md`.

**Verificado:** TypeScript, 108 pruebas del servidor y 105 del frontend, compilación, 26 escenarios SQL/HTTP de insumos (8 nuevos), suites SQL de pedidos, productos, transformaciones y vales, y recorrido en Chrome (claro/oscuro, 390 y 1366 px). Todo en bases aisladas. Sin migración.

## 2026-12-10 — Cliente actualizado con categorías administrables (`432ac71`)

El usuario informó que la actualización en el equipo del cliente (`D:\SistemaWeb\taytaSabrosoApp`) terminó **correctamente**: venía de `18d17c0` (22 migraciones) y ahora tiene `432ac71` con `0023_product_categories` aplicada.

**Incidencias durante la entrega**
- **Primera ejecución del `.bat`: «main no coincide con el commit validado».** El commit `432ac71` («update maestro categorias») solo estaba en la rama local `feature/facturacion-f3-f4` de la PC de desarrollo; `origin/main` seguía en `18d17c0`. El script se detuvo antes de construir o detener servicios, sin cambios en la instalación.
- **`git push` desde el equipo del cliente: 403.** Ese equipo usa la cuenta de GitHub `UsqayPeru`, que solo tiene lectura sobre `Odenfis/taytaSabrosoApp`. Es lo esperado: el cliente solo descarga con `git pull`.
- Solución: desde la PC de desarrollo, `main` avanzó por fast-forward a `432ac71` y se publicaron `main` y `feature/facturacion-f3-f4`. Luego el `.bat` se ejecutó con el hash completo.

**Para próximas entregas**
1. Integrar en `main` y hacer push **desde la PC de desarrollo**.
2. Verificar en GitHub que `origin/main` contiene el commit.
3. Pasar al `.bat` el hash completo de 40 caracteres.
4. Nunca hacer push desde el equipo del cliente.

**Estado:** cliente en `432ac71`, 23 migraciones, facturación electrónica sigue apagada. No se adjuntó la salida del `.bat` ni de `migrate status`; el usuario confirmó el resultado verbalmente. La PC de desarrollo quedó en la rama `main`.

## 2026-12-10 — Categorías de productos administrables (migración 0023)

Pedido del usuario: el cliente quiere crear categorías nuevas. Antes eran cinco valores fijos en el código (`z.enum` del servidor, tipo `ProductCategory`, `PRODUCT_CATEGORIES` y una lista propia en Toma de pedido). En la base, `productos.categoria` y `recetas.categoria` siempre fueron texto sin CHECK ni FK.

**Decisiones**
- Catálogo **global** (ambas empresas). El **código es estable** y es lo que guardan productos y recetas: renombrar solo cambia el nombre. Las nuevas reciben un código generado del nombre (sin tildes, `_`, máximo 20, con sufijo si se repite).
- Sin borrado físico. **Desactivar** solo se permite sin productos que la usen. Un producto puede conservar una categoría ya desactivada, pero no se le puede asignar una inactiva.
- Permisos:
  - Leer: `products.sale_read`.
  - Crear: `products.manage`.
  - Renombrar, ordenar y desactivar: además, un usuario **sin restricción de empresa**, porque afecta a ambas (el servidor responde 403).
- El mantenimiento requiere conexión. La lista queda en caché local para el POS sin red, con las cinco originales como respaldo.

**Implementación**
- Migración `0023_product_categories`: transaccional, solo `CREATE TABLE categorias_producto` e `INSERT`.
  - Las cinco categorías en el orden de las pestañas (Platos de fondo, Entradas, Brasas, Bebidas, Postres).
  - Cualquier otro código ya presente en productos o recetas.
  - Modelo `ProductCategory` en Prisma y tabla en `db/modeladobase.dbml`.
- Servidor:
  - `product-category.service.ts` (crear, editar con `version`, ordenar, auditoría `ambas`, evento `productCategory:changed`).
  - `assertActiveCategory` en altas y cambios de categoría de producto y ficha.
  - Rutas `GET/POST /catalogs/product-categories`, `POST …/order` y `PATCH …/:code`, declaradas en `route-permissions` y `offline-actions`.
- Frontend:
  - `src/lib/productCategories.ts`: store con caché y recarga por tiempo real.
  - Botón **Categorías** junto a «Nuevo producto» y `ProductCategoriesModal.tsx` (con `Dialog`, `Notice` y `Pill`; `Dialog` admite `size="lg"`).
  - Las pestañas de Toma de pedido y los selectores de Productos y Recetas salen del catálogo.
  - «Platos de Fondo» en el POS pasa a decir «Platos de fondo», como en Productos.
- Los scripts SQL que usan `db push` (productos, pedidos, insumos y mesas) cargan las categorías con los INSERT de la propia migración (`server/scripts/seed-product-categories.mjs`).

**Verificación**
- Lint, 102 pruebas frontend y 108 del servidor (nuevas: código, validación y lista dinámica). Compilaciones del frontend y del servidor.
- `test:products:sql`: 19 pruebas, 6 nuevas (catálogo inicial, alta, nombre duplicado, renombre sin tocar productos, bloqueo en uso, inactiva, orden y HTTP con 403 para Jefe con empresa asignada).
- Pasaron también insumos, mesas y `test:orders:sql -- --roles`, que incluye las denegaciones de las nuevas rutas para Cajero y Mesero.
- Ensayo de la migración sobre una base temporal en 0022 con datos:
  - `migrate status` mostraba solo 0023 pendiente.
  - `productos` tenía las mismas filas y el mismo checksum antes y después.
  - Un código ajeno («Especiales») quedó registrado.
  - El esquema de la tabla nueva coincide con Prisma; el diff restante son nombres de índices antiguos que ya diferían.
- 0023 aplicada a la base de desarrollo `TaytaSabroso`: 23 migraciones y 5 categorías, sin tocar productos.
- Recorrido con Playwright sobre una base aislada, en claro y oscuro, a 1366 y 390 px:
  - Alta, bloqueo de desactivación en uso, renombre y orden.
  - La categoría nueva aparece en el formulario y en las pestañas de Toma de pedido, filtrando sus productos.
  - Sin errores de página.

**Para el cliente:** guía `deploy/client/ACTUALIZACION-CATEGORIAS.md`. Mismo `actualizar-cliente.bat` y respaldo; después, `migrate status` debe mostrar 23 migraciones. Para volver atrás basta la imagen anterior, porque la versión previa ignora la tabla nueva.

## 2026-12-09 — Cliente actualizado a la primera versión (`18d17c0`)

El usuario informó que la actualización en el equipo del cliente (`DESKTOP-P05RGN4`, `D:\SistemaWeb\taytaSabrosoApp`) terminó **con éxito**.

**Estado previo (evidencia del usuario)**
- Commit `7a76b9a` (porciones, 2026-11-17) en `main`, árbol limpio y al día con `origin/main`. La actualización por porciones sí se había instalado.
- Imagen `tayta-sabroso:local` (`09377e16f4df`, de hace 2 semanas). App sana y Caddy publicando en `8443`.
- `prisma migrate status`: 19 migraciones, al día. Solo faltaban **0020, 0021 y 0022**.

**Incidencia durante la instalación**
- La primera ejecución del `.bat` falló al construir la imagen. Dentro de Docker, `apt-get` recibió «Connection refused» de `deb.debian.org:80`; Docker Hub y `npm ci` (HTTPS) sí funcionaron.
- Desde Windows, `curl.exe -I http://deb.debian.org/debian/` respondió 200, así que el fallo estaba en la red de Docker Desktop o fue un corte momentáneo.
- El `.bat` se detuvo antes de detener servicios, sin cambios en base ni app. En un intento posterior la construcción pasó; la causa exacta no quedó registrada.
- El transcript `D:\Respaldos\actualizacion-20261209.log` solo cubre el intento fallido. No se adjuntó la salida del intento exitoso.

**Después de migrar**
- Informe de mesas: `already_configured` antes y después, sin aplicar y sin conflictos, secuencia 36 y 43 mesas.
  - Había 1 pedido activo, en la mesa 01 (ocupada), durante la ventana de mantenimiento.
  - «Jardâ”œÂ¡n» en el JSON es un problema de codificación de la redirección `>` de PowerShell 5.1, no de los datos.
- Consulta de DNI en «Adelanto a trabajador»: la app decía «no está configurada». El token respondió 200 desde Windows y el contenedor tiene salida a internet (`OK 200`), así que el contenedor arrancó sin `MIAPI_TOKEN`. Corrección indicada: agregarlo en `deploy\client\app.env` y recrear `app` con `up -d --force-recreate`. El token quedó escrito en la conversación: renovarlo.

**Pendiente de evidencia:** `migrate status` posterior (22 al día), ID de la imagen `release-18d17c0…`, informe de stock negativo, resultado de la aceptación en terminales y confirmación de la consulta de DNI.

## 2026-12-09 — Preparación de la primera versión para el cliente

Pedido del usuario: dejar lista una primera versión completa para actualizar hoy al cliente, que tiene una versión antigua y solo ha cargado productos, recetas e información general (empresas, cuentas bancarias, medios de pago). Decisiones del usuario: **facturación electrónica instalada pero apagada** (la base del cliente no debe enviar nunca a SUNAT beta para poder pasar a producción), **migrar la base actual** con respaldo previo, verificar la versión instalada en el equipo del cliente e integrar la rama en `main` con push.

**Repositorio**
- `deploy/client/ACTUALIZACION-PORCIONES.md` pasa a `ACTUALIZACION-PRIMERA-VERSION.md`: identificación de commit, imagen y migraciones del cliente (puede estar entre 0007 y 0019), limpieza de cambios locales (puerto 8443), respaldo COPY_ONLY/CHECKSUM, `.bat`, `APP_VERSION`, informes de mesas y existencias negativas tras migrar y recuperación con la imagen anterior etiquetada.
- `README.md`, `ROLES.md` y `ACEPTACION-PRUEBAS.md`: las tres banderas fiscales forzadas a false, sin panel ni pestaña fiscal, datos previos presentes, IGV 10,5 % del ticket interno y adelanto a trabajador.
- `app.env.example`: líneas SOL de ambos RUC y aviso sobre beta. `.gitignore` y `.dockerignore` excluyen `*.p12`, `*.pfx`, `*.pem` y `fiscal-keys/`.

**Verificación**
- Lint, 99 pruebas frontend, 106 del servidor y ambas compilaciones.
- Ensayo de migración con el respaldo del 2026-10-26 (`TaytaSabroso_before_igv_20261026.bak`, 6 migraciones) restaurado en una base temporal: `migrate deploy` aplicó 0007–0022, `migrate status` al día (22) y `report-user-roles --check` con código 0. Las 25 tablas originales tienen las mismas filas y el mismo checksum antes y después. Bases temporales eliminadas.
- Las migraciones 0008–0022 no contienen `DELETE`, `DROP`, `UPDATE`, `TRUNCATE` ni renombres.
- El código no cambió desde las suites SQL/Chrome del 2026-12-02; no se repitieron.

**Pendiente en el cliente:** identificar versión y migraciones, respaldo verificado, `actualizar-cliente.bat` (primera ejecución real en Windows), informes de mesas/stock, aceptación en terminales y registro de commit, imagen y `migrate status`. La activación fiscal (F8) sigue esperando usuario SOL secundario, fecha de corte con USQAY y tasa 2027.

## 2026-12-02 — Rediseño visual de Transformaciones y Sobres de ahorro

Pedido del usuario: antes de entregar al cliente, que Transformaciones y Sobres se vean como parte del diseño oficial del POS y sean más cómodos de usar. Solo cambia la interfaz; API, permisos, cálculo (`portion-math`), idempotencia (claves locales, `previewHash`, recuperación de pendientes) y validaciones siguen igual. Sin migración.

**Base común**
- `src/lib/uiTone.ts`: tonos (`TONES`, ahora también usados por `fiscalReceipt.ts`), botones, campos, segmentado y rellenos de barras, solo con tokens del tema.
- `src/components/ui.tsx`: `Icon`, `Notice` (aviso con tono y `role` correcto), `Pill`, `StatCard` (tarjeta KPI del Libro de Caja), `Meter`, `Dialog` (X, Escape, foco atrapado y clic fuera) y `EmptyState`.

**Transformaciones (`TransformationsPanel.tsx` + `transformations/parts.tsx`)**
- Encabezado compacto con el segmentado Ejecutar | Fichas | Historial y «Actualizar» en la misma franja.
- Ejecutar en 3 pasos numerados:
  1. Ficha y consumo: tarjeta del insumo base con disponible, costo y barra de uso del stock.
  2. Resultados: fila compacta porciones × equivalencia con el total; el campo ajustado se resalta y muestra la propuesta.
  3. Merma y balance: barra apilada (resultados, merma en ámbar, faltante en rojo) con estado «Balance cuadrado».
- Columna de revisión fija: estimación en vivo (útil, merma, rendimiento), lista de requisitos que explica por qué no se puede calcular y el botón «Calcular rendimiento y costo». Tras calcular, KPI con tono, rendimiento con barra y «Confirmar transformación».
- Fichas en tarjetas con píldoras (Activa, Versión, Requiere conversión) y editor por secciones con barra del lote de referencia. Historial con píldora de rendimiento, página actual y detalle a la derecha en pantallas anchas.
- Diálogos «Recalcular propuestas» y «Eliminar ficha» con el diálogo común.
- Reglas puras en `src/lib/transformationView.ts` (`balanceSegments`, `stockUsage`, `readiness`, `estimatedYield`, `yieldTone`).

**Sobres de ahorro (`EnvelopeScreen.tsx`)**
- Encabezado oficial (icono, título de marca, empresa) con KPI: caja confirmada (ámbar sin turno), efectivo en sobres y sobres activos.
- Tarjetas de sobre con alcancía, saldo en dorado, proporción sobre el total y acciones rápidas «Depositar» / «Retirar» que preparan la transferencia y llevan el foco al importe. Inactivos atenuados con píldora.
- Transferencia: origen y destino con «Disponible», botón ⇄, importe con prefijo S/, vista previa «Después de la transferencia» y avisos (mismo origen y destino, importe mayor al saldo, sin turno). El servidor sigue validando.
- «Eliminar» usa un diálogo propio en lugar de `window.confirm`. Mensajes con tono (éxito verde, error rojo, sin conexión ámbar).
- Historial como línea de tiempo con icono por tipo, «Limpiar filtros» e indicador de página.
- Reglas puras en `src/lib/envelopeView.ts` (`transferPreview` en céntimos, `envelopeShare`, `movementStyle`).

**Verificación**
- TypeScript, 99 pruebas frontend (10 nuevas), 106 del servidor y compilación.
- `test:transformations:sql -- --browser`: SQL, HTTP y Chrome aprobados sin cambiar selectores (respuesta perdida, segunda terminal, historial, 390 px y temas).
- `test:orders:sql -- --roles`: aprobada, incluido el recorrido de Sobres (apertura, transferencia con respuesta perdida, renombre, desactivación y distribución en claro/oscuro a 1366, 1920, 390 px y 200 %). Se añadió al recorrido la comprobación del diálogo «Eliminar» y capturas en `/tmp/tayta-sobres-*.png`.
- Bases temporales eliminadas. Los errores de auditoría del log son inducidos por las pruebas de rollback.
- Revisión visual con las capturas de las suites (claro y oscuro). Se corrigió el importe del historial de Sobres que se partía en móvil y la píldora «Exceso de» vacía cuando la merma calculada era negativa.

**Diferencias con el plan**
- Ejecutar, Fichas e Historial siguen dentro de `TransformationsPanel.tsx`; separarlos obligaba a pasar casi todo el estado del panel. Solo las piezas visuales pasaron a `transformations/parts.tsx`, y la lógica del panel se comparó con la original: es idéntica.
- Sobres y Transformaciones van en un solo commit.

**Estado**
- Commits en `feature/facturacion-f3-f4`: `b16b32e` (comprobante electrónico) y `dfe5f93` (Transformaciones y Sobres).
- El usuario revisó el resultado y lo aprobó («Quedó excelente»).
- Sin push y cliente sin actualizar hasta que el usuario lo indique.
- Pendiente antes de entregar: un recorrido manual con datos reales en `TaytaSabroso`, porque las pruebas visuales usaron bases temporales.

## 2026-12-02 — Rediseño visual del comprobante electrónico (claro y oscuro)

Pedido del usuario: el panel «Comprobante electrónico» quedaba al fondo de Cobro y del modal posterior, con tipografía más grande que el resto del POS, botones sin jerarquía y el distintivo BETA ilegible en modo claro. Solo cambian interfaz y momento del guardado; API, permisos, cobro y textos legales siguen igual. Sin migración.

**Panel (`ElectronicReceiptPanel.tsx`)**
- Distintivo «Beta · sin validez tributaria»: píldora `surface-warning-strong-4` / `ink-warning` / `edge-warning-3` con icono. Antes era ámbar oscuro sobre ámbar oscuro en claro y amber-400 sobre amber-200 en oscuro.
- Tipografía del POS: título de 14 px con icono, etiquetas de 12 px, campos de 14 px y textos de ayuda atenuados.
- Selector Boleta | Factura como control segmentado (`radiogroup`). DNI/RUC y nombre en dos columnas desde `sm`, dirección solo para factura y búsqueda de DNI como botón icono.
- Comprobante emitido:
  - Tipo y número destacados; estado como píldora con icono y tono (aceptado verde, en proceso azul, incierto o revisión ámbar, rechazado rojo).
  - Acción principal «Imprimir ticket 80 mm»; PDF A4, Compartir, XML y CDR como secundarias iguales con icono.
  - «Enviar ahora» y «Reintentar envío» solo cuando aplican; «Corregir comprobante» como acción discreta; «Actualizar estado» como icono.
- Mensajes con tono: error en rojo con `role="alert"`, confirmación en verde.
- Variantes `card` (tarjeta propia) y `plain` (dentro de un modal); `onAvailability` informa si el módulo está activo.
- Reglas puras en `src/lib/fiscalReceipt.ts` (`stateTone`, `receiptNeedsSave`), con pruebas en `tests/fiscalReceipt.test.ts`.

**Cobro (`PaymentScreen.tsx`)**
- El comprobante pasa al inicio de la columna derecha, antes del método de cobro, y «Confirmar Pago y Liberar Mesa» queda fijo al pie.
- **Se retiró «Guardar datos» (decisión del usuario):** al confirmar se guardan los datos del comprobante (`saveIfNeeded`), solo si difieren de lo guardado o de la boleta a clientes varios, con un límite de 4 s.
  - Si falla, se pregunta si cobrar igual; los datos se completan en el ticket antes de emitir.
  - El botón muestra «Guardando comprobante…» y evita el doble clic.
  - La ruta de cuentas por comensal no cambia.

**Pago completado (`ReceiptModal.tsx`)**
- Con el módulo activo: dos columnas desde 768 px, con el comprobante a la izquierda y el ticket interno a la derecha. En pantallas estrechas el comprobante va primero.
- «Imprimir ticket interno» y «Volver a Mesas» quedan en un pie fijo.
- La cuenta previa conserva una columna, también con pie fijo. La impresión del ticket interno no cambia.

**Libro de Caja (`CashLedgerScreen.tsx`)**
- El diálogo del comprobante tiene encabezado (hora, detalle e importe), botón X y foco atrapado.
- Se cierra con Escape y con clic en el fondo, usando `useDialogFocus` y `isBackdropClick`.

**Verificación**
- TypeScript, 89 pruebas frontend (4 nuevas) y compilación.
- Recorrido en Chrome sobre `TaytaSabroso` con SUNAT beta, en claro y oscuro, a 390, 1366 y 1920 px.
- Factura elegida en Cobro sin pulsar guardar → **FF02-3** con el RUC ingresado, aceptada (código 0). Boletas **BF02-5** y **BF02-6** aceptadas. BF02-2 a BF02-4 los emitió el usuario en sus pruebas.
- Pendiente: la mesa B02 quedó abierta con 1 ítem de una prueba fallida del script.
- Commit `b16b32e` en `feature/facturacion-f3-f4`. Cliente sin actualizar.

## 2026-12-01 — Base de desarrollo unificada con facturación

**Causa del problema:** el PIN del administrador fiscal era rechazado porque solo existía en la copia aislada `tayta_fiscal_test_48d9…`, mientras la API usaba `TaytaSabroso`.

**Decisión del usuario:** un solo espacio de trabajo, porque seguirá probando en esta PC.

**Qué se hizo:**
- Respaldo `COPY_ONLY` con `CHECKSUM` y `RESTORE VERIFYONLY` de la base anterior: `/var/opt/mssql/data/TaytaSabroso_antes_unificar_20261201.bak`.
- La base anterior se renombró a `TaytaSabroso_antes_fiscal_20261201` (21 migraciones, RUC ficticios).
- La copia pasó a ser `TaytaSabroso`. Contiene todo el desarrollo, la migración 0022, los RUC reales, los perfiles fiscales y la demo beta.
- `server/.env` (ignorado por Git, permisos 600) activa `FISCAL_PROD_ENABLED=true` y `FISCAL_PROD_TARGET=beta`, con la carpeta y contraseña de claves de `~/.tayta-secrets/fiscal`.
- Se arranca con `npm run dev:all`, sin variables extra.
- El administrador fiscal es «Admin Beta SUNAT».

**Verificado:** `prisma migrate status` al día (22 migraciones), login del administrador y `/api/fiscal-production/delivery` con destino beta, certificados cargados y comprobantes aceptados en ambas empresas.

**Límite:** esta base tuvo envíos beta, por lo que el sistema rechazará `FISCAL_PROD_TARGET=production` en ella. La producción corresponde a la base del cliente (F8). No se tocó la instalación del cliente.

## 2026-12-01 — Respuestas del cliente sobre facturación electrónica

El cliente confirmó que ninguno de los dos RUC tiene OSE asignada (envío directo a SUNAT) y aprobó las series FF02/BF02/FC02/BC02. La fecha de reemplazo de USQAY queda pendiente. Las preguntas al contador (tasa 2027, plazos, RA/RC, alcance) se enviaron a contabilidad. Para producción falta el usuario SOL secundario de cada RUC. Se detuvieron los servidores de la demostración; la copia `tayta_fiscal_test_48d9e72bf3214750bd464b5dda2e33c7` se conserva para más pruebas.

## 2026-12-01 — Facturación electrónica F3/F4: firma real y envío a SUNAT, probado en beta desde el sistema

Se recibieron los Certificados Digitales Tributarios de El Tayta y Sabroso Norte (válidos hasta abril 2028; clave coincidente). Implementado: importación segura del `.p12`, firma con el CDT, envío `sendBill`, consulta `getStatusCdr`, reintentos, orden original → nota → reemplazo, destino beta/producción, descargas e impresión del comprobante y estado del certificado en Configuración. Sin migración. Desde la interfaz, sobre una copia aislada de la base, SUNAT beta aceptó (código 0) boleta, nota de crédito y facturas de El Tayta y una boleta de Sabroso Norte con los certificados reales. Pasaron 106 pruebas del servidor, 85 frontend, la suite fiscal SQL con Chrome (nueva prueba con SUNAT simulado) y la regresión de pedidos/roles. Producción sigue apagada: falta usuario SOL secundario y las respuestas del cliente/contador. Detalle en [facturacion-pruebas.md](facturacion-pruebas.md).

Control de versiones: rama `feature/facturacion-f3-f4`, sin push. Commit `4934370` guarda como base el trabajo previo (F1–F7, sobres 0020 y adelantos 0021, que estaban sin commit) y `c6c4678` contiene F3/F4. La copia de prueba `tayta_fiscal_test_48d9e72bf3214750bd464b5dda2e33c7` (RUC reales solo en esa copia) se conserva para la demostración con SUNAT beta, junto con un administrador de prueba que solo existe allí; eliminarla al terminar. La base de desarrollo `TaytaSabroso` no se modificó y sigue sin 0020–0022. Cliente sin actualizar.

## 2026-11-22 — Corrección de comprobante solo para Jefe y Administrador

«Corregir comprobante» y «Emitir nuevo comprobante» (ruta `POST /api/fiscal-production/documents/:id/correction`) pasan del permiso `payments.correct` al nuevo `fiscal.correct`, que tienen Jefe de restaurante y Administrador. El Cajero ya no ve el botón y la API le responde 403; conserva «Corregir medio de pago» del Libro de Caja. «Anular con nota de crédito» sigue solo para Administrador. Sin migración. Responde la consulta #15 de `facturacion-pruebas.md`.

Pasaron 101 pruebas del servidor (con aserciones nuevas de `fiscal.correct`), las pruebas frontend, TypeScript y compilaciones; la regresión de pedidos/roles en SQL temporal y Chrome con 195 rechazos por permisos (uno más que antes: Cajero en la corrección) y la suite fiscal SQL completa, incluida la de notas de crédito. Bases temporales eliminadas. Cliente sin actualizar. Incluido después en el commit `4934370` (2026-12-01).

## 2026-11-22 — IGV de restaurantes en el ticket interno

La comanda, la pantalla de cobro, el ticket interno (pantalla, imagen para WhatsApp) y la cuenta por comensal mostraban «IGV incluido (18%)» y desglosaban al 18 %. Ahora el desglose es al 10,5 % por plato, con los mismos importes que el comprobante electrónico (FF01-1038: 172.85 + 18.15). Los tickets ya cobrados conservan sus montos y se rotulan con el porcentaje que les corresponde. Compras siguen al 18 %. El total cobrado y la caja no cambian. La tasa de 2027 queda en una constante a confirmar con el contador. Pasaron 85 pruebas frontend, 101 del servidor y la regresión de pedidos/roles en SQL temporal y Chrome.

## 2026-11-22 — Facturación electrónica F7: nota de crédito y corrección

Nota de crédito 07 de producción por el total. Caja podía «Corregir comprobante» (desde el mismo día, solo Jefe y Administrador) (nota más comprobante nuevo con los mismos importes, p. ej. boleta a clientes varios → factura) y el administrador puede «Anular con nota de crédito» sin reemplazo. Sin cambios en venta, caja ni pagos; sin migración nueva. Las notas esperan firma y envío (F3/F4), que debe respetar el orden original → nota → reemplazo. Comunicación de baja y resumen diario quedan pendientes de lo que indique el contador. Pasaron 101 pruebas del servidor, 83 del frontend, suites fiscales SQL y de navegador (nueva suite de notas de crédito) y regresión de pedidos/roles (194 rechazos). Cliente sin actualizar.

## 2026-11-22 — Facturación electrónica F5: emisión posterior al cobro

Comprobante preparado automáticamente por venta o cuenta cobrada después de activar la emisión (nunca para ventas anteriores), con margen para datos de factura, «Emitir ahora», boleta a clientes varios por defecto, pendientes con motivo y pestaña de administración. Sin cambios en los servicios de cobro. Los documentos esperan firma y envío (F3/F4, requieren certificado y usuario SOL). Pasaron 101 pruebas del servidor, 83 del frontend, suites fiscales SQL y de navegador (incluida la nueva con la emisión encendida), regresión de pedidos/roles y `backup:verify`. Cliente sin actualizar.

## 2026-11-22 — Facturación electrónica F6: ticket 80 mm y A4

Representación impresa generada en el servidor como PDF de 80 mm (largo ajustado) y A4, con el formato de los comprobantes actuales, QR SUNAT vectorial, hash, monto en letras y enlace de consulta. El laboratorio de pruebas usa el mismo diseño con marca de prueba; nuevo botón «Ver ticket 80 mm / Imprimir». Se añadió `qrcode@1.5.4`. Pasaron 101 pruebas del servidor, 83 del frontend, suite fiscal SQL con Chrome (tras recompilar `dist`) y decodificación de los QR de muestra. Falta prueba en la impresora térmica real. Producción sigue apagada.

## 2026-11-22 — Facturación electrónica F2: modelo de producción

Migración aditiva 0022 con perfil productivo por empresa (apagado por defecto) y tabla de comprobantes reales separada de las pruebas; numeración por serie desde el correlativo inicial, series bloqueadas después del primer comprobante y RUC validado contra la empresa. Rutas `/api/fiscal-production` solo con `FISCAL_PROD_ENABLED=true`, forzado a false en Compose. Pasaron TypeScript, 98 pruebas del servidor, suite SQL fiscal (incluida la nueva de producción), regresión de pedidos/roles con Chrome y `backup:verify` sobre copia restaurada. Sin interfaz todavía; base de desarrollo y cliente sin migrar.

## 2026-11-22 — Facturación electrónica: revisión con comprobantes reales y F1

Se revisaron fichas RUC, XML/PDF y tickets reales de ambas empresas emitidos por el sistema anterior. Ambos RUC son emisores electrónicos (factura y boleta) y firman con su propio Certificado Digital Tributario. Decisiones: envío directo a SUNAT, series nuevas y piloto con El Tayta. Se aplicó F1 del plan (XML alineado con comprobantes aceptados, firma SHA-256 o SHA-1, monto en letras, QR/hash) sin migraciones ni cambios en cobro. Pasaron TypeScript de servidor y frontend y 98 pruebas del servidor. La suite SQL fiscal también pasó en base temporal, ya eliminada. Consultas enviadas al cliente; en espera de respuesta. Producción continúa bloqueada; requisitos del cliente y fases en [facturacion-pruebas.md](facturacion-pruebas.md).

## 2026-11-19 — Claridad visual de cuentas por comensal

Las cuentas seleccionadas en reparto y cobro destacan con fondo, borde y texto; los platos indican disponibilidad y unidades asignadas a la cuenta. Se conserva la posibilidad de quitar unidades asignadas aunque ya no queden disponibles, y el campo de operación muestra el ejemplo del cobro general. No se modificó la lógica de reparto ni pagos.

Pasaron TypeScript, compilación, 83 pruebas frontend y 33 escenarios SQL/API/realtime de pedidos. En Chrome, con base temporal, se revisaron capturas de reparto y cobro en claro y oscuro y se probó retirar y asignar unidades, confirmar el reparto y registrar un abono con referencia y ticket; también pasaron controles de roles y pendientes. La base temporal se eliminó. La navegación con lector de pantalla y los tamaños adicionales de laptop quedan pendientes de comprobación. No se actualizó el cliente.

## 2026-11-19 — Categoría inicial de comanda

La pantalla de comanda inicia con «Todos» seleccionado al montarse. La selección manual, búsqueda y filtro de empresa conservan su lógica. Pasaron TypeScript, compilación, 83 pruebas frontend y la regresión de pedidos y roles en SQL temporal/Chrome; la base temporal se eliminó. La selección de categorías y búsqueda no se verificó específicamente en un recorrido visual. El cambio permanece local, junto con los permisos de Cajero, pendiente de entrega al cliente.

## 2026-11-19 — Comandas para Cajero

El rol Cajero recibe los permisos compartidos `orders.modify`, `orders.dispatch` y `orders.mark_for_billing`, además de sus permisos anteriores de cobro y caja. Puede abrir y gestionar comandas como Mesero; se mantienen las restricciones de empresa y de gestión de catálogo, inventario, mesas y usuarios. La comanda muestra «Atendido por» sin atribuir un rol fijo. No hay migración ni cambios de esquema. Se actualizaron la guía de roles y la aceptación del cliente.

Verificados lint y compilaciones, 83 pruebas frontend y 90 servidor; 33 escenarios SQL/API/realtime de pedidos, incluido replay firmado de apertura y productos con Cajero y reintento sin duplicación. En ambas empresas sesiones reales de Cajero editaron, despacharon y cobraron comandas iniciadas por Cajero y Mesero, con cobro directo/dividido, notas y cantidades. También se verificaron por API apertura de venta rápida y adición/retiro de producto. La suite de roles comprobó 156 rechazos por permisos y empresa, acceso visual a controles de comanda, cola ajena, cierre pendiente y recuperación en Chrome; la base temporal se eliminó. Los errores de auditoría provocados son pruebas de rollback. Una ejecución de Chrome se interrumpió por fuentes externas y la repetición sin esperar fuentes terminó correctamente.

Pendiente comprobar con usuarios y terminales reales del cliente, incluida venta rápida y recorrido completo offline; no se ha instalado este cambio allí. No se ha verificado en esta sesión el estado final de la actualización anterior del cliente.

## 2026-11-17 — Preparación de actualización del cliente por porciones

El usuario informó que sus pruebas locales parecen satisfactorias y solicitó preparar el proceso de actualización, dejando la instalación para una etapa posterior. Revisado el actualizador existente: exige commit exacto, respaldo y revisión de colas, comprueba roles y aplica migraciones sin inicializador; conciliaciones de stock y mesas permanecen separadas. Compose fuerza ambas opciones fiscales de prueba y envío beta a false. Pendiente validar el `.bat` en Windows y determinar versión y migraciones reales del cliente.

Se agregó `deploy/client/ACTUALIZACION-PORCIONES.md` con identificación de versión, responsables, sincronización, respaldo y restauración en base separada, ensayo de migraciones, instalación supervisada, aceptación y recuperación. Se actualizó la lista de aceptación. `.dockerignore` excluye configuración privada y reportes del cliente del contexto de construcción. No se modificó la instalación ni la base del cliente.

Repetidos lint, compilaciones y pruebas: 83 frontend, 90 servidor, 18 escenarios SQL/API/realtime de insumos, 33 de pedidos y suite de Transformaciones SQL/Chrome, con eliminación de bases temporales. Los fallos de auditoría en el log corresponden a pruebas de rollback. Se construyó imagen local `tayta-sabroso:preparacion-cliente` para linux/amd64 y se comprobó que contiene frontend, comprobador de roles y migración 0019. La publicación del commit final y las verificaciones de campo quedan pendientes; no se considera el cliente actualizado.

## 2026-11-14 — Transformaciones por porciones y rendimiento

Implementado el contrato versión 3: fichas con consumo de referencia, porciones fraccionarias y equivalencia física por cada porción. La ejecución escala propuestas y permite corregir cantidades y equivalencias, con aviso antes de reemplazar ajustes. La merma automática puede editarse y restablecerse; el balance se valida sobre los totales normalizados mostrados y bloquea resultados incompatibles, exceso o diferencias. Se conserva la interfaz compacta en claro/oscuro.

La unidad Porción está disponible en insumos, Existencias Físicas, Kardex y recetas. Los costos se reparten por útiles físicos equivalentes y se obtiene costo por porción y promedio ponderado. Recetas, compras y ajustes conservan cuatro decimales para porciones; no hay conversión implícita a kg. Las fichas antiguas requieren conversión explícita y nuevos insumos Porción cuando corresponda: no se cambian unidades, recetas ni instantáneas históricas automáticamente.

La migración 0019 agrega cabecera y resultados de rendimiento ligados a la ejecución, guardados junto con stock, costos, Kardex y auditoría en la misma transacción. Conserva propuestas y valores reales, equivalencias, nombres, merma, costos, autor y fecha local de Lima, con múltiples ingresos diarios. El historial muestra el detalle; consolidado y exportación quedan pendientes. Se mantienen permisos, aislamiento, concurrencia, huella de vista previa, eliminación lógica, operación online e idempotencia; se comprobó recuperación de solicitudes antiguas confirmadas.

Validación: lint/TypeScript, ambas compilaciones, 83 pruebas frontend y 90 servidor; 18 escenarios SQL de inventario, 33 de pedidos/cobros y suite de Transformaciones SQL/Chrome. Incluye receta de 0,1255 porciones, dos ingresos diarios, merma manual, conflictos, respuesta perdida y rollback de rendimiento/stock/auditoría. Ambos temas y 1366 × 768, 1440 × 900, 1920 × 1080 y 390 × 844 sin desbordamiento horizontal. Las bases temporales se eliminaron. Los fallos de auditoría provocados son parte de la prueba de rollback.

Paquete Docker linux/amd64 construido correctamente como `tayta-sabroso:porciones-pruebas`, incluyendo el módulo compartido de cálculo y la migración 0019; imagen local sin publicar.

Base de desarrollo preservada: respaldo COPY_ONLY/CHECKSUM `/var/opt/mssql/data/tayta_backup_2726156b876a430daddf8639a6957465.bak`, restauración separada, CHECKDB, migración de ensayo y comparación sin diferencias del contenido de 36 tablas. Después se aplicó 0019 únicamente a desarrollo; Prisma confirma 19 migraciones al día. No se accedió ni modificó la instalación del cliente. Documentación y checklist de aceptación actualizados. Esta entrega sustituye la propuesta basada en porcentajes del commit 062efef73508452ac7b7e6f84abe5345d941f58c; requiere publicación e instalación supervisada posteriores. Facturación continúa deshabilitada.

## 2026-11-13 — Preparación de actualización de prueba para el cliente

Actualizador de Windows modificado para exigir un commit completo validado y construir una imagen con etiqueta propia, revisar roles y migraciones, solicitar respaldo/restauración y sincronización verificados y aplicar migraciones sin inicializador. Las conciliaciones de stock y mesas quedaron fuera del actualizador. Se documentaron recuperación, mantenimiento de APP_VERSION y URL, y lista de aceptación en terminales. Compose fuerza deshabilitadas las funciones fiscales de prueba y envío beta. El script requiere validación en Windows; todavía no se conoce la versión ni el estado de migraciones de la instalación del cliente.

Se corrigieron cuatro alertas de dependencias del servidor con actualizaciones compatibles; npm audit informó cero vulnerabilidades. Pasaron TypeScript, compilaciones, 83 pruebas frontend, 87 servidor, 18 escenarios de inventario, 33 de pedidos y suite de Transformaciones en SQL temporal y Chrome. Las bases temporales se eliminaron. Se construyó imagen local linux/amd64 y se comprobó la presencia de aplicación, migración 0018 y comprobador de roles. La configuración Compose mostró ambas opciones fiscales en false. El arranque y la ausencia de controles fiscales en la instalación del cliente siguen pendientes de verificación.

No se ha publicado una versión ni accedido al equipo o base del cliente. Antes de instalar: identificar su versión y migraciones, preservar una imagen anterior, sincronizar colas, respaldar y restaurar en una base separada, ensayar migraciones y completar las pruebas supervisadas de `deploy/client/ACEPTACION-PRUEBAS.md`. Las confirmaciones de Transformaciones alteran stock y no disponen de reversión ordinaria.

## 2026-11-13 — Registro de avance de Transformaciones y base de desarrollo

La interfaz de Transformaciones se compactó para aprovechar mejor la altura en laptops y monitores: métricas de Kardex más compactas en esta pestaña, escala tipográfica coherente, navegación interna y captura de resultados reorganizadas, y revisión adaptable. El usuario confirmó que la mejora visual quedó validada.

Las fichas ahora admiten porcentajes de rendimiento por resultado y muestran la merma prevista; la suma debe ser mayor que cero y no superar 100 %. En la ejecución se proponen cantidades según el consumo y las unidades, con posibilidad de corregirlas. Se alerta y bloquea el cálculo cuando el consumo supera el stock conocido; el servidor vuelve a verificar existencias. Los costos se reparten por cantidades reales en unidades equivalentes, con la merma absorbida en los resultados útiles. Las fichas antiguas requieren conversión explícita; pueden desactivarse o eliminarse lógicamente con auditoría, conservando ejecuciones y kardex. Se mantienen la vista previa, las protecciones transaccionales y la recuperación de respuestas perdidas.

Validación realizada durante la implementación: TypeScript, compilaciones, 83 pruebas frontend y 87 pruebas servidor; suite de Transformaciones en SQL temporal y Chrome con migraciones, conversión de ficha antigua, eliminación y conservación de historial, costos, concurrencia, auditoría, recuperación de respuesta perdida, historial y temas. La base temporal se eliminó. Los errores de auditoría provocados durante la prueba de rollback fueron deliberados.

La API de desarrollo informó `Invalid column name 'is_deleted'` porque faltaba la migración `0018_transformation_template_delete`. Tras confirmar que se trataba de la base de desarrollo, se aplicó con `prisma migrate deploy`: Prisma informó que las 18 migraciones estaban al día y una consulta de solo lectura encontró 2 fichas accesibles. La migración agrega la columna con valor predeterminado; no se aplicó a la base operativa ni se actualizó la instalación del cliente. La comprobación posterior en la interfaz de desarrollo no fue confirmada en la conversación.

## 2026-11-12 — Fichas de transformación por porcentajes

Las fichas definen rendimientos porcentuales y merma prevista; las cantidades propuestas pueden corregirse antes de revisar. El servidor reparte el costo por cantidad equivalente y valida la suma y el stock. Las fichas antiguas requieren conversión explícita; la eliminación lógica auditada conserva el historial. La migración 0018 se probó solo en SQL temporal, sin aplicarla a la instalación operativa.

Validación: compilación y TypeScript; 87 pruebas del servidor; suite de Transformaciones con migración en SQL temporal y Chrome, recuperación de respuesta perdida, historial y temas. La base temporal se eliminó. Las pruebas con fallo de auditoría producen errores deliberados en el log.

## 2026-11-12 — Encabezados fijos en Inventario y Kardex

Las tablas de Existencias Físicas y Movimientos Kardex comparten ahora un área de desplazamiento horizontal y vertical, con encabezados fijos y accesibles por teclado. En móviles y pantallas de poca altura, la pantalla puede desplazarse para llegar a la tabla; Transformaciones conserva su comportamiento. Sin cambios de API, datos ni reglas.

Validados TypeScript, compilación y 83 pruebas frontend. En SQL temporal y Chrome pasaron 18 escenarios de inventario y el recorrido de alta, edición y baja; se comprobó la posición y alineación de ambos encabezados con filas de prueba, en temas claro y oscuro, tamaños de escritorio, tableta y móvil, incluido 390 × 600. Se revisaron capturas móviles. La base temporal fue eliminada y no se actualizó al cliente. Registro: /tmp/kardex-sticky-test.log.

## 2026-11-11 — Costos sincronizados tras Transformaciones

Corregida la actualización del catálogo compartido utilizado por Existencias Físicas y Recetas. La confirmación y recuperación de una transformación ahora consultan insumos completos y kardex mediante refreshInventory, conservando la protección por generación de sesión y la superposición de pendientes. Los eventos de kardex agrupan la consulta REST durante 150 ms; ya no aplican únicamente stock ni confunden el costo del movimiento con el promedio del insumo. La reconexión conserva la recarga existente del catálogo completo.

Una consulta fallida después de confirmar muestra un aviso específico y «Reintentar actualización»: consulta nuevamente sin reenviar la transformación ni recuperar su estado pendiente. No se modificaron API, esquema, cálculos, recetas históricas ni autoría offline.

Validaciones aprobadas: TypeScript, build, 83 pruebas frontend, 86 pruebas servidor y 18 escenarios SQL/API/realtime de inventario. Suite de Transformaciones en SQL temporal y Chrome ampliada: persistencia del costo promedio con existencias previas; costos y valorizado en Existencias y selector de Recetas sin recarga y sin realtime; fallo de consulta y reintento sin duplicar; segunda terminal mediante Socket.IO; desconexión/reconexión con una transformación intermedia; respuesta perdida y recuperación; historial y móvil de 390 px en ambos temas. Bases temporales eliminadas. Logs: /tmp/transform-sync-sql.log, /tmp/transform-sync-insumos.log, /tmp/transform-sync-unit.log, /tmp/transform-sync-server-unit.log y /tmp/transform-sync-build.log. No se actualizó la instalación del cliente ni se alteraron sus registros.

## 2026-11-11 — Edición de campos numéricos sin cero inicial retenido

Componente compartido NumericInput aplicado a los campos type=number de compras, insumos, recetas, productos, Transformaciones, caja, bancos, cobros, turnos y panel fiscal de prueba. Mantiene texto provisional separado del valor convertido por los formularios: permite borrar sin reinsertar cero, selecciona valores cero al enfocar y retira ceros iniciales sobrantes al perder foco sin redondear. Conserva restricciones nativas, handlers de cálculo y semántica de campos opcionales; PIN, RUC e identificadores no fueron modificados.

Validado con TypeScript, build y 83 pruebas frontend. Chrome + SQL temporal: escribir 4.8 sobre cero, vacío persistente durante edición, 000.2500 → 0.2500 y 04.8 → 4.8; alta, edición y baja en SQL. 18 escenarios de inventario aprobados. Suite de Transformaciones SQL/HTTP/Chrome aprobada, incluida confirmación y respuesta perdida. Bases temporales eliminadas; no se modificó API ni esquema ni se actualizó al cliente. Logs: /tmp/numeric-browser.log, /tmp/numeric-transform.log, /tmp/numeric-unit.log.

## 2026-11-11 — Indicador REV en modo claro

Ajustado únicamente el indicador de revisión de Control de Gastos en tema claro: fondo ámbar suave, texto marrón oscuro, borde fino y espaciado más legible. Conserva «REV», añade la ayuda «Gastos por revisar» y mantiene intactos los umbrales, permisos y estados del módulo. Modo oscuro sin cambios. TypeScript, compilación y pruebas existentes de tema aprobados; sin cambios de datos ni despliegue al cliente.

## 2026-11-11 — Rediseño visual de insumos y Transformaciones

Formularios de alta/edición separados en identificación, unidad/costo y existencias; controles táctiles, columnas adaptables y botones secundarios consistentes. Foco único en campos, confinamiento de Tab en diálogos y retorno de foco. Confirmación de eliminación con bloque de stock, aviso explicativo y acciones diferenciadas; se conservan los bloqueos por existencias y recetas.

Transformaciones: navegación con iconos y selección visible; fichas con base, número de resultados, versión y estado; ejecución separada en consumo, resultados y revisión; métricas y tabla de costos en escritorio, tarjetas en móvil. Historial destaca consumo, rendimiento y costo. Las cargas fallidas ya no mantienen «Cargando» indefinidamente ni muestran listas vacías ficticias; Actualizar recupera la consulta. No se modificaron API, esquema, permisos, cálculos ni autoría offline.

Validación: TypeScript, build y 83 pruebas frontend aprobados. SQL temporal: 18 escenarios de insumos y suite de transformaciones con costos, concurrencia, idempotencia, auditoría y rollback. Chrome confirmó alta/edición/baja, eliminación bloqueada con stock, navegación por Tab dentro del diálogo, temas claro/oscuro en 390 y 768 px, creación de ficha, cálculo, confirmación, historial y recuperación tras respuesta perdida. También se provocó un error inicial de carga de fichas y se recuperó con Actualizar. Capturas inspeccionadas de formularios, confirmación y Transformaciones en escritorio/móvil. Logs: `/tmp/tayta-ui-insumos.log`, `/tmp/tayta-ui-transform.log`, `/tmp/tayta-ui-unit.log`. Bases temporales eliminadas; sin migraciones ni actualización del cliente.

## 2026-11-11 — Corrección de firma al crear insumos

El envío inmediato recibía una copia anterior al guardado de la cola, sin autor, empresa ni terminal; la operación persistida sí contenía estos datos. El despachador recupera la operación persistida cuando recibe esa copia incompleta, por lo que la firma utiliza su identidad original. También cubre los recorridos de catálogo que emplean el mismo despachador. No se asigna identidad ni firma retroactiva a pendientes históricos sin prueba verificable. Se distingue la falta de soporte de firma y la indisponibilidad de la clave local cuando puede identificarse.

Validado: 83 pruebas frontend y TypeScript; 18 escenarios SQL/API/realtime de insumos; Chrome con alta al primer intento, edición y baja comprobadas en SQL. Regresión adicional aprobada: 33 escenarios SQL/API, 164 rechazos por perfil, revisión de autoría y recuperación tras reinicio de Chrome. Bases temporales eliminadas. El pendiente antiguo afectado requiere revisión; esta corrección no lo convierte en una operación firmada. No se actualizó la instalación del cliente ni se modificó la base operativa.

## 2026-11-10 — Transformaciones: integración SQL, API y pantalla completada y validada

Disponible en código **Kardex & Stock → Transformaciones**, con fichas versionadas, ejecución con vista previa e historial inmutable. Se conectó el cálculo a stock, costo promedio, entradas/salidas de kardex y auditoría atómica. API protegida por permisos de inventario y empresa; UUID/huella, bloqueos SQL y recuperación de respuestas perdidas evitan duplicar ejecuciones. Una vista previa desactualizada exige recalcular. Operación exclusivamente online, sin modificar la cola existente.

Migración `0017_transformations` validada en SQL temporal, con relaciones a empresa, insumo base, ficha y kardex. Los cortes pueden utilizarse en recetas y solo ellos se descuentan al despachar. Chrome comprobó crear ficha, calcular, confirmar con respuesta perdida, recargar y recuperar una sola ejecución, además de consultar el historial. Se inspeccionaron las capturas de escritorio y móvil claro/oscuro; se corrigió el desplazamiento móvil de esta pestaña porque el encabezado dejaba el formulario sin alto útil.

Pruebas aprobadas: transformación 4 kg y merma, costos/promedios, kg/g y L/ml, compartidos, validaciones, aislamiento de empresas, versiones e instantáneas, reintentos simultáneos y concurrencia, rollback ante fallo de auditoría, receta y permisos HTTP. Regresión: **86 servidor, 82 frontend, 33 escenarios SQL/API/realtime**, TypeScript y ambas compilaciones. Base temporal eliminada. Detalles, comandos y límites en `progreso/transformaciones.md`; log de aceptación `/tmp/tayta-transformations-sql.log`.

**No se migró la base operativa ni se actualizó al cliente.** Antes de usar el módulo en una instalación debe aplicarse la migración mediante el procedimiento habitual con respaldo. Las ejecuciones confirmadas no admiten edición, borrado ni reversión ordinaria; el flujo de reversión sigue reservado para una entrega explícita posterior. Esta entrada sustituye los pendientes de integración de la etapa inicial que sigue debajo.

## 2026-11-10 — Transformaciones: cálculo inicial, integración pendiente

Añadido `server/src/lib/transformation-cost.ts`: cálculo decimal de consumo, rendimiento, merma y reparto de costo por cantidad obtenida × valor relativo por unidad. Conversión kg/g y L/ml; valida cantidades, dimensiones, duplicados y aprovechamiento. Distribuye los céntimos restantes de forma determinista para conservar el costo total y calcula costo unitario con cuatro decimales. La merma se absorbe en los resultados útiles.

Pruebas nuevas: 4 kg con 0,5 kg de merma y distribución relativa, conversión a gramos y redondeo, rechazos de datos inválidos. Compilación del servidor y 86 pruebas aprobadas. El cálculo aún no se invoca desde operaciones ni interfaz: no se ha modificado stock, aplicado migración ni desplegado al cliente.

Pendiente de implementación: modelos y migración de fichas/ejecuciones, validaciones SQL bajo bloqueo, entradas/salidas kardex y costo promedio, auditoría/idempotencia/consulta de recuperación, permisos/rutas, pantalla de fichas/ejecución/historial, integración con recetas y pruebas SQL y navegador. El módulo no está disponible ni debe considerarse terminado.

## 2026-11-10 — Refresco del resumen sin salto visual

PaymentSummary distingue la carga inicial de las consultas en segundo plano. Cuando ya hay datos, el refresco no introduce texto en la fila de estado ni cambia su altura. La hora usa ancho reservado, cifras tabulares y formato de 24 horas. Se conservan el intervalo de 15 segundos, los datos confirmados, mensajes de error/desconexión y Reintentar; no se cambiaron cálculos, API ni base de datos.

Chrome con respuesta demorada: administrador, jefe y cajera mantienen exactamente las posiciones de tarjetas y encabezado de movimientos, el texto del buscador y el foco. La suite conserva las pruebas de fallo de consulta, importes intactos y recuperación mediante Reintentar; capturas claro/oscuro y móvil generadas, panel móvil inspeccionado. TypeScript y compilación aprobados; 33 escenarios SQL y 152 rechazos HTTP, recorridos de roles y cierre offline aprobados. Log temporal: `/tmp/tayta-summary-no-jump2.log`. Base de prueba eliminada, cliente sin actualizar.

## 2026-11-10 — Validación del resumen de cobros completada localmente

Cerradas las comprobaciones pendientes de la entrada anterior. Chrome a 390 × 844: tras esperar la transición de la barra lateral y desplazar el panel a la vista, las tarjetas quedan completas en una columna, dentro del ancho disponible, con Cuentas Activas debajo. Se inspeccionaron `/tmp/tayta-payment-summary-mobile-panel.png` y `/tmp/tayta-payment-summary-mobile.png`. La superposición de la captura anterior correspondía al momento de la transición; esta comprobación no requirió cambiar el diseño.

Prueba de fallo real de la consulta: se aborta `/operations/payment-summary`, aparece el error y las tarjetas conservan exactamente su contenido; al retirar el fallo y pulsar Reintentar se recupera la consulta. SQL confirma que dos medios con el mismo nombre e identificadores distintos conservan importes separados (1001 y 7). El recorrido de corrección autorizada de un abono de efectivo a Yape verifica que el resumen de Yape aumenta exactamente 10 y no incorpora una tarjeta de efectivo.

Suite terminada correctamente: 33 escenarios SQL, 152 comprobaciones de rechazo HTTP y recorridos de roles/navegador, incluido reinicio de Chrome con cierre pendiente. Base temporal eliminada. Log local: `/tmp/tayta-summary-acceptance.log`. Pruebas conservadas en `server/tests/orders.sql.ts` y `scripts/test-browser-roles.mjs`; capturas y log son temporales. No se actualizó al cliente ni se migró su base. La validación de instalación en sus terminales corresponde al despliegue supervisado.

## 2026-11-10 — Resumen por medio de pago en Libro de Caja

Tarjetas principales compactadas y nueva sección de cobros por medio antes de Cuentas Activas. Cuadrícula adaptable, medios activos con cero, medios históricos con cobros y grupo sin identificar; efectivo excluido. Endpoint `/operations/payment-summary` protegido por cash.read y empresa, con alcance acumulado para administrador y turno vigente para jefe/cajera. Agregación SQL sin límite de 1000 filas, sin saldos bancarios en la respuesta. Interfaz conserva último resultado confirmado ante error/desconexión y permite reintentar; refresca con movimientos y periódicamente.

Pruebas: TypeScript y compilaciones, 82 frontend, 33 escenarios SQL y 152 denegaciones HTTP; recorrido de roles y reinicio de cierre pendiente aprobados. Prueba específica de 1001 abonos, ajustes excluidos, efectivo excluido, medios en cero e históricos y corte por turno. Capturas de escritorio en claro/oscuro inspeccionadas; la captura móvil quedó cubierta por la barra lateral y no acredita aceptación visual móvil completa. No se hicieron migraciones ni despliegue al cliente. Quedan por ampliar las pruebas específicas de fallos de consulta, homónimos y correcciones para este endpoint.

## 2026-11-09 — Aceptación local de caja: comprobaciones pendientes cerradas

Probado en Chrome persistente y SQL temporal: se bloquea el envío de cierre, la cola conserva la operación y el turno SQL permanece igual; se cierra completamente Chrome y se abre el mismo perfil, recuperando el envío y registrando exactamente un cierre. Capturas de pendiente y recuperación inspeccionadas.

Comparación visual antes/después para administrador, jefe y cajera con El Tayta: administrador conserva ingresos 354 y egresos 848, bancos 180; efectivo pasa de 1 al fondo 350. Jefe y cajera pasan de ingreso 1, egreso 0 y efectivo 1 a ingreso 0, egreso 0 y fondo 350, sin movimientos anteriores. Capturas en `/tmp/tayta-caja-<perfil>-antes.png` y `-despues.png`; datos exclusivamente de prueba. Las pruebas están incorporadas a `scripts/test-browser-roles.mjs`.

Regresión completa aprobada: 32 escenarios SQL, 151 denegaciones HTTP y recorridos de roles/navegador; base temporal eliminada. Esto cierra las dos comprobaciones locales pendientes de la entrada anterior. No se actualizó la instalación del cliente; la aceptación de sus terminales sigue siendo parte del despliegue supervisado.

## 2026-11-09 — Caja por rol: confirmación del cierre

El cliente deja de crear un cierre, fondo o ajuste provisional antes de la confirmación SQL. Un cierre encolado muestra aviso de pendiente; al completar el envío o replay se consulta `/auth/me` para recuperar turno, apertura y fondo confirmados, además de los movimientos. Los eventos de transacciones son invalidaciones sin importes; los de turno no incluyen el arqueo histórico. La vista histórica del modal se restringe también al renderizar para perfiles limitados.

Compilaciones y regresión general SQL/roles/navegador aprobadas (31 escenarios SQL y 151 denegaciones HTTP). Falta una prueba dedicada de cierre offline con interrupción/reinicio y operaciones de otro turno, verificación de caché histórica tras actualizar una sesión limitada y comparación visual de indicadores entre tres roles. No se da por concluida la aceptación específica ni se actualiza al cliente.

## 2026-11-04 — Continuación fiscal: notas, entrega y confirmación de cobro

Actualiza los pendientes fiscales de las entradas anteriores. Implementadas notas de prueba 07/01 y 08/02, validaciones del subconjunto de catálogos soportado y solicitud auditada de revisión de baja (sin envío de baja). En beta se observaron códigos 0 para factura, boleta, nota de crédito y nota de débito de ambos RUC el 3 de noviembre; el HTTP 401 inicial de boletas no se reprodujo.

Comprobado en Chrome con SQL temporal: error de guardado sin perder datos, cobro único, mesa libre, preparación fiscal, visor PDF, compartir con descarga alternativa y documento de cuenta desde caja. Corregida la espera de confirmación SQL del cobro para no dejar bloqueada la preparación cuando el ticket se abre antes de finalizar el pago. Regresión: 31 escenarios SQL/API/realtime y 151 rechazos por permisos, recorridos de roles, usuarios y caja aprobados. Unitarias: 83 servidor y 81 frontend.

No se migró la base operativa ni se actualizó al cliente. Producción bloqueada. Resúmenes/bajas SUNAT pendientes, al igual que confirmaciones del contador y pruebas en terminales reales. Detalles, alcance de notas y evidencia en [facturacion-pruebas.md](facturacion-pruebas.md).

## 2026-11-03 — Integración fiscal en modo de prueba

Se conectaron datos fiscales previos al cobro, preparación/descargas desde tickets y caja, firma+XSD, transporte beta, CDR, recuperación y conciliación auditada. Migraciones 0015/0016 probadas en SQL temporal y copia restaurada; base operativa sin migrar. Regresión: 31 escenarios SQL y 142 rechazos por permisos. Facturas ficticias de ambos RUC devolvieron código 0 beta; boletas devolvieron HTTP 401. Producción, notas y bajas siguen bloqueadas. Estado y límites completos en [facturacion-pruebas.md](facturacion-pruebas.md).

## 2026-11-03 — Laboratorio fiscal: persistencia, descargas y firma local

Avance parcial documentado en [facturacion-pruebas.md](facturacion-pruebas.md). Nueva migración 0015 probada únicamente en SQL temporal. Preparación por venta/cuenta, tasa por empresa, snapshot, numeración de prueba, PDF/XML y firma local. Módulo deshabilitado por defecto; envío beta/producción bloqueado. No dar por terminada la integración SUNAT ni actualizar al cliente como si estuviera lista.

## 2026-11-02 — Paso 4 y fase de roles cerrados en entorno local

Aceptación integral aprobada: 81 pruebas frontend, 74 backend, 31 escenarios de pedidos SQL/API, 13 de productos, 18 de insumos, suite SQL de usuarios, 112 denegaciones HTTP por perfil y recorridos Chrome/offline. Se añadió jornada con usuarios limitados en ambas empresas, pagos directos/divididos, reintentos, auditoría y cierre. Migración 0008→0014 ensayada; respaldo local restaurado con CHECKDB y preservación de 31 tablas. Base operativa consultada sin modificar: 14 migraciones, administrador global válido y sin roles por revisar.

Entregados control previo de roles para actualización y guía de operación/recuperación. Detalles y límites: [cierre-paso-4.md](cierre-paso-4.md). No se actualizó al cliente. HTTPS, Windows, impresión y terminales reales quedan para aceptación supervisada de instalación, según lo acordado.

## 2026-11-01 — Paso 3 cerrado en entorno local

Completados controles por acción/perfil, consulta de pedidos para cajera, marcado por cobrar del mozo, mesas físicas para jefe, selectores de empresa, indicadores financieros restringidos, consultas por permiso, protección de detalles de cobro y eventos por empresa/permiso. La caché de cuentas por comensal usa el aislamiento de sesión y los pendientes ajenos/conflictivos bloquean nuevos cobros sin perder identidad.

La gestión de usuarios se verificó por HTTP y navegador. Se añadió lista/revocación de claves en Seguridad con confirmación y auditoría transaccional. El cambio de rol/empresa cierra la sesión abierta y no reutiliza datos anteriores.

Validación: 81 pruebas frontend, 71 servidor, TypeScript y ambas compilaciones; 31 escenarios SQL existentes, 112 combinaciones HTTP denegadas por perfil, recorridos de los cuatro perfiles, gestión visual de usuarios/claves y regresión del reinicio/asunción del paso 2. Base temporal eliminada. No se actualizó al cliente ni se cambiaron migraciones operativas.

Detalle: [cierre-paso-3.md](cierre-paso-3.md). Continúa el paso 4; terminales reales y HTTPS siguen diferidos.

## 2026-11-01 — Paso 2 cerrado en entorno local

Completados el aislamiento de caché por usuario/terminal registrada/permisos, la recuperación de aperturas sin borrador local, la revisión conservadora de pendientes antiguos y la protección del registro de claves ante cambios de sesión. Cola y resoluciones preservadas.

Verificación: 80 pruebas frontend, 70 servidor, 31 escenarios SQL/API/realtime y cuatro recorridos automatizados con Chrome: reinicio completo tras apertura confirmada, cambio de usuario con API parcial, nueva terminal y asunción administrativa de otro autor. Comprobados en SQL ausencia de duplicados y registro de ambos responsables. Builds y TypeScript correctos; bases temporales eliminadas.

Detalle y reproducción: [cierre-paso-2.md](cierre-paso-2.md). HTTPS/terminales del cliente siguen diferidos por decisión del usuario; no se ha desplegado al cliente. Esta entrada actualiza las notas históricas que dejaban estas comprobaciones pendientes.

# Progreso — Tayta & Sabroso POS (Producción)

## Reintento de apertura confirmada — 2026-11-01

- La prueba HTTP con SQL temporal ahora reenvía una apertura firmada tras simular la pérdida de la respuesta y antes de enviar sus ítems: recupera el mismo pedido, conserva una sola apertura y una auditoría, y continúa con los ítems y la referencia firmada. Pasaron 31 escenarios SQL y se eliminó la base temporal. Esto prueba el reintento del servidor; no simula todavía un reinicio completo del navegador. El aislamiento de caché por usuario, permisos e instalación continúa pendiente y la cola debe preservarse.

## Prueba visual de asunción — 2026-11-01

- En una base temporal se comprobó la asunción de una apertura de otra usuaria desde el navegador: la cola llegó a cero y SQL confirmó un plato, autora, administrador y auditorías firmadas. Se corrigió un fallo detectado en la prueba: la apertura offline no guardaba su primer plato en el contenido firmado. También se habilitó desde Configuración el acceso al panel de revisión, que no tenía un botón para abrirlo. Pasaron 31 escenarios SQL, 76 pruebas frontend y compilación. Al probar una recarga, el navegador conservó una mesa de una base temporal anterior y el servidor rechazó correctamente la empresa distinta; el pendiente quedó en cola. Esto revela que el aislamiento de caché pendiente del paso 3 también afecta las pruebas al cambiar de base. No se ha comprobado una interrupción de replay tras confirmar una apertura ni HTTPS en terminales reales; no se debe considerar completa esa validación.

## Prueba visual aislada — 2026-11-01

- En una base SQL temporal, un administrador abrió una mesa, agregó un plato sin conexión y reconectó: la cola pasó de uno a cero y la mesa conservó un plato por S/ 20. SQL confirmó la comanda y dos auditorías con pruebas firmadas (`orders.open` y `orders.openingItems`). Los 31 escenarios SQL previos pasaron. La base temporal se eliminó. No se probó visualmente la asunción por otro usuario, la interrupción con referencias temporales ni HTTPS en terminales del cliente; el paso 2 no queda completamente validado por esta prueba.

## Revisión de asunción y referencias — 2026-11-01

- La resolución temporal exige escritura y lectura confirmadas antes de continuar. La asunción se selecciona por operación, muestra su contenido declarado y respeta el orden de la cola; un administrador global puede revisar firmas cuyo autor perdió acceso a la empresa. La apertura transmite la asunción a su vaciado de ítems. Pasaron 76 pruebas frontend, 70 de servidor y 31 escenarios SQL en base temporal; falta verificar visualmente el recorrido y las terminales HTTPS reales.

## Fase de roles — 2026-11-01 (paso 2 cerrado: la firma queda atada a la escritura)

- **Contrato compartido de acciones** (`server/src/lib/offline-actions.ts`, importado por el navegador y por el servidor): cada una de las 41 rutas de escritura de operaciones y catálogos declara su acción lógica, la plantilla de ruta, el origen de cada valor firmado y sus referencias. Una prueba de servidor falla si una ruta de escritura no declara acción, si dos acciones comparten ruta y método, o si una operación de la cola no tiene acción asociada.
- **Sobre firmado v2:** `version, keyId, authorId, deviceId, companyId, action, method, path, clientOpId, body, params, query`. La firma cubre el cuerpo **lógico** de la petición; las referencias temporales viajan como marcador (`orderRef` / `tableRef` con el `clientOpId` de la apertura) y las resuelve el servidor contra sus propios registros. Las pruebas v1 quedan invalidadas: el navegador vuelve a firmar y las que solo un administrador podía asumir pasan a revisión.
- **El servidor ata la prueba a lo que ejecuta:** antes de la escritura compara acción, método, ruta y contenido firmado con la petición recibida (JSON canónico). Una prueba válida de caja ya no habilita una apertura: `OFFLINE_PROOF_ACTION_MISMATCH` si la acción o la ruta no coinciden, `OFFLINE_PROOF_MISMATCH` si el contenido difiere, `OFFLINE_PROOF_REF_UNRESOLVED` si la referencia no se puede resolver, `OFFLINE_PROOF_UNEXPECTED` si la ruta no admite operaciones firmadas. Ninguna de esas peticiones escribe nada.
- **La asunción se propaga a todos los recorridos:** el replay general (apertura, vaciado de ítems, cobro, caja, compras, kardex, turnos y catálogos) envía ahora `x-offline-assume`, que antes solo viajaba con productos e insumos. La asunción sigue exigiendo administrador global y queda auditada en `auditoria_asuncion_offline` dentro de la misma transacción de la escritura.
- **La resolución de identificadores temporales sobrevive a una interrupción:** la asociación entre el id temporal y el real se guarda en este equipo (`ts_offline_resolutions_v1`) y se restaura al iniciar cada corrida; las operaciones dependientes quedan con el id real en su payload. La apertura ya no se retira de la cola antes de cerrar sus dependencias.
- **El vaciado de ítems de la apertura deja de ser una escritura sin prueba:** los ítems viven en la operación de apertura encolada, se firman con ella y el vaciado viaja con su propia prueba; el servidor compara los ítems firmados con los recibidos. Una diferencia se rechaza con `OFFLINE_PROOF_MISMATCH`.
- **Auditoría:** la fila auditada guarda ahora la acción lógica que la firma autorizó (columna nueva `accion_offline`, migración `0014_offline_audit_action`, aplicada a la base local `TaytaSabroso` el 2026-11-01 tras respaldo `COPY_ONLY` verificado y restaurado en una base temporal: `/var/opt/mssql/data/tayta_backup_9158dbc784ca4a519e5b64585dd89bb3.bak`; `prisma migrate status` confirma 14 migraciones al día).
- **Fallos reales encontrados y corregidos al cerrar el paso (2026-11-01):** (1) el servidor no desenvolvía el marcador firmado (`{ orderRef: { openingClientOpId } }` / `{ tableRef: … }`) antes de resolverlo, de modo que toda referencia temporal firmada se rechazaba con `OFFLINE_PROOF_INVALID` y la resolución contra la apertura no llegaba a ocurrir; (2) la prueba SQL de pedidos se colgaba de forma intermitente porque el listener de `connect` del socket de realtime se registraba después de varias consultas y la conexión ya consumida dejaba la espera sin resolver — ahora el listener se registra al crear el socket y el lanzador corta la prueba a los 15 minutos; (3) la prueba de procedencia de firma en SQL seguía usando el sobre v1 y se actualizó al v2.
- **Verificación:** TypeScript y compilación de ambos proyectos; 75 pruebas de frontend y 70 de servidor (incluida la cobertura del contrato contra el inventario de rutas y la comprobación de que la acción firmada sea la de la ruta) y los 31 escenarios SQL/API/realtime de pedidos, que comprueban que una prueba válida no autoriza otra escritura, que el contenido alterado no se ejecuta y que las referencias firmadas se resuelven contra la apertura que las originó. También pasaron: 13 pruebas SQL de productos, 18 de insumos, gestión de usuarios, correcciones de pago, vales de compra y el catálogo de mesas.
- **Cobertura de `OFFLINE_PROOF_UNEXPECTED`:** la guarda se prueba de forma unitaria (`offlineRouteError`). Por HTTP es inalcanzable a propósito: el control de permisos se aplica antes que la verificación de la firma, así que una ruta no autorizada se rechaza con `FORBIDDEN` y nunca revela detalles del mecanismo de pruebas.
- **Limitaciones que se mantienen (no resueltas en código):** la firma del navegador usa WebCrypto, que exige HTTPS o `localhost`; en una terminal LAN que entra por HTTP no hay `crypto.subtle`, no hay clave y la cola no se sincroniza. La instalación del cliente publica HTTPS con Caddy, pero falta confirmarlo en las terminales reales. El servidor sustituye el mesero por el de la sesión y ese campo no se compara.
- **Pendiente de la fase:** pruebas HTTP de `/api/users`, integración del cambio de PIN propio con el mismo bloqueo y auditoría, revocación de claves de firma desde la interfaz (la API existe), aislamiento de caché por terminal, filtrado por recurso en eventos realtime, y recorrido visual en terminales reales.
- **Estado del árbol de trabajo:** este bloque y el del 2026-10-31 están sin consolidar en Git (84 archivos modificados o nuevos en el último `git status`); el repositorio local no tiene commit que los contenga y el cliente no recibió esta versión. No se ha hecho commit porque no se solicitó.

## Fase de roles — 2026-10-31 (paso 1 conectado, paso 2 cerrado en su primera entrega)

- **Paso 1, control de acceso:** el inventario de `route-permissions.ts` ya no es solo un inventario: se aplica con `enforceRoutePermission` en operaciones, catálogos y sincronización, y con `requirePermission` en usuarios, reportes, bancos y medios de pago. Dos pruebas lo vigilan: una detecta rutas declaradas sin política y otra comprueba que cada ruta de escritura traslade la identidad autenticada y no la enviada en el cuerpo. La matriz de permisos (Administrador, Jefe de restaurante, Cajero, Mesero) rechaza roles desconocidos y exige las dos restricciones de empresa.
- **Gestión de usuarios montada:** la API `/api/users` exige `users.manage` y el servicio es transaccional (PIN único, exclusión de altas concurrentes, protección del último administrador, revocación de sesiones y auditoría sin guardar PIN). La pantalla vive en Configuración y solo se muestra al administrador global. Verificado en base SQL temporal. **Pendiente honesto:** esas pruebas son de servicio, no hay pruebas HTTP de `/api/users`, y el cambio de PIN propio sigue en la ruta anterior con `requireRoles('Administrador')`.
- **Paso 2, autoría offline verificada (cerrado en su primera entrega):** cada operación se firma en el equipo que la originó al entrar en la cola, con una clave ECDSA P-256 no exportable guardada en IndexedDB y ligada a usuario + terminal. El servidor verifica la firma **antes** de ejecutar la escritura, la conserva junto a la fila auditada de esa misma transacción y exige prueba en todo replay. Un replay sin prueba se rechaza con `OFFLINE_PROOF_REQUIRED` sin escribir nada; una firma de otro usuario o de otra terminal solo la puede asumir un administrador global (rol `Administrador` sin empresa asignada), con la asunción registrada en `auditoria_asuncion_offline` en la misma transacción de la escritura. **Corrección del 2026-11-01:** esa entrega ataba la firma solo al identificador de operación, no a la escritura ejecutada; el vínculo con la acción, la ruta y el contenido se completó ese día (ver la entrada del 2026-11-01).
- **Limitación de entorno (no resuelta en código):** la firma del navegador usa WebCrypto, que exige HTTPS o `localhost`. En una terminal LAN que entra por HTTP el navegador no expone `crypto.subtle`, no hay clave y la cola no se sincroniza. La instalación del cliente publica HTTPS con Caddy, pero falta confirmarlo en las terminales reales.
- **Pendiente de la fase:** pruebas HTTP de `/api/users`, integración del cambio de PIN propio con el mismo bloqueo y auditoría, revocación de claves de firma desde la interfaz (la API existe), aislamiento de caché por terminal, filtrado por recurso en eventos realtime, y recorrido visual en terminales reales. No activar ni desplegar como solución de roles completa hasta completar esas etapas.

## Preparación de facturación electrónica — 2026-10-30

- Se agregó una base aislada de estados de documento y aritmética en céntimos, con pruebas de resultado incierto y cálculo de IGV incluido. Todavía no está conectada al POS ni emite documentos.
- Pendiente: verificar por cada RUC la habilitación, canal SUNAT/OSE, certificado, usuario y series existentes; confirmar reglas con el contador. Falta implementar persistencia fiscal, correlativos, XML y firma, envío y consulta de CDR, notas/bajas, interfaz y pruebas reales en SUNAT. No activar producción ni presentar tickets actuales como comprobantes electrónicos.
- SUNAT publica en la RS 000048-2026 reglas específicas de envío y de resumen diario; contrastar la vigencia aplicable y las guías técnicas actualizadas al implementar cada tipo. Las pruebas ejecutadas son únicamente unitarias; no se probaron integraciones SUNAT.

## Rediseño de cuentas y liberación de mesas — 2026-10-29

- Reparto por comensal rediseñado con selección de cuenta, controles de cantidad, unidades disponibles y totales; cobro con tarjetas de medios, historial, saldo y cálculo de vuelto. El mismo diseño de ticket interno se usa desde cobro y Libro de Caja, con impresión y compartir.
- El último abono confirmado libera la mesa local con protección por ID de orden; eventos de cierre y replay reconcilian otras terminales y mesas temporales. Un reintento idempotente ahora informa si la orden ya está cerrada. El ticket offline indica si está pendiente de sincronización.
- Verificación: compilación frontend y servidor, TypeScript, 56 pruebas frontend y 19 escenarios SQL/API/realtime en base temporal, incluido reintento del abono tras cierre. En navegador con otra base temporal se repartieron dos unidades, se cobraron ambas cuentas y se comprobó que la mesa quedó libre; la base se eliminó. Falta revisar visualmente ambos temas y anchos, impresión física y el recorrido en terminales reales.

## Cuentas por comensal y pagos mixtos — 2026-10-29

- Corrección de instalación local: el API mostró columnas ausentes porque el código nuevo consultaba `transacciones` antes de aplicar `0008_diner_bills` en `TaytaSabroso`. Se creó `TaytaSabroso_before_diner_bills_20261029.bak` con `COPY_ONLY, CHECKSUM`, pasó `RESTORE VERIFYONLY`, se copió a `/Users/waltermauromoncadarubio/Documents/TaytaSabroso_backups/` y el SHA-256 coincidió (`65389d452812214e759749b7325d76beb18e7ed834234b56e1a43106696f9c68`). `prisma migrate deploy` aplicó `0008`; `migrate status` quedó al día y una lectura Prisma de `transacciones` funcionó. Esto corresponde a la base local, no a Windows del cliente.
- Una comanda en estado `por_cobrar` puede repartirse en cuentas por comensal, asignando cada unidad de plato una sola vez. Cada cuenta recibe un ticket interno independiente y guarda tipo de documento solicitado y datos del receptor para la futura emisión de boleta o factura. Un plato compartido figura completo en una cuenta; otros comensales pueden aportar un importe libre a esa misma cuenta, identificado por aportante.
- Cada cuenta admite varios abonos y medios de pago. Cada abono crea una transacción de caja vinculada a la cuenta, registra efectivo recibido y vuelto, y acredita solo el importe abonado al banco correspondiente. La mesa se libera al saldar todas las cuentas. El cobro único anterior sigue disponible para comandas sin reparto. La corrección de medio de pago con PIN se extiende a cada abono.
- El POS muestra reparto, saldos, referencias, constancias y tickets internos para imprimir o compartir; Libro de Caja permite reabrir el ticket de cada abono. La cola offline conserva reparto y abonos de comandas ya sincronizadas con identificadores definitivos; los conflictos detienen la cola para conciliación. Una comanda todavía temporal debe sincronizarse antes de repartirla, porque sus IDs de platos pueden cambiar.
- La migración `0008_diner_bills` se aplicó correctamente junto con las anteriores en una base SQL temporal, eliminada al terminar. Validación: TypeScript, build, 56 pruebas frontend, 31 servidor y 19 escenarios SQL/API/realtime de pedidos, incluida la prueba de cinco cuentas por S/ 100 y pagos simultáneos. **Pendiente:** respaldo verificable y actualización de la instalación Windows del cliente, más recorrido visual y de impresión en terminales reales. No se aplicó la migración a la base operativa del cliente.

## Ampliación de mesas físicas de El Tayta — 2026-10-28

- «Nueva Mesa» vuelve a abrir el formulario. En El Tayta el administrador elige Primer Piso, Mezanine, Jardín o Terraza y capacidad (4 por defecto); el servidor asigna series independientes P/M/J/T bajo bloqueo SQL. Las altas exigen conexión y se notifican a otras terminales. El rol Coordinador queda preparado sin crear aún cuentas ni gestión de usuarios.
- La API rechaza crear mesas manuales de El Tayta por la ruta antigua y exige rol en la nueva. El configurador reconoce mesas físicas añadidas tras las 43 iniciales y no las archiva; bloquea cambios si falta una mesa base mientras existen ampliaciones. Delivery, Llevar y Barra conservan su numeración y comportamiento.
- Verificación: compilación y 55 pruebas de frontend; compilación y 31 pruebas de servidor; prueba SQL aislada de numeración por ambiente, concurrencia, autorización, lectura desde otra sesión y conservación del catálogo (base temporal eliminada). La imagen Docker `linux/amd64` compiló. El informe de solo lectura de la base local indica `already_configured`, cero pedidos activos y las 43 mesas base intactas. Pendiente de publicación y ejecución de actualización en Windows del cliente.


## Ambientes y mesas de El Tayta — 2026-10-27

- Distribución solicitada: Primer Piso 01–05, Mezanine 06–12, Jardín 13–26, Terraza 27–35 (capacidad 4) y Barra B01–B08 (capacidad 1). Delivery y Llevar comparten una secuencia transaccional desde 36; cada mesa temporal se oculta al cobrar/anular y su número permanece en el pedido histórico. La cola offline conserva el ambiente y sustituye `Pendiente` por el número asignado al sincronizar.
- El configurador `server/src/scripts/configure-tayta-tables.ts` informa estado `ready`, `blocked` o `already_configured`; exige respaldo y sincronización para aplicar, rechaza pedidos activos/conflictos, archiva las mesas antiguas libres y crea el nuevo catálogo en una transacción. `deploy/client/actualizar-cliente.bat` genera informes antes/después y solicita revisión antes de aplicar en la base del cliente.
- En la base local `TaytaSabroso`, el informe previo encontró ocho mesas antiguas libres, cero pedidos activos y cero conflictos. Respaldo `TaytaSabroso_before_tables_20261027.bak` creado con `CHECKSUM`, comprobado con `RESTORE VERIFYONLY` y copiado a `/Users/waltermauromoncadarubio/Documents/TaytaSabroso_backups/` (SHA-256 coincidente). La configuración local se aplicó y el informe posterior indicó `already_configured`.
- Validación: 55 pruebas cliente, 31 servidor y 18 escenarios SQL/API/realtime de pedidos aprobados; prueba SQL aislada cubrió bloqueo por pedido activo, respaldo obligatorio, configuración idempotente, ocho sillas ocupadas sin crear B09, aperturas simultáneas Delivery/Llevar 36–37, reintento, cobro/anulación e historial. Imagen Docker `linux/amd64` construida y ejecutó el informe de mesas en modo de solo lectura contra la base local.
- La instalación Windows del cliente sigue pendiente de informe propio, respaldo nuevo y aplicación supervisada; los datos locales no se copiaron al cliente.

## Saldos negativos de insumos — 2026-10-27

- Entrega para cliente en preparación: la imagen Docker incluye el conciliador compilado en `dist/scripts/` y `actualizar-cliente.bat` se amplió para generar informe previo, pausar para revisión, aplicar solo casos verificables y generar informe posterior antes de reabrir la aplicación. Los informes se guardan en `deploy/client/reports/` fuera de Git; no se ha ejecutado el `.bat` en Windows ni aplicado la conciliación del cliente.
- Imagen de prueba `linux/amd64` construida y ejecutada: el conciliador generó un JSON de solo lectura desde el contenedor; el modo `--apply` sin `--backup-verified` fue rechazado antes de conectar a SQL. Compilaciones y 54 pruebas cliente / 31 servidor aprobadas. La base local cambió mientras se preparaba esta entrega: el informe reciente registra `INS-020` con `2.8 kg` y un salto histórico en `revision_manual`; las cifras anteriores de `-0.25 kg` corresponden al informe previo y no deben extrapolarse al cliente.
- Se corrigió la deducción de recetas y mermas para conservar saldos negativos en SQL y en el estado local. Antes, Kardex podía mostrar `-0.05 kg` mientras `insumos.stock_actual` se guardaba como cero; al recargar se perdía el déficit.
- Compras y regularización de vales ahora suman a la existencia negativa. Cuando el saldo previo es cero o menor, el costo del remanente usa el costo neto unitario de la compra, sin promediar unidades que aún no existían.
- `server/src/scripts/reconcile-negative-stock.ts` prepara un reporte JSON con `--report=ruta.json`. `--apply --backup-verified` corrige solo secuencias de Kardex verificables y aumenta la versión del insumo; marca los saltos ambiguos para revisión manual. Ejecutar primero en modo reporte y verificar un respaldo SQL del cliente antes de aplicar. La conciliación en la instalación del cliente sigue pendiente; este cambio no afirma haber accedido a esa base.
- Desde `server/`, tras `npm run build`: `node dist/scripts/reconcile-negative-stock.js --report=conciliacion.json` genera el informe. Tras revisar diferencias y verificar un respaldo restaurable de esa misma base, `node dist/scripts/reconcile-negative-stock.js --report=conciliacion-aplicada.json --apply --backup-verified` aplica solo los insumos corregibles. Detener operaciones de terminales durante la aplicación y conservar ambos informes con el respaldo.
- Verificación local: TypeScript y compilación de ambos proyectos correctos; 54 pruebas cliente, 31 servidor, 18 escenarios SQL/API/realtime de pedidos y prueba SQL aislada de compras/vales aprobados. Las bases temporales de prueba se eliminaron.
- El informe de solo lectura sobre la base SQL local encontró `INS-020 Tomate Italiano` con `0 kg` persistidos frente a `-0.25 kg` reconstruidos de 4 movimientos: corregible tras respaldo. Señaló otros 5 insumos para revisión manual por saltos no explicados. **No se aplicó la conciliación ni se accedió a la instalación Windows del cliente**; allí siguen pendientes el respaldo, el informe propio, la aplicación supervisada y la comprobación visual/F5.

## Actualización de la instalación del cliente — 2026-10-26

- Se publicó `303b6e9` con descuentos por insumo, precios de venta con IGV incluido, las migraciones `0006_purchase_item_discount` y `0007_sale_prices_include_igv`, y la corrección del campo «Precio unitario» de compras de `step="0.1"` a `step="0.01"`. El remoto `main` se comprobó en ese commit antes de la actualización.
- Se publicó `be03c72` con `deploy/client/actualizar-cliente.bat`. Desde la raíz del repositorio, el archivo hace `git pull --ff-only`, construye la imagen, exige confirmar respaldo SQL y sincronización de terminales, detiene `app`/`web`, ejecuta `prisma migrate deploy` y `prisma migrate status` con el servicio `app` (sin inicializador), recrea los contenedores y muestra commit, imagen y logs. Si la migración falla, los contenedores quedan detenidos.
- El primer `git pull` en `D:\SistemaWeb\taytaSabrosoApp` se detuvo porque el cliente había cambiado `compose.client.yml` para publicar HTTPS en `8443` y añadido `default_sni` a `deploy/client/Caddyfile`. Se publicó `2bff1f5`: Compose ahora usa `POS_HTTPS_PORT` desde el `.env` local (443 predeterminado; `8443` en el cliente), deja de publicar el puerto 80 y el Caddyfile versionado incluye `default_sni`. Se indicó respaldar ambos archivos locales antes de restaurarlos y hacer el pull; `CORS_ORIGIN` debe incluir `:8443` si esa es la URL de acceso.
- El siguiente intento del `.bat` se detuvo antes de construir porque había dos ejemplos versionados eliminados (`.env.example`, `deploy/client/app.env.example`) y otro modificado (`deploy/client/initial-config.example.json`). Se indicó respaldar el ejemplo modificado y restaurar solo esos tres archivos; los archivos reales `.env` y `deploy/client/app.env` quedaron fuera de Git y no se tocaron.
- El usuario confirmó después que la actualización «quedó perfecto». Esta confirmación es su reporte operativo; en la conversación no se adjuntó la salida final del `.bat`, el estado de las migraciones ni una consulta SQL del equipo Windows. Para futuras entregas, conservar commit, ID de imagen, respaldo verificado y resultado de `prisma migrate status`.

## Precios de venta con IGV incluido — 2026-10-26

- El precio registrado en Productos y Fichas & Recetas se interpreta como precio final con IGV. Cliente y API calculan `total = suma(precio × cantidad)`, extraen el subtotal dividiendo entre 1.18 y obtienen el IGV por diferencia. Un producto de S/ 45.00 se cobra por S/ 45.00 (subtotal S/ 38.14; IGV incluido S/ 6.86).
- Comanda, cobro, cuenta preventa, ticket imprimible y PNG de WhatsApp muestran el IGV como desglose incluido, sin sumarlo otra vez. Los tickets históricos cobrados conservan importes y etiqueta del cálculo anterior.
- La migración `0007_sale_prices_include_igv` recalcula solo pedidos abiertos, en cocina o por cobrar; no modifica los cobrados ni anulados. La caché local normaliza pedidos no cobrados al cargar, incluidos pendientes sin conexión.
- Verificación: TypeScript, builds, 54 pruebas cliente, 31 servidor y 17 escenarios SQL/API/realtime de pedidos correctos. La prueba SQL aislada cubrió migración, cobro S/ 45.00, vuelto, caja e historial, y eliminó su base temporal.
- En la base local `TaytaSabroso` se verificó un respaldo `TaytaSabroso_before_igv_20261026.bak` en la ruta SQL `/var/opt/mssql/data/`; luego se aplicó `0007`. La única orden por cobrar pasó de S/ 53.10 a S/ 45.00; las cinco órdenes cobradas conservaron sus importes. El usuario reportó posteriormente la actualización de la instalación del cliente; falta conservar evidencia directa del resultado de la migración en su SQL Server.

## Descuento por insumo en compras — 2026-10-26

- Corrección de entorno local: se aplicó `0006_purchase_item_discount` a la base configurada `TaytaSabroso` tras comprobar que era la única migración pendiente. `prisma migrate status` quedó actualizado y una lectura de compras con sus detalles funcionó. Esto no implica despliegue en la base del cliente.
- Ajuste visual posterior: las tres modalidades de compra muestran etiquetas visibles en cada casilla (insumo, cantidad, precio unitario, descuento y total neto). Se ampliaron los modales, los renglones se distribuyen por ancho y los importes se muestran en bloques; «Pasar Compra a Limpio» indica si el detalle coincide con el vale. TypeScript, build y 50 pruebas cliente correctos. La revisión interactiva quedó en login por falta de PIN de prueba.
- Compras formales y vales con detalle aceptan descuento en soles por renglón antes del IGV. El formulario y el listado muestran el total descontado; el importe neto gobierna el total, el pago y el costo de Kardex. Un vale sin insumos conserva su monto manual.
- «Pasar Compra a Limpio» acepta descuentos al completar un vale vacío o al ajustar precios y descuentos de insumos ya registrados, conservando insumos, cantidades y total del vale. El servidor actualiza detalle, Kardex y costo promedio en una transacción; caja, banco y crédito no se vuelven a afectar.
- La migración `0006_purchase_item_discount` añade `descuento` a `detalle_compras` con valor inicial cero. API, tipos, mapeo y cola offline trasladan el nuevo campo. El servidor valida cada línea y la suma neta con IGV antes de guardar.
- Verificación: TypeScript, builds, 50 pruebas cliente y 30 servidor correctos; la prueba SQL aislada aplicó seis migraciones y cubrió creación, descuentos, regularización y reintento. La base temporal se eliminó. El usuario reportó posteriormente la actualización de la instalación del cliente; falta conservar evidencia directa de la migración `0006` y una revisión visual interactiva de estos formularios.

## Paquete Docker inicial para cliente — 2026-10-24

- Imagen `linux/amd64` con frontend, API y Socket.IO en el mismo origen; Compose añade Caddy con HTTPS local y certificados persistentes. SQL Server permanece instalado en Windows. Instrucciones en `deploy/client/README.md`.
- `server/prisma/init-client.ts` inicializa exclusivamente una base nueva: dos empresas con datos reales, mesas configuradas, efectivo, secuencias en cero, caja inicial cero y un administrador con PIN nuevo. No ejecuta seeds demo y rechaza una base con datos.
- La compilación de producción ya no inicia con catálogos/operaciones ficticios; Configuración y voucher leen identidad comercial de la API. El ticket se presenta como documento interno, sin afirmar emisión electrónica.
- Verificación local: TypeScript y build frontend/servidor correctos; 50 pruebas cliente y 28 servidor aprobadas; imagen Docker `linux/amd64` construida; `prisma validate` dentro del contenedor correcto. Imagen local: `sha256:07d5bcb02ed2bc082937321703252cb3b2cc07ebfacf5e8364170b9bd94accbd`.
- **Pendiente de campo:** datos reales y PIN del cliente, conexión al SQL Server 2025 de Windows, inicialización de su base nueva, confianza del certificado en terminales, recorrido operativo LAN/offline, impresión física, respaldo y restauración. No declarar el piloto aprobado hasta completar esas pruebas. El árbol de trabajo contiene cambios locales previos aún sin consolidar en Git.

> Actualizado `2026-10-23`: vales provisionales “Al Paso” sin insumos y corrección de alineación de lupas.

## Vales provisionales sin insumos — 2026-10-23

- Un vale provisional puede registrarse con monto manual positivo y detalle vacío. Registra el pago según caja, banco o crédito; deja Kardex y existencias pendientes. La compra formal sigue exigiendo insumos.
- “Pasar a Limpio” exige detalle para estos vales y comprueba que su total, incluido IGV, coincida con el importe original. La API registra detalle, entradas de Kardex y costo/stock en una transacción; los vales con detalle previo lo conservan. El reintento de una factura ya aplicada no duplica entradas.
- La cola sin conexión transporta el detalle de regularización. Se impide regularizar un vale que aún tiene ID temporal hasta que se sincronice. Las lupas de búsqueda superpuestas en Kardex, Compras y Recetas se centran verticalmente.
- Comprobación: TypeScript, builds, 50 pruebas cliente y 28 pruebas servidor correctos. La prueba SQL en una base temporal confirmó caja, banco, crédito, stock pendiente, total distinto, insumo retirado, regularización, reintento y conservación de vales con detalle; eliminó la base temporal al finalizar. Pendiente revisión visual interactiva de las búsquedas.

> Actualizado `2026-10-22`: mejora de contraste en la cinta Cuentas Activas del Libro de Caja, sobre la corrección autorizada del medio de pago implementada ese día. La migración `0005_payment_corrections` fue probada en una base SQL temporal y aplicada a la base SQL configurada del proyecto.

## Cuentas Activas: contraste del filtro seleccionado — 2026-10-22

- En modo claro, el saldo y el alias de la cuenta bancaria seleccionada ahora usan texto claro sobre el fondo terracota. Las cuentas no seleccionadas mantienen el saldo verde; el modo oscuro y los estilos globales conservan su comportamiento.
- El estado seleccionado se expone con `aria-pressed`. No se modificaron filtros, cálculos, saldos ni llamadas a la API.
- `npm run lint`, `npm run build` y `git diff --check` correctos. El contraste calculado entre el texto claro y el terracota es **6,28:1**. La revisión interactiva de cuentas seleccionadas, «Ver Todas» y «Solo Caja Efectivo» quedó pendiente porque la sesión del navegador abrió en el login y no se introdujo un PIN.

## Corrección de medio de pago — 2026-10-22

- En Libro de Caja, las ventas cobradas persistidas muestran **Corregir medio de pago**. El formulario exige un nuevo método activo de la misma empresa, referencia si el método la requiere, motivo y PIN personal de administrador; muestra el historial de correcciones.
- El PIN inicial de demostración `1004` estaba visible en el login y no sirve como autorización: se retiró el acceso rápido y se bloquea la corrección con ese PIN. Un administrador puede rotarlo en Configuración → Seguridad (6–12 dígitos); el cambio revoca sus otras sesiones.
- El servidor verifica operador y autorizador, bloquea la transacción de venta, comprueba el estado visto por el operador y cambia cuenta bancaria, transacción, pedido y auditoría dentro de una sola transacción SQL. El PIN no se guarda. La operación es solo en línea y cada intento usa un UUID estable para reintentos.
- Los turnos cerrados conservan su arqueo; cuando la corrección altera efectivo, se registra un ajuste de reclasificación en el turno vigente que no incrementa ventas ni gastos. Los cálculos de efectivo se limitan al turno abierto. Realtime refresca caja y bancos en las demás terminales.
- Validación: `prisma validate`, build servidor y cliente, TypeScript, 50 pruebas cliente y 28 pruebas servidor aprobadas. Una base SQL temporal aplicó las cinco migraciones y comprobó efectivo ↔ banco, BBVA → BCP, PIN inicial/incorrecto, rotación por HTTP, referencia obligatoria, método inactivo, idempotencia, dos correcciones simultáneas, reporte y arqueo cerrado; la base temporal fue eliminada.
- `prisma migrate deploy` aplicó `0005` a la base configurada, sin editar ni crear ventas existentes. Pendiente: revisión visual/interactiva en Libro de Caja con ventas reales de prueba en un entorno identificado.

> Actualizado `2026-10-21`: **Modo Claro/Oscuro/Sistema implementado**, conservando los cambios previos de Kardex y cobro.
> Última validación: **50 pruebas cliente aprobadas**, TypeScript y build frontend correctos.
> Revisión visual con componentes reales y contexto de prueba sin escrituras operativas; no equivale a una prueba integral contra SQL.
> El login local devolvió HTTP 500 durante la revisión del tema. Persistencia real de operaciones y prueba física de impresión pendientes.
> Cambios locales conservados; esta entrada no afirma commit/push. Las entradas siguientes conservan resultados históricos de sus respectivas ejecuciones.

## Modo claro integral — 2026-10-21

### Arquitectura y alcance implementado

- `public/theme-init.js` se ejecuta desde `index.html` antes de React y comparte un único almacén con `src/context/ThemeContext.tsx`. Aplica `data-theme`, `color-scheme` y la clase oscura sobre `<html>`, incluidos los portales. Preferencia ausente/inválida: oscuro. Única clave persistida por este almacén: `ts_ui_theme_v1`.
- Claro, Oscuro y Sistema disponibles antes del login, en el pie de la barra lateral (menú compacto también en pantallas estrechas) y en la nueva pestaña Apariencia de Configuración. Impresoras sigue siendo la pestaña inicial.
- Sistema escucha `prefers-color-scheme` únicamente mientras está seleccionado. El evento `storage` sincroniza pestañas. Fallos de almacenamiento mantienen la preferencia en memoria. No se recarga ni se cambia la clave de las pantallas para aplicar el tema; cerrar sesión no borra la preferencia.
- El cambio visual desactiva transiciones durante dos cuadros para evitar mezclas transitorias de texto y fondo poco legibles. No bloquea los formularios ni sustituye el árbol de la aplicación.
- `src/index.css` concentra las paletas. Familias: superficies (`surface-*`, `panel*`), textos (`ink-*`, `on-surface*`), bordes (`edge-*`, `outline*`), selección, foco, estados de éxito/advertencia/peligro/información y sombras. Las variantes numéricas conservan diferencias de tono/opacidad del tema oscuro original; al añadir UI se debe reutilizar la función semántica adecuada, no un hexadecimal ni una variante elegida solo por parecido.
- Claro usa fondo cálido `#F7F4F0`, panel blanco, texto `#292320`, terracota `#823B19` y dorado legible `#805B00`. El dorado luminoso se mantiene como acento decorativo. Los textos sobre acciones sólidas tienen tokens separados de títulos y selecciones suaves.
- Migración visual de login/carga/error general, navegación, mesas, comanda/notas, cobro, Kardex/insumos, compras, productos, recetas, cuentas/métodos, caja, ratios, reportes, configuración e impresoras; también modales globales, confirmaciones y avisos presentes en esos componentes.
- Logo y fotografías conservan sus colores. Si falla la imagen del login, aparece el nombre e icono existentes. No se añadieron dependencias ni cambios de API, esquema, autenticación, cálculos, permisos o sincronización para el tema. Se trabajó sobre las modificaciones locales existentes; se guardó una copia previa en `/tmp/theme-baseline` para comparar el alcance de esta intervención.

### Excepciones visuales intencionales

- Papel de `ReceiptModal.tsx` y `PrinterTestModal.tsx`: blanco, negros/grises fijos, contenido y reglas de 80 mm conservados. Solo se tematiza el marco exterior y sus controles.
- Colores originales de imágenes/logo y colores de marca sobre fondos sólidos permanecen separados de los textos adaptables. Gradientes y sombras tienen variables propias; no se aplicó inversión ni filtros a la aplicación.
- La auditoría automatizada de colores permite explícitamente las regiones de papel; los valores de paleta se centralizan en CSS. Esta auditoría evita reintroducir colores directos en componentes, pero no sustituye una revisión visual.

### Comprobaciones realizadas

| Comprobación | Resultado y alcance |
|---|---|
| Preferencia y arranque | Pruebas del inicializador real: ausente, válida, inválida, almacenamiento inaccesible, sistema, cambios de SO simulados y eventos entre pestañas. |
| Persistencia | Login real: elegir claro y recargar conserva la preferencia. Sincronización entre dos pestañas de la vista de prueba comprobada. |
| Automatización | 8 pruebas de tema; 50 pruebas cliente totales, incluidas las existentes de cobro e inventario. Contraste de paleta, cambio atómico, clave de almacenamiento y excepciones de papel cubiertos. |
| Pantallas | Capturas claras/oscuras de mesas, Kardex, compras, productos, recetas, ratios, movimientos, bancos, reportes y configuración con componentes reales y contexto simulado. |
| Capas y formularios | Menú portal de Kardex, edición de insumo, notas, cobro, turno, offline, recibo y prueba de impresión revisados en ambos temas. |
| Estado conservado | Efectivo S/200, voucher `TEMA-123`, nota editada y nombre de insumo sin guardar permanecen al cambiar tema. Se cancelaron formularios de prueba. |
| Empresas y tamaños | Vistas El Tayta, Sabroso y consolidada; selector compacto a 390 px y mesas a 820 px mediante iframe. No se afirma cobertura exhaustiva de todos los estados en cada tamaño. |
| Legibilidad | Auditoría de texto renderizado de las diez pantallas principales en claro sin fallos detectados tras ajustes. Excluye iconos, deshabilitados y fondos con gradientes; no es certificación integral WCAG. |
| Recibo | Texto del comprobante idéntico antes/después de cambiar tema; papel blanco y texto oscuro. No se ejecutó impresión física ni comprobación del diálogo nativo de impresión. |
| Verificación de código | `npm run lint`, `npm run build`, `npm test`, `git diff --check`. Vite conserva advertencia de bundle superior a 500 kB. |

Las vistas posteriores al login se comprobaron mediante una aplicación temporal que importa los componentes reales y reemplaza únicamente el contexto POS por datos ficticios y manejadores sin escritura. No se registraron ventas, movimientos ni stock en una base operativa. Las capturas son evidencia de presentación e interacción local, **no sustituyen las pruebas integrales de operación**.

### Evidencia y pendientes explícitos

Capturas en [evidencias/temas](evidencias/temas/): [login claro](evidencias/temas/login-claro.png), [mesas claro](evidencias/temas/mesas-claro.png), [mesas oscuro](evidencias/temas/mesas-oscuro.png), [apariencia](evidencias/temas/apariencia-claro.png), [selector a 390 px](evidencias/temas/selector-390-claro.png), [Kardex](evidencias/temas/kardex-claro.png), [recibo claro](evidencias/temas/recibo-claro.png) y [recibo oscuro](evidencias/temas/recibo-oscuro.png). El directorio incluye las demás pantallas y modales revisados.

- Resolver el HTTP 500 del login local antes de realizar una sesión integral con catálogo/órdenes reales de una base temporal identificada. No se investigó ni modificó el backend como parte del tema.
- Pendiente: completar la matriz exhaustiva de todos los formularios y estados vacíos/carga/error/conflicto/deshabilitado, navegación por teclado en cada modal y todos los anchos. Se revisaron muestras representativas, no todas las combinaciones.
- Pendiente: prueba integral de cobro/liberación, inventario y cola offline durante cambios de tema, con inspección de tráfico y persistencia. El almacén de tema no importa API ni contexto de negocio; esto y las pruebas locales no constituyen por sí solos una garantía E2E.
- Pendiente: impresión nativa/física de 80 mm y cambios reales de preferencia del sistema operativo (estos últimos están simulados en pruebas automatizadas).
- No se repitieron suites servidor/SQL para esta adaptación visual. No se afirma ausencia absoluta de regresiones por compilar.
- La revisión visual posterior de Kardex verificó el portal y edición en el contexto de prueba; las limitaciones operativas anotadas en su entrada histórica siguen vigentes.

## Métodos de cobro: selección, campos y validación — 2026-10-21

### Problema y corrección

- La pantalla iniciaba con el texto `Efectivo` y sin ID seleccionado, mientras el catálogo mostraba `Efectivo en Caja`: ninguna tarjeta quedaba marcada. Al pulsarla, la comparación literal dejaba de reconocer efectivo y mostraba voucher en lugar del cálculo de vuelto.
- `src/components/PaymentScreen.tsx` mantiene una selección por ID y deriva del mismo método el nombre, categoría, cuenta bancaria, referencia requerida y datos enviados a `completePayment`.
- El catálogo visible incluye únicamente métodos activos/no eliminados de la empresa de la mesa y compartidos (`ambas`), independientemente del filtro global. Se retiró el fallback a la primera mesa cuando no existe la seleccionada.
- La selección inicial prioriza la categoría `Efectivo` y, si no existe, el primer método disponible. Espera un catálogo inicialmente vacío. Un refresco conserva una selección válida; si desaparece o se desactiva, la selección queda vacía y exige elección explícita, sin cambiar silenciosamente a otro método.
- Sin métodos disponibles se muestra un aviso, se bloquea confirmar y se conserva el acceso a administrar métodos. Se eliminaron las tres opciones genéricas de respaldo, según decisión del usuario.
- El panel de efectivo depende de la categoría, no del nombre. El voucher se muestra y exige solo si `requiresReferenceNumber` lo indica; el destino bancario corresponde al método seleccionado. Las tarjetas comunican selección mediante `aria-pressed`.
- Cambiar de método limpia la referencia y conserva el importe de efectivo dentro de la misma orden. Cambiar de mesa/orden reinicia selección, referencia e importe; la reconciliación evita presentar datos de la orden anterior.
- Campo de efectivo vacío equivale al total exacto; cero explícito, importes negativos, inválidos o insuficientes bloquean el cobro. La misma validación controla el botón y su manejador; los errores se muestran junto a la confirmación.
- Se envían nombre e ID seleccionados, importe recibido en efectivo o total para otros métodos, y referencia únicamente cuando corresponde. El vuelto mantiene dos decimales.
- `src/lib/paymentSelection.ts` concentra filtrado, reconciliación, resolución por ID y preparación/validación del cobro para poder probarlos sin registrar operaciones.
- En `src/context/POSContext.tsx`, un ID explícito tiene prioridad exclusiva al resolver la cuenta: no se sustituye por otro método homónimo. Un ID explícito no válido devuelve `null` antes de actualizar saldos, transacciones o liberar mesa. Las llamadas antiguas sin ID conservan búsqueda por nombre, limitada a métodos disponibles de la empresa y compartidos.
- Se conservaron distribución, colores, iconos, tamaños y estilos existentes; únicamente se añadieron avisos de validación y apariencia deshabilitada. No se modificaron API pública, esquema, migraciones, impuestos, sincronización ni comportamiento de Pago Dividido.

### Validación realizada y límites

- `tests/paymentSelection.test.ts`: cinco pruebas nuevas cubren selección por categoría/nombres personalizados, carga tardía, actualización/invalidez, empresa/compartidos/inactivos/eliminados, IDs y cuentas con nombres duplicados, efectivo vacío/cero/negativo/inválido/insuficiente/exacto/vuelto, referencias configurables y datos del cobro.
- `npm run lint`, `npm run build`, `npm test` y `git diff --check`: correctos; **42 pruebas cliente aprobadas**. Vite conserva el aviso de bundle superior a 500 kB; no impide compilar.
- El login local funcionó durante esta revisión, pero al terminar de cargar el catálogo todas las mesas estaban libres. La comprobación visual se hizo en una vista temporal que renderiza el `PaymentScreen` real con contexto ficticio y sustituye `completePayment` por captura de argumentos, sin escrituras de venta en la base operativa.
- Navegador: efectivo marcado inicialmente; pulsarlo mantiene cálculo de vuelto; S/ 150.00 sobre S/ 113.28 produce S/ 36.72. Se recorrieron Plin, POS, transferencia y Yape; cambiar desde Plin a POS limpió el voucher y volvió a bloquear confirmar. Cero mostró saldo faltante y bloqueó el botón. Volver a efectivo conservó los S/ 150.00.
- Confirmación simulada: Yape envió `113.28`, ID `yape` y referencia `YAPE-123`; efectivo envió `150`, ID `cash` y referencia omitida. Estas comprobaciones verifican los argumentos del componente, **no un cobro persistido ni la liberación real de una mesa**.
- Revisión visual en escritorio y vista estrecha de 390 px mediante iframe. Evidencia: [Efectivo seleccionado y vuelto correcto](evidencias/cobro-efectivo-corregido.png).
- Pendiente: prueba integral con orden de prueba y persistencia real de cobro/cuenta/liberación, además de validación interactiva de cambios de mesa y actualizaciones del catálogo. Estos últimos casos tienen cobertura de lógica y revisión de código, no una sesión E2E completa. No se repitieron suites servidor/SQL.

## Kardex: menú minimalista de acciones — 2026-10-21

- `src/components/KardexScreen.tsx`: se reemplazaron el icono de ajuste y el `<details>` nativo «Acciones» por un único botón de 36 × 36 px con `more_horiz`, alineado a la derecha, con hover y foco visibles usando la paleta actual.
- Menú con Ajuste / Merma, Editar insumo y Eliminar insumo; eliminación separada y en rojo discreto. Renderizado mediante portal en `document.body` para evitar recortes del contenedor de tabla y cambios de altura de fila; posición limitada a la ventana, hacia arriba cuando falta espacio inferior.
- Solo un menú abierto; cierre al seleccionar, Escape, clic fuera, desplazamiento externo, redimensionamiento o cambio de búsqueda/categoría/empresa/pestaña. Navegación con flechas, Inicio/Fin y Tab; Escape devuelve el foco al botón.
- Nombre accesible por insumo, `aria-haspopup`, `aria-expanded` y vínculo con el menú. Ajuste recibe foco en su selector; edición conserva el autofocus existente; eliminación recibe foco en Cancelar.
- Se reutilizaron los manejadores, condiciones de bloqueo por sincronización/conflicto/baja pendiente y confirmación de eliminación. Los avisos de pendientes, errores y Revisar permanecen en la fila. Sin dependencias nuevas ni cambios globales de estilos, API o inventario.
- Validación al implementar: TypeScript y build correctos, 37 pruebas cliente aprobadas y diff sin errores de espacios. La comprobación de tipos inicial también estaba correcta antes del cambio.
- **Revisión visual/funcional del menú pendiente**: el intento de navegador de esa etapa quedó bloqueado por error 500 en el login de prueba. La posterior revisión de cobro no valida retroactivamente Kardex. Falta comprobar primera/última fila, una única fila, ancho estrecho, ausencia de recorte, teclado y apertura de los tres modales en navegador.
- Ambos cambios se aplicaron preservando el trabajo local previo; no se realizó commit ni push.

---


## Kardex & Stock: edición y baja de insumos — 2026-10-21

- Acciones por fila: editar/eliminar, conservando Ajuste / Merma. Formulario común de alta/edición, campos precargados, cierre con cambios y errores visibles.
- Nombre, categoría y mínimo editables (cero válido). Unidad/costo inicial solo sin stock ni referencias; código/empresa/stock/última compra protegidos.
- Baja lógica con versión esperada, stock cero y sin fichas activas; diálogo explica impedimentos y conserva historial. Compras, recetas y ajustes rechazan nuevas referencias a insumos eliminados.
- Bloqueos coordinados con compras, ingredientes, ajustes, despacho y devolución; versiones de stock actualizadas y avisos posteriores al commit. Renombrar actualiza fichas activas sin alterar sus costos ni documentos históricos.
- UUID de alta estable, códigos concurrentes, cola durable y acumulación de ediciones. REST completo tras realtime corrige código/mínimo inventados. Conflictos se conservan y permiten revisar/reintentar; dependencias rechazadas no se descartan silenciosamente.
- 37 pruebas cliente + 28 servidor + 18 escenarios SQL insumos + 15 pedidos + 13 productos = 111 comprobaciones aprobadas. TypeScript y builds aprobados.
- Navegador: alta/edición/F5/baja, bloqueo por stock/ficha, campos protegidos, alta offline/F5 sin duplicado y dos terminales con conflicto resuelto conservando el mínimo de la otra terminal. Evidencias `progreso/evidencias/insumos-*.png`.
- Sin nueva migración, seeds ni cambios de negocio en la base operativa. Bases temporales eliminadas. Tablet/LAN y cortes físicos siguen pendientes.
- Contratos, decisiones y límites: `progreso/insumos-edicion-baja.md`. No se declara reconstrucción histórica de recetas ni restauración de insumos dados de baja.

---

## Reset solicitado a base vacía — 2026-10-21

- Solicitud explícita del usuario de repetir la limpieza anterior.
- Destino verificado por SQL: servidor local `sql2025`, base `TaytaSabroso`.
- Aplicada la migración pendiente `0004_empty_orders` con `prisma migrate deploy`, antes de ejecutar los scripts actualizados.
- Ejecutados en orden `seed.ts` y `seed-empty.ts`; ambos completados.
- Verificación independiente posterior: 0 pedidos/detalles, compras/detalles, transacciones, Kardex, historial de turnos, operaciones cliente, sesiones y recibos de pedidos.
- 13/13 mesas libres sin pedido vinculado; ambas secuencias de pedidos en 0.
- Catálogos demo restaurados: 2 empresas, 16 productos, 13 insumos, 7 fichas, 4 cuentas, 9 métodos de pago y 4 impresoras. Existencias/saldos regresaron a los valores demo; se retiraron los datos de prueba agregados.
- El código implementado permanece. El reset SQL no elimina colas/cachés de navegadores; descartar pendientes anteriores antes de volver a operar y volver a iniciar sesión.

---

## Corrección de pedidos vacíos — 2026-10-21

- Último producto retirado por Eliminar o cantidad cero: borrador nuevo sin despacho/pago se elimina físicamente; despachado se conserva `anulado`, eliminado lógicamente y con totales cero. Cobrados protegidos y tickets sin reutilización.
- Respuesta final corregida: no devuelve la copia anterior al borrado. Cliente/cola/realtime retiran la orden sin afectar una mesa reabierta; anulación deja de representarse como cobro.
- Migración `0004_empty_orders`: fecha del primer despacho, indicador conservador para historial antiguo y recibos de operaciones fuera de `pedidos`. Serialización SQL, reintentos acotados y notificaciones posteriores al commit.
- Apertura/flush y cancelación coordinados: aportes iniciales idempotentes por terminal, cancelación durable antes de liberar localmente y protección de adiciones de otros equipos. Apertura, eliminación y cantidad se persisten antes de la mutación optimista.
- 28 pruebas cliente, 26 servidor y 15 escenarios SQL/API/realtime sobre BD temporal aprobados; TypeScript y builds aprobados. Navegador: agregar/quitar/F5 sin reaparición y vaciado después de despacho. Evidencia: `progreso/evidencias/pedidos-mesa-libre.png`.
- Revisión de vacíos y limpieza selectiva preparadas por separado. **Durante la implementación inicial no se modificó la base operativa**; la migración y el reset posterior solicitado constan arriba. Bases de prueba eliminadas.
- Instrucciones, contratos y límites en `progreso/pedidos-vacios.md`. La migración quedó aplicada durante el reset posterior solicitado. Cocina/Barra continúa como siguiente bloque funcional.

---


## Reset solicitado a base vacía — 2026-10-20

- Autorización explícita del usuario para repetir el procedimiento documentado.
- Destino verificado: SQL Server local, base `TaytaSabroso`.
- Ejecutados secuencialmente `seed.ts` y `seed-empty.ts`, ambos completados.
- Verificación SQL posterior: 0 pedidos/detalles, compras/detalles, transacciones,
  Kardex, historial de turnos, operaciones cliente y sesiones.
- 13/13 mesas libres sin pedido vinculado; ambas secuencias en 0.
- Catálogos canónicos: 2 empresas, 16 productos, 13 insumos, 7 fichas,
  4 cuentas bancarias, 9 métodos de pago y 4 impresoras.
- Los catálogos, existencias y saldos se restauraron al seed demo; los productos/fichas
  agregados durante pruebas se eliminaron. El código y las mejoras implementadas permanecen.
- Se indicó cerrar las pestañas durante el reset. La cola/caché del navegador no se
  modificó desde SQL; debe descartarse cualquier pendiente anterior antes de volver a operar.

---

## Corrección de selección URL y navegación Productos ↔ Fichas — 2026-10-20

- El fondo del modal de Productos ahora evalúa el inicio/fin del gesto de puntero.
  Arrastrar una selección desde un campo hacia fuera no cierra el formulario.
  Un clic de fondo requiere comenzar/terminar allí, mismo puntero y desplazamiento mínimo.
- Cerrar, Cancelar, Escape o clic válido en el fondo solicitan confirmación si hay cambios;
  Seguir editando conserva el borrador y Descartar permite cerrarlo.
- Productos ofrece Crear ficha / Ver ficha por vínculo UUID y empresa.
  Crear precarga producto, precio, categoría y empresa. Ver filtra todas sus fichas activas.
- Fichas ofrece Ver producto en el maestro, que abre la edición del producto exacto.
- Alta de ficha distingue Usar producto existente / Crear producto nuevo; el selector
  identifica productos con ficha. Nombres repetidos en la empresa requieren revisar o
  confirmar la creación separada. UUID de ficha/producto se conserva durante intentos del formulario.
- Al editar una ficha, empresa fija y selector de producto protegido. Cambiar producto
  vinculado habilita explícitamente la selección dentro de la misma empresa.
- Sin cambios de esquema ni servicios de negocio.
- Validación: TypeScript y build frontend; 20 pruebas cliente aprobadas, incluidas dos
  regresiones del gesto de selección. 13 escenarios SQL/API sobre base temporal aprobados.
- Navegador sobre BD aislada: arrastre de URL hacia el fondo conserva modal, confirmación
  de descarte, visualización de dos fichas del mismo producto, retorno al producto exacto,
  precarga desde producto sin ficha, aviso de nombre repetido, creación desde Fichas y
  presencia única en Productos; empresa y vínculo bloqueados en edición.
- La prueba visual de precarga para El Sabroso se canceló: el fixture no tiene insumos
  de esa empresa. La creación completa se verificó en El Tayta con su insumo de prueba.
- Evidencia: `progreso/evidencias/productos-fichas-vinculo.png`.
  Base temporal eliminada al terminar. Pendientes físicos/LAN del plan general continúan vigentes.

---

## Maestro de Productos — 2026-10-20

### Implementación terminada

- Pantalla Productos antes de Fichas & Recetas, con lista compacta, miniatura/fallback,
  búsqueda, categoría/disponibilidad, empresa en Ambas, creación y edición en el mismo modal.
  Empresa fija al editar; precio positivo con dos decimales, límites SQL, imagen HTTP(S)
  opcional y errores dentro del formulario. Disponible sustituye cualquier baja desde este módulo.
- Altas con UUID persistido antes del envío; reintentos de POST con el mismo UUID no duplican.
  PATCH acepta `expectedVersion`; cambios de Productos y Fichas incrementan versión.
  El formulario conserva la versión con la que se abrió, aunque llegue un aviso realtime.
  Una asignación ya aplicada se reconoce al repetir PATCH después de perder la respuesta.
- Conflicto 409 identificable, cambio local conservado y diálogo Revisar: servidor o cambios
  propios sobre la versión actual. La concurrencia SQL también se traduce a conflicto.
- Cola existente con escritura verificada para Productos/Fichas; no anuncia éxito si
  falla localStorage. Ediciones sucesivas de un producto se acumulan; recuperación directa
  desde la cola si la caché React no llegó a escribirse. Altas de Productos se procesan
  antes de operaciones dependientes. 401 conserva la cola y solicita autenticación.
- Producto y todas sus fichas activas se actualizan en una transacción. Recalcula porcentaje
  de costo y conserva ingredientes, cantidades, costos, porciones y preparación al editar
  el maestro. Guardar desde Fichas conserva imagen, descripción y disponibilidad.
  Se mantiene el UUID al vincular; empresa de producto/ficha validada. Ficha seleccionada
  se refresca desde el estado actualizado.
- Eventos de productos/fichas posteriores al commit; cliente consulta REST completo y
  superpone cambios pendientes. Respuestas antiguas no revierten versiones nuevas.
- POS filtra por empresa de mesa incluso en Ambas e incluye Brasas. API y cliente rechazan
  nuevas adiciones/incrementos de productos no disponibles o de otra empresa.
  Ítems históricos conservan nombre/precio. Productos sin receta no consumen insumos.
  Resolución por producto/empresa; fallback por nombre solo para fichas antiguas sin vínculo,
  dentro de la misma empresa y sin ambigüedad.
- Sin migraciones ni inventario directo de productos de reventa.

### Pruebas automatizadas y API/SQL

| Nivel | Evidencia |
|---|---|
| TypeScript | `npm run lint` aprobado |
| Artefactos | `npm run build` y `npm run build --prefix server` aprobados |
| Cliente | 18 pruebas: sesiones/401, persistencia fallida, UUID, coalescencia, reconstrucción tras recarga, overlays, validaciones, conflictos y doble replay |
| Servidor | 26 pruebas: regresiones HTTP/Socket.IO/sesiones y contratos de productos/recetas |
| SQL aislado | 13 escenarios con SQL Server real y HTTP autenticado; alta/reintento, venta sin consumo, vínculo sin duplicado, coherencia de varias fichas, historial, PATCH repetido, conflicto, concurrencia, rollback por ratio fuera de rango, preservación de metadatos, empresa y disponibilidad |
| Arranque compilado | `npm run smoke:built` aprobado: SQL, health, HTML, API y 401 |

`server/scripts/test-products-sql.mjs` crea una base aleatoria
`tayta_products_test_<uuid>`, aplica el esquema únicamente allí y la elimina al terminar.
Las ejecuciones completadas eliminaron sus bases de prueba; no se ejecutaron seeds ni
mutaciones de negocio de prueba en la base actual. El modo `--browser` sirve el build
en 4310 sobre esa misma BD aislada; escribir `fin` cierra el servidor y limpia la BD.
El build conserva la advertencia de bundle JS mayor a 500 kB; no es error de compilación.

### Validación en navegador realizada

- Viewports 1280×720 (escritorio) y 752×898 (ancho tablet): navegación, lista y modal.
  Tabla con desplazamiento horizontal en ancho estrecho.
- Crear Gaseosa sin receta, guardar y recargar: aparece una vez, con Sin ficha.
- Editar producto con dos fichas: ambas muestran nuevo nombre/precio y 13.33%,
  conservando su insumo y preparación.
- Alta offline simulada y edición acumulada, seguida de F5 con red recuperada:
  un solo Producto offline F5, precio final 9.50 y estado Guardado.
- Dos orígenes de navegador (localhost y 127.0.0.1), con identidades distintas:
  edición simultánea produce conflicto; Revisar muestra ambos precios;
  Aplicar mis cambios actualiza la segunda terminal sin recargar.
- Disponibilidad cambiada en una terminal se refleja en la otra sin recarga.
- Búsqueda sin coincidencias muestra estado vacío; Ambas identifica la empresa de cada fila.
- Evidencia: `progreso/evidencias/productos-escritorio.png` y `productos-tablet.png`.

### Validaciones pendientes (no se presentan como aprobadas)

- Tablet física/LAN, corte real durante replay y F5 sin conexión al servidor.
- Reingreso visual tras 401 con alta pendiente (la conservación de cola sí tiene prueba automática).
- Ciclo completo de alta desde maestro → venta → despacho → cobro en navegador y reconciliación
  SQL; venta sin receta y protección de disponibilidad ya se probaron en servicios/API aislados.
- El ledger general sigue siendo pasivo: este cierre no declara idempotencia transaccional de
  todas las mutaciones de negocio ni cierre del smoke E2E global.

---

## Cierre del primer bloque de producción — 2026-10-20

### Implementación

- Autenticador único en `server/src/lib/auth.ts`: JWT HS256 con expiración obligatoria,
  sesión existente por hash, usuario/dispositivo coincidentes y activos. Token inválido,
  vencido o revocado → 401; errores de SQL/configuración no se convierten en 401.
- JWT con `jti` aleatorio para evitar colisiones al ingresar simultáneamente.
- Logout elimina la sesión y desconecta todos sus sockets, conservando otras sesiones.
  Cada socket vence según el menor vencimiento de JWT/sesión; revalida al conectarse y
  al solicitar salas, restringidas a las empresas permitidas por la asignación del usuario.
  Fallo de infraestructura → `AUTH_UNAVAILABLE`; el cliente conserva el token y reintenta.
- Terminal: `ts_terminal_code_v1`, código de 29 caracteres persistido por perfil/origen
  del navegador. No cambia al cerrar sesión; limpiar datos o cambiar perfil/origen genera otra
  identidad. Bloquea el login si no puede persistirla. No modifica la terminal demo existente.
- Front: los 401 muestran login con aviso y conservan la cola; el replay se detiene sin
  retirar la operación rechazada. Una respuesta tardía de una sesión anterior no invalida
  la sesión nueva. Las mutaciones optimistas que reciben 401 se conservan en cola.
- Logout distingue confirmación remota de cierre solo local. Login no adjunta un token
  vencido anterior. El aviso es visible en LoginScreen.
- Build NodeNext: imports internos `.js`, entrada `server/dist/index.js` y HTML en
  `server/dist/public`. La compilación limpia `dist` y excluye seeds.
- Arranque valida DATABASE_URL, PORT, JWT_SECRET y CORS_ORIGIN; en producción exige
  secreto propio de al menos 32 caracteres y orígenes explícitos. Conecta a SQL antes
  de escuchar y cierra sockets/BD al detenerse. No requiere migraciones.

### Evidencia de verificación

| Nivel | Resultado |
|---|---|
| Tipos | `npm run lint` aprobado |
| Compilación | `npm run build` y `npm run build --prefix server` aprobados |
| Regresión servidor | `npm test --prefix server`: 22 pruebas aprobadas; HTTP/Socket.IO reales con repositorio en memoria, sin conexión SQL |
| Regresión cliente | `npm test`: 7 pruebas aprobadas de identidad, almacenamiento, 401/replay, reingreso y respuesta tardía |
| Runtime compilado + SQL | `npm run smoke:built --prefix server`: aprobado; proceso temporal, conexión real, `/health`, landing HTML, `/api`, 401 sin token/alterado |
| Navegador | Refrendo visual login/logout/reautenticación con cola pendiente; no se presenta como E2E aprobado |

Las pruebas no ejecutaron seeds, migraciones ni mutaciones de negocio en la base actual.
El smoke compilado es de solo lectura. Permanece el aviso de bundle frontend >500 kB.

### Límites y siguientes etapas

- Este bloque entrega la API ejecutable y sesiones revocables; no instala servicios Windows
  ni despliega Azure. Tampoco completa el motor de sincronización.
- Azure recibirá el detalle de negocio completo cuando se implemente su sincronización;
  «consulta consolidada» limita las acciones remotas de v1, no la información almacenada.
- Cocina sigue pendiente: separar preparación/pago, preservar servidos en nuevos despachos
  y consultar también pedidos cobrados con preparación pendiente.
- Persisten los riesgos de idempotencia de ítems/catálogos y de fallos de almacenamiento
  en la cola. La revisión completa de roles/empresa y credenciales es previa al piloto.

---

## 1. Roadmap general

| Fase | Estado | Descripción |
|------|--------|-------------|
| **A** | ✅ Completada | Schema SQL Server (23 tablas), migración inicial, seed demo data |
| **B** | ✅ Completada | API Express + JWT + servicios de negocio (órdenes, compras, kardex, turnos, analítica) |
| **C** | 🔲 Pendiente | **Motor de sync offline** (endpoint `client_ops`, idempotencia, queue por terminal) |
| **D** | 🚧 En curso (mesas/órdenes en vivo ✅) | **Socket.io** en tiempo real (mesas/órdenes por empresa; cocina/barra en vivo pendiente) |
| **E** | 🚧 En curso | Frontend React → API. **E1 ✅ · E2 ✅ · E3 ✅ · E4 ✅ (+E4-b)** · **E5 ✅ (código + smoke API; refrendo navegador pendiente)** · 1.ª ronda UI del usuario OK (2 ventas cobradas) + fix cocina verificado · **apertura perezosa ✅** |
| **F** | 🔲 Pendiente | Azure: SQL Server en la nube + deploy del backend (secretos reales) |

> Repo con git desde 2026-10-12 (`main` + `origin/main`, mensajes `update ...` en minúscula).
> Antes de cada sesión: `git status --short` debe estar limpio.

---

## 2. Decisiones de arquitectura (NO cambiar sin revisar)

- **Multi-empresa por fila**: todas las tablas de negocio tienen `companyId`.
  `companyId = NULL` = recurso compartido entre empresas (`'ambas'` / holding).
- **Offline-first obligatorio**: el restaurante tiene problemas de internet; 5+ terminales
  por local. Las operaciones se crean con UUID client-side y `clientOpId` como clave de
  idempotencia para reintentos seguros del sync.
- **Prisma 6.19.3 sobre SQL Server**: `provider = "sqlserver"` en `schema.prisma`.
  ⚠️ Ver "Gotchas" más abajo: el motor de migraciones lo canonicaliza internamente a `mssql`.
- **SQL Server NO tiene enum en Prisma**: todo se guarda como `NVARCHAR` y se valida
  en el servicio con Zod.
- **Cascades**: `onUpdate: NoAction, onDelete: NoAction` en TODAS las relaciones, salvo
  composiciones puras (OrderItem→Order, PurchaseItem→Purchase, RecipeIngredient→Recipe,
  PrinterCategory→Printer, Session→User, CompanyShift→Company, NumberingSequence→Company).
- **Decimal**: Prisma devuelve `Prisma.Decimal`, no `number`. Para aritmética usar
  `toNum()` (`src/lib/utils.ts`). `plain()` convierte recursivamente Decimal→number y
  Date→ISO al devolver JSON.
- **Demo data preservada**: IDs (`t-02`, `prod-lomo`, `ins-*`, `pur-*`), strings display
  (`date`/`time`/`createdAt`), más columnas `*Utc` para consultas/filtros reales por fecha.
- **Insumos sin catálogo**: `pur-04`/`pur-05` referencian insumos inexistentes
  (`ins-gas`, `ins-bebidas`) → `insumoId` es FK nullable.
- **Sin `$extends`**: se probó extender Prisma para auto-convertir Decimals y se REVIRTIÓ
  (complejidad). Se usa `toNum()` explícito y `plain()` al devolver.
- **Umbrales analítica**: `foodCostPctReal > 38` **o** `operatingExpenseRatio > 45` →
  `'critico'`; `>= 32.5` **o** `>= 38` → `'alerta'`; si no, `'optimo'`.
- **JWT 12h** con sesión en BD (`sessions.tokenHash`); logout borra la sesión.
  PIN de usuario (`pinHash`) verificado con `bcrypt.compare`.
- **Endpoints con Zod** para validar entrada. `errorHandler` mapea `ZodError` → 400,
  `AppError` → código HTTP propio, Prisma `P2002` → 409, `P2025` → 404.

---

## 3. Fase A — Base de datos (✅ completada)

- Schema: `server/prisma/schema.prisma` — **23 modelos**:
  Company, Device, NumberingSequence, User, Session, Table, Product, Order, OrderItem,
  Transaction, BankAccount, CustomPaymentMethod, ShiftRecord, CompanyShift, Insumo,
  Recipe, RecipeIngredient, Purchase, PurchaseItem, KardexMovement, Printer,
  PrinterCategory, ClientOp.
- Migración inicial: `server/prisma/migrations/0001_init/migration.sql` (553 líneas).
- Seed: `server/prisma/seed.ts` — pobla todo el demo:
  2 empresas, 16 productos, 13 insumos, 7 recetas, 13 mesas, 4 cuentas, 9 métodos de
  pago, 4 impresoras, 1 usuario, 1 dispositivo, 2 turnos, 3 órdenes, 5 compras,
  5 kardex, 8 transacciones, 1 shift record.

### Data sembrada (estado canónico)

| Tabla | Filas | |
|-------|------|---|
| companies | 2 | `el-tayta`, `el-sabroso` |
| products | 16 | ej. `prod-lomo`, `prod-ceviche`, `prod-chicha` |
| insumos | 13 | `ins-lomo` (stock 18.5), `ins-pollo-entero` (42), ... |
| recipes | 7 | `rec-aji`, ... |
| tables | 13 | `t-b1` (libre), `t-02` (en_cocina), `t-03` (por_cobrar), ... |
| orders | 3 | `order-mesa-02` (en_cocina), `order-mesa-03` (por_cobrar, 142.50), `order-mesa-s1` |
| purchases | 5 | `pur-01`..`pur-05` |
| bank_accounts | 4 | BCP/BBVA de ambas empresas |
| users | 1 | Carlos M. — PIN `1004` |
| devices | 1 | `TERM-CENTRAL-01` |

### Credenciales de prueba
- PIN: **1004** · deviceCode: **`TERM-CENTRAL-01`** · terminalName: "Terminal Central 01"

---

## 4. Fase B — Backend Express (✅ completada)

`server/` — TypeScript, Express 5, Prisma, Zod, JWT. `npm run dev` con `tsx watch`.

### Estructura
```
server/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/0001_init/migration.sql
│   └── seed.ts
├── src/
│   ├── index.ts            # bootstrap + listen
│   ├── app.ts              # factory express (cors, json, /health, /api, errores)
│   ├── types/express.d.ts  # augmenta Request.auth
│   ├── lib/
│   │   ├── prisma.ts       # PrismaClient singleton (PLANO, sin $extends)
│   │   ├── utils.ts        # AppError, errorHandler, round1/2/3, toNum, plain
│   │   └── auth.ts         # signAccessToken, hashToken, verify, requireAuth, requireRoles
│   ├── services/
│   │   ├── auth.service.ts     # login (device upsert + sesión + JWT), logout, getMe
│   │   ├── master.service.ts   # CRUD empresas/mesas/productos/insumos/recetas/cuentas/métodos/impresoras
│   │   ├── order.service.ts    # abrir orden, quick bar, items, cocina, pago, activas
│   │   ├── purchase.service.ts # compra (kardex ENTRADA + costo promedio ponderado)
│   │   ├── kardex.service.ts   # ajustes de inventario
│   │   ├── shift.service.ts    # cambio de turno (arqueo completo)
│   │   └── analytics.service.ts# ratios y resumen de reportes
│   └── routes/
│       ├── index.ts            # monta /auth, /catalogs, /operations, y reports sueltos
│       ├── auth.routes.ts
│       ├── catalogs.routes.ts
│       ├── operations.routes.ts
│       └── reports.routes.ts
```

### Endpoints

**Auth** (sin token)
- `POST /api/auth/login` `{pin, deviceCode?, terminalName?}` → token + user + companies + companyShifts
- `GET  /api/auth/me` (Bearer)
- `POST /api/auth/logout` (Bearer)

**Catálogos** (`/api/catalogs`, Bearer) — GETs listan por `?companyId=`
- `GET|POST /companies`
- `GET|POST /tables`, `PATCH|DELETE /tables/:id`
- `GET|POST /products`, `PATCH|DELETE /products/:id`
- `GET|POST /insumos`, `PATCH|DELETE /insumos/:id`  (`companyId` nullable = 'ambas')
- `GET|POST /recipes`, `PATCH|DELETE /recipes/:id` (anida `ingredients`)
- `GET|POST /bank-accounts`, `PATCH|DELETE /bank-accounts/:id`
- `GET|POST /payment-methods`, `PATCH|DELETE /payment-methods/:id`
- `GET|POST /printers`, `PATCH|DELETE /printers/:id` (anida `categories` de PrinterCategory)

**Operaciones** (`/api/operations`, Bearer)
- `GET /orders/active?companyId=`
- `POST /orders/open` `{tableId, waiter?}`
- `POST /orders/quick-bar` `{companyId, waiter?}`
- `GET /orders/:id`
- `POST /orders/:id/items` `{productId, quantity?, notes?}`
- `PATCH /orders/:id/items/:itemId/quantity` `{delta}` (merge lógico)
- `PATCH /orders/:id/items/:itemId/notes` `{notes}`
- `DELETE /orders/:id/items/:itemId`
- `POST /orders/:id/send-to-kitchen` (descuenta kardex)
- `POST /tables/:id/pay` `{paymentMethod, amountReceived, customPaymentMethodId?, referenceNumber?}`
- `GET /purchases?companyId=`
- `POST /purchases` (items[] → kardex ENTRADA + costo promedio ponderado + libro de caja)
- `POST /purchases/:id/regularize` `{invoiceNumber, supplierRuc, notes?}`
- `GET /kardex?companyId=&insumoId=`
- `POST /kardex/adjustments` `{insumoId, quantity, type: AJUSTE_MERMA|ENTRADA_COMPRA, reason, companyId?}`
- `GET /shifts/records?companyId=`
- `POST /shifts/switch` `{companyId, targetShift, reportedCash, initialCashForNext, notes?}`
- `GET /transactions?companyId=`

**Reportes** (`/api/reports`, Bearer)
- `GET /reports/ratios?companyId=all` → totalSales, foodCostPctReal, foodCostPctTheoretical, operatingExpenseRatio, nivel por empresa
- `GET /reports/summary?companyId=all` → totalIngresos, totalEgresos, saldoActual, por método de pago

### Flujos de negocio verificados (smoke test)
1. **Login** end-to-end con PIN → device upsert → sesión → JWT. ✅
2. **Catálogos** listan con filtro por empresa. ✅
3. **Orden**: abrir mesa → agregar ítem → enviar a cocina (descuenta kardex) → estado `en_cocina`. ✅
4. **Kardex**: ajuste de merma actualizó stock 18.5 → 16.5. ✅
5. **Compra**: crea compra + movimientos kardex ENTRADA + costo promedio ponderado actualizado. ✅
6. **Pago**: mesa `t-03` total 142.50, recibido 150 → vuelto 7.50; orden `cobrado`,
   transacción `Venta (Mesa)` creada, mesa liberada. ✅

---

## 5. Bugs arreglados en la sesión (2026-09-05)

1. **Error TS Decimal vs number** en `order.service.ts:221` y `purchase.service.ts:115-116` →
   envueltos con `toNum()`. `tsc --noEmit` = 0 errores.
2. **SQL Server no escuchaba en 1433**: TCP/IP estaba deshabilitado en
   `HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Microsoft SQL Server\MSSQL17.MSSQLSERVER\MSSQLServer\SuperSocketNetLib\Tcp`
   → `Enabled=1` + `Restart-Service MSSQLSERVER`. (Se hizo vía `powershell -Verb RunAs` con
   script en `%LOCALAPPDATA%\Temp\opencode\elev-*.ps1`.)
3. **Login `sa` inválido**: se actualizó `ALTER LOGIN sa WITH PASSWORD = 'CambiaEstaPassword!'; ALTER LOGIN sa ENABLE;`.
4. **P3019 provider mismatch**: el engine de migraciones canonicaliza `sqlserver`→`mssql`
   internamente. Solución: `provider = "mssql"` en `prisma/migrations/migration_lock.toml`
   manteniendo `sqlserver` en `schema.prisma`. **No hacerlo al revés** (el schema valida
   solo `sqlserver`).
5. **P3018 "Incorrect syntax near BOM"**: `migration.sql` tenía BOM UTF-8 al inicio
   (`EF BB BF`). Reescrito sin BOM.
6. **P3009 migración fallida**: se resolvió con `npx prisma migrate resolve --rolled-back 0001_init`.
7. **JWT "Bad options.subject"**: `signAccessToken` ponía `sub` en el payload Y pasaba
   `subject:` en options. Se eliminó la opción `subject`.
8. **Hashes expuestos en `/login` y `/me`**: se agregó `publicUser()` en `auth.service.ts`
   que elimina `pinHash` y `passwordHash` de la respuesta.
9. **404 en `/api/catalogs` y `/api/operations`**: en `routes/index.ts` se montaban sin
   prefijo. Se montan con `router.use('/catalogs', ...)` y `router.use('/operations', ...)`.
10. **ZodError devolvía 500 INTERNAL_ERROR**: `errorHandler` no lo contemplaba.
    Ahora → 400 `VALIDATION_ERROR` con array de `issues [{field, message}]`.
11. **`GET /` en el puerto 4000 daba 404**: la API solo tenía `/health` y `/api/*`.
    Se agregó índice JSON en `GET /` y `GET /api` (`server/src/app.ts`) que lista los
    endpoints disponibles. `notFound` sigue cubriendo el resto.
12. **Levantar frontend + API juntos**: scripts en el `package.json` raíz
    `dev:server` y `dev:all` (con `concurrently`). Con `npm run dev:all` desde la raíz
    corren Vite (`:3000`) y Express (`:4000`) a la vez. Requiere `npm install` previo.
13. **Mejora del puerto 4000 (landing HTML)**: `GET /` ahora negocia por `Accept`:
    navegador (`text/html`) → página HTML en `server/public/index.html` con estado del
    servicio, login tester (PIN/device → token) y catálogo de endpoints; clientes API
    (curl/fetch) → JSON `apiIndex` como antes. `GET /api` siempre JSON y `GET /health`
    intacto. Ruta resuelta con `fileURLToPath(import.meta.url)` (ESM de tsx).

---

## 5b. Españolización de la capa física de la BD (✔ realizado 2026-09-05)

> Objetivo del plan (`progreso/planactual.md`): que el equipo que revisa en **SSMS** vea
> tablas, columnas y constraints **en español**, SIN tocar código TS, JSON de API ni frontend.
> Resultado: **comportamiento idéntico**, contrato de API intacto (inglés).

### Estrategia
- **Solo capa física.** No existe SQL crudo en `server/src` (solo `$transaction` vía el
  cliente Prisma) → el renombrado es 100% seguro con `@@map`/`@map`.
- **Identificadores TS NO cambian**: `model Order`, `prisma.order` siguen en inglés.
  Solo se añadieron `@@map("pedidos")`/`@map("empresa_id")` etc. en `schema.prisma`.
- **Migración `0002_rename_spanish`** con `sp_rename`, generada mecánicamente (script temp
  `gen-rename.mjs` que parsea `0001_init` + el schema nuevo). Aplicada con `migrate deploy`.

### Cantidades renombradas
| Objeto | Antes | Después |
|---|---|---|
| Tablas | 22 en inglés (1 ya en español) | 23 tablas en español (`empresas` … `usuarios`) |
| Columnas | ~255 en inglés | 255 en español, snake_case sin tildes |
| PK | 23 en inglés | `pk_<tabla>` |
| UNIQUE | 10 en inglés | `uq_<tabla>_<columna>` |
| Índices | 36 en inglés | `ix_<tabla>_<columna>` |
| DEFAULT | 71 en inglés | `df_<tabla>_<columna>` |
| FKs | 35 en inglés | `fk_<tabla_origen>_<tabla_destino>` |

> La tabla `_prisma_migrations` (interna de Prisma) NO se toca. Sus objetos
> (`DF___prisma_m__*`, `PK___prisma___*`) matchean los prefijos `df_`/`pk_` al contar por
> **collation case-insensitive** de SQL Server — no confundir con objetos de la app (los
> nuestros son exactamente 23 pk, 10 uq, 36 ix, 71 df, 35 fk = 175 objetos; verificado).

### Gotcha clave de `sp_rename` (SQL Server)
- Renombrar **índices** con `@objtype='INDEX'` **exige nombre calificado**:
  `sp_rename N'dbo.<tabla>. <índice>', N'nuevo', N'INDEX'`. Con el nombre desnudo falla
  `Msg 15248` (level 11). Tablas → `'<vieja>'`, columnas → `'<tabla>.<columna>'`
  (`@objtype='COLUMN'`), defaults/FKs → `@objtype='OBJECT'`.
- Orden correcto: **tablas primero** (las FKs referenciadas se actualizan solas), luego
  columnas, luego índices/PK/unique y al final defaults/FKs.
- El archivo de migración se generó **sin BOM** (regla ya registrada en §Gotchas).

### Verificación (todo ✔)
- `npx tsc --noEmit` = **0 errores** (antes y después de `prisma generate`).
- `npx prisma validate` OK; `migrate deploy` aplicó `0002` sin errores.
- **Smoke test API completo** (server `:4000`): `/health` OK → login (PIN `1004` /
  `TERM-CENTRAL-01`) → catálogos → abrir mesa `t-b1` → ítem (Lomo Saltado x1, total 53.10)
  → cocina (descuenta kardex) → pago mesa (60.00 → vuelto 6.90) → orden `cobrado`, mesa
  liberada, transacción creada. **JSON de la API sigue en inglés** (`companyId`, `createdAt`).
- **Conteos SQL intactos** vs línea base (2 empresas, 16 productos, 13 insumos, 3 pedidos,
  7 items, 8 transacciones, etc.); **cero** nombres legacy en inglés
  (`legacy_idx=0`, `legacy_fk=0`, `legacy_df=0`).
- **Seed re-ejecutable**: `npx tsx prisma/seed.ts` vuelve a poblar todo contra el schema
  renombrado → confirma que el ORM mapea correctamente los 23 modelos. Forma de reset.

### Respaldo
- Backup pre-cambio: `C:\Program Files\Microsoft SQL Server\MSSQL17.MSSQLSERVER\MSSQL\Backup\tayta_sabroso_2026-09-05.bak`
  (verificado con `RESTORE VERIFYONLY`; el servicio SQL escribió en su propio `Backup\`
  porque no tiene permisos en carpetas de usuario).

### Nota para el futuro
- Constraints/índices que Prisma cree **nuevos** en migraciones futuras volverán a salir en
  inglés (regla del motor). Solo afecta objetos nuevos; se pueden renombrar a mano si se
  quiere mantener la convención `pk_/uq_/ix_/df_/fk_`.

---

## 6. Entorno local — cómo reanudar

### Requisitos de la máquina (una vez)
1. SQL Server corriendo y **TCP/IP habilitado en 1433** (ver bug #2). Puerto comprobable:
   `Test-NetConnection localhost -Port 1433`.
2. `.env` en `server/`:
   ```
   DATABASE_URL="sqlserver://localhost:1433;database=tayta_sabroso;user=sa;password=Sedim2026;encrypt=true;TrustServerCertificate=true"
   JWT_SECRET="dev-only-secret-cambiar-en-produccion"
   APP_URL="http://localhost:5173"
   PORT=4000
   ```
   (> El password real de `sa` es **`Sedim2026`** (aportado por el usuario). La
   contraseña temporal `CambiaEstaPassword!` del bug #3 fue reemplazada.)
   (`.env.example` tiene plantillas de Azure SQL para la fase F.)

### Arrancar el backend
```powershell
cd server
npm run dev          # tsx watch, http://localhost:4000
npx prisma migrate deploy   # si se agregó una migración nueva
npx tsx prisma/seed.ts      # si se ensucia la data demo
npx tsc --noEmit            # chequear tipos ANTES de probar
```

### Arrancar TODO desde la raíz (frontend + API)
```powershell
npm run dev:all
```
- `WEB` → Vite demo en `http://localhost:3000` (datos mock, aún NO conectado a la API; Fase E)
- `API` → Express en `http://localhost:4000`
- Requiere `npm install` previo (primera vez) y SQL Server corriendo en 1433.
- `Ctrl+C` detiene ambos. Scripts definidos en el `package.json` raíz:
  `dev:server` (lanza `npm run dev --prefix server`) y `dev:all` (usando `concurrently -k`).

### Índice de la API
- `GET /` en el puerto 4000 muestra una **landing HTML** (`server/public/index.html`)
  al navegador (estado, login tester, endpoints) o el JSON `apiIndex` a clientes API.
- `GET /api` devuelve JSON siempre; `GET /health` intacto (lo usa el smoke test).

Comprobación rápida: `http://localhost:4000/health` → `{"ok":true,...}`.

### Comandos útiles
```powershell
sqlcmd -S localhost -U sa -P "Sedim2026" -C -d tayta_sabroso -Q "SELECT * FROM pedidos"
npx prisma studio           # explorador visual (SQL Server local)
```

### Nota sobre el seed
`npx tsx prisma/seed.ts` borra y vuelve a crear TODO (estado canónico). Es la forma de
"resetear" la demo tras probar operaciones.

---

## 7. Fase C — Motor de sync offline (PRÓXIMA)

Objetivo: operar sin internet en 5+ terminales por local y sincronizar cuando haya red.

### Piezas a diseñar (borrador)
1. **Cola local por terminal** (en el front): mapa `{opType, clientOpId, payload, companyId, createdAt}`.
2. **Idempotencia en el server** vía tabla `client_ops`:
   - `clientOpId` UNIQUE por operación enviada desde una terminal.
   - Si llegó un `clientOpId` repetido → devolver el resultado previo (200) sin re-ejecutar.
   - Campos típicos: `{clientOpId, deviceId, entity, entityId, action, payload}`.
3. **Endpoint candidato**: `POST /api/sync/client-ops` (Bearer) que procesa un array de ops
   y devuelve `{results:[{clientOpId, ok, data?, error?}]}` y `{serverTime, lastSyncUtc}`.
4. **Bajada incremental**: `GET /api/sync/delta?since=<utc>` filtrando tablas por
   `updatedAt > since` (y `isDeleted` para soft-deletes) → el cliente actualiza su cache.
5. **Resolución de conflictos**: catálogos `version` + `updatedAt` → last-write-wins
   protegido por `clientOpId`. Operaciones de negocio (ventas/pagos) son append-only
   (no requieren merge).
6. **Ticket off-line**: cuando no hay red, el terminal asigna numeración aproximada
   (`ticketNumber` provisional tipo `LOCAL-<seq>`) y la renumera al sincronizar con
   `numbering_sequences` (por empresa). Definir estrategia de re-numeración (riesgo:
   tickets ya impresos/cobrados).

### Riesgos > Recordar
- **No romper el backend actual**: el sync agrega nuevas rutas/servicios; NO tocar el
  esquema de tablas existentes salvo sumar a `client_ops` si hiciera falta.
- La tabla `client_ops` ya existe en el schema (modelo `ClientOp`) — verificar campos
  antes de asumir.

---

## 8. Fase D — Socket.io (🚧 en curso: mesas/órdenes en vivo ✅ 2026-10-15)

- ✅ Mesas/órdenes en vivo entre terminales (rooms por `companyId`, reconexión + re-sync REST).
- ✅ **Kardex & Stock en vivo**: movimientos de kardex (ajuste/merma en `kardex/adjustments`, despacho `sendToKitchen`, devolución de cocina, entrada de compra `ENTRADA_COMPRA`) se notifican por socket (`kardex:changed`) y se reflejan al instante en el módulo Kardex & Stock de todos los terminales de la empresa (idempotente por `referenceDoc`, respeta modo offline simulado).
- ✅ **Compras & Facturas en vivo**: alta de compra (`POST /purchases`) y regularización de vale (`POST /purchases/:id/regularize`) se notifican por socket (`purchase:changed`) y aparecen al instante en el módulo Compras, Facturas & Vales de todos los terminales de la empresa (dedup por `purchaseId`, respeta modo offline simulado).
- ✅ **Recetas / Fichas Técnicas en vivo**: creación (`POST /catalogs/recipes`), actualización (`PATCH /catalogs/recipes/:id`) y soft-delete (`DELETE /catalogs/recipes/:id`) se notifican por socket (`recipe:changed`) y se reflejan al instante en el módulo Fichas Técnicas de todos los terminales de la empresa (dedup por `recipeId`, respeta modo offline simulado).
- ✅ **Fix validación recetas**: `saveRecipe` en `POSContext.tsx` ahora convierte `quantity`/`costPerUnit`/`subtotalCost` de ingredientes a número con `Number()` antes del `POST /catalogs/recipes`, evitando error `VALIDATION_ERROR: expected number, received string`. También envía `null` en lugar de `undefined` en campos opcionales (`productId`, `preparationNotes`).
- ✅ **Ficha técnica → plato en el menú (mesas)**: `saveRecipe` crea/actualiza el plato vinculado en el catálogo de productos: si no existe, lo crea con `POST /catalogs/products` (`hasRecipe: true`, nombre, precio de venta, categoría `platos`, empresa de la ficha); si ya existe, lo actualiza con `PATCH /catalogs/products/:id`. El plato aparece al instante en las mesas (escritura optimista local + sincronización al servidor) y se replica a todos los terminales mediante el nuevo evento `product:changed` (Fase D). Si la ficha no vincula un plato existente, se crea uno nuevo automáticamente, resuelviendo que un plato creado desde una ficha técnica no apareciera al elegir en la mesa. Verificado a nivel API con smoke test (2026-10-17): `POST`/`PATCH`/`DELETE /catalogs/products` → HTTP 200 con `hasRecipe` persistido, y `POST /catalogs/recipes` con el `productId` real retornado. Fix colateral: `emitProductChanged` usa conversión segura de fechas (`new Date(...).toISOString()`) porque `plain()` ya serializa fechas a string.
- ✅ **Fix raíz: FK `fk_recetas_productos` al guardar fichas (2026-10-17)**: el bug reportado ("Arroz con Huevo a la Limeña" visible en la app pero ausente en `recetas`) era que `POST /catalogs/recipes` fallaba con violación de FK cuando el `productId` temporal (`prod-<timestamp>`, fichas creadas con API caída o offline simulado) no existía en `productos` → HTTP 500 → la op en cola quedaba en `retry` infinito (nunca en BD). Correcciones (server `master.service.ts`):
    1. `resolveRecipeProduct()` en `createRecipe`/`updateRecipe`: si `productId` es nulo o no existe, **se crea el producto automáticamente** con los datos de la ficha (`companyId`, nombre, precio, categoría, `hasRecipe: true`) + `emitProductChanged`; si el producto ya existe, se marca `hasRecipe` si faltaba.
    2. `validInsumoIds()`: ingredientes con `insumoId` de insumos no sincronizados en BD (ids temporales `ins-*` offline) se guardan ahora con `insumo_id NULL` conservando `nombre_insumo` — antes violaban FK y la receta completa quedaba en cola eterna.
    3. Schema Zod de `POST /catalogs/recipes`: `preparationNotes` ahora `nullable` (el cliente enviaba `null` y el POST respondía 400 VALIDATION_ERROR aunque el PATCH sí lo aceptaba).
    4. Cliente: la op en cola `saveRecipe` lleva `tempProductId` y `reconcileCatalogCreate` remapea el plato local al id real tras el replay (sin duplicado en mesa). Si el producto ya se creó en línea pero la receta falla por red, la cola viaja con el `productId` real.
    5. **Test API/BD confirmado (2026-10-17)**: `POST /catalogs/recipes` con `productId` e `insumoId` inexistentes → HTTP 201; filas verificadas en `recetas`, `productos` (producto auto-creado) e `ingredientes_receta` (`insumo_id` NULL, nombre conservado); `PATCH` → HTTP 200 con reemplazo de ingredientes; limpieza de datos de prueba OK (0 filas activas).
    6. **✅ Confirmado por el usuario**: tras recargar la app con la API arriba, la ficha pendiente en cola se sincronizó y "Arroz con Huevo a la Limeña" quedó registrada correctamente en la BD (el contador de cola se vació y la ficha ya impacta en `recetas`).
- ✅ **Insumos en vivo**: creación (`POST /catalogs/insumos`), actualización (`PATCH /catalogs/insumos/:id`) y soft-delete (`DELETE /catalogs/insumos/:id`) se notifican por socket (`insumo:changed`) y se reflejan al instante en el módulo Kardex & Stock de todos los terminales de la empresa (dedup por `insumoId`, respeta modo offline simulado).
- ✅ **Métodos de pago en vivo**: creación, actualización y soft-delete se notifican por socket (`paymentMethod:changed`) y aparecen al instante en el módulo de configuración de todos los terminales (dedup por `paymentMethodId`, respeta modo offline simulado).
- ✅ **Impresoras en vivo**: creación, actualización y soft-delete se notifican por socket (`printer:changed`) y aparecen al instante en el módulo de impresoras de todos los terminales (dedup por `printerId`, respeta modo offline simulado).
- Pendiente: notificar a cocina/barra/caja al enviar (`sendToKitchen`) — pantalla dedicada de cocina/barra pendiente de Fase D/E5.

---

## 9. Fase E — Frontend React a la API (PRÓXIMA A RETOMAR)

- Front actual (`src/`) = DEMO intacto: `POSContext.tsx` (lógica), `initialData.ts` y
  `types.ts`. Servirá como referencia visual/lógica, no como capa de datos.

### ⚠️ Decisión previa: contrato de sync mínimo ANTES/durante E
El requisito NO negociable del sistema es operar sin internet (offline-first, 5+ terminales).
Por eso la Fase E debe incorporar desde el inicio el "contrato de sync" mínimo para NO
rehacer el front después:
- **`clientOpId` en toda mutación: órdenes, items, pagos, compras, kardex, turnos.**
  La UI debe generar el `clientOpId` (UUID) al momento de crear la operación local,
  guardarlo con el payload y enviarlo a la API. Así el servidor puede deduplicar reintentos.
- **Operaciones no destructivas**: el front NUNCA edita/borra catálogos compartidos de
  forma ciega; cualquier fallo debe poner la op en cola (para Fase C) en vez de perderse.
- **Cache local + versión**: al cargar catálogos, guardar `version`/`updatedAt` para poder
  hacer delta sync (Fase C) sin re-descargar todo.
- **Diseño de la cola desde el arranque**: aunque el sync completo (Fase C) se construya
  después, el front debe preparar la estructura (mapa de ops por terminal + estado por
  `clientOpId`) para no re-trabajar.
> Si se hace E sin este contrato, la UI dejará de funcionar sin internet (rompe el
> requisito offline-first) y habrá que reescribir gran parte del front.

### Pasos de implementación de E
1. **Inventario del front**: mapear pantallas/contextos que usan mock para decidir qué reemplazar.
2. **Cliente API** (`src/lib/api.ts`): `fetch` con base `http://localhost:4000/api`,
   `Authorization: Bearer`, manejo de `{error:{code,message}}`, helper de token con expiración
   (localStorage + `expiresAt`).
3. **Login real**: pantalla PIN + deviceCode con `POST /api/auth/login`; guard de sesión
   (redirigir si expira); `GET /api/auth/me` para validar.
4. **Catálogos desde API**: reemplazar mock por `GET /api/catalogs/*?companyId=`
   (empresas, mesas, productos, métodos de pago). Guardar `version`/`updatedAt`.
5. **Operaciones**: conectar órdenes y pagos a `POST /api/operations/*` llevando `clientOpId`.
6. **Base del sync**: dejar la estructura de cola + estado por `clientOpId` (para Fase C).

### E1 — Cliente API + Auth real (✔ realizado 2026-09-06)

> Milestone corto y verificable: la UI ya autentica contra la API real (ya NO acepta cualquier PIN).

**Archivos**
- `src/lib/api.ts` (nuevo) — `apiClient.get/post/patch/del`, `ApiError` (code/status), token store
  `ts_auth_token` / `ts_auth_expires`, inyecta `Authorization: Bearer`, parsea
  `{error:{code,message}}` del backend.
- `src/vite-env.d.ts` (nuevo) — referencia `vite/client` para tipar `import.meta.env`.
- `src/types.ts` — `User` reconciliado con `publicUser()` del API (se quitó `pin`; `avatar`→`avatarUrl`;
  se sumaron `companyId`, `isActive`, `version`, `createdAt`, `updatedAt`). Nuevos tipos de contrato:
  `AuthToken`, `DeviceDTO`, `CompanyShiftDTO`, `LoginResponse`, `MeResponse`, `ApiErrorResponse`.
- `src/data/initialData.ts` — `INITIAL_USER` ajustado al nuevo tipo (sin `pin`, `avatarUrl`, `assignedCompanyId: null`).
- `src/context/POSContext.tsx` — `currentUser` inicia en `null` (ya no confía en localStorage);
  estado `authToken`, `isAuthenticating`, `isSessionInitializing`, `companies` (del API);
  `login(pin)` async → `POST /api/auth/login` (device `TERM-CENTRAL-01`), guarda token+user+companies+shifts,
  re-elige empresa activa si ya no existe; `logout()` revoca sesión (`POST /api/auth/logout`) y limpia token;
  restauración al montar vía `GET /api/auth/me` con token (401 → limpia y muestra login).
- `src/components/LoginScreen.tsx` — submit async con `isAuthenticating`, errores del server
  (ej. "PIN incorrecto. Intente nuevamente."), se quitó el campo password decorativo, quick-login Carlos M. (1004).
- `src/App.tsx` — splash "Validando sesión..." mientras `isSessionInitializing` (evita parpadeo del login).
- `vite.config.ts` — proxy `/api` y `/health` → `http://localhost:4000` (sin CORS en dev).

**Verificación (todo ✔)**
- `npx tsc --noEmit` = **0 errores** (`npm run lint` = lo mismo).
- `npm run build` = **52 módulos, sin errores**.
- Smoke test con Vite (`:3000`) + API (`:4000`):
  - `GET /health` por proxy OK.
  - `POST /api/auth/login` PIN `1004` → token + user (Carlos M.) + 2 empresas + 2 turnos.
  - `GET /api/auth/me` con Bearer → restaura sesión (user + 2 empresas + 2 turnos).
  - PIN `9999` → **401** `{error:{code:"INVALID_CREDENTIALS",message:"PIN incorrecto. Intente nuevamente."}}`
    (el front lo muestra tal cual).

**Notas / pendientes de E**
- Catálogos y operaciones siguen en mock (`initialData.ts` / localStorage) → son **E2** y **E3**.
- El `clientOpId` en mutaciones y la estructura de cola se incorporan en E3 (contrato de sync mín.).
- Aún no hay commits de git (repo sigue sin `git init`).

### E2 — Catálogos desde API (solo lectura) (✔ realizado 2026-09-06)

> Alcance aprobado por decisión del usuario: **SOLO lectura (GET)** y **SOLO catálogos**.
> Sin mutaciones ni operaciones (compras/kardex/turnos/transacciones) → quedan para E3/E4.
> Trae **ambas empresas** (sin `?companyId=`) para que el modo "todas" y el switcher client-side sigan igual.

**Archivos**
- `src/types.ts` — campos optativos de sync (`version?`, `updatedAt?`, `createdAt?`, `isDeleted?`) en
  Table, Product, BankAccount, CustomPaymentMethod, ThermalPrinterConfig, Insumo y Recipe;
  nuevos tipos `CatalogEntity`, `CatalogMeta {entity, updatedAt, version, count, fetchedAtUtc}`,
  `CatalogSyncMeta = Partial<Record<CatalogEntity, CatalogMeta>>` (para el delta-sync de Fase C).
- `src/lib/catalogMapper.ts` (nuevo) — DTOs crudos del API + mappers puros:
  `mapTable`, `mapProduct`, `mapInsumo`, `mapRecipe` (ingredients anidados), `mapBankAccount`,
  `mapPaymentMethod`, `mapPrinter`; `companyId: null` → `'ambas'` (insumos, payment methods, printers);
  printers: `categories[]` aplanadas → `categoriesMapped: string[]` (ordenadas por `idx`);
  helper `extractMeta(entity, items)` → `CatalogMeta` (toma el `updatedAt`/`version` mayor).
- `src/context/POSContext.tsx` — estado `catalogSyncMeta` (persistido en localStorage `ts_catalog_meta_v2`)
  e `isCatalogsLoading` (ambos expuestos en el contexto); función `loadCatalogs()` que dispara **7 GETs en
  paralelo** (`/catalogs/tables|products|insumos|recipes|bank-accounts|payment-methods|printers`),
  mapea y aplica al estado, actualiza la meta, y con `Promise.allSettled` tolera fallo parcial
  (conserva el dato local + notificación warning); se invoca tras login y tras restaurar sesión vía `/me`.

**Verificación (todo ✔)**
- `npm run lint` (`tsc --noEmit`) = **0 errores** · `npm run build` = **53 módulos, sin errores**.
- Smoke test API `:4000` (login PIN `1004` → Bearer):
  - `/catalogs/tables` → 13 (t-b1) · `/products` → 16 (prod-sab-inca) · `/insumos` → 13 (ins-lomo)
    · `/recipes` → 7 (rec-pollo-entero, con `ingredients[]`) · `/bank-accounts` → 4 (bank-tayta-bbva)
    · `/payment-methods` → 9 (pm-sabroso-cash) · `/printers` → 4 (prn-03, `categories[]` → `bebidas@0, postres@1`).
  - Formas exactas verificadas contra los DTOs del mapper (propiedades coinciden 1:1).
  - `companyId: null` presente en insumos (→ 'ambas') y en todos los printers; payment-methods solo el-tayta/el-sabroso.
- Smoke proxy Vite `:3000` → `/api/catalogs/products` con Bearer = **200, count=16** (el proxy de E1 sirve para catálogos).

**Notas / pendientes de E**
- `loadCatalogs()` reemplaza el mock de catálogos al iniciar sesión; si NO hay API (offline), el
  fallo parcial mantiene `initialData.ts`/localStorage (la app no se rompe).
- Aún sin commits de git (repo sigue sin `git init`).

### E3 — Operaciones reales con `clientOpId` (✔ realizado 2026-09-06)

> Alcance aprobado por el usuario ("luz verde"): **write-through de operaciones** manteniendo
> el efecto optimista local; contrato de sync mínimo de Fase C vía `clientOpId` + cola local.
> Decisiones de respuesta a preguntas de alcance: (1) transacciones manuales de Caja **sí** se
> conectan (nuevo endpoint `POST /api/operations/transactions`); (2) overhaul offline toggle real
> (encola sin llamar al API); (3) dedup mínimo: `clientOpId` repetido devuelve el registro existente (no 409).

**Backend (server compila ✔ con `npm run build`)**
- `order.service.ts` — `clientOpId?` en `openOrderForTable` / `createQuickBarOrder` /
  `openOrderForTableTx` / `payTable` (`PayTableInput`): **dedup** `findFirst` por `clientOpId`
  (open → devuelve la orden existente; pay → devuelve `{order, transaction}` existente);
  creates usan `input.clientOpId ?? randomUUID()`.
- `purchase.service.ts` — `clientOpId?` en `CreatePurchaseInput`; create **idempotente** (reusa el registro con `items`).
- `kardex.service.ts` — `clientOpId?` en input de ajuste; dedup → `{movement, companyId}`.
- `shift.service.ts` — `clientOpId?` en `switchCompanyShift` (el Ajuste de Saldo queda idempotente);
  **nuevo `createManualTransaction(input)`** → valida empresa/turno, opcionalmente incrementa/decrementa
  `currentBalance` del banco, arma `bankAccountAlias`, retorna `plain(transaction)`.
- `operations.routes.ts` — zod de `orders/open`, `orders/quick-bar`, `tables/:id/pay`, `purchases`,
  `kardex/adjustments`, `shifts/switch` aceptan `clientOpId?`; **nuevo `POST /transactions`** (201).

**Frontend (nuevo/front E3)**
- `src/types.ts` — `clientOpId?: string` en Order/Transaction/Purchase/KardexMovement; tipos
  `PendingOpEntity` (`order|orderItem|transaction|purchase|kardexMovement|shift`), `PendingOp {
  clientOpId, entity, op, payload, createdAt }`, `ManualTransactionInput`.
- `src/lib/operationMapper.ts` (nuevo) — DTOs (Order/OrderItem/Transaction/Purchase(+items)/
  KardexMovement/ShiftRecord) + `mapOrder/mapTransaction/mapPurchase/mapKardexMovement/mapShiftRecord`;
  `timestamp` ISO string → `number` (Date.parse); `companyId: null` → `undefined`;
  reutiliza `toCompanyId` de `catalogMapper.ts`.
- `src/lib/offlineQueue.ts` (nuevo) — cola persistente `ts_pending_queue_v2`
  (`loadQueue/saveQueue/enqueue/removeByClientOpId/clearQueue/queueCount`).
- `src/context/POSContext.tsx` — `isOperationsLoading` (expuesto); `loadOperations()` (5 GETs paralelos:
  `/orders/active`, `/purchases`, `/kardex`, `/shifts/records`, `/transactions`) disparada tras login y `/me`;
  refreshers granulares (`refreshKardex/refreshInsumos/refreshTransactions/refreshBankAccounts/refreshShiftRecords`);
  `newUuid()` (crypto.randomUUID + fallback); **`attemptMutation({clientOpId, entity, op, queuePayload, endpointOp})`**:
  offline simulado → encola sin API; éxito → `endpointOp` reconcilia; red/5xx → conserva local + encola + warning;
  4xx de negocio → `loadOperations()` (resync) + warning; `syncPendingCount()` = `queueCount()`.

**Conversión de mutaciones (mantienen su efecto optimista local + write-through)**
- Apertura de mesa → `POST /orders/open` con orden temporal `order-tmp-*`; al resolver cambia al id real
  del server (mesa + `currentOrderId` + `selectedTableId`) y **flushes ítems añadidos** durante el window
  (`tmpOrderItemsRef`, re-POST + GET refrescado).
- Comanda rápida sin barra libre → `POST /orders/quick-bar` (el server crea la mesa de barra; se sustituye
  la mesa temporal `t-express-*` por la real).
- `addItemToOrder` / `updateItemQuantity` / `updateItemNotes` / `removeItemFromOrder` → POST/PATCH/DELETE
  de ítems sobre la orden real (solo si el id no es `order-tmp-`); reconciliación con la respuesta del server.
- `sendToKitchen` → `POST /orders/:id/send-to-kitchen`; la deducción local de insumos se conserva y,
  al éxito, `refreshKardex + refreshInsumos` la reemplazan por la verdad del server; offline → queda la local.
- `completePayment` → `POST /tables/:id/pay` (`{order, transaction}` reconciliados; mesa libre ya hecha por el
  flujo optimista; `lastCompletedOrder` = orden del server; `refreshTransactions + refreshBankAccounts`).
- `addManualTransaction` → `POST /transactions` (reemplaza el id optimista `tx-*` por el real del server).
- `addPurchase` → `POST /purchases`; al éxito descarta la compra optimista y recarga desde `/purchases`
  + `refreshInsumos/refreshKardex/refreshTransactions/refreshBankAccounts`.
- `switchCompanyShift` → `POST /shifts/switch` (+ `refreshShiftRecords + refreshTransactions`).
- `addKardexAdjustment` → `POST /kardex/adjustments` (+ `refreshKardex + refreshInsumos`).
- Offline: `toggleSimulatedOffline` muestra el conteo real de cola; `syncOfflineQueue` = **placeholder**
  (replay automático real = **Fase E4**).

**Verificación (todo ✔)**
- `npx tsc --noEmit` = **0 errores** · `npm run build` = **55 módulos, sin errores**.
- **Bugs reales encontrados y fijados (2026-09-06), verificados por el usuario al probar:**
  - `completePayment` llamaba `POST /orders/:orderId/pay` — pero la ruta real es **`POST /tables/:id/pay`**
    (`operations.routes.ts`). El 404 entraba en la rama 4xx de `attemptMutation` → `loadOperations()` →
    **borraba la transacción optimista local**, por eso la venta no quedaba en BD. Fix: URL corregida en
    `POSContext.completePayment` a `` `/tables/${table.id}/pay` ``.
  - `createQuickBarOrder` sin mesa de barra libre creaba `t-express-${randomUUID()}` **> 36 chars** vs.
    `mesas.id NVarChar(36)` → `P2000` truncation → `DATABASE_ERROR`. Fix: id `t-express-` + 26 hex.
  - `regularizePurchase` era **solo local**; ahora hace write-through a `POST /purchases/:id/regularize`.
  - `attemptMutation` 4xx: la notificación ahora muestra `params.op`.
- **Matriz exhaustiva de verificación** (script
  `C:\Users\Mauro\AppData\Local\Temp\opencode\verify_e3.ps1`; API `:4000` + lectura SQL `sqlcmd`)
  → **17/17 PASS en 2 ejecuciones** (sobre mesas de `el-tayta`):
  1. login PIN malo → `401` · login `1004` → token · `/auth/me` → user.
  2. `POST /orders/open` 201 + `clientOpId` repetido → **misma orden**; mesa en BD `ocupada` + `pedido_actual_id`.
  3. `POST items` ×3 → **3 filas** en `detalle_pedidos` · `PATCH quantity` (delta=2 → qty `3.00`) ·
     `PATCH notes` (`bien cocido`) · `DELETE item` → 2 filas.
  4. `send-to-kitchen` → orden `en_cocina` + **kardex `SALIDA_VENTA_POS`** (stock insumo 17.91→17.64).
  5. **`POST /tables/:id/pay`** → pedido `cobrado|180.54|Efectivo`, 1 transacción, mesa `libre`.
  6. `POST /transactions` manual → tx en BD + **saldo banco 3178→3166 (−12)**.
  7. `POST /purchases` (regularizado) → compra+item, kardex `ENTRADA`, **stock 28.5→34.5 (+6)**, tx **Pago Proveedor**.
  8. `POST kardex/adjustments` ×2 mismo `clientOpId` → **1 sola** merma (`23→24`).
  9. `POST /shifts/switch` → **registro nuevo** + turno nuevo (registros +1, `turno_actual` cambia).
  10. `POST /orders/quick-bar` → orden real + mesa de barra `ocupada` (reusa la libre), luego liquidada.
  11. `POST /purchases` (provisional) + `POST /purchases/:id/regularize` → `regularizado|B001-XXXX`.
- Smoke extra API `:4000`: `POST /transactions` dedup (Caja Chica 15.5) → misma tx · proxy Vite `:3000`
  → `/api/operations/transactions` = `200, count=10`.

**Fase E3 — verificación final (20/20 PASS): auto-liberar mesa al vaciar comanda (2026-09-06)**
- **Auto-liberar mesa**: si la comanda queda sin ítems (borrar el último o reducir a 0), el server libera la mesa
  (`estado=libre`, limpia `pedido_actual_id`/ocupada desde/mesero) y elimina lógicamente el pedido
  (`esta_eliminado=1`). Helper `vacateOrderAndFreeTable` en `order.service.ts`, invocado desde
  `removeItemFromOrder` y `updateItemQuantity`.
- **Guard anti-race**: solo libera la mesa si esa comanda sigue siendo su `pedido_actual_id` (evita pisar una
  orden nueva creada durante replays offline del queue).
- **Frontend**: `vacateTableState` libera la mesa, limpia la orden del estado local, vuelve a la pantalla de mesas
  con notificación; mutaciones `removeItem`/`updateItemQuantity` ahora tienen `rollback` que restaura mesa/orden/
  pantalla si el server rechaza la operación.
- **Hallazgo/diagnóstico**: `pedidos.id_operacion_cliente` es `nvarchar(36)`; un `clientOpId` >36 chars provoca
  `DATABASE_ERROR` al abrir mesa. El frontend usa UUIDs de 36 (OK). El harness ahora usa clientOpId corto.
- **Nota de entorno**: se detectaron **dos instancias `npm run dev:all`** corriendo (la API quedó sirviendo código
  viejo hasta reiniciar su proceso tsx watch). Recomendado cerrar una y reiniciar `dev:all` limpio.

**Fase E3 — verificación final (19/19 PASS): ciclo de venta cerrado (2026-09-06)**
- Harness `verify_e3.ps1`: 19/19 PASS (nuevos pasos: reverso Kardex + items `servido` al pagar). Logger temporal quitado.
- **Ciclo de estado de ítems completado**: al cobrar, `payTable` marca todos los `orderItem`
  (`detalle_pedidos.estado`) como **`servido`** → la venta final queda `agregado → en_cocina → servido`
  (antes quedaban `en_cocina` tras pagar).
- **Reverso de Kardex**: `updateItemQuantity` (al reducir) y `removeItemFromOrder` (al borrar) detectan ítems
  en `en_cocina` (ya hubo rebaja por receta) y generan `ENTRADA_DEVOLUCION_VENTA_POS` + reposición de
  `stock_actual` por insumo (helper `reverseKitchenForItems`, misma lógica de receta que `sendToKitchen`).
- **Política de cancelación (decisión)**: borrado físico actual. Quitar ítem = se borra la fila (con reverso de
  Kardex si estaba despachado). Sin soft-delete `cancelado`; sin anulación de pedido completo (no existe aún).
- **Decisiones documentadas (NO implementadas — pendientes)**:
  - **IGV doble criterio**: ventas aplican 18% sobre subtotal (excl.); compras guardan IGV "incluido"
    (`total - total/1.18`). Unificar cuando se defina el criterio contable.
  - **Folio de ticket sin reset diario**: `allocateTicket` incrementa secuencia por empresa/entidad
    indefinidamente (no arranca en 1 cada día).
  - **Pantalla de Cocina/despacho inexistente**: solo hay badge `en_cocina` en la comanda; el cliente no ve
    comandas pendientes (fase E5).

**Fase E3 — verificación final (18/18 PASS) y fixes extra (2026-09-06)**
- Harness `verify_e3.ps1`: 18/18 PASS. Logger temporal del server quitado; app limpia de instrumentación.
- **Fix "pedidos.estado no cambia al pasar a por cobrar"**: `proceedToPayment` solo tocaba estado local (nunca
  había llama server). Agregado **write-through**: nuevo servicio `markTableForBilling` + ruta
  `POST /api/operations/tables/:id/por-cobrar` (devuelve la orden con items; setea `pedidos.estado='por_cobrar'`
  y `mesas.estado='por_cobrar'`, ambos nvarchar soportan el valor) + en `POSContext.proceedToPayment` se llama por
  `attemptMutation` con `rollback` (vuelve mesa/orden al estado previo si falla).
- **Auditoría de transiciones de estado (write-throughs)**: abrir→`ocupada` ✓, agregar items ✓, cantidad/notas/
  borrar ✓, cocina→`en_cocina` ✓, **por cobrar ✓ (CERO)** techo. Pagar→`cobrado`+mesa `libre` ✓. Gaps conocidos
  (fuera del alcance E3-despliegue): CRUD de mesas/insumos/proveedores en settings es client-only (hay endpoints en
  server `/api/catalogs` sin usar), y `ts_pending_queue_v2` se llena en offline pero el replay es E4.
- **ErrorBoundary** (`src/lib/AppErrorBoundary.tsx`, montado en `main.tsx`): error de render → pantalla de recarga
  en vez de pantalla negra.
- **`attemptMutation` roto por forma de respuesta**: quantity/delete ya usan orden directa (`res.id`) y pay la
  mantiene en `{order, transaction}`. La píldora `btn-sync-status` + `notify` muestran cualquier fallo futuro.

**Fixes post-confirmación (2026-09-06)**
- Usuario confirma que la app YA impacta en BD (mesa t-04 `ocupada` con pedido tras abrir + agregar items).
- Bug de forma de respuesta encontrado: `updateItemQuantity` y `removeItemFromOrder` del server devuelven la **orden
  directa**, pero el frontend esperaba `{ order }` → `res.order.id` lanzaba TypeError dentro de `endpointOp`
  (toast "Fallo" + resync vía `loadOperations`). Corregido en `POSContext.tsx` para usar `res.id`/`mapOrder(res)`
  directos. El resto de contratos cuadran (order directo en open/add/quick-bar, `{order,transaction}` en pay,
  purchase directo en regist/regularize).
- El "pantalla negra al aumentar cantidad": NO es bug de la app — fue un **full-reload de Vite (HMR)** por la
  edición de `POSContext.tsx` en el mismo momento (al editar un módulo de contexto Vite recarga toda la página);
  F5 la restauró. No habrá más recargas al no haber más edits.

**CAUSA RAÍZ REAL (confirmada por logger de peticiones del server, 2026-09-06)**
- Se instrumentó `server/src/app.ts` con un logger temporal (append a `C:/Users/Mauro/AppData/Local/Temp/opencode/browser_requests.log`).
  El navegador SÍ llegaba al server con auth correcto y origin `http://localhost:3000`, pero TODAS las escrituras/lecturas de
  operaciones usaban rutas **sin** el prefijo `/operations`:
  `POST /api/orders/open` (404), `POST /api/orders/:id/items` (404), `GET /api/orders/active` (404),
  `/api/purchases`, `/api/transactions`, `/api/kardex`, `/api/shifts/records` (404). El server solo monta
  `router.use('/operations', operationsRoutes)` (`server/src/routes/index.ts`) → el frontend jamás escribió nada.
  El harness E3 pasaba porque prueba el server con las rutas CORRECTAS del contrato, no el frontend.
- **Fix**: en `src/context/POSContext.tsx` se agregó el prefijo `/operations` a TODAS las llamadas de operaciones
  (`/operations/orders/open|quick-bar|active|:id|:id/items…`, `/operations/tables/:id/pay`, `/operations/purchases…`,
  `/operations/transactions`, `/operations/kardex…`, `/operations/shifts/records|switch`). Verificado con `tsc --noEmit`
  (0 errores) y con el módulo servido por Vite. La píldora `btn-sync-status` + `notify` muestran cualquier fallo futuro.

**Endurecimiento de resiliencia (2026-09-06) — diagnóstico de "no impacta en BD"**
- **Síntoma**: al probar en la UI (abrir mesa + items) la BD no cambiaba (pedidos/tx sin deltas), aunque la
  UI se veía normal. Infra OK (API `:4000` 401 en login malo, proxy `:3000/api` OK, CORS abierto `origin:true`,
  JWT secreto estable TTL 12h, sin service worker). La BD tenía una mesa `T2|ocupada|sig Pedido NULL` = rastro
  de apertura **solo local** (jamás write-through).
- **Causas cubiertas por el endurecimiento** (`POSContext.attemptMutation`, ramas):
  1. **Offline simulado ON** (toggle en Configuración→Sincronización): encolaba en `ts_pending_queue_v2` y
     **nunca llamaba al API**. Era invisible (solo existía en el modal de Configuración).
  2. Token vencido a mitad de sesión → 401 silencioso en cada POST (no se validaba `expiresAt`).
  3. 4xx de negocio dejaba "mesas fantasma" (`ocupada` sin `pedido_actual_id`) y estados optimistas colgados
     (el bump de saldo de banco en un pago rechazado).
  4. Navegador → `http://localhost:4000/api` **directo** (no usaba el proxy de Vite): expuesto a bloqueos
     CORS/red del browser.
- **Fixes aplicados (todo verificado: `tsc --noEmit` 0 errores + `npm run build` OK + cadena por proxy OK):**
  - `src/lib/api.ts`: `API_BASE` = `import.meta.env.VITE_API_URL ?? '/api'` (**usa el proxy de Vite**, elimina
    el salto directo a `:4000`); nuevo `isTokenExpired()` → valida `expiresAt` antes de CADA request y lanza
    `401 UNAUTHORIZED` + `clearAuthToken()` si venció.
  - `POSContext.attemptMutation`: nuevo `rollback?` por operación; en **401 → `logout()`** automático +
    notificación; en 4xx → `rollback?.()` + notificación con `params.op` + `loadOperations()`. Se agregaron
    rollbacks para: **openOrder** (libera la mesa y quita la orden `order-tmp-*`), **quickOrder** (elimina la
    mesa Express + orden tmp creadas), **payOrder** (restaura la mesa a `por_cobrar`, re-vincula la orden y
    **deshace el bump optimista de `currentBalance`** del banco).
  - Nuevo estado/UI: `lastSyncResult` (ok/ts/op de la última escritura) + **indicador de conexión permanente
    en el Header** (`btn-sync-status`): `Online` / `Offline Simulado` / `Sin Red`, con badge de nº de
    operaciones en cola y tooltip de la última escritura → ningún fallo vuelve a ser invisible.

**Sesión 2026-09-07 — migración a Mac + fixes de sincronización mesa/BD (todo verificado por el usuario)**
1. **Fix entorno: `concurrently: Permission denied` tras migrar de PC.**
   - Síntoma: `npm run dev:all` fallaba con `sh: .../node_modules/.bin/concurrently: Permission denied`.
   - Causa: al copiar el proyecto entre máquinas, los binarios de `node_modules/.bin` pierden el bit de ejecución.
   - Fix: `rm -rf node_modules package-lock.json` (raíz y `server/`) + `npm install` en ambos.
2. **Fix "auto-liberar mesa no impactaba en BD"** (`src/context/POSContext.tsx`).
   - Síntoma: al vaciar una comanda (borrar el último ítem o reducir a 0) la mesa se liberaba visualmente pero la
     BD quedaba con mesa `ocupada` y pedido activo; al recargar reaparecía el último producto y la mesa seguía ocupada.
   - Causa raíz: en las ramas `becomingEmpty` de `removeItemFromOrder` y `updateItemQuantity` el `endpointOp` de
     `attemptMutation` era un **no-op** (comentario "Orden anulada (isDeleted) en el server...") → **nunca se enviaba**
     el DELETE/PATCH al server → `vacateOrderAndFreeTable` jamás se ejecutaba en el backend.
   - Fix: ambas ramas ahora ejecutan el endpoint real y reconcilian con la respuesta:
     - `removeItemFromOrder` → `DELETE /operations/orders/:id/items/:itemId`; si `res.isDeleted` confirma la
       liberación; si no, `setOrders` con `mapOrder(res)`.
     - `updateItemQuantity` → `PATCH /operations/orders/:id/items/:itemId/quantity`; misma lógica.
   - Nota: `vacateOrderAndFreeTable` ya existía en `order.service.ts` y se invocaba desde el server; solo faltaba
     que el frontend llamara al endpoint final.
3. **Fix "mesa visualmente ocupada pero BD `libre`"** (`server/src/services/order.service.ts`).
   - Síntoma: al abrir una mesa y agregar productos, pedidos/ítems SÍ quedaban en BD pero la mesa se mantenía `libre`.
   - Causa raíz: al forzar mesas a `libre` con `UPDATE mesas SET estado='libre' ...` **sin** limpiar `pedido_actual_id`,
     `openOrderForTable` entraba en el early return `if (table.currentOrderId) { ... if (existing) return existing; }`
     → devolvía la orden existente (activa) **sin actualizar la mesa**. Los ítems se agregaban a esa orden vieja
     (por eso aparecían en BD) pero la mesa nunca cambiaba a `ocupada`.
   - Fix aplicado en `openOrderForTable` y `openOrderForTableTx` (quick-bar):
     - Al resolver la orden referenciada filtran `isDeleted: false` y rechazan `status === 'cobrado'`.
     - Si la orden es válida y la mesa NO está `ocupada` → la sincronizan (`status:'ocupada'`, `occupiedSince`,
       `currentOrderId`, `waiter`) **antes** de retornar (cubre desincronización por UPDATE manual en BD).
     - Si la orden referenciada ya no es válida → limpian `currentOrderId` (referencia muerta) y crean orden nueva.
   - Verificación: usuario confirma que al abrir mesas 04/05 (forzadas `libre` con pedidos previos) la mesa ya
     queda `ocupada` en BD con su pedido correcto.
4. **Verificación**: `npx tsc --noEmit` = **0 errores** (raíz y `server/`) · `npm run build` = 56 módulos OK.

**Sesión 2026-09-08 — revisión de Compras E3: fix "Guardar Compra y Afectar Kardex no hace nada"**
1. **Síntoma (reportado por el usuario en la UI, modal "Registrar Compra Formal con Factura")**: al hacer clic en
   "Guardar Compra y Afectar Kardex" no pasaba nada (modal abierto, sin toast). En F12 → Console se vio
   `Uncaught TypeError: (stockBefore + item.quantity).toFixed is not a function` en `POSContext.tsx:2000`;
   en Network **no salía ningún POST** a `/operations/purchases`.
2. **Causa raíz**: el input de cantidad `/ costo unitario` del modal guardaba el **string** de `e.target.value`
   (`handleItemChange` solo hacía `parseFloat` para el `totalCost`). Entonces en `addPurchase` el cálculo del
   kardex hacía `stockBefore + item.quantity` → `18.5 + "3"` = `"18.53"` (concatenación) → `.toFixed` sobre un
   string → TypeError. La excepción cortaba `addPurchase` **antes** del `attemptMutation` y del toast.
3. **Bug latente descubierto**: aunque se arreglara el crash, `quantity`/`unitCost` viajaban como **string** en el
   body (`z.number()` de la ruta → 400) y la línea 2039 tenía el mismo patrón (`ins.currentStock + quantity`).
   También comprometía el contrato de la cola `ts_pending_queue_v2` para el replay de E4.
4. **Fixes aplicados (verificado: `tsc --noEmit` = 0 errores raíz+server · `npm run build` = 56 módulos OK):**
   - `src/components/PurchasesScreen.tsx` → `handleItemChange`: coercer a número `quantity` (`+value || 0`) y
     `unitCost` al guardar en estado (causa raíz de la UI).
   - `src/context/POSContext.tsx` → `addPurchase`: normalizar `items` (`Number(...)`) al construir
     `completedPurchase` → corrige las líneas 2000/2039 y garantiza que `queuePayload` (cola) y el body del
     `POST /purchases` lleven **números** (exigencia Zod de la ruta y contrato del replay E4).
   - `handleSavePurchase`: los 2 retornos silenciosos de validación ahora emiten **notification** visible
     ("Faltan datos del proveedor" / "Falta seleccionar insumos"), para que ningún fallo de validación quede invisible.
5. **Pendiente de la revisión de Compras (plan A+B+C)**: correr en la UI los 6 tests del flujo de compras
   (factura/caja, vale provisional, regularización, banco, crédito, error visible) y verificar en BD.
   `regularizePurchase` **sin `clientOpId`** sigue pendiente para el replay idempotente de E4.

**Sesión 2026-09-08 — fix "regularizar vale no propagaba el folio formal a Kardex/Caja" (migración `0003`)**
1. **Síntoma (reportado por el usuario)**: al regularizar un vale provisional, `compras` quedaba `regularizado` con
   la factura, pero `movimientos_kardex.referenceDoc` y `transacciones.descripcion` seguían mostrando
   `#PENDIENTE FACTURA`.
2. **Diagnóstico**: las filas de Kardex y del libro de caja se crean como **snapshots** (referencia al momento de
   la entrada de mercancía) y **no existía ningún vínculo** Kardex/Transacción → Compra: `KardexMovement` solo tenía
   `insumoId` y `Transaction` solo `orderId`; `regularizePurchase` solo actualizaba la cabecera `compras`.
   La expectativa del usuario es correcta: al formalizar el comprobante, la referencia SUNAT debe reflejarse en
   Kardex y Caja (guardando el vale como huella).
3. **Fix aplicado (schema + servicios + frontend), todo verificado:**
   - **Migración `0003_purchase_reference`** (sin BOM): columna nullable **`compra_id`** en `movimientos_kardex`
     y `transacciones` + FK `fk_<tabla>_compras` (NoAction/NoAction) + índices `ix_<tabla>_compra_id`.
   - **`purchase.service.ts`**: `createPurchase` ahora escribe `purchaseId` en cada movimiento kardex y en la
     transacción "Pago Proveedor" (caja y banco). `regularizePurchase` (dentro del mismo `$transaction`)
     propaga el folio formal: kardex → `Compra Factura #F00-… (<Proveedor>) [antes <VALE>]` y transacción
     → `Compra Factura #F00-… - <Proveedor> [antes <VALE>]` vía `updateMany` por `purchaseId`.
   - **`POSContext.regularizePurchase`**: tras el POST exitoso, `refreshKardex()` + `refreshTransactions()`
     para que la UI muestre la referencia nueva sin recargar.
   - **Verificación**: `prisma validate` OK · migración aplicada (columnas presentes) · `tsc --noEmit` = 0
     (raíz+server) · `npm run build` OK · **E2E API PASS**: vale provisional (kardex/tx con `#PENDIENTE FACTURA`
     y `compra_id` seteado) → `POST /regularize` → compra `regularizado` + kardex/tx con `#F00-TEST888 …
     [antes VALE-TEST01]`. Seed canónico restaurado después de la prueba.
4. **Nota**: filas históricas sin `compra_id` (vales creados antes de `0003`) no se actualizarían al regularizar
   → en demo basta el re-seed; en producción un backfill puntual SQL por coincidencia de referencia.
5. **Confirmación del usuario (2026-09-08)**: probado en la UI — "Quedó todo bien". Vale provisional →
   regularización → Kardex y Transacciones cambian al folio formal con `[antes VALE-XXX]` sin recargar.
   Quedan como **tests opcionales** (anotados en `progreso/planactual.md`): compra a crédito y error visible
   (409 al re-regularizar).

**Notas / pendientes de E**
- Fuera de alcance E3: mutaciones de catálogos (mesas/productos/insumos/bancos/métodos/impresoras/recetas)
  siguen **locales** (mock); `addNewTable`, CRUD bancos, `saveRecipe`, `addInsumo`, impresoras = locales —
  pasar a API en fase posterior.
- `regularizePurchase` **sí** quedó conectado a `POST /purchases/:id/regularize` (limpieza hecha en la
  sesión del 2026-09-06).
- `pendingSyncCount` ahora refleja `queueCount()` real (`ts_pending_queue_v2`).
- **E4 (cola offline)** = replay real de la cola al reconectar; **Fase C** = ledger `ClientOp` deductivo.
- Aún sin commits de git (repo sigue sin `git init`).

### E4 — Replay automático de la cola offline (✔ realizado 2026-09-18)

> Alcance aprobado por el usuario: **solo E4** (sin deploy ni Fase C/D/F); endurecer idempotencia en
> `regularizePurchase` + `sendToKitchen`; replay automático al arrancar. Objetivo: dejar el modo offline
> operativo de extremo a extremo (encolar → reconectar → aplicar en BD una sola vez).

**Decisión clave tomada en sesión:** los **ítems** de una orden temporal **NO se encolan** en E4. En su
lugar, el payload de `openOrder`/`quickOrder` guarda `tmpOrderId` (y `tmpTableId` para la barra); al
replay, el dispatcher crea la orden real, **refluye los ítems desde el estado local** (`orders[tmpOrderId]`)
hacia el server y migra la orden/mesa a los ids reales. Esto evita doble deducción de Kardex y
duplicados de ítems con payloads no idempotentes.

**Semántica del dispatcher** (`src/lib/replayQueue.ts`, `replayCall(op, payload)`):
- `ok` → quitar de la cola.
- `already` (409 `ALREADY_REGULARIZED`/`ALREADY_PAID`) → quitar en silencio (la op ya se aplicó).
- `gone` (404 en ops que no son create, p.ej. la orden se liberó) → quitar (no aplicar).
- `business` (otros 4xx) → quitar + aviso.
- `retry` (401 / red caída status 0 / 5xx) → **conservar y detener** el loop; `network=true` = solo
  cuando es una caída real de red (status 0) para no marcar "Sin Internet" por un 5xx del server.
- Mapa `op → {method, path, body}` para las 14 ops: `openOrder`, `quickOrder`, `addItem`,
  `updateItemQuantity`, `updateItemNotes`, `removeItem`, `sendToKitchen`, `markForBilling`, `payOrder`,
  `manualTransaction`, `createPurchase`, `regularizePurchase`, `switchShift`, `kardexAdjustment`.

**Backend (compila ✔ con `npm run build`)**
- `order.service.ts` — `sendToKitchen(orderId, input?: {clientOpId?})`: dedup por
  `kardexMovement.findFirst({where:{clientOpId}})` → si ya existía devuelve `{order, kardexMovements:0,
  replayed:true}` sin deducir stock dos veces; los movimientos usan `input?.clientOpId ?? randomUUID()`.
- `purchase.service.ts` — `regularizePurchase` acepta `clientOpId?: string` (SE MANTIENE el 409
  `ALREADY_REGULARIZED`: el dispatcher lo traduce a `already` y lo aplica una sola vez).
- `operations.routes.ts` — zod `clientOpId?` en `POST /orders/:id/send-to-kitchen` y `POST /purchases/:id/regularize`.

**Frontend (`src/context/POSContext.tsx` + `src/lib/replayQueue.ts`)**
- `replayOfflineQueue()`: loop FIFO con mapping `tmpToOrder`/`tmpToTable`, `deadTmpOrder`/`deadTmpTable`
  (mesa de barra/orden temporal abandonada al vaciarla → NO se crea orden fantasma, se dropea la apertura),
  `flushTmpItems()` (re-POST de ítems + GET refrescado) y `migrateTmpOrder()` (reemplaza `order-tmp-*`
  por la real en `orders`/`tables`/`selectedTableId`, limpia refs). `try/catch/finally` con
  `isReplayingRef` como mutex; al terminar dispara `loadOperations` + refreshes (kardex/insumos/transacciones/
  bancos/turnos) y notifica el resumen (sincronizada / omitidas / en cola).
- Guards cambiados a `(!id.startsWith('order-tmp-') || offlineState.isSimulatedOffline)`: ahora se encolan
  offline `sendToKitchen`, `proceedToPayment` y `completePayment` (pago) de órdenes temporales (antes el pago
  de una orden tmp offline se perdía). `payOrder` payload ahora incluye `tableId` + `tmpTableId` cuando aplica.
- Triggers del replay: `toggleSimulatedOffline` al volver online; `syncOfflineQueue` (botón "Forzar
  Sincronización", con info si está simulado); listeners `window.online/offline` (actualizan
  `isOnline` y reintentan al reconectar); efecto en montaje con sesión restaurada o tras login (cola no vacía).
- El guard de "modo offline simulado" vive en los **disparadores** y no dentro de `replayOfflineQueue` para
  que el toggle a online funcione aunque el estado React aún no se haya aplicado.

**Gap menor conocido (aceptado para esta v1):** si la red cae exactamente entre el `openOrder` del replay y
el flush de ítems, la orden real quedó creada sin ítems y el reintento re-crearía una segunda orden; el
`try/catch` evita el fallo sin manejar, marca `stuck` y no borra la cola. No se cerró con idempotencia
total en `openOrder` para no añadir complejidad en esta iteración.

**Verificación (todo ✔)**
- `npx tsc --noEmit` (raíz) = **0 errores** · `npm run build` (raíz y `server/`) = sin errores (solo el
  warning preexistente de chunk >500 kB).
- Smoke E2E sugerido para el cliente (ver `planactual.md`): ciclo offline completo → reconectar → `sqlcmd`
  para confirmar una sola aplicación en BD y cola vacía.

### E4-b — Preservación de órdenes/mesas temporales ante recarga con cola pendiente (✔ realizado 2026-09-18)

**Síntoma:** al recargar la página (F5) con la red ya recuperada y cola pendiente de sync, el auto-replay
creado en E4 veía la apertura de mesa offline como "abandonada" y la descartaba → el cobro se perdía.

**Causa raíz:** `loadOperations` (`setOrders`, reemplazo total por la verdad del server) y `loadCatalogs`
(`setTables`, idem) destruían del estado React las órdenes `order-tmp-*` y las mesas `t-express-*` que la
cola aún referenciaba. Al arrancar el replay, `orders[tmpOrderId]` ya no existía → `deadTmpOrder` dropeaba
la apertura sin crear la orden real.

**Fix aplicado**
- `src/lib/offlineQueue.ts` → **`getPendingTmpIds()`**: escanea `ts_pending_queue_v2` y devuelve los ids
  `order-tmp-*` / `t-express-*` presentes en los payloads (defensivo ante valores no string).
- `loadOperations` → al aplicar la verdad del server conserva del estado previo las órdenes tmp referenciadas.
- `loadCatalogs` (tables) → conserva las mesas `t-express-*` referenciadas y, para mesas reales cuyo
  `currentOrderId` local pertenece a la cola, re-aplica `ocupada` / `currentOrderId` / `waiter` sobre la
  versión del server (cubre el caso openOrder con mesa real + orden tmp).
- Limpieza menor: eliminado `didAutoReplayRef` (quedó como escritura sin lectura tras simplificar el trigger).
- El merge solo preserva lo que la cola referencia; entidades temporales huérfanas se descartan
  (semántica de mesa liberada). Tras el replay exitoso los ids cambian a reales y salen del merge.

**Script de verificación en BD (se conserva): `server/scripts/verify-sync.ts`**
- Ventana configurable (por defecto últimas 3h): lista órdenes, transacciones, compras, kardex, turnos
  cerrados, saldos de cuentas bancarias y stock de insumos, + **check de duplicados por `clientOpId`**.
- Uso: `npx tsx scripts/verify-sync.ts` (dentro de `server/`); conecta con el `.env` local (BD `TaytaSabroso`).
- Pensado para el smoke E2E: cruzar "una sola aplicación" de cada op encolada contra lo reportado en la UI.

**Verificación (todo ✔)**
- `npx tsc --noEmit` (raíz) = **0 errores** · `npm run build` (raíz y `server/`) = sin errores.
- `verify-sync.ts` corrido contra BD local: conecta OK, ventana limpia, cero duplicados.
- **Estado del smoke E2E:** pendiente de ejecutar por el usuario (2 fases en `planactual.md`: toggle y
  reload — la Fase II valida explícitamente este fix).

### Paso 1 — Fixes de estabilidad E1–E3 (✔ realizado 2026-10-12)

> Re-verificación de código + corrección de los 6 gaps del relevamiento antes del smoke.

1. **Gap #4 (alta)**: `addItemToOrder` fabricaba `order-<table>-...` → 404 garantizado.
   Ahora crea `order-tmp-*` y dispara el `openOrder` real con flush (igual que
   `selectAndOpenTable`), con rollback que libera la mesa si el server rechaza.
2. **Gap #2**: `sendToKitchen` sumó `rollback` (restaura items a `agregado`, revierte
   kardex/stock local y estado de mesa ante 4xx).
3. **Gap #3**: `completePayment` completó su rollback (quita tx optimista `tx-*`,
   orden a `por_cobrar`, cierra recibo, revierte bump de saldo).
4. **Gap #5 (análisis)**: `quantity:1` es el DELTA correcto (el server hace merge por
   producto+nota con `increment`); el flush de tmp sí envía cantidades acumuladas.
   Se dejó como está + comentario aclaratorio.
5. **Gap #6**: arqueo usa caja inicial del último `ShiftRecord` (fallback 350, igual que
   el server) y calcula `bankTransferSales` (antes hardcodeado 0). El server sigue
   siendo la verdad tras el refresh post-write.
- Verificación: `tsc --noEmit` 0 (raíz+server) · `npm run build` OK.

### E5 — Mutaciones de catálogos a API (✔ código + smoke API 2026-10-12)

> Las 11 funciones eran 100% locales (se perdían con F5). Ahora hacen write-through a
> `POST/PATCH/DELETE /catalogs/*` con reconcile del id real del server, rollback ante
> 4xx y replay offline en la cola (`entity:'catalog'`).

- **Tipos/cola**: `PendingOpEntity += 'catalog'` (`src/types.ts`); `getPendingCatalogTmpIds()` +
  `updateQueuedPayload()` en `src/lib/offlineQueue.ts` (editar un alta sin sincronizar
  parchea el create encolado; borrarla retira la op de la cola).
- **Dispatcher** (`src/lib/replayQueue.ts`): 19 ops de catálogos (create/update/delete de
  table, bankAccount, paymentMethod, printer, recipe, insumo + `saveRecipe` upsert con
  fallback PATCH→POST). `companyId 'ambas'` → `null`; `categoriesMapped` → `categories`.
- **Contexto** (`src/context/POSContext.tsx`): `tmpCatalogOpRef` (tempId→clientOpId);
  `loadCatalogs` preserva altas temporales referenciadas por la cola (extensión E4-b);
  el replay reconcilia altas (temp→id real, con fallback de ingredientes en recetas
  porque `PATCH /recipes` no devuelve `ingredients`) y converge catálogos si `stuck==0`.
- **Limitación conocida v1**: los endpoints de catálogos no aceptan `clientOpId`
  (sin idempotencia server); un fallo de red tras el POST podría duplicar al reintentar
  (mismo riesgo aceptado de `openOrder` en E4).
- **Smoke API `:4000` (todo PASS, filas de prueba eliminadas después)**:
  create table/bank/payment/printer/insumo/recipe → 201; GET lista el nuevo;
  PATCH table/bank/recipe → 200; DELETE ×6 → 200.
- **Tests Compras opcionales (PASS a nivel API)**: compra `Crédito 15 días` → creada sin
  transacción (tx el-tayta 7→7); re-regularizar → **409 `ALREADY_REGULARIZED`**
  ("La compra ya fue regularizada."). BD restaurada con `npx tsx prisma/seed.ts`;
  `verify-sync.ts` conecta OK, cero duplicados por `clientOpId`.
- **Commits**: `f8b9175` (E4/E4-b + verify-sync + docs db) · `3977804` (Paso 1 + E5).

**Pendiente**: smoke E2E offline en navegador (Paso 2 de `planactual.md`: ciclo offline →
reconectar → cola 0 + F5-con-cola E4-b + persistencia F5 de catálogos E5).

### Fase 1 — Reset total a seed demo (✔ realizado 2026-10-12)

> Limpieza para pruebas completas por fase, previa a la ruta Azure (Fase F).

- **Backup**: `BACKUP DATABASE [TaytaSabroso]` verificado en `msdb`
  (`/var/opt/mssql/backup/tayta_sabroso_20261012.bak`, `WITH INIT, COMPRESSION`).
- **Reset**: `npx tsx prisma/seed.ts` (borra las 23 tablas incl. `sessions`/`client_ops` y
  recrea el canónico).
- **Verificación**: `verify-sync.ts` OK (cero duplicados); catálogos por API 13/16/13/7/4/9/4;
  re-login PIN `1004` OK.
- ⚠️ **Hallazgo (bloqueador prod, no bloquea pruebas)**: `requireAuth`
  (`server/src/lib/auth.ts:33`) solo verifica firma JWT + usuario activo — **NO valida
  `sessions.tokenHash`**. El token viejo siguió con `/me` 200 tras borrar sesiones; el
  logout no revoca efectivamente el JWT hasta su expiración (12h). Endurecer en Fase F
  (chequear sesión en el middleware + `JWT_SECRET` real + `CORS_ORIGIN` restringido).

### Seed vacío para pruebas desde cero (✔ realizado 2026-10-12)

> El usuario pidió base realmente vacía (el seed demo trae 3 órdenes + 5 mesas ocupadas
> que confundían el inicio de pruebas).

- **Nuevo `server/prisma/seed-empty.ts`**: corre tras el seed canónico; vacía solo
  operaciones (`orderItem/order/purchaseItem/purchase/kardexMovement/transaction/
  shiftRecord/session/clientOp`), libera las 13 mesas y resetea `numberingSequence` a 0.
  No toca catálogos, stocks, saldos, turnos ni usuarios. Volver al demo:
  `npx tsx prisma/seed.ts`.
- **Verificación**: `verify-sync.ts` 0 órdenes/compras/tx/kardex/turnos + cero duplicados;
  API `orders/active` 0 en ambas empresas, tx/kardex 0, 13/13 mesas libres; saldos y
  stocks de apertura intactos; `tsc` server 0.
- **Reset post-pruebas (2026-10-12)**: tras las primeras pruebas del usuario (2 ventas
  cobradas + 41 kardex), re-ejecutado `seed.ts + seed-empty.ts` → base vacía verificada
  (0/0/0/0, cero duplicados).

### Fix cocina: UNIQUE en kardex por `clientOpId` compartido (✔ realizado 2026-10-12)

> Reportado por el usuario: "enviar a cocina no genera ninguna acción".
> Causa: E4 ponía UN solo `clientOpId` a todos los movimientos del despacho
> (`order.service.ts:493`) y esa columna es `UNIQUE` → con 2+ movimientos el `createMany`
> revertía todo (visible en el log como `uq_movimientos_kardex_id_operacion_cliente`).
> En la UI parecía no-op por el rollback + resync. Latente desde E4, primer despacho real
> que lo disparó.
- **Fix** (`server/src/services/order.service.ts` `sendToKitchen`): solo deduce ítems en
  `agregado` (cierra además una doble-deducción latente al pulsar cocina 2 veces); sin
  nada que deducir → no-op `replayed:true` (cubre el replay sin depender del `clientOpId`
  compartido); cada movimiento vuelve a su propio UUID. Compras ya usaba UUID por
  movimiento (a salvo).
- **Verificación API**: mesa t-04 → lomo+ceviche → cocina 200 con **11 movimientos** y
  stock 18.5→18.28 (una sola rebaja); 2.º despacho mismo `clientOpId` → 0 movs,
  `replayed:true`, stock intacto; borrado de ítems reversó cocina (18.5) y liberó la mesa.
  Orden de prueba vaciada por API; `tsc` server 0.

### 1.ª ronda de pruebas UI del usuario (2026-10-12, sobre base vacía)

- El usuario operó el ciclo real: **2 ventas cobradas** (tickets 1 y 3, mesa 01, con sus
  transacciones `Venta (Mesa)`) + despachos a cocina con sus movimientos kardex (41 movs
  en ventana, incl. devoluciones de pruebas de vaciado).
- En la ronda salió el bug de cocina UNIQUE (sección anterior) → fix verificado a nivel API;
  **refrendo del botón en UI pendiente en la 2.ª ronda**.
- Tras la ronda: reset a base vacía (`seed.ts + seed-empty.ts`, 0/0/0/0 verificado,
  commit `19d6d80`). Lección: el seed demo trae órdenes/mesas ocupadas a propósito y
  confundía el inicio → por eso existe `seed-empty.ts`.

### Apertura perezosa de mesa (✔ realizado 2026-10-15)

> Reportado por el usuario: entrar a una mesa libre la ponía `ocupada` aunque no se
> agregara ningún producto (y no había ningún timer de 1m: ese `1` era solo el
> `minutesElapsed: 1` inicial de display). La orden `abierto/total 0` quedaba en BD
> para siempre hasta vaciar/cobrar.

- **Fix (`src/context/POSContext.tsx`)**: `selectAndOpenTable` y `openQuickOrder` ahora
  solo seleccionan (mesa sigue `libre`, sin POST). La orden real se crea en
  `addItemToOrder` al primer producto — mesas normales vía `POST /orders/open`, mesas
  temporales de barra (`t-express-*`) vía `POST /orders/quick-bar` con migración a la
  mesa real. `OrderTakingScreen/PaymentScreen` ya soportaban orden nula.
- Al abandonar un tmp (quitar el único ítem antes del sync) se limpian
  `tmpOrderItemsRef` + cola para no flushear ítems rancios.
- **Verificación**: `tsc` 0 (raíz+server) · `build` OK · BD 0/0/0/0 tras limpiar el
  fantasma `ticket=1/mesa 01/abierto/0` detectado en la sesión.

### Fase D acotada — mesas/órdenes en vivo (✔ realizado 2026-10-15)

> Reportado por el usuario: con 2 navegadores contra la misma BD, el segundo no veía
> la mesa ocupada hasta F5. Causa: el front solo cargaba al login/`/me` (sin polling
> ni sockets).

- **Server**: `server/src/lib/realtime.ts` (nuevo) — Socket.io sobre el mismo `:4000`,
  auth JWT en handshake, rooms `company:el-tayta / el-sabroso` (`todas` = ambas).
  `notifyOrderState/notifyTableState` emiten `table:changed` + `order:changed` tras cada
  mutación (`operations.routes.ts`: open, quick-bar, items add/qty/notes/remove, cocina,
  por-cobrar, pay), best-effort. `server/src/index.ts` crea `httpServer` + `initRealtime`.
  Deps: `socket.io@4.8.1` (server), `socket.io-client@4.8.4` (front); proxy
  `/socket.io → :4000` en `vite.config.ts`.
- **Front**: `src/lib/realtime.ts` (nuevo, singleton) + integración en `POSContext.tsx`
  (`realtimeStatus`, handlers vía refs estables): merge de mesa sin pisar tmps offline,
  retiro de orden local al liberar, fetch por GET de órdenes nuevas/vistas; resync REST
  al reconectar; pausa en offline simulado/sin red; `logout` desconecta. `Header.tsx`:
  punto verde/ámbar de tiempo real en `btn-sync-status`.
- **Verificación**: `tsc` 0 + `build` OK (ambos) · smoke 2 sockets en `:4001`: B recibió
  `table:changed ocupada` al abrir A + aislamiento por empresa OK · BD restaurada a
  0/0/0/0 con `seed-empty.ts`.
- **Pendiente**: refrendo en UI con 2 navegadores (`dev:all`, PIN `1004`) + cocina/barra
  en vivo y catálogos en vivo (siguiente paso de Fase D).

### 2.º reset a base vacía (✔ realizado 2026-10-15)

- Tras apertura perezosa + smoke realtime (órdenes de prueba del harness): re-ejecutado
  `seed-empty.ts` → 0/0/0/0 + cero duplicados, 13/13 mesas libres, saldos/stocks intactos.

### Estandarización a 2 decimales en Fichas Técnicas (✔ realizado 2026-10-17)

> Pedido: solo dos decimales en creación/observación de fichas técnicas. Decisiones del
> usuario: (1) quantity/costPerUnit de ingredientes TAMBIÉN a 2 dec; (2) porcentajes
> (% FC de ficha) mostrados a 2 dec; (3) normalización defensiva en server + front.
> **Sin migración de BD**: la DB ya acota (money `Decimal(12,2)`); para ingredientes
> (`Decimal(12,4)`) se redondea ANTES de escribir → sin alterar esquema.

- **`src/lib/format.ts` (nuevo)**: helper `round2(n)` (`Math.round((n+EPSILON)*100)/100`) para el front.
- **`src/components/RecipesScreen.tsx`**:
  - Submit (`handleSaveRecipeSubmit`): ingredientes normalizados (`quantity`/`costPerUnit` → `parseFloat().toFixed(2)`, sub-total **recalculado** con valores ya redondeados), `salePrice` → 2 dec (elimina el quantity-string latente al construir la ficha).
  - `handleIngredientChange`: `costPerUnit` del insumo se copia a 2 dec.
  - Input cantidad: `min="0.01"` (antes 0.001, incoherente con step 0.01).
  - Visualización a 2 dec: badges/KPI `% FC` (`toFixed(1)`→`(2)`), `% del Costo` por ingrediente, cantidad en tabla BOM (`Number(ing.quantity).toFixed(2)`).
- **`src/context/POSContext.tsx` `saveRecipe`**: `serverBody` normaliza salePrice/totalCost/pct y por-ingrediente quantity/costPerUnit/subtotalCost vía `r2()`. El plato vinculado (local + `POST /catalogs/products`) usa `r2(recipe.salePrice)`. La cola offline viaja con valores ya redondeados (replay coherente).
- **`server/src/services/master.service.ts`**: `round2` (de `utils.ts`) en `createRecipe` (escalares + ingredientes), `updateRecipe` (escalares en el merge + ingredientes del createMany) y en `price` de `resolveRecipeProduct` (auto-creación del plato). Fix colateral de tipos: `preparationNotes?: string | null` en `createRecipe` (la sesión previa hizo nullable el Zod del POST pero no el typo del service — error preexistente del árbol sin commitear, capturado en `tsc`).
- **No tocado**: `round3` de kardex/despacho (`order.service.ts`, `deductIngredientsForOrder`), ratios analítica a 1 dec, Zod de `/recipes` (la normalización vive solo en el service), seed, mapeadores.
- **Verificación (todo ✔)**:
  - `npx tsc --noEmit` raíz + server = 0 · `npm run build` raíz + server OK.
  - Smoke API: `POST /recipes` con `qty 0.12501 / cost 8.33333 / sale 35.555` → BD (`ingredientes_receta`/`recetas`): `0.38 / 18.12 / 6.80`, `43.00 / 3.46 / 0.13`; producto auto-creado con `precio_venta 35.56`. `PATCH` (`42.995 / 3.45678 / 0.3755 / 18.1234`) → `43.00 / 3.46 / 0.38 / 18.12`. `GET /recipes` refleja 2 dec; luego DELETE de la ficha y el producto de prueba restantes → 200.

### Sesión 2026-10-18 — resumen consolidado (ver entradas detalladas abajo)

> Cinco mejoras entregadas en una sola sesión, todas sin migración de BD y con la base demo
> restaurada a vacío al final. Detalle completo en las subsecciones siguientes.

1. **Regla "no cobrar sin despacho de cocina"** — guard server `assertKitchenDispatched`
   (409 `PENDING_KITCHEN`) en `payTable` + `markTableForBilling`; modal híbrido de confirmación
   en `OrderTakingScreen`; la cola offline FIFO nunca dispara el guard por accidente.
2. **Caja (gaveta) vs Bancos sin doble imputación** — regla única `un movimiento toca la
   gaveta ⇔ bankAccountId == null` (`src/lib/finance.ts`); `saldoActual` cash-only + caja
   inicial vigente por empresa (`companyShiftCash`); arqueo (`shift.service`) y ReportsScreen
   alineados. La venta con banco ya no infla la gaveta.
3. **Ledger `operaciones_cliente` (Opción A, pasivo)** — `recordClientOp` upsert idempotente
   por `clientOpId` instrumenta las 35 mutaciones (14 `/operations` + 21 catálogos); los fallos
   también quedan escritos (`FALLO_*` + `ultimo_error`); lectura `GET /api/sync/client-ops`.
4. **Españolización del ledger + `resolveCompanyId`** — entidad/operacion/estado y las llaves
   del wrapper de `carga` 100% en español snake_case (`pedido/linea_pedido/...`,
   `APLICADO/FALLO_*`, `parametros/consulta/cuerpo`); lookup perezoso de `empresa_id`
   (orderId→`pedidos`, mesaId→`mesas`, catálogo concreto→su tabla) → 0 filas con empresa NULL
   incluso en fallos y líneas de item; UPDATE one-off tradujo las 8 filas históricas del
   usuario.
5. **Realtime Libro de Caja** — eventos `transaction:changed` + `shift:changed` emitidos desde
   `payTable`, transacción manual, compra (pago/regularización) y cambio de turno; la OTRA
   terminal refresca `transacciones/bancos/turnos` y alinea `companyShiftCash` SIN refrescar
   la página (smoke con 2 sockets: 12/12 PASS).

- **Estado de verificación al cierre**: `tsc --noEmit` + `npm run build` = 0/OK (raíz + server);
  smokes API 13/13 y 20/20 previos + realtime 12/12 · log del server sin advertencias
  `[oplog]` · `operaciones_cliente` activo, en español y con `empresa_id` completo · base demo
  restaurada a vacío (`seed.ts + seed-empty.ts`).

### Regla "no cobrar sin despacho de cocina" (✔ realizado 2026-10-18)

> Reportado por el usuario: pedido desde mesa → elegir producto → "Cobrar Mesa" directo (sin
> "Enviar a Cocina") → la venta se cobró y el Kardex NUNCA se descontó. Decisión del usuario:
> **híbrido con confirmación** (modal) + guard del server en **cobro y paso a por_cobrar**.

- **Server** (`order.service.ts`): helper `assertKitchenDispatched` — lanza `409 PENDING_KITCHEN`
  si hay ítems activos en `agregado` (nunca despachados = Kardex sin descontar). Aplicado en
  `payTable` (antes de calcular vuelto/abonar) y en `markTableForBilling` (a quien se le añadió
  `include: { items }` que no traía). `sendToKitchen` marca TODOS los ítems `en_cocina`
  (incl. productos sin receta), así que el criterio `agregado` nunca bloquea un flujo legítimo.
- **Front** (`POSContext.tsx`): `attemptMutation` ahora retorna `'ok' | 'queued' | 'rejected'`
  (retrocompatible); `sendToKitchen` → `Promise<boolean>` (true si ok/queued; false si 4xx/rollback;
  notificación de éxito solo si no fue rechazado); `proceedToPayment` detecta ítems `agregado`
  (lee por `ordersRef`/`tablesRef` + updater para evitar stale) → en vez de navegar, abre el
  estado `pendingKitchenConfirm {tableId, itemCount}`; nuevo `finishProceedToPayment` (navegación
  real al cobro sin pisar ítems despachados) + `confirmDispatchAndProceed` (despacha y, si
  `ok/queued`, continúa; si `rejected` se queda en comanda) + `dismissKitchenConfirm`.
- **UI** (`OrderTakingScreen.tsx`): modal "Ítems sin enviar a cocina — si cobras sin despachar los
  insumos NO se descontarán del Kardex. ¿Enviar a Cocina ahora y continuar al cobro?" con botones
  *"Enviar a Cocina y Cobrar"* / *"Cancelar"* (feedback `Enviando...` mientras espera el despacho).
- **Offline coherente**: la cola es FIFO (`sendToKitchen` encolado antes que `markForBilling`/
  `payOrder`) → el replay FIFO nunca dispara el guard; un `PENDING_KITCHEN` en replay caería en
  rama `business` → aviso y omisión (correcto). `replayQueue.ts` SIN cambios.
- **Verificación**: `tsc --noEmit` 0 (raíz+server) · `npm run build` OK (ambos) · smoke API 13/13
  PASS: open+item sin despacho → `pay` 409 PENDING_KITCHEN · `por-cobrar` 409 PENDING_KITCHEN ·
  `send-to-kitchen` 200 (6 movimientos) · `por-cobrar` 200 · `pay` 200 cobrado con ítems `servido`.
  BD verificada: 6 movimientos `SALIDA_VENTA_POS` (stock 18.5→18.06 lomo, etc.) + 1 transacción.
  Base restaurada a vacío (`seed.ts + seed-empty.ts`).

### Regla de cuenta: Caja (gaveta) vs Bancos, sin doble imputación (✔ realizado 2026-10-18)

> Reportado por el usuario: pagos con métodos vinculados a banco incrementaban el banco pero
> TAMBIÉN sumaban a "Efectivo en Caja" (tarjeta *Billetes y monedas en gaveta* del Libro de Caja).
> Decisiones del usuario: **(1)** el saldo de gaveta incluye la caja inicial del turno
> (`turnos_empresa.caja_inicial`); **(2)** corregir el arqueo de turnos en la misma pasada;
> **(3)** distribución por método del ReportsScreen alineada por cuenta real.
> **Regla única adoptada: un movimiento toca la gaveta ⇔ `bankAccountId == null`.**

- **Diagnóstico**: el `saldoActual` del front (`POSContext.tsx` memo) sumaba ingresos−egresos de
  TODAS las transacciones sin excluir las de banco → doble conteo. Mismo cálculo en
  `analytics.service.ts` (`reportsSummary.saldoActual`). El arqueo (`shift.service.ts:62`) restaba
  `totalExpenses` GLOBAL del efectivo esperado (compras pagadas desde banco "salían" de la gaveta).
  Detalle: `ShiftModal` restaba egresos `type==='Caja Chica'` AUNQUE tuvieran banco, y el
  ReportsScreen clasificaba "efectivo" por nombre (todo lo que no es 'Tarjeta'/'Yape / Plin').
- **Front**: nuevo `src/lib/finance.ts` con `isCashMovement`/`isBankMovement` (gaveta ⇔ sin
  `bankAccountId`); estado `companyShiftCash` (caja inicial vigente por empresa, cargado de los
  `companyShifts` del login/`/me` vía `mapCompanyShiftCash`, actualizado con `initialCashForNext`
  al cerrar turno) y expuesto en el contexto; **`saldoActual` = caja inicial + ingresos caja −
  egresos caja** (×2 si `todas`); `totalIngresos`/`totalEgresos` quedan como facturación general
  (subtítulos de tarjetas claros en `CashLedgerScreen`). Arqueo local (`switchCompanyShift`) y
  `ShiftModal`: `systemCashExpected = initialCash + cashSales − cashExpenses` (egresos cash-only);
  `ShiftModal` pre-llena el efectivo esperado al abrir (estados no muertos por montado permanente)
  y `bankTransferSales` = ingreso con banco que no es tarjeta/billetera/efectivo.
  `ReportsScreen`: distribución Efectivo (sin banco) / Cuentas Bancarias (con banco) / Digital
  (yape/plin sin banco) y usa `filteredTransactions` (respetaba empresa sin filtrar).
- **Server**: `shift.service.ts` — `cashExpenses` (sin banco) para `systemCashExpected`;
  `totalExpenses` del historial sigue siendo el operativo general; `bankTransferSales: 0 →` valor
  real. `analytics.service.ts` — `reportsSummary` ahora返回 `initialCash`, `cashIngresos`,
  `cashEgresos` y `saldoActual` cash-only + caja inicial → cuadra con el front.
- **Verificación**: `tsc --noEmit` 0 (raíz+server) · `npm run build` OK (ambos) · **smoke API
  20/20 PASS** (base vacía): saldo inicial 350 → venta efectivo T1 → gaveta 350+T1, banco intacto →

  venta banco T2 → banco +T2, gaveta intacta (403.10) · compra desde banco → banco −compra,
  gaveta intacta · `totalIngresos` = T1+T2 (facturación) · switch turno con `reportedCash =
  expected` → `systemCashExpected` 403.10, diferencia 0, `bankTransferSales` = T2 · caja nueva
  200 propagada al summary (saldo 200+T1). Libro de Caja verificado: tx de banco
  `bankAccountId+alias`, tx de efectivo sin banco. Base restaurada a vacío.

### Ledger de operaciones: `operaciones_cliente` activo (✔ realizado 2026-10-18)

> La tabla existía desde la Fase B pero NINGÚN runtime la escribía/leía. Decisión del usuario
> (oct-2026): **(1) Ledger pasivo — Opción A** (no el motor completo de sync de Fase C),
> **(2) incluir mutaciones de catálogos (E5)**, **(3) registrar también los fallos** (`FAILED_*`
> con `lastError`). La auditoría JAMÁS rompe la respuesta del API.

- **`server/src/lib/oplog.ts`** (nuevo): `recordClientOp(req, {entity, operation}, {status, result?, error?})` —
  upsert idempotente por `clientOpId` (UNIQUE): create con `APPLIED`/`FAILED_*`, `processedAt`
  y `attemptCount=1`; reenvío del MISMO id → `attemptCount++` + re-fija `processedAt` (sin
  duplicar fila). `deviceId` de `req.auth.deviceId`; `companyId` del body o del resultado
  (nullable si no está, p.ej. fallo en `/tables/:id/pay` que no lleva companyId); `payload` =
  JSON `{params, query, body}` truncado a 20k. `statusForError`: `FAILED_TERMINAL` (AppError
  4xx) / `FAILED_RETRYABLE` (resto). Todo en `try/catch` silencioso con `console.warn('[oplog]')`
  — la auditoría nunca tumba el flujo. `clientOpId` ausente (ítems, por-cobrar, catálogos
  PATCH/DELETE) → UUID one-off por request (queda firmado en la fila; SIN deduplicación de
  negocio — eso es Fase C). Zod NO-strict: acepta `clientOpId` de más sin cambios extra.
- **Instrumentación mecánica**: helper `oplog(req, entity, operation)` (2 líneas por handler:
  `const op = ...` FUERA del try (scope) + `op.ok(x)` tras el servicio y `op.fail(err)` en el
  catch). `operations.routes.ts`: las 14 mutaciones (open/quickBar/addItem/updateQuantity/
  updateNotes/removeItem/sendToKitchen/markForBilling/payTable/purchases/regularize/adjustments/
  shifts switch/transactions). `catalogs.routes.ts`: las 21 mutaciones POST/PATCH/DELETE
  (tables, products, insumos, recipes, bank-accounts, payment-methods, printers) con operation
  = nombre del servicio (createTable, updateRecipe, …). GETs sin ledger.
- **Lectura**: `server/src/routes/sync.routes.ts` (nuevo) montado en `/api/sync`:
  `GET /api/sync/client-ops?companyId&deviceId&entity&operation&status&since&limit&offset`
  (Bearer, zod, orderBy `creado_en desc`, `{items, total}` via cliente Prisma).
- **Verificación (todo ✔)**: `tsc --noEmit` 0 + `npm run build` OK (raíz+server) · smoke API
  13/13 PASS sobre base vacía (open+item+kitchen+pay dup+409 guard+compra+ajuste kardex+catálogo
  create/delete+transacción) → BD: **12 filas = 12 clientOpIds distintos**, todas `deviceId=dev-01`,
  payload ok · reenvío del pay con el mismo `op-pay-A1`: pay vuelve a 200 idempotente y la fila
  sube a `attemptCount=2` sin duplicar · cobro sin despacho → fila `FAILED_TERMINAL` con
  `lastError="Hay 1 ítem(s) sin enviar a cocina…"` · companyId de fallo en pay nullable
  (por diseño). `GET /api/sync/client-ops` filtros: status FAILED_TERMINAL → 1 (payTable),
  entity=order → 4, deviceId dev-01 → 12, dev-zz → 0, sin token → 401 · `processedAt` lleno
  en toda fila cerrada (bug de create corregido). Server log sin `[oplog]` warnings. Base
  restaurada a vacío (el seed vacío limpia la tabla).

#### Españolización del ledger + resolveCompanyId (✔ realizado 2026-10-18, misma sesión)

> Petición del usuario tras ver sus primeras filas reales en BD: todo el resto del sistema usa
> español → traducir TODO el contenido del ledger; además corregir la fila con `empresa_id = NULL`.
> Decisión de nomenclatura: **snake_case español** (como columnas BD y tipos kardex). Datos
> existentes: **UPDATE one-off** (8 filas de su sesión de prueba, no se perdieron).

- **Contenido 100% español** (`oplog.ts` + 35 declaraciones de rutas):
  - `entidad`: `pedido / linea_pedido / transaccion / compra / movimiento_kardex / turno` +
    catálogos con **entidad concreta** (no genérico): `mesa / producto / insumo / receta /
    cuenta_bancaria / metodo_pago / impresora`.
  - `operacion` (snake_case): `abrir_pedido, abrir_barra_rapida, agregar_item, actualizar_cantidad,
    actualizar_notas, quitar_item, enviar_cocina, marcar_por_cobrar, cobrar_mesa, crear_compra,
    regularizar_compra, ajustar_kardex, cambiar_turno, crear_transaccion` + crear_/actualizar_/
    eliminar_ × sujeto por catálogo (ejemplo `crear_mesa`, `actualizar_cuenta_bancaria`,
    `eliminar_impresora`).
  - `estado`: `PENDIENTE / EN_VUELO / APLICADO / FALLO_REINTENTABLE / FALLO_TERMINAL` — es
    `NVarChar(30)` String sin constraint → **sin migración de BD**. Comentario del schema.prisma
    actualizado al nuevo default ("PENDIENTE") para evitar drift futuro.
  - `carga`: wrapper re-key `{"parametros": …, "consulta": …, "cuerpo": …}` (el cuerpo del front
    queda intocado — contrato API intacto).
- **`resolveCompanyId` (enriquecimiento) — fin de los `empresa_id NULL`**: si ni body ni resultado
  traen empresa, lookup perezoso por parámetros de ruta: `linea_pedido` (y `enviar_cocina`) →
  orderId → `pedidos`; `cobrar_mesa/marcar_por_cobrar` → mesaId → `mesas`; catálogos concretos →
  tabla según entidad (map `CATALOGO_MODELO`). Solo consulta la BD cuando falta (happy path sin
  costo extra); fallo del lookup → warn + `NULL` explícito. A partir de este cambio ni el 409 de cocina ni
  las líneas de item pierden empresa.
- **Script one-off** (`migrate-oplog-es.ts`, ejecutado y BORRADO): tradujo las 8 filas de la
  sesión del usuario (entidad/operacion/estado + re-key de carga) y rellenó `empresa_id` por
  lookup. Lección: parsear `.parametros ?? .params` (idempotente) porque el lookup original usaba
  la key inglesa sobre el payload YA re-keyed → seguía NULL en `actualizar_notas` hasta re-run.
- **`sync.routes.ts`**: zod del filtro `status` con los 5 valores en español (value en inglés → 400).
- **Verificación (todo ✔)**: `tsc --noEmit` + `npm run build` OK (raíz+server) · smoke 13/13
  PASS en base vacía → **12 filas: entidad/operacion/estado/carga-keys en español, `empresa_id`
  lleno en 12/12** (incl. `FALLO_TERMINAL` de `cobrar_mesa` → el-sabroso y todas las
  `linea_pedido`), reenvío `numero_intentos=2` · filtros: FALLO_TERMINAL→1 (cobrar_mesa),
  entidad linea_pedido→2, mesa→2 (crear/eliminar), estado en inglés→400 · server log 0
  `[oplog]` warnings · base restaurada a vacío.

#### Boleta ANTES del pago + compartir voucher GRÁFICO por WhatsApp (✔ realizado 2026-10-18)

> Ajuste posterior del voucher: el usuario quiere que la boleta de la cuenta aparezca **ANTES**
> del pago (el cliente la revisa/imprime/comparte) y **luego** continuar a la pantalla de resumen
> de cuenta + método de cobro; además, en vez de enviar el voucher como texto, compartirlo en
> **modo gráfico** (él confirma: en su mac y en el cliente Windows tienen la app de WhatsApp
> Desktop). Decisiones user: (1) Ambas boletas — preview ANTES del pago + voucher "Pago
> Completado" DESPUÉS (con método/vuelto, para compartir); (2) camio por envío de texto: ahora
> SOLO gráfico (el deep-link wa.me solo envía texto; con imagen: PNG → portapapeles/se abre
> WhatsApp Desktop → pegar Cmd+V/Ctrl+V; en móvil usa la ventana nativa Compartir del SO con la
> imagen). Eliminado el campo de celular del cliente. Backend INTOCADO — frontend only.

- **Nuevo orden del flujo**: Cobrar Mesa (guad cocina intacto) → BOLETA preview
  (`PENDIENTE DE PAGO`) → botón "Continuar al pago" (cierra modal, queda en cobro) → Resumen
  + Métodos → cobrar → voucher "Pago Completado" → Volver a Mesas.
- **`src/lib/voucherImage.ts` (nuevo)**: render del voucher como PNG estilo rollo de 80mm
  (`TICKET_WIDTH=320`, fuente Courier, sin librerías nuevas — package igual):
  - `buildVoucherCanvas(order, header, isPaid)`: canvas dinamico con header empresa/RUC/slogan,
    "BOLETA ELECTRÓNICA #" (pagado) o "COMANDA / CUENTA PRE-VENTA" (preview), mesa/hora/atendido,
    ítems con cantidades/notas (wrap manual), Subtotal/IGV/TOTAL; si pagado + recibido/vuelto;
    si preview + "*** PENDIENTE DE PAGO ***"; caption final según modo.
  - `shareVoucherImage(...)` escalonado: (1) `navigator.share` con File (móvil: ventana
    nativa); (2) desktop: `clipboard.write(ClipboardItem image/png)` + abre `https://wa.me/?text=`
    con caption corta (limitación WhatsApp: el deep-link solo texto) — notificación "Imagen
    copiada: pégala en WhatsApp (Cmd+V / Ctrl+V)"; (3) fallback: descarga `boleta-<ticket>.png` +
    abre wa.me (adjuntar manual). "AbortError" en share = no notifica.
- **`POSContext.tsx`**: nuevo `receiptMode: 'preview' | 'paid'` (+ setter en interfaz y value);
  `finishProceedToPayment`: después de `setCurrentScreen('cobro')` → `setReceiptMode('preview')`
  + `setLastCompletedOrder({...currentOrder})` + abre modal (el write-through `markForBilling`
  sigue igual, offline incluido); `completePayment`: optimista y endpointOp éxito ambos
  `setReceiptMode('paid')` (el voucher post-pago sobrevive igual con re-apertura).
- **`ReceiptModal.tsx`**: un modal en dos modos: preview = título "Boleta de la Cuenta" + badge
  ámbar "Pendiente de pago", footer "Documento no válido como comprobante de pago", botones
  [Compartir WhatsApp]/[Imprimir]/[Continuar al pago →] (cerrar con X o continuar NO navega —
  el usuario ya está en cobro); paid = título "Pago Completado con Éxito", footer PAGO
  REGISTRADO, [Compartir]/[Imprimir]/[Volver a Mesas] (cerrar → mesas). Se elimina el botón
  de texto + campo de celular (reemplazados por el gráfico).
- **Verificación (✔)**: `tsc --noEmit` + `npm run build` = 0/OK (raíz; server sin cambios);
  smoke API 13/13 PASS (regresión backend); base restaurada a vacío.
- **QA manual pendiente del usuario** (checklist): Cobrar Mesa desde comanda → boleta preview
  "PENDIENTE DE PAGO" → Continuar al pago cae en cobro → voucher pagado con vuelto → Compartir
  → imagen copiada + WhatsApp Desktop abre → pegar Cmd+V · Imprimir en ambos modos muestra solo
  el voucher a 80mm · cobro sin despachar desde comanda → guard y rollback sin voucher ·
  offline: preview ok + voucher pagado local · El Sabroso con su marca/RUC.

---

#### Voucher siempre visible + compartir por WhatsApp + impresión de solo voucher (✔ realizado 2026-10-18)

> Pedido: al cobrar mesa se pasaba directo a la pantalla del voucher "método de pago" y el
> voucher (venta del ticket) ya no siempre aparecía; además quería el botón de compartir por
> WhatsApp en la pantalla del voucher. Decisiones del usuario: (1) el texto de WhatsApp lleva el
> **voucher completo** (ítems con notas, subtotal/IGV/total, vuelto); (2) el celular del cliente
> es un **campo opcional** (con número abre el chat directo, sin número abre selector de
> contacto). Backend INTOCADO — frontend only.

- **Diagnóstico del voucher** (`ReceiptModal.tsx` + POSContext):
  - El modal SÍ se abría optimistamente (`completePayment` 2661-2662) pero estaba montado
    DENTRO de `PaymentScreen` → si la pantalla cambiaba, el voucher moría con ella; y nada
    re-abría si algo lo cerraba antes de la confirmación del server.
  - Encabezado HARCODEADO "El Tayta POS / RUC 20601234567" → una venta de *El Sabroso* imprimía
    marca errada.
  - `window.print()` imprimía TODO el app: no existía `@media print` en ningún CSS.
  - Consolidado el "¿está todo bien con el proceso?": guard de cocina, idempotencia `clientOpId`, cola
    offline, realtime caja/bancos y rollback del 409 — SANOS; sin toques de negocio.
- **Voucher SIEMPRE**:
  - `ReceiptModal` montado a nivel raíz en `App.tsx` (junto a ShiftModal/PrinterTest/Offline) y
    quitado de `PaymentScreen` → sobrevive a cambios de pantalla.
  - `completePayment.endpointOp` (éxito server): re-afirma `setIsReceiptModalOpen(true)` tras
    `setLastCompletedOrder(serverOrder)` (belt & suspenders; el server reemplaza los datos
    locales con los reales: ticket/cerrado/servido).
  - Offline/encolado mantiene el voucher con datos locales; el replay al reconectar no lo
    interrumpe (path probado en E4: no toca `lastCompletedOrder`).
- **Encabezado por empresa**: `companyHeader` memo desde `companies` del contexto (tradeName +
  RUC del seed: el-tayta 20601234567 / el-sabroso 20609876543) con fallback por companyId —
  eslogan conservado vía mapa estático.
- **Compartir por WhatsApp** (`ReceiptModal.tsx`):
  - `WhatsAppIcon` SVG inline (Material Symbols no trae el ícono).
  - Campo opcional de celular (`type="tel"`, se normalizan solo dígitos) + botón verde
    **Compartir por WhatsApp** full-width sobre Imprimir/Volver.
  - `whatsappMessage` memo: mensaje completo = empresa, boleta #, mesa (zona), hora, atendido,
    ítems con cantidades/notas, subtotal/IGV/**TOTAL**, método de pago, recibido/vuelto,
    gracias. Abre `https://wa.me/{num}?text=` (o `https://wa.me/?text=`) en `_blank`
    noopener — PC (WhatsApp Web/Desktop) y móvil.
  - Al cerrar el modal se limpia el celular.
- **Impresión solo del voucher** (`src/index.css` `@media print`):
  - `@page size: 80mm auto` (rollo térmico) + `body * visibility:hidden` =
    `.receipt-print-target*` visible (clase añadida al papel junto al id `receipt-paper`),
    papel anclado top-left sin sombras/bordes, fondo blanco.
- **Verificación (todo ✔)**: `tsc --noEmit` + `npm run build` = 0/OK (raíz + server); smoke API
  oplog 13/13 PASS (regresión backend intacto); base restaurada a vacío.
- **QA manual pendiente del usuario** (checklist): cobro efectivo → voucher SIEMPRE visible
  aunque navegue entre pantallas · Imprimir → preview muestra solo el voucher a 80mm ·
  Compartir → wa.me con voucher completo (con y sin celular) · cobro sin despachar desde el
  mapa → rollback y ningún voucher falso · cobro offline → voucher queda y revive el replay ·
  venta de El Sabroso → su marca/RUC en la boleta.

---

#### Realtime Libro de Caja: `transaction:changed` + `shift:changed` (✔ realizado 2026-10-18)

> Reportado por el usuario: cobró una mesa con EFECTIVO en una computadora y el Libro de Caja de
> la otra PC no se reflejó hasta refrescar manualmente. Diagnóstico: la Fase D nunca emitió
> eventos para transacciones de caja, turnos ni saldos bancarios (solo mesas/órdenes/kardex/
> compras/catálogos) → el estado `transactions` del otro terminal solo se hidrataba en
> login/loadOperations. La pista "¿no estaba realizado?" era correcta: ESE bloque faltaba.

- **Server** (`realtime.ts`): nuevos `emitTransactionChanged` y `emitShiftChanged` (rooms por
  empresa, best-effort, "evento = aviso; la verdad en REST"). `TransactionChangedPayload` con
  `transactionId?` (opcional en regularización — varias filas re-etiquetadas), `amount`,
  `isIncome`, método, `bankAccountId/Alias`, `shift`, `tableNumber`. `ShiftChangedPayload` lleva
  `closedShift/newShift/initialCash/reportedCash/systemCashExpected/difference`.
- **Emisiones** (en los servicios, junto a los `emit*` ya existentes, DENTRO del callback de la
  `$transaction` — mismo patrón que `emitPurchaseChanged`):
  - `order.service.ts` `payTable`: venta de mesa/barra (caja O banco, una sola fuente).
  - `shift.service.ts` `createManualTransaction` (Caja Chica/Retiro/Ingreso/Ajuste manual) y
    `switchCompanyShift` (arqueo + nueva caja inicial del turno).
  - `purchase.service.ts` `createPurchase` (pago proveedor: gaveta O banco) y
    `regularizePurchase` (re-etiqueta las transacciones con la factura formal — aviso liviano).
  - Bandas viejas de saldo bancario SIN transacción no existen en el negocio (todo cambia banco
    a través de una fila); catálogos de banco no emiten (fuera de alcance).
- **Front** (`src/lib/realtime.ts`): tipos `TransactionChangedEvent`/`ShiftChangedEvent` +
  `socket.on(...)` + callbacks `onTransactionChanged/onShiftChanged` en `connectRealtime`.
- **Front** (`POSContext.tsx`): `transactionHandlerRef` → `Promise.all([refreshTransactions(),
  refreshBankAccounts()])`; `shiftRealtimeHandlerRef` → `refreshShiftRecords` +
  `refreshTransactions` + **`setCompanyShiftCash` con la nueva `initialCash`** (clave para que el
  arqueo hecho en OTRA PC no deje desfasada la gaveta local — `CashLedgerScreen` y el arqueo core
  de esa cifra). Ambos con el guard `isSimulatedOffline` estándar.
- **Smoke realtime automatizado (12/12 PASS)**: 2 sockets (terminal A y B, mismo PIN/room
  el-tayta) + REST desde "A": cobro mesa en Efectivo → A y B reciben `transaction:changed` con
  `paymentMethod='Efectivo'`, `bankAccountId=null`, `tableNumber` correcta; transacción manual →
  2º aviso en B; switch turno (reported 0, caja nueva 120) → `shift:changed` con
  `initialCash=120, closedShift='Día', newShift='Noche'`. El terminal B NUNCA refrescó manualmente
  y quedó sincronizada (todo fluyó por el evento, sin acciones del usuario).
- **Verificación**: `tsc --noEmit` + `npm run build` = 0/OK (raíz+server); 0 advertencias de
  ni `[oplog]` en server log · base restaurada a vacío.
- **Fuera de alcance**: mutaciones del catálogo de cuentas bancarias (el saldo vivo ya fluye por
  cada transacción que toca banco) y reportes históricos (solo lectura).

---

#### Fix duplicación de voucher al compartir por WhatsApp (✔ realizado 2026-10-19)

> Reporte: "al pegar en WhatsApp el voucher se copia dos veces". Diagnóstico con el usuario
> (Mac + WhatsApp Desktop, Chrome): (1) el portapapeles copiaba BIEN la imagen (Notes/TextEdit
> muestran 1 voucher — la escritura `clipboard.write` es única y correcta); (2) la duplicación
> era por **doble handoff**: en Chrome desktop `navigator.canShare({files})` es true →
> `navigator.share` entregaba el archivo a WhatsApp vía la hoja nativa y, si el share
> rechazaba (error ≠ `AbortError` tras abrir la hoja), el código caía al portapapeles + wa.me
> → voucher de la hoja + voucher pegado = 2 en el mismo chat; (3) además el caption de texto
> precargado en wa.me daba la impresión de "solo envía un mensaje" (o 2 burbujas al enviar
> imagen + caption). Backend INTOCADO — frontend only.

- **`src/lib/voucherImage.ts` — reestructurado con UN solo mecanismo por entorno**:
  - **Lock de reentrancia** (`shareInProgress`, module-level con `try/finally`): un solo
    share a la vez; descarta doble invocación del botón.
  - **`navigator.share` con archivo: SOLO táctil** (`window.matchMedia('(pointer: coarse)')`).
    En desktop ya NO se usa la hoja nativa (era la fuente del doble handoff).
  - **Fall-through controlado en táctil**: `AbortError` (usuario canceló) → return silencioso;
    cualquier otro error tras abrir la hoja → NO cae al portapapeles (pegaría un 2° voucher)
    → solo avisa "Revisa WhatsApp: el voucher pudo haberse adjuntado".
  - **Desktop**: `clipboard.write([ClipboardItem image/png])` 1 sola vez → avisa
    "Voucher copiado al portapapeles (1 vez). Pégalo en WhatsApp" → abre `https://wa.me/`
    **sin texto precargado** (`openWhatsAppApp()` sin caption; el boleta #/mesa/total ya viajan
    DENTRO del PNG) → 1 Cmd+V = 1 único contenido en el borrador.
  - **Notificaciones diferenciadas**: éxito de portapapeles vs "No se pudo copiar. Se descargó
    el voucher: adjúntalo manualmente" (fallback descarga `boleta-<ticket>.png` + wa.me vacío,
    solo si `clipboard.write`/ClipboardItem fallan de verdad).
- **`src/components/ReceiptModal.tsx`**: `handleShareWhatsApp` async con guard `isSharing`
  (deshabilita el botón mientras corre, opacity + cursor-wait) — segunda barrera anti doble click.
- **Sin cambios en**: `buildVoucherCanvas`/`buildLines` (render del PNG 80mm), los dos modos
  del modal (preview/paid), impresión `@media print`, POSContext, backend.
- **Verificación (✔)**: `npm run lint` (`tsc --noEmit`) = 0 errores · `npm run build` = OK
  (90 módulos).
- **QA pendiente del usuario** (checklist): Mac + WhatsApp Desktop → Compartir → abre
  borrador vacío → Cmd+V UNA vez → **1 solo voucher** (si aún se pegan 2 con un solo Cmd+V
  persiste el multi-sabor del portapapeles de Chromium → aplicar Plan B:
  `document.execCommand('copy')` sobre `<img>` oculto con data-URL); móvil → ventana nativa
  Compartir con la imagen; cancelar la ventana nativa → modal sigue usable; navegador sin
  ClipboardItem → descarga + wa.me.

---

### Consolidación P0 — commit + push + base vacía (✔ realizado 2026-10-20)

> Hallazgo al retomar: **todo el trabajo del 15–19 oct estaba SIN commitear** (~2.600 líneas
> en 30 archivos modificados + 7 archivos nuevos) y **8 commits sin pushear**. Riesgo real de
> perder el trabajo completo. Además `progreso/planactual.md` estaba borrado (migrado a
> `planpendiente.md`) y la BD tenía datos de prueba (4 pedidos / 4 tx / 10 kardex / 28 oplog).

- **Backup previo**: `BACKUP DATABASE [TaytaSabroso] TO DISK=... WITH INIT, COMPRESSION` →
  `tayta_sabroso_20261020.bak` (1.6 MB) copiado a `~/tayta_sabroso_backups/` (fuera del repo)
  y verificado con `RESTORE VERIFYONLY` → *"The backup set on file 1 is valid."*
  ⚠️ En Docker **no hay volumen montado**: hay que `mkdir -p /var/opt/mssql/backup` dentro
  del contenedor y luego `docker cp` al host. La ruta `/var/opt/mssql/backup` de la bitácora
  anterior era de la máquina Windows.
- **3 commits** (reparto por capa, sin staging parcial — `POSContext.tsx` mezclaba realtime +
  finance + cola + guard de cocina y `git add -p` sobre ese archivo es propenso a errores):
  | # | Hash | Alcance |
  |---|------|---------|
  | 1 | `2051a0c` | backend: `server/**` (socket.io, oplog, sync.routes, regla caja/bancos, guard cocina, round2) |
  | 2 | `5212c38` | frontend: `src/**` + `vite.config.ts` + `package.json` raíz (socket.io-client, proxy `/socket.io`) |
  | 3 | `5c45953` | docs: bitácora + `planactual.md` → `planpendiente.md` + `.gitignore` (`.claude/`) |
- **Push**: `4e5468e..5c45953` → `origin/main` (11 commits subidos, 0 pendientes).
- **`.claude/settings.json` NO se commitea**: tiene `ANTHROPIC_AUTH_TOKEN` local → se añadió
  `.claude/` a `.gitignore`. Recordatorio: los `.env` nunca están trackeados (`.env*` ignorado,
  solo `.env.example`); el password de `sa` no sale del repo.
- **Reset a base vacía**: `npx tsx prisma/seed.ts && npx tsx prisma/seed-empty.ts`.
- **Verificación (todo ✔)**: `tsc --noEmit` 0 (raíz) · `npm run build` OK (raíz y server) ·
  conteos = **0** en pedidos / detalle / transacciones / compras / kardex / turnos /
  `operaciones_cliente` / sesiones; **13/13 mesas libres**; catálogos intactos
  (2 empresas · 16 productos · 13 insumos · 7 recetas · 4 cuentas · 9 métodos · 4 impresoras) ·
  `verify-sync.ts` sin duplicados por `clientOpId` · smoke API: login PIN `1004` → 200,
  los 7 catálogos con los conteos esperados, las 5 operaciones de lectura en 0, oplog en 0.

---

## 10. Gotchas / Convenciones (leer antes de tocar código)

- **`toNum()` para Decimal**: toda aritmética con `currentStock`, `costPerUnit`, `price`,
  `quantity`, `total`, `amount`, etc. debe pasar por `toNum()` (los campos de BD son
  Prisma.Decimal). `plain()` para respuestas JSON.
- **`provider` no tocar**: schema = `sqlserver`; `migration_lock.toml` = `mssql`.
  Es un mismatch INTENCIONAL por versión de Prisma (ver bug #4).
- **Migraciones**: el archivo `migration.sql` debe guardarse SIN BOM UTF-8. Si una nueva
  migración falla con *"Incorrect syntax near '﻿'"*, es eso.
- **Idempotencia**: toda mutación que crea una factura/venta/compra/pago necesita
  identificación del cliente (`clientOpId`) ANTES de integrarse con el front.
- **Autenticación**: todos los endpoints excepto `/health` y `/api/auth/login` pasan por
  `requireAuth`. `req.auth.user` es el usuario DB, `req.auth.deviceId` la terminal.
- **Zod en cada input**: cualquier `req.body`/`query`/`params` se parsea con zod en la ruta;
  no confiar en tipos del front.
- **No romper la demo**: `src/` (raíz) NO se toca hasta la Fase E. El backend compila con
  `tsconfig.json` de `server/`.
- **Errores**: lanzar `AppError(msg, statusCode, code)` en servicios; deja pasar
  Prisma/Zod al `errorHandler` central.
- **Decimal en JSON**: nunca devolver el objeto raw de Prisma; pasar por `plain()`.
- **2 decimales en fichas técnicas**: al crear/editar una receta se redondea ANTES de
  escribir (front: `round2` de `src/lib/format.ts`; servidor: `round2` de `utils.ts` en
  `createRecipe`/`updateRecipe`/`resolveRecipeProduct`). NO requiere migración: la DB
  ya acota los campos monetarios (`Decimal(12,2)`); para `quantity`/`costPerUnit`
  (`Decimal(12,4)`) el redondeo a 2 ocurre en la app. NO tocar `round3` de kardex
  (deducción de despacho) ni los ratios analítica a 1 dec (fuera de alcance).

---

## 11. Estado de archivos clave (índice rápido)

| Archivo | Qué es |
|---------|--------|
| `server/prisma/schema.prisma` | 23 modelos (SQL Server) — con `@@map`/`@map` en español |
| `server/prisma/migrations/0001_init/migration.sql` | Migración inicial (sin BOM) |
| `server/prisma/migrations/0002_rename_spanish/migration.sql` | Españolización física (sp_rename, sin BOM) |
| `server/prisma/seed.ts` | Seed demo canónico |
| `server/prisma/seed-empty.ts` | Seed vacío (tras el canónico: 0 operaciones, 13 mesas libres, secuencias en 0) |
| `db/processes/` + `db/process-map.html` | DBML por proceso (01–09 + _all) y mapa visual de procesos |
| `db/gen-process-dbml.mjs` + `db/gen-process-map.mjs` | Generadores del DBML fragmentado y del mapa HTML |
| `src/lib/format.ts` | `round2()` para el front (estándar 2 decimales en fichas técnicas) |
| `src/lib/replayQueue.ts` | Dispatcher del replay offline (`replayCall`, 14 ops E4 + 19 E5) |
| `src/lib/realtime.ts` | Singleton socket.io-client mesas/órdenes (Fase D acotada) |
| `server/src/lib/realtime.ts` | Socket.io server: auth JWT, rooms por empresa, `notifyOrderState/notifyTableState` |
| `server/src/lib/utils.ts` | AppError, errorHandler (Zod/Prisma), round*, toNum, plain |
| `server/src/lib/auth.ts` | JWT + requireAuth/requireRoles |
| `server/src/lib/prisma.ts` | PrismaClient singleton (plano) |
| `server/src/services/*.service.ts` | Lógica de negocio |
| `server/src/routes/*.routes.ts` | Endpoints (Zod) |
| `server/src/app.ts` | Factory Express |
| `server/src/index.ts` | Bootstrap |
| `server/scripts/verify-sync.ts` | Verificación de sync en BD (ventana 3h; órdenes/tx/compras/kardex/turnos/cuentas/insumos + check duplicados `clientOpId`) — smoke E4 |
| `server/.env` | Conexión local SQL Server |
| `server/.env.example` | Plantillas Azure SQL para producción |
| `src/` (raíz) | Front React conectado a la API (E1–E5); `POSContext.tsx` = estado + write-through + replay |

> Nota: `src/data/initialData.ts` queda como fallback offline/demo cuando la API no responde.

---

## Avance adicional de roles — 2026-10-31

- Paso 2: el filtro local de replay ahora comprueba el permiso del perfil para cada acción y conserva operaciones desconocidas o sin permiso; pasaron 63 pruebas frontend y TypeScript. Es solo una barrera orientativa: las firmas siguen sin conectarse a las escrituras y faltan la asunción administrativa auditada y la reconciliación segura. Paso 2 abierto.

- Paso 2: la suite SQL temporal de usuarios ahora comprueba la verificación contra una clave realmente persistida: relectura del mismo documento, autor ajeno, alteración del destino, cambio de empresa, terminal desactivada y clave revocada. La suite pasó y eliminó la base temporal. Esto **no es una prueba integral del replay**: la asunción administrativa, la ejecución vinculada a la firma y la reconciliación de identificadores temporales continúan sin implementar.

- Paso 2: se añadió `verifyRegisteredOfflineProof` para contrastar la firma con el registro de claves y consultar usuario y terminal vigentes en SQL. Rechaza claves revocadas, sustitución de usuario/terminal y empresas no permitidas. Pasaron cuatro pruebas específicas y la compilación del servidor. **La función todavía no está conectada al ejecutor de la cola ni a las escrituras; las pruebas nuevas usan un repositorio simulado.** La asunción administrativa, la vinculación transaccional, la reconciliación y las pruebas integrales SQL siguen pendientes. Paso 2 abierto.

- Paso 2: se preparó la migración `0012` y rutas autenticadas para registrar claves públicas asociadas al usuario y la terminal de la sesión y revocarlas. La migración se aplicó en una base SQL temporal, no en la base operativa. **La cola todavía no registra claves ni firma o verifica sus envíos; tampoco existe asunción administrativa.** Las rutas nuevas aún necesitan pruebas específicas de autorización y concurrencia antes de utilizarse.

- Paso 2: se añadió un verificador aislado de firmas P-256 que cubren el documento completo y pruebas de alteración e interoperabilidad con WebCrypto. **Aún no está conectado al registro de claves, la cola ni la API y no verifica por sí mismo la identidad:** no cambia la seguridad del replay actual. Faltan registro y revocación de claves autenticadas, firma y conservación de cada operación, verificación y ejecución vinculadas, reconciliación de identificadores temporales, revisión y asunción auditada, migración y pruebas SQL. No se debe considerar terminado el paso 2.

- El diálogo offline permite al administrador ver pendientes del equipo y los identifica como datos locales declarados, no verificados. Se retiraron garantías de sincronización que aún no se pueden acreditar. No se implementó aún verificación de autoría por servidor ni asunción autorizada; paso 2 sigue pendiente.
- Paso 2: el replay conserva para revisión las aperturas y dependencias rechazadas, en vez de descartarlas, y los conflictos de producto/insumo no se resuelven con la sesión de otro usuario. El encolado informa fallos de almacenamiento. 60 pruebas frontend y revisión de tipos aprobadas. **Pendiente:** la identidad en el navegador sigue siendo declarada y manipulable; aún no hay verificación de autoría en servidor ni revisión/asunción explícita por administrador. No considerar finalizado el paso 2.
- **Paso 1 verificado según criterios acordados:** inventario de rutas en `inventario-paso-1.md`; pruebas HTTP+SQL por flujos de pedidos, cobros, caja, compras, inventario y catálogos, incluyendo rechazo de empresa ajena y autor/terminal; pruebas de reintentos, recursos compartidos y rollback de auditoría. Pasaron 53 pruebas servidor, 60 frontend, 29 escenarios de pedidos, 13 de productos, 18 de insumos, usuarios, correcciones, vales, migración de cuentas y mesas en bases temporales. Se actualizó una prueba de mesas que esperaba 400: el permiso rechaza correctamente con 403. Las migraciones 0009–0011 ya están aplicadas en la base local con respaldo restaurado y verificado. **Límites:** las pruebas son por flujo y casos críticos, no exhaustivas de todas las combinaciones; caché, autorización offline y revisión por administrador corresponden a pasos posteriores. No desplegar al cliente hasta completarlos y probar integralmente.
- Pruebas HTTP con SQL real en base temporal: nueve accesos a recursos de otra empresa devuelven 403 y no modifican productos ni pedidos; una apertura válida ignora el nombre de mozo enviado por el cliente y registra usuario/terminal/empresa de la sesión, sin duplicar la auditoría al reintentar. Pasaron 29 escenarios SQL/API/realtime; la base temporal se eliminó. No equivalen todavía a una prueba individual para cada ruta y cada fallo.
- Se inventariaron las rutas de escritura y se añadió una prueba de que cada una pasa usuario y terminal de la sesión al servicio. Se corrigió la idempotencia del cierre de turno: guarda constancia bajo bloqueo, rechaza otro contexto y emite realtime tras el commit. SQL temporal comprobó dos solicitudes simultáneas, rechazo de otra empresa y rollback al fallar auditoría. La revisión estática de rutas no sustituye pruebas SQL/HTTP de cada combinación; la cobertura integral todavía no está demostrada.
- Se añadieron pruebas SQL de un insumo y un medio de efectivo compartidos entre ambas empresas, con verificación de autor, terminal, empresa y reintentos; un fallo de auditoría revierte el ajuste y conserva el stock. También se probó rollback de abono y corrección de pago, incluidos saldos bancarios y comprobantes. Pasaron 28 escenarios SQL de pedidos/pagos en una base temporal eliminada al terminar. El error de longitud de actor que aparece en el log se provoca deliberadamente para comprobar la reversión.
- Nuevas pruebas SQL entre empresas: reintentos de Kardex y edición de comanda rechazan identificadores de otro recurso; compras y caja rechazan identificadores de otra empresa sin duplicar movimientos. Se probaron también reversiones ante fallo de auditoría para mesas, productos, insumos y bancos. Pasaron 26 escenarios SQL de pedidos y la suite temporal de auditoría de catálogos. La base local ya tiene 0009–0011; respaldo verificado en el contenedor SQL. La cobertura aún no prueba exhaustivamente cada combinación de relación, reintento y fallo de auditoría.
- **Actualización local:** se realizó BACKUP COPY_ONLY de `TaytaSabroso` en `/var/opt/mssql/data/tayta_backup_e42332be19254ac4bcb0de75ee4d0b37.bak`, se verificó y restauró en una base temporal (eliminada después). Se aplicaron las migraciones 0009, 0010 y 0011 a la base local; `prisma migrate status` confirma que está al día. El respaldo permanece dentro del almacenamiento de SQL Server. Pruebas SQL temporales añadidas para auditoría de catálogos, turnos y ciclo de pedidos. La revisión de seguridad todavía requiere cubrir sistemáticamente todos los cruces y el aislamiento de caché/replay; no se considera el proyecto listo para el cliente.
- Auditoría transaccional ampliada a pedidos (apertura, cambios de ítems, despacho y cobro), turnos, productos, insumos, recetas, mesas, bancos, medios de pago e impresoras. Se rechazan referencias de medios a cuentas de otra empresa y reintentos de apertura/pago con identificadores de otro contexto; se resolvieron alias de apertura compartida. Pasaron 23 escenarios SQL de pedidos, 13 de productos, 18 de insumos y 52 pruebas del servidor. **Aún requiere revisión integral de todas las relaciones y pruebas específicas de auditoría para todos los recorridos**; no se debe dar por cerrado el paso 1 ni aplicar al cliente. Migraciones 0009–0011 no aplicadas en base operativa.
- Auditoría transaccional ampliada a cobro directo, reparto, abonos, corrección de medio de pago, compras, regularización y ajuste Kardex; se usa la identidad de la sesión en las rutas. SQL temporal comprobó idempotencia de auditoría y 22 escenarios. **Paso 1 no concluido:** todavía faltan auditoría transaccional en apertura/edición/despacho de pedidos, cambios de turno y catálogos, y completar la revisión de todas las referencias entre empresas. Las migraciones siguen sin aplicarse a la base operativa.
- Paso 1, avance: validación transaccional de empresa/estado de cuentas bancarias en pago directo, compra y movimiento manual. Nuevo modelo de auditoría transaccional `auditoria_operaciones` y migración 0011; la ruta de movimientos manuales registra usuario, terminal, empresa y transacción en la misma transacción SQL. Prueba aislada comprobó rechazo de cuenta ajena, idempotencia y rollback cuando falla la auditoría; 21 escenarios SQL de pedidos/pagos y migraciones 0001–0011 pasaron. **Falta extender auditoría transaccional y validación de relaciones a las demás operaciones**; el paso 1 aún no está terminado. Las migraciones 0009–0011 no están aplicadas a la base operativa.
- Registro operativo: migración 0010 agrega el usuario autenticado a las nuevas entradas del registro de operaciones; las entradas antiguas permanecen sin atribuir. Se ocultan PIN, contraseñas y tokens del payload y se comprobaron escritura y migraciones 0001–0010 en SQL temporal. El registro sigue siendo posterior a la operación y best-effort; **no es una auditoría transaccional completa** ni acredita autoría offline. Las migraciones 0009 y 0010 no se aplicaron a la base operativa. Se amplió la validación de referencias de operaciones a administradores globales cuando hay recursos relacionados; quedan otras rutas y relaciones por cubrir.
- Cola offline: se registra autor y empresa cuando el navegador puede determinarlos; la reproducción automática se detiene si falta alguno o no corresponde a la sesión/empresa. Se protege la sustitución de varios pendientes y se conserva la cola anterior sin atribuirla automáticamente. **Aún no es auditoría verificable:** los metadatos locales no son confiables, falta respaldo de autoría y aprobación de administrador en el servidor, revisión de todos los caminos, permisos vigentes y pruebas completas de replay. La caché sigue compartida. No desplegar ni considerar finalizado el control offline.
- Gestión de usuarios: API montada y formulario inicial en Configuración para el administrador global. Se protege al último administrador global, se reutiliza el cambio de PIN serializado con auditoría y cierre de sesiones, y se aplicó la matriz a la navegación. La migración 0009 solo se probó en base temporal, **no está aplicada en la base local operativa**; hasta aplicarla con respaldo, los cambios de usuarios/PIN fallarán. Se añadieron validaciones parciales de referencias entre empresas para operaciones de usuarios asignados. Persisten pendientes importantes: referencias para todas las rutas y usuarios globales, controles de acciones en pantallas, aislamiento de caché, auditoría operacional y autoría/revisión de la cola offline. Compilación y 51 pruebas del servidor, 59 del frontend y prueba SQL temporal correctas; no desplegar.
- Las políticas de acción están activadas en las rutas de catálogos, operaciones y sincronización; los roles desconocidos se rechazan. Se restringieron consultas por empresa, algunos recursos por identificador y eventos sensibles por permiso; el nombre del mozo al abrir pedidos se obtiene de la sesión. La sesión del mozo no devuelve turnos. Pasaron 50 pruebas del servidor y 58 de frontend. **Implementación aún incompleta:** faltan validaciones de referencias cruzadas de empresa, auditoría operacional, gestión de usuarios conectada, interfaz/caché por rol y autoría de la cola offline; no usar esto como control de acceso completo ni desplegar al cliente.
- La API de cuentas bancarias exige `banks.manage` y limita por empresa las lecturas, creación y cambios; los medios de pago ocultan datos bancarios y comisiones a perfiles sin acceso global a bancos, y sus modificaciones se limitan por ahora a administradores globales. Aún falta proteger otras respuestas, eventos y caché que podrían contener datos financieros. Las 44 pruebas del servidor y la compilación pasaron.
- La API de informes financieros ya exige el permiso de administrador. Una sesión de administrador limitada a una empresa no puede consultar otra, y el agregado se restringe a su empresa; además, se excluyen los movimientos sin empresa y las recetas de otras empresas. Verificado con pruebas HTTP y de política; 42 pruebas del servidor y compilación correctas. Los demás módulos aún no tienen esta protección completa.
- El servicio preparado de gestión de usuarios exige ahora un administrador activo con acceso global para listar o gestionar usuarios; un administrador asignado a una empresa no puede conceder acceso global. La ruta de gestión sigue sin montarse y los permisos todavía no se aplican al POS completo.
- La migración y las pruebas SQL de gestión de usuarios se ejecutaron en una base temporal, eliminada al finalizar. Se verificaron el límite de empresa, la unicidad de PIN, el último administrador, la revocación de sesiones y la auditoría. Se añadieron comandos del servidor para repetir la prueba y revisar roles.
- La compilación del servidor y las pruebas existentes pasaron (58 de interfaz y 39 del servidor). Esto no acredita todavía la seguridad integral de roles: quedan por integrar las rutas, filtros por empresa, interfaz, eventos, auditoría operacional y cola offline con identidad.
- **Paso 2 cerrado: autoría offline verificada de extremo a extremo.** La cola firma cada operación al encolarla, en el equipo del autor, con una clave ECDSA P-256 no exportable (IndexedDB) ligada a usuario y terminal; la prueba viaja en el cuerpo (`__proof`) y el servidor la verifica antes de ejecutar, ligándola al `clientOpId`, la operación, el autor, la terminal y la empresa. Un replay sin prueba se rechaza (`OFFLINE_PROOF_REQUIRED`) y no escribe; una firma de otro autor o terminal solo la asume un administrador global, y la asunción se registra en `auditoria_asuncion_offline` dentro de la misma transacción que escribe y conserva la prueba original en `auditoria_operaciones`. El cliente registra su clave pública con identificador propuesto por el navegador y la rota si el servidor la rechaza. Verificación: TypeScript y builds de ambos proyectos, 72 pruebas frontend, 64 del servidor, 30 escenarios SQL/API/realtime de pedidos (con registro de clave por HTTP, replay firmado, replay sin prueba, firma ajena rechazada, asunción global auditada y reintento sin duplicar la asunción), 13 de productos, 18 de insumos, suite de usuarios, correcciones de medio de pago y vales; todas las bases temporales se eliminaron. Las migraciones `0012_offline_signing_keys` y `0013_offline_authorship_audit` se aplicaron a la base local `TaytaSabroso` tras `BACKUP COPY_ONLY` verificado con `RESTORE VERIFYONLY` y copia externa `TaytaSabroso_before_offline_authorship_20261031.bak` (SHA-256 `74db4166d5a8dfbc22704879b598c1008e0f99996e1170fb2fc916dedb97dc99`); `prisma migrate status` quedó al día. **Límites:** WebCrypto exige HTTPS o `localhost`, por lo que una terminal LAN por HTTP no puede firmar; la revocación de claves existe por API pero no tiene pantalla; no hay prueba de recorrido visual en terminales reales; no se ha desplegado al Windows del cliente.

## 12. Estado de acceso actual (qué toca SQL y qué no)

> Aclaración registrada `2026-09-05` para no confundir backend con la UI al retomar.

**✅ Sí conectado a SQL Server (backend en `:4000`)**
- La API usa la BD real `tayta_sabroso` (23 tablas + seed).
- El **login tester** de la landing (`http://localhost:4000/` → "Probar login") ya autentica
  contra la BD real: PIN `1004` / `TERM-CENTRAL-01` lee las 2 empresas y los turnos;
  un PIN erróneo devuelve `401`.

**🟢 Todo conectado a la BD desde la UI (frontend en `:3000`, desde E1–E5)**
- ✅ **Login/sesión real**: PIN `1004` autentica contra la API (`POST /api/auth/login` → SQL Server),
  token JWT guardado, sesión validada con `GET /api/auth/me` al recargar, logout revoca sesión.
- ✅ **Catálogos lectura** (desde E2): mesas, productos, insumos, recetas, cuentas bancarias, métodos de
  pago e impresoras se descargan con `GET /api/catalogs/*` (ambas empresas) al iniciar sesión; metadatos
  para delta-sync guardados en `ts_catalog_meta_v2`.
- ✅ **Catálogos escritura** (desde E5): altas/ediciones/bajas → `POST/PATCH/DELETE /catalogs/*`
  con reconcile de id real, rollback y replay offline (`entity:'catalog'`); F5 persiste.
- ✅ **Operaciones reales** (desde E3): con `clientOpId` idempotente — apertura y comanda rápida de órdenes,
  ítems (add/qty/nota/remove), envío a cocina (deducción Kardex), pago de mesa (`POST /tables/:id/pay`),
  transacciones manuales de Caja (`POST /transactions`), compras (`POST /purchases`), ajustes de Kardex
  (`POST /kardex/adjustments`) y arqueo de turnos (`POST /shifts/switch`). Fallos de red → cola local
  `ts_pending_queue_v2` (replay = E4).
- `regularizePurchase` conectado a `POST /purchases/:id/regularize` y propaga el folio formal a
  Kardex/Caja (migración `0003`, kardex/tx con `[antes <VALE>]`).

**Barrera para "usar el sistema de verdad" (operar sin internet)**
- **E4 (replay de la cola) ✅**: el POS encola ante fallas, reconecta y drena
  `ts_pending_queue_v2` con idempotencia por `clientOpId` (replay automático al reconectar, al arrancar con
  sesión o con el botón "Forzar Sincronización"). Falta **Fase C** (ledger `ClientOp` deductivo para
  conflictos multi-terminal).
- **Fase D (mesas/órdenes en vivo) ✅ acotada**: 2.º navegador ve `ocupada/libre` sin F5
  (rooms por empresa + resync al reconectar + punto en vivo en el Header). Pendiente:
  cocina/barra en vivo y catálogos en vivo.
- Repo con git (`main` + `origin/main`); verificar `git status` limpio antes de cada sesión.
## 2026-11-10 — Estado consolidado: Libro de Caja y turnos

La mejora quedó implementada y verificada localmente. El administrador conserva ingresos y egresos acumulados y acceso al historial; el jefe y la cajera consultan los movimientos y totales del turno vigente de sus empresas. El efectivo del nuevo turno parte del fondo indicado al cierre y los saldos bancarios se conservan. Se ajustó el cálculo del arqueo para incluir ingresos y reclasificaciones de efectivo, excluir movimientos bancarios y delimitar el turno por su apertura.

La API restringe el historial de cierres y filtra los movimientos de perfiles limitados. La interfaz distingue acumulados y turno vigente; la caché limitada no restaura movimientos ni cierres históricos. Los eventos de caja notifican cambios sin difundir importes, y el cambio de turno comunica la apertura confirmada. Un cierre pendiente no cambia visualmente el turno ni el fondo hasta su confirmación; al reconectar se recupera el estado desde el servidor.

Validación local: 32 escenarios SQL, 151 rechazos HTTP por permisos y recorridos de roles en Chrome con base temporal. Se comprobó visualmente la vista de administrador, jefe y cajera antes y después de cerrar. Con el envío del cierre bloqueado, se cerró y reabrió completamente Chrome usando el mismo perfil; la operación pendiente se recuperó y SQL confirmó un solo cierre. La prueba se conserva en `scripts/test-browser-roles.mjs`; las capturas en `/tmp` son temporales. La base temporal se eliminó. Esta evidencia no equivale a una prueba específica de todas las combinaciones de operaciones pendientes de turnos anteriores.

No se actualizó la instalación del cliente. Antes de utilizar esta versión allí, validar en sus terminales reales las sesiones por rol, HTTPS, sincronización y cierre supervisado. Los cambios fiscales descritos más abajo siguen en modo de prueba y no están habilitados para emisión en producción.

### 2026-11-20 · Sobres de ahorro

Se incorporó la sección administrativa por empresa con apertura de efectivo separado, transferencias de caja y entre sobres, edición de nombre, desactivación, reactivación, baja lógica e historial por fecha de Lima. El movimiento de caja se integra al arqueo y se distingue de los ingresos y gastos operativos. La transferencia verifica el turno, el saldo confirmado y la referencia de reintento dentro de la transacción auditada. Las operaciones offline firmadas conservan su proceso de sincronización.

Migración 0020 ensayada en una copia restaurada de desarrollo. Las comprobaciones de integridad pasaron y las 38 tablas preexistentes conservaron su contenido. La instalación del cliente queda pendiente de actualización y aceptación con efectivo de prueba.

Validación local aprobada: 90 pruebas de servidor y 83 de frontend, TypeScript y compilaciones. En SQL temporal se comprobaron las tres direcciones, céntimos, baja con historial, reintentos, rollback de auditoría, dos retiros concurrentes, gasto frente a transferencia y cambio de turno. En Chrome se probó la apertura y devolución a caja con usuario administrador, navegación por teclado y modos claro y oscuro en 1366 × 768 y 1920 × 1080. La suite de roles comprobó 171 combinaciones denegadas por HTTP.


### Actualización de sobres y presentación — 2026-11-20

- Se aplicó la migración `0020_cash_envelopes` en la base local de desarrollo `TaytaSabroso`, después del ensayo sobre copia restaurada. Las consultas de resumen e historial de El Tayta respondieron correctamente. La instalación del cliente sigue pendiente de actualización.
- Se reorganizaron los formularios de creación, transferencia y cambio de nombre con separación entre etiquetas, campos y acciones. El selector de operaciones, los saldos generales, filtros, historial y paginación adoptaron la jerarquía visual del POS para ambos temas y pantallas estrechas.
- Cada sobre muestra «Saldo actual» con el importe destacado en dorado y cifras uniformes. En espacios reducidos el importe pasa debajo del nombre; los sobres inactivos y con saldo cero mantienen su información visible.
- La validación local incluyó TypeScript y compilación, y un recorrido en Chrome sobre SQL temporal con creación, transferencia, historial, pérdida de respuesta y recuperación. Se revisaron los temas claro y oscuro en laptop, escritorio, pantalla estrecha y ampliación al 200 %, con nombres largos, un sobre inactivo, saldo cero y un monto de ocho cifras. La base temporal se eliminó.
- Los cambios de sobres, las mejoras visuales y los cambios anteriores de Cajero, categoría «Todos» y cuentas por comensal permanecen en el árbol de trabajo pendientes de commit. El cliente aún debe validar los flujos en sus terminales con efectivo de prueba. La facturación electrónica continúa pendiente.
## 2026-11-21 — Adelantos a trabajadores y consulta DNI

Se incorporó la categoría de egreso «Adelanto a trabajador» al libro de caja: DNI de ocho dígitos, nombre, origen del nombre, monto, referencia y origen efectivo o cuenta. La consulta DNI usa MiAPI Cloud desde el servidor, con token privado `MIAPI_TOKEN`; si no está configurada o falla, se informa y permite ingreso manual. Cambiar el nombre lo marca como manual. La integración deja el servicio de consulta separado para reutilización futura; no modifica ni habilita facturación electrónica.

La migración 0021 agrega datos opcionales e índice al movimiento sin cambiar filas antiguas. El historial administrativo filtra DNI, empresa y fechas de Lima, suma movimientos confirmados y advierte que no incluye pendientes offline. La selección de cuentas para perfiles con permiso de caja devuelve solo identificador, banco y alias de su empresa, sin saldo ni número; requiere conexión para cargar las opciones. Se conserva el flujo firmado de operaciones manuales y las reglas existentes de efectivo, banco y auditoría.

Validación local: TypeScript, compilaciones, 83 pruebas frontend y 93 servidor. Suite SQL de pedidos/sobres y adelantos sobre base temporal: efectivo y banco, céntimos, reintento, replay firmado de adelanto, auditoría, validación y rollback; prueba HTTP de permisos, alcance de empresa y fechas. Las 21 migraciones se aplicaron desde cero a otra base temporal y pasó la suite SQL/HTTP de Transformaciones; las bases se eliminaron. Los errores de auditoría en los logs fueron inducidos para probar rollback.

Pendiente: validar visualmente el formulario e historial, probar en navegador el recorrido completo offline y consultar el proveedor real con token renovado y DNI autorizado. No se configuró ningún token ni se aplicó la migración a la base de desarrollo o del cliente, y no se instaló esta versión. Antes de usarla deben ensayarse las migraciones sobre copia restaurada de la base de destino y seguir la actualización supervisada existente. El token visible en la captura debe renovarse.

### Corrección de arranque — base local

El servidor local apuntaba a `TaytaSabroso` en localhost y la migración 0021 estaba pendiente, causando errores de columnas en el libro de caja. Se generó respaldo COPY_ONLY con CHECKSUM `/var/opt/mssql/data/tayta_backup_e0be28a7975e481b8e00b59b1d37f8ff.bak`, se restauró en una base temporal y se ensayó allí 0021: CHECKDB y comparación confirmaron que se conservó el contenido de 40 tablas. La copia temporal se eliminó. Se aplicó 0021 a la base local de desarrollo; Prisma confirmó 21 migraciones al día y la consulta del libro de caja respondió con 64 movimientos. No se modificó la instalación ni la base del cliente.

### Consulta DNI en desarrollo local

El mensaje de falta de configuración se debía a la ausencia de `MIAPI_TOKEN` en `server/.env`. Se configuró la credencial proporcionada en ese archivo ignorado por Git y con permisos restringidos; una consulta real autorizada del usuario respondió con nombre, sin registrar sus datos en el log. El servidor no estaba escuchando en el puerto configurado al finalizar; debe iniciarse nuevamente para cargar la variable. Se eliminó la repetición del mensaje de entrada manual y pasó TypeScript. El token compartido en capturas debe renovarse y sustituirse en la configuración privada. No se configuró la instalación del cliente.
