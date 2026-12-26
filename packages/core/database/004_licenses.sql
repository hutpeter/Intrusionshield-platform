-- Ruby licensing foundation: canonical License model in licensing/types.ts.
-- Apply only to a reviewed DEV database after 003_entitlements.sql.
-- Do not overwrite a legacy core.Licenses table from another branch.
SET XACT_ABORT ON;
IF OBJECT_ID(N'core.Entitlements', N'U') IS NULL
    THROW 51000, 'Apply and verify core.Entitlements first.', 1;
IF OBJECT_ID(N'core.Licenses', N'U') IS NOT NULL
    THROW 51001, 'Existing core.Licenses requires schema reconciliation; no change applied.', 1;

BEGIN TRANSACTION;
CREATE TABLE core.Licenses (
    id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_Core_Licenses PRIMARY KEY,
    tenant_id UNIQUEIDENTIFIER NOT NULL,
    license_number NVARCHAR(200) NOT NULL,
    license_type NVARCHAR(20) NOT NULL,
    status NVARCHAR(20) NOT NULL,
    effective_from DATETIME2(7) NOT NULL,
    effective_until DATETIME2(7) NULL,
    metadata_json NVARCHAR(MAX) NULL,
    created_at DATETIME2(7) NOT NULL CONSTRAINT DF_Core_Licenses_CreatedAt DEFAULT SYSUTCDATETIME(),
    updated_at DATETIME2(7) NOT NULL CONSTRAINT DF_Core_Licenses_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_Core_Licenses_TenantNumber UNIQUE (tenant_id, license_number),
    CONSTRAINT CK_Core_Licenses_Number CHECK (LEN(LTRIM(RTRIM(license_number))) > 0),
    CONSTRAINT CK_Core_Licenses_Status CHECK (status IN ('PENDING','ACTIVE','SUSPENDED','EXPIRED','REVOKED')),
    CONSTRAINT CK_Core_Licenses_Type CHECK (license_type IN ('SUBSCRIPTION','TERM','TRIAL','PERPETUAL')),
    CONSTRAINT CK_Core_Licenses_Window CHECK (effective_until IS NULL OR effective_until > effective_from),
    CONSTRAINT CK_Core_Licenses_Metadata CHECK (metadata_json IS NULL OR ISJSON(metadata_json) = 1)
);
CREATE INDEX IX_Core_Licenses_TenantStatusWindow
    ON core.Licenses (tenant_id, status, effective_from, effective_until);
COMMIT TRANSACTION;
-- No entitlement backfill, automatic activation, or foreign-key install here.
-- Reconcile existing orphan/mismatched grants before adding referential constraints.
