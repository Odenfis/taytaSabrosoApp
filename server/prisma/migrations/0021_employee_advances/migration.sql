ALTER TABLE [dbo].[transacciones] ADD [trabajador_dni] NVARCHAR(8) NULL,
  [trabajador_nombre] NVARCHAR(200) NULL,
  [trabajador_origen_nombre] NVARCHAR(20) NULL;
CREATE INDEX [transacciones_empresa_id_trabajador_dni_marca_tiempo_idx]
  ON [dbo].[transacciones]([empresa_id], [trabajador_dni], [marca_tiempo]);
