-- Draft SQL Server migration; apply only through reviewed migration tooling.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF SCHEMA_ID(N'CRM') IS NULL EXEC(N'CREATE SCHEMA CRM');
CREATE TABLE CRM.Accounts (
 TenantId nvarchar(128) NOT NULL, AccountId nvarchar(128) NOT NULL,
 Name nvarchar(300) NOT NULL, Industry nvarchar(300) NOT NULL,
 ParentAccountId nvarchar(128) NULL,
 CreatedAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME(), UpdatedAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
 Revision rowversion NOT NULL,
 CONSTRAINT PK_CRM_Accounts PRIMARY KEY(TenantId,AccountId),
 CONSTRAINT FK_CRM_Accounts_Parent FOREIGN KEY(TenantId,ParentAccountId) REFERENCES CRM.Accounts(TenantId,AccountId),
 CONSTRAINT CK_CRM_Accounts_Parent CHECK(ParentAccountId IS NULL OR ParentAccountId<>AccountId)
);
CREATE TABLE CRM.Contacts (
 TenantId nvarchar(128) NOT NULL, ContactId nvarchar(128) NOT NULL, AccountId nvarchar(128) NOT NULL,
 SourceProfileId nvarchar(128) NULL, ProfileVersion bigint NULL,
 DisplayName nvarchar(300) NOT NULL, Email nvarchar(320) NOT NULL,
 CreatedAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME(), UpdatedAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
 Revision rowversion NOT NULL,
 CONSTRAINT PK_CRM_Contacts PRIMARY KEY(TenantId,ContactId),
 CONSTRAINT FK_CRM_Contacts_Account FOREIGN KEY(TenantId,AccountId) REFERENCES CRM.Accounts(TenantId,AccountId),
 CONSTRAINT CK_CRM_Contacts_Source CHECK((SourceProfileId IS NULL AND ProfileVersion IS NULL) OR (SourceProfileId IS NOT NULL AND ProfileVersion IS NOT NULL AND ProfileVersion>0))
);
CREATE UNIQUE INDEX UX_CRM_Contacts_Source ON CRM.Contacts(TenantId,SourceProfileId) WHERE SourceProfileId IS NOT NULL;
CREATE INDEX IX_CRM_Contacts_Account ON CRM.Contacts(TenantId,AccountId);
CREATE TABLE CRM.OnboardingInbox (
 TenantId nvarchar(128) NOT NULL, EventId nvarchar(128) NOT NULL, PayloadHash binary(32) NOT NULL,
 ContactId nvarchar(128) NOT NULL, ProcessedAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
 CONSTRAINT PK_CRM_Inbox PRIMARY KEY(TenantId,EventId),
 CONSTRAINT FK_CRM_Inbox_Contact FOREIGN KEY(TenantId,ContactId) REFERENCES CRM.Contacts(TenantId,ContactId)
);
COMMIT TRANSACTION;
