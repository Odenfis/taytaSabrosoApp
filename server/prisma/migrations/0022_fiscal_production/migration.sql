-- Facturación electrónica de producción. Solo crea tablas nuevas; no modifica datos ni tablas existentes.
BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[FiscalProductionProfile] (
    [companyId] NVARCHAR(36) NOT NULL,
    [version] INT NOT NULL CONSTRAINT [FiscalProductionProfile_version_df] DEFAULT 1,
    [enabled] BIT NOT NULL CONSTRAINT [FiscalProductionProfile_enabled_df] DEFAULT 0,
    [enabledAt] DATETIME2,
    [configuration] NVARCHAR(max) NOT NULL,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [FiscalProductionProfile_pkey] PRIMARY KEY CLUSTERED ([companyId])
);

-- CreateTable
CREATE TABLE [dbo].[FiscalDocument] (
    [id] NVARCHAR(36) NOT NULL,
    [companyId] NVARCHAR(36) NOT NULL,
    [orderId] NVARCHAR(36) NOT NULL,
    [billId] NVARCHAR(36),
    [sourceKey] NVARCHAR(100) NOT NULL,
    [requestKey] NVARCHAR(36) NOT NULL,
    [requestHash] NVARCHAR(64) NOT NULL,
    [number] NVARCHAR(30) NOT NULL,
    [documentType] NVARCHAR(10) NOT NULL,
    [issueDate] NVARCHAR(10) NOT NULL,
    [totalCents] BIGINT NOT NULL,
    [referenceId] NVARCHAR(36),
    [state] NVARCHAR(30) NOT NULL CONSTRAINT [FiscalDocument_state_df] DEFAULT 'prepared',
    [snapshot] NVARCHAR(max) NOT NULL,
    [signedXml] NVARCHAR(max),
    [digestValue] NVARCHAR(100),
    [cdr] VARBINARY(max),
    [responseCode] NVARCHAR(30),
    [responseMessage] NVARCHAR(1000),
    [attempts] INT NOT NULL CONSTRAINT [FiscalDocument_attempts_df] DEFAULT 0,
    [sendingAt] DATETIME2,
    [nextAttemptAt] DATETIME2,
    [lastCheckedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [FiscalDocument_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [FiscalDocument_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [FiscalDocument_sourceKey_key] UNIQUE NONCLUSTERED ([sourceKey]),
    CONSTRAINT [FiscalDocument_requestKey_key] UNIQUE NONCLUSTERED ([requestKey]),
    CONSTRAINT [FiscalDocument_companyId_number_key] UNIQUE NONCLUSTERED ([companyId],[number])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [FiscalDocument_companyId_createdAt_idx] ON [dbo].[FiscalDocument]([companyId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [FiscalDocument_state_nextAttemptAt_idx] ON [dbo].[FiscalDocument]([state], [nextAttemptAt]);

-- AddForeignKey
ALTER TABLE [dbo].[FiscalProductionProfile] ADD CONSTRAINT [FiscalProductionProfile_companyId_fkey] FOREIGN KEY ([companyId]) REFERENCES [dbo].[empresas]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[FiscalDocument] ADD CONSTRAINT [FiscalDocument_companyId_fkey] FOREIGN KEY ([companyId]) REFERENCES [dbo].[empresas]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[FiscalDocument] ADD CONSTRAINT [FiscalDocument_orderId_fkey] FOREIGN KEY ([orderId]) REFERENCES [dbo].[pedidos]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[FiscalDocument] ADD CONSTRAINT [FiscalDocument_billId_fkey] FOREIGN KEY ([billId]) REFERENCES [dbo].[cuentas_comensales]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[FiscalDocument] ADD CONSTRAINT [FiscalDocument_referenceId_fkey] FOREIGN KEY ([referenceId]) REFERENCES [dbo].[FiscalDocument]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
