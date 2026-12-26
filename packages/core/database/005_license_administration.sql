-- DEV-only additive migration after canonical 004; reconcile legacy rows separately.
SET XACT_ABORT ON;
IF OBJECT_ID(N'core.Licenses', N'U') IS NULL OR COL_LENGTH(N'core.Licenses', N'license_number') IS NULL
    THROW 51002, 'Canonical license schema required.', 1;
IF COL_LENGTH(N'core.Licenses', N'version') IS NOT NULL OR OBJECT_ID(N'core.LicenseAudit', N'U') IS NOT NULL
    THROW 51003, 'License administration schema already exists or needs reconciliation.', 1;

BEGIN TRANSACTION;
ALTER TABLE core.Licenses ADD
    version INT NOT NULL CONSTRAINT DF_Core_Licenses_Version DEFAULT 1,
    issued_by UNIQUEIDENTIFIER NULL,
    last_changed_by UNIQUEIDENTIFIER NULL,
    renewal_of UNIQUEIDENTIFIER NULL;
ALTER TABLE core.Licenses ADD CONSTRAINT CK_Core_Licenses_Version CHECK (version > 0);
ALTER TABLE core.Licenses ADD CONSTRAINT UQ_Core_Licenses_TenantId UNIQUE (tenant_id, id);
ALTER TABLE core.Licenses ADD CONSTRAINT FK_Core_Licenses_Renewal
    FOREIGN KEY (tenant_id, renewal_of) REFERENCES core.Licenses(tenant_id, id);
ALTER TABLE core.Licenses ADD CONSTRAINT CK_Core_Licenses_NoSelfRenewal CHECK (renewal_of IS NULL OR renewal_of <> id);
-- Only one non-revoked successor is allowed. Revoking a pending successor permits another request.
CREATE UNIQUE INDEX UX_Core_Licenses_Renewal ON core.Licenses(tenant_id, renewal_of)
    WHERE renewal_of IS NOT NULL AND status <> 'REVOKED';
CREATE TABLE core.LicenseAudit (
    id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_Core_LicenseAudit PRIMARY KEY,
    tenant_id UNIQUEIDENTIFIER NOT NULL,
    license_id UNIQUEIDENTIFIER NOT NULL,
    actor_id UNIQUEIDENTIFIER NOT NULL,
    action NVARCHAR(30) NOT NULL,
    reason NVARCHAR(1000) NOT NULL,
    previous_version INT NULL,
    resulting_version INT NOT NULL,
    previous_status NVARCHAR(20) NULL,
    resulting_status NVARCHAR(20) NOT NULL,
    related_license_id UNIQUEIDENTIFIER NULL,
    capability_ids_json NVARCHAR(MAX) NULL,
    occurred_at DATETIME2(7) NOT NULL,
    CONSTRAINT FK_Core_LicenseAudit_License FOREIGN KEY (tenant_id, license_id) REFERENCES core.Licenses(tenant_id, id),
    CONSTRAINT FK_Core_LicenseAudit_Related FOREIGN KEY (tenant_id, related_license_id) REFERENCES core.Licenses(tenant_id, id),
    CONSTRAINT CK_Core_LicenseAudit_Action CHECK (action IN ('ISSUED','GRANTS_ASSIGNED','STATUS_CHANGED','RENEWAL_REQUESTED')),
    CONSTRAINT CK_Core_LicenseAudit_Reason CHECK (LEN(LTRIM(RTRIM(reason))) > 0),
    CONSTRAINT CK_Core_LicenseAudit_Caps CHECK (capability_ids_json IS NULL OR ISJSON(capability_ids_json) = 1)
);
CREATE INDEX IX_Core_LicenseAudit_TenantLicense ON core.LicenseAudit(tenant_id, license_id, resulting_version, id);
COMMIT TRANSACTION;
-- Legacy issued_by remains NULL; no administrative activation until reviewed.
-- Grant production write roles INSERT only on audit, not UPDATE/DELETE; no permissions are granted here.
