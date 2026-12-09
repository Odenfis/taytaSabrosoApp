# Registro de aceptación de la actualización de prueba

Esta lista se completa en la instalación del cliente. Una prueba fallida en cobros, permisos, sincronización o stock detiene el piloto hasta su revisión. No borrar colas, reinicializar datos ni crear operaciones reales para disimular un fallo.

- Fecha y responsable:
- Equipos y responsables de respaldo, restauración e instalación:
- Evidencia del ensayo de migraciones sobre copia restaurada:
- Commit completo e imagen instalados:
- Imagen y commit anteriores conservados:
- Base identificada, migraciones pendientes y aplicadas:
- Respaldo y copia externa, restauración en otra base, CHECKDB y migraciones ensayadas:
- Terminales, URL HTTPS, usuarios y pendientes revisados:
- Facturación electrónica apagada: sin panel «Comprobante electrónico» en Cobro ni pestaña de facturación en Configuración:
- Datos previos presentes (productos, recetas, empresas, cuentas bancarias, medios de pago, usuarios):

Por cada caso registrar resultado, terminal, empresa, perfil e incidencia o evidencia:

1. Login, cambio de usuario, permisos y aislamiento de ambas empresas. Con cajero y mesero, abrir y editar comandas, agregar productos, despachar y cobrar; comprobar también comandas iniciadas por el otro perfil.
2. Certificado HTTPS confiable, contexto seguro y funcionamiento en dos terminales.
3. Abrir y despachar pedido; cobro directo y dividido, caja, cierre y comprobantes físicos.
4. Comprar insumo de prueba; comprobar existencias, costo, Kardex y refresco en otra terminal.
5. Crear ficha de lote con resultados en Porción y equivalencia por cada porción; ejecutar corrigiendo porciones/equivalencias, comprobar merma automática y manual, bloqueo por diferencia de balance, costo por porción, existencias, Kardex e historial. Probar consumo fraccionario desde recetas. Convertir explícitamente fichas anteriores sin cambiar la unidad de insumos históricos ni sus recetas. Una ejecución confirmada no se revierte de forma ordinaria.
6. Desconectar y reconectar según el procedimiento de roles; conservar autor y pendientes sin duplicar pedidos o pagos. Transformaciones requiere conexión.
7. Comprobar impresión física, restablecimiento y ausencia de acciones de facturación de prueba.
8. Ticket interno, comanda y cobro muestran «IGV incluido» al 10,5 % por plato (restaurantes); el total cobrado no cambia. Compras siguen al 18 %.
9. Libro de Caja: registrar un «Adelanto a trabajador» de prueba (DNI y nombre) y comprobarlo en «Historial de adelantos por trabajador».

Resultado final, incidentes pendientes y responsables de resolución:

No habilitar el piloto hasta que se hayan registrado los resultados críticos y el responsable de la instalación los haya revisado.

### Sobres de ahorro (prueba supervisada pendiente)

Con las terminales sincronizadas, seleccionar una empresa y anotar la caja esperada y los totales operativos. Como administrador, abrir dos sobres en cero, pasar S/ 10 de caja al primero, S/ 4 del primero al segundo y devolver S/ 2 del segundo a caja. La caja debe disminuir S/ 8 y los sobres deben quedar en S/ 6 y S/ 2. Comprobar el motivo y autor de cada movimiento en el historial, el neto interno en el arqueo y los totales de ventas y gastos. Registrar el resultado, la empresa y el turno. Para registrar un gasto, devolver primero el efectivo a caja y utilizar el flujo habitual de gastos.
