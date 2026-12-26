# Actualización: corregir unidad de insumos y platos repetidos

Requiere que el cliente ya tenga las categorías administrables (`432ac71`, 23 migraciones). Si no es así, siga antes [ACTUALIZACION-CATEGORIAS.md](ACTUALIZACION-CATEGORIAS.md).

`COMMIT_ENTREGA` es el hash completo de 40 caracteres del commit publicado en `main`.

## Qué cambia

- **Corregir unidad:** en Kardex & Stock → Acciones, el Administrador puede corregir la unidad de un insumo ya usado, junto con su stock, su costo y sus fichas. Si el insumo es compartido, solo un administrador sin restricción de empresa. Con ventas registradas exige conteo físico.
- **Platos repetidos:** agregar otra unidad de un plato ya enviado a cocina abre una línea aparte y descuenta sus insumos en el siguiente envío. Antes no los descontaba.
- **Decimales:** cantidades, stock y costo unitario usan cuatro decimales en todas las unidades.

## Qué cambia en la base

Nada: **no hay migraciones nuevas**. `migrate status` debe mostrar las mismas 23 antes y después.

## Pasos

1. **Antes:** sincronice todas las terminales hasta que no queden operaciones pendientes y termine o cobre las comandas abiertas. En `D:\SistemaWeb\taytaSabrosoApp`:

   ```powershell
   git status -sb
   git log -1 --format="%H %ad %s"
   docker compose -f compose.client.yml ps
   docker tag (docker inspect --format "{{.Config.Image}}" (docker compose -f compose.client.yml ps -q app)) tayta-sabroso:antes-unidades
   ```

   El commit debe ser `432ac71…`, en la rama `main` y sin cambios locales.

2. **Respaldo:** detenga las ventas y haga el respaldo con `COPY_ONLY, CHECKSUM` y `RESTORE VERIFYONLY`, igual que en las guías anteriores. Nombre sugerido: `tayta_antes_unidades_AAAAMMDD.bak`.

3. **Actualizar:**

   ```powershell
   & "D:\SistemaWeb\taytaSabrosoApp\deploy\client\actualizar-cliente.bat" "COMMIT_ENTREGA"
   ```

   Después cambie `APP_VERSION=release-<COMMIT_ENTREGA>` en el `.env` de la raíz. No haga `git push` desde este equipo.

4. **Después:** recargue cada terminal con la misma URL y compruebe que `migrate status` sigue en 23 migraciones:

   ```powershell
   docker compose -f compose.client.yml run --rm --no-deps app ./node_modules/.bin/prisma migrate status
   ```

## Aceptación rápida

Los pasos 1 y 2 descuentan y devuelven insumos reales; al terminar, el stock debe quedar como al inicio.

1. Anote el stock de un insumo. En una mesa libre, agregue un plato que lo use y envíelo a cocina. El stock baja una vez.
2. Pulse «+» en ese plato: aparece una segunda línea sin «En cocina». Envíe de nuevo: el stock baja otra vez, solo por la unidad nueva. Elimine ambas líneas: el stock vuelve al valor anotado y la mesa queda libre.
3. Con el Administrador, abra Kardex & Stock → Acciones → **Corregir unidad** en un insumo, revise la vista previa y cancele.
4. Con otro perfil, compruebe que esa opción no aparece.

## Stock de ventas anteriores

La actualización no corrige lo que no se descontó antes. Haga un conteo físico de los insumos principales y registre las diferencias en Kardex.

## Recuperación

Si algo falla, no habilite ventas. Vuelva a la imagen `tayta-sabroso:antes-unidades` con el commit anterior; **no hace falta restaurar la base**, porque su estructura no cambia. Las correcciones de unidad ya confirmadas se conservan. La versión anterior vuelve a redondear a dos decimales, así que no edite insumos ni fichas corregidos mientras esté activa.
