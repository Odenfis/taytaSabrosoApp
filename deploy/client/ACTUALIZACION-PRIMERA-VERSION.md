# Actualización a la primera versión completa

Guía para llevar una instalación existente del cliente a la primera versión completa: roles, autoría offline, mesas de El Tayta, porciones y rendimiento, sobres de ahorro, adelantos de empleado y facturación electrónica **instalada pero apagada**. Este documento no acredita la instalación ni el estado de la base del cliente.

Responsables: una persona coordina terminales y aceptación; otra con acceso SQL verifica base, respaldo y restauración; quien instale registra versión, imagen y resultados. Una misma persona puede asumir varios roles.

## Qué cambia en la base

La última actualización registrada del cliente es la del 2026-10-26 (`2bff1f5`, migraciones hasta `0007`). No hay constancia de instalaciones posteriores, así que la base puede estar en cualquier punto entre `0007` y `0019`. Esta entrega lleva la base hasta **`0022_fiscal_production`**.

Las migraciones `0008` a `0022` **solo agregan** tablas, columnas, índices y llaves foráneas: no contienen `DELETE`, `DROP`, `UPDATE`, `TRUNCATE` ni renombres. Productos, recetas, insumos, empresas, cuentas bancarias, medios de pago y usuarios se conservan. Las nuevas columnas quedan vacías o con su valor por defecto.

| Migración | Contenido |
|---|---|
| 0008 | Cuentas por comensal |
| 0009–0014 | Auditoría de usuarios y operaciones, claves y autoría offline |
| 0015–0016 | Laboratorio fiscal de prueba (no se usa en el cliente) |
| 0017–0019 | Transformaciones, baja lógica de fichas, porciones y rendimiento |
| 0020 | Sobres de ahorro (en transacción) |
| 0021 | Adelantos de empleado: tres columnas nulas en `transacciones` (sin transacción) |
| 0022 | Perfil fiscal de producción y comprobantes electrónicos (en transacción; queda vacío) |

## Identificar la entrega

En la máquina de preparación, con árbol limpio, registre `git rev-parse HEAD` como **COMMIT_ENTREGA**. Compruebe pruebas e imagen para ese estado, publique el commit y verifique que `origin/main` lo contiene. No copie configuración privada, certificados ni respaldos al repositorio.

## Antes de la ventana de mantenimiento

Desde PowerShell en la carpeta de la instalación (`D:\SistemaWeb\taytaSabrosoApp`):

```powershell
git log -1 --format="%H %ad %s"
git status -sb
docker compose -f compose.client.yml ps
docker inspect --format "{{.Config.Image}} {{.Image}}" (docker compose -f compose.client.yml ps -q app)
docker compose -f compose.client.yml run --rm --no-deps app ./node_modules/.bin/prisma migrate status
```

- Registre commit, imagen y migraciones aplicadas/pendientes. No suponga cuáles faltan.
- `git status` debe quedar limpio. Si `compose.client.yml`, `Caddyfile` u otros archivos versionados tienen cambios locales (por ejemplo, el puerto 8443 de la actualización anterior), copie esos archivos fuera del repositorio y restaure los versionados con `git restore <archivo>`. El puerto se configura con `POS_HTTPS_PORT=8443` en `.env`; `CORS_ORIGIN` en `app.env` debe incluir `:8443` si esa es la URL.
- Conserve la imagen actual: `docker tag <imagen-actual> tayta-sabroso:antes-primera-version`.
- Registre equipo servidor, instancia, nombre exacto de la base, URL HTTPS y volúmenes de Caddy. Mantenga JWT, perfiles de navegador y URL existentes. Compruebe espacio en disco.
- Revise y sincronice las colas de cada terminal y sesión. No las borre ni cambie de origen. Acuerde suspender ventas y otras escrituras hasta la aceptación.
- Revise usuarios y roles como indica [ROLES.md](ROLES.md).

## Respaldo

Con escrituras detenidas, el responsable SQL ejecuta en SQL Server Management Studio (ajuste base y ruta; use un nombre nuevo):

