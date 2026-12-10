-- Catálogo global de categorías de productos.
-- Solo CREATE + INSERT: no modifica ni elimina filas de productos ni de recetas.
-- El código coincide con el texto ya guardado en productos.categoria y recetas.categoria.
BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[categorias_producto] (
    [codigo] NVARCHAR(20) NOT NULL,
    [nombre] NVARCHAR(60) NOT NULL,
    [orden] INT NOT NULL CONSTRAINT [categorias_producto_orden_df] DEFAULT 0,
    [activo] BIT NOT NULL CONSTRAINT [categorias_producto_activo_df] DEFAULT 1,
    [version] INT NOT NULL CONSTRAINT [categorias_producto_version_df] DEFAULT 1,
    [creado_en] DATETIME2 NOT NULL CONSTRAINT [categorias_producto_creado_en_df] DEFAULT CURRENT_TIMESTAMP,
    [actualizado_en] DATETIME2 NOT NULL CONSTRAINT [categorias_producto_actualizado_en_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [categorias_producto_pkey] PRIMARY KEY CLUSTERED ([codigo])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [categorias_producto_activo_orden_idx] ON [dbo].[categorias_producto]([activo], [orden]);

-- Categorías actuales, en el orden de las pestañas del POS.
INSERT INTO [dbo].[categorias_producto] ([codigo], [nombre], [orden])
SELECT v.[codigo], v.[nombre], v.[orden]
FROM (VALUES
    (N'platos', N'Platos de fondo', 1),
    (N'entradas', N'Entradas', 2),
    (N'brasas', N'Brasas', 3),
    (N'bebidas', N'Bebidas', 4),
    (N'postres', N'Postres', 5)
) AS v([codigo], [nombre], [orden])
WHERE NOT EXISTS (SELECT 1 FROM [dbo].[categorias_producto] c WHERE c.[codigo] = v.[codigo]);

-- Cualquier código ya guardado que no sea de los cinco queda registrado
-- con su propio texto como nombre, para que ningún producto quede huérfano.
INSERT INTO [dbo].[categorias_producto] ([codigo], [nombre], [orden])
SELECT x.[codigo], LEFT(x.[codigo], 60), 100 + ROW_NUMBER() OVER (ORDER BY x.[codigo])
FROM (
    SELECT DISTINCT LTRIM(RTRIM([categoria])) AS [codigo] FROM [dbo].[productos] WHERE LTRIM(RTRIM([categoria])) <> N''
    UNION
    SELECT DISTINCT LTRIM(RTRIM([categoria])) FROM [dbo].[recetas] WHERE LTRIM(RTRIM([categoria])) <> N''
) AS x
WHERE NOT EXISTS (SELECT 1 FROM [dbo].[categorias_producto] c WHERE c.[codigo] = x.[codigo]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
