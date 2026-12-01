BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[sobres_ahorro] (
    [id] NVARCHAR(36) NOT NULL,
    [companyId] NVARCHAR(36) NOT NULL,
    [name] NVARCHAR(100) NOT NULL,
    [balance] DECIMAL(12,2) NOT NULL CONSTRAINT [sobres_ahorro_balance_df] DEFAULT 0,
    [active] BIT NOT NULL CONSTRAINT [sobres_ahorro_active_df] DEFAULT 1,
    [deleted] BIT NOT NULL CONSTRAINT [sobres_ahorro_deleted_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [sobres_ahorro_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [sobres_ahorro_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[movimientos_sobres] (
    [id] NVARCHAR(36) NOT NULL,
    [companyId] NVARCHAR(36) NOT NULL,
    [authorId] NVARCHAR(36) NOT NULL,
    [authorName] NVARCHAR(200) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [movimientos_sobres_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [kind] NVARCHAR(24) NOT NULL,
    [sourceId] NVARCHAR(36),
    [targetId] NVARCHAR(36),
    [sourceName] NVARCHAR(100) NOT NULL,
    [targetName] NVARCHAR(100) NOT NULL,
    [amount] DECIMAL(12,2) NOT NULL,
    [sourceBalance] DECIMAL(12,2),
    [targetBalance] DECIMAL(12,2) NOT NULL,
    [reason] NVARCHAR(300) NOT NULL,
    CONSTRAINT [movimientos_sobres_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [sobres_ahorro_companyId_deleted_idx] ON [dbo].[sobres_ahorro]([companyId], [deleted]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [movimientos_sobres_companyId_createdAt_idx] ON [dbo].[movimientos_sobres]([companyId], [createdAt]);

-- AddForeignKey
ALTER TABLE [dbo].[sobres_ahorro] ADD CONSTRAINT [sobres_ahorro_companyId_fkey] FOREIGN KEY ([companyId]) REFERENCES [dbo].[empresas]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[movimientos_sobres] ADD CONSTRAINT [movimientos_sobres_sourceId_fkey] FOREIGN KEY ([sourceId]) REFERENCES [dbo].[sobres_ahorro]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[movimientos_sobres] ADD CONSTRAINT [movimientos_sobres_targetId_fkey] FOREIGN KEY ([targetId]) REFERENCES [dbo].[sobres_ahorro]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