```sql
BACKUP DATABASE [tayta_sabroso_cliente]
  TO DISK = N'D:\Respaldos\tayta_antes_primera_version_20261209.bak'
  WITH COPY_ONLY, CHECKSUM, INIT, COMPRESSION;
RESTORE VERIFYONLY
  FROM DISK = N'D:\Respaldos\tayta_antes_primera_version_20261209.bak'
  WITH CHECKSUM;
```

Guarde una copia del `.bak` fuera de la PC. Recomendado: restaurarlo en otra base (`RESTORE FILELISTONLY` y `WITH MOVE`), ejecutar `DBCC CHECKDB` y ensayar allí `prisma migrate deploy` con una conexión aislada a esa copia. Nunca ejecute seeds, el inicializador, `db push` ni `migrate reset`.

## Ejecución supervisada

```powershell
& "D:\SistemaWeb\taytaSabrosoApp\deploy\client\actualizar-cliente.bat" "COMMIT_ENTREGA"
```

El script exige `main` limpia y coincidencia exacta tras `git pull --ff-only`, construye `tayta-sabroso:release-<commit>`, verifica roles y muestra las migraciones pendientes. Tras las confirmaciones detiene app/web, aplica migraciones, comprueba su estado y levanta los servicios. Guarde la salida completa: es la primera ejecución real en Windows.

Después agregue `APP_VERSION=release-<COMMIT_ENTREGA>` al `.env` de la raíz para que futuros comandos Compose usen esta imagen.

## Después de migrar

1. `prisma migrate status` debe informar las 22 migraciones al día.
2. Si la instalación era anterior a la configuración de mesas de El Tayta, genere el informe de mesas (solo lectura):

   ```powershell
   docker compose -f compose.client.yml run --rm --no-deps app sh -c "node dist/scripts/configure-tayta-tables.js --report=/tmp/mesas.json; cat /tmp/mesas.json" > deploy\client\reports\mesas-antes.json
   ```

   Estado `already_configured`: no hacer nada. Estado `ready`: con respaldo verificado y terminales sincronizadas, repetir agregando `--apply --backup-verified --terminals-synced` y guardar como `mesas-aplicado.json`. Estado `blocked`: no aplicar; revisar el motivo.
3. Informe de existencias negativas (solo lectura; no aplicar sin revisión):

   ```powershell
   docker compose -f compose.client.yml run --rm --no-deps app sh -c "node dist/scripts/reconcile-negative-stock.js --report=/tmp/stock.json; cat /tmp/stock.json" > deploy\client\reports\stock.json
   ```

4. Compruebe `https://<nombre LAN>/health`, login y lectura SQL. Recargue cada terminal con la misma URL y revise su cola.

## Facturación electrónica

Queda instalada pero **apagada**: `compose.client.yml` fuerza `FISCAL_TEST_ENABLED`, `FISCAL_BETA_SEND_ENABLED` y `FISCAL_PROD_ENABLED` a `false`. En Cobro no debe aparecer el panel «Comprobante electrónico» y Configuración no muestra la pestaña «Facturación electrónica». Las tablas de 0022 quedan vacías.

**No envíe nunca a SUNAT beta desde la base del cliente**: una base que registró envíos beta queda bloqueada para producción. Las pruebas beta se hacen en una base desechable. La activación (certificados, usuario SOL secundario, fecha de corte con USQAY y tasa vigente) es la etapa F8 descrita en el [README](README.md#facturación-electrónica-preparada-apagada).

## Aceptación y recuperación

Complete [ACEPTACION-PRUEBAS.md](ACEPTACION-PRUEBAS.md) en las terminales reales y confirme que productos, recetas, cuentas bancarias y medios de pago siguen presentes. Las transformaciones confirmadas modifican stock, costos y Kardex y no tienen reversión ordinaria: use insumos de prueba. Las fichas antiguas se convierten explícitamente.

Si algo falla tras detener los servicios o en una prueba crítica, no habilite ventas. Conserve evidencias y siga la recuperación de [ROLES.md](ROLES.md): restaurar el respaldo y volver a `tayta-sabroso:antes-primera-version` con el commit anterior. Si hubo operaciones posteriores al respaldo, respalde primero el estado actual. No improvise SQL inverso.
