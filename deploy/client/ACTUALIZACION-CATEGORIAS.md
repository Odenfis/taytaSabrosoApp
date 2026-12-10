# Actualización: categorías de productos administrables

Requiere que el cliente ya tenga la primera versión completa (`18d17c0`, 22 migraciones al día). Si no es así, siga antes [ACTUALIZACION-PRIMERA-VERSION.md](ACTUALIZACION-PRIMERA-VERSION.md).

## Qué cambia

- En **Productos**, junto a «Nuevo producto», aparece el botón **Categorías**. Desde ahí se pueden agregar, renombrar, ordenar y desactivar categorías. Hace falta conexión con el servidor.
- Las categorías son las mismas para las dos empresas. Las pestañas de **Toma de pedido** y los selectores de Productos y Recetas salen de ese catálogo.
- Cualquier perfil que administra productos (Administrador o Jefe de restaurante) puede **agregar** categorías. **Renombrar, ordenar o desactivar** afecta a ambas empresas, así que solo lo puede hacer un usuario sin restricción de empresa.
- Renombrar solo cambia el nombre visible. Productos y recetas guardan un código fijo (`platos`, `brasas`, …) que no cambia.
- Una categoría solo se puede desactivar cuando ningún producto la usa.

## Qué cambia en la base

Se aplica una sola migración, **`0023_product_categories`**, dentro de una transacción. Solo hace `CREATE TABLE categorias_producto` e `INSERT`:

- Las cinco categorías actuales, con sus mismos códigos y en el orden de las pestañas: Platos de fondo, Entradas, Brasas, Bebidas, Postres.
- Cualquier otro código que ya exista en `productos.categoria` o `recetas.categoria`, con su propio texto como nombre, para que ningún producto quede sin categoría.

No contiene `UPDATE`, `DELETE`, `DROP` ni renombres: productos y recetas no se tocan. Se ensayó sobre una base en 0022 con datos y se comprobó que el número de filas y el checksum de `productos` eran iguales antes y después.

## Pasos (unos 10 minutos más la construcción de la imagen)

1. **Antes:** en `D:\SistemaWeb\taytaSabrosoApp`, registre el commit y el estado de las migraciones. Debe mostrar las 22 al día y solo `0023_product_categories` pendiente una vez que se haga el `pull`:

   ```powershell
   git log -1 --format="%H %ad %s"
   docker compose -f compose.client.yml run --rm --no-deps app ./node_modules/.bin/prisma migrate status
   docker tag (docker inspect --format "{{.Config.Image}}" (docker compose -f compose.client.yml ps -q app)) tayta-sabroso:antes-categorias
   ```

2. **Respaldo:** sincronice las terminales, detenga las ventas y haga el respaldo con `COPY_ONLY, CHECKSUM` y `RESTORE VERIFYONLY`, igual que en la guía de la primera versión. Use un nombre nuevo, por ejemplo `tayta_antes_categorias_AAAAMMDD.bak`.

3. **Actualizar:**

   ```powershell
   & "D:\SistemaWeb\taytaSabrosoApp\deploy\client\actualizar-cliente.bat" "COMMIT_ENTREGA"
   ```

   Después cambie `APP_VERSION=release-<COMMIT_ENTREGA>` en el `.env` de la raíz.

4. **Después:**

   ```powershell
   docker compose -f compose.client.yml run --rm --no-deps app ./node_modules/.bin/prisma migrate status
   ```

   Debe informar **23 migraciones** y que la base está al día. En SQL Server Management Studio, compruebe el catálogo:

   ```sql
   SELECT codigo, nombre, orden, activo FROM categorias_producto ORDER BY orden;
   SELECT categoria, COUNT(*) AS productos FROM productos WHERE esta_eliminado = 0 GROUP BY categoria;
   ```

   Deben aparecer las cinco categorías. Si aparece alguna más, es un código que ya existía en los datos: renómbrela desde la pantalla si hace falta. Cada `categoria` de la segunda consulta debe estar en la primera.

## Aceptación rápida

En una terminal, con un usuario sin restricción de empresa:

1. Productos → **Categorías** → agregar «Prueba categorías». Debe aparecer al final de la lista con 0 productos.
2. Recargar otra terminal: la pestaña nueva aparece en Toma de pedido.
3. Renombrarla, subirla un puesto y desactivarla. Desaparece de Toma de pedido y del selector de Nuevo producto.
4. Comprobar que los productos existentes siguen en su categoría y que se puede tomar y cobrar un pedido normal.

La categoría de prueba puede quedar desactivada: no se borra físicamente.

## Recuperación

Si algo falla, no habilite ventas. Vuelva a la imagen `tayta-sabroso:antes-categorias` con el commit anterior. La versión anterior ignora la tabla `categorias_producto`, así que **no hace falta restaurar la base** salvo que la migración haya fallado a medias. Como es transaccional, en ese caso no queda nada aplicado. Si hubo ventas después del respaldo, respalde primero el estado actual. No improvise SQL inverso.
