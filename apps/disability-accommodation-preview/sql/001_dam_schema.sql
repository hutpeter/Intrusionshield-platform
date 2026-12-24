-- Ruby DAM v0.4: additive SQL Server persistence foundation.
-- Apply only to an approved DEV/UAT database with migration privileges.
-- No tenant data, credentials, users, roles or destructive DDL are included.
-- Transitional aggregate storage: protected case evidence remains in JSON
-- while tenant, identity, state and concurrency keys are indexed relationally.
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF SCHEMA_ID(N'dam') IS NULL EXEC(N'CREATE SCHEMA dam');

IF OBJECT_ID(N'dam.SchemaMigrations',N'U') IS NULL
BEGIN
    CREATE TABLE dam.SchemaMigrations (
        MigrationId nvarchar(100) NOT NULL PRIMARY KEY,
        AppliedUtc datetime2(3) NOT NULL CONSTRAINT DF_DAM_Migration_Utc DEFAULT SYSUTCDATETIME()
    );
END;

IF OBJECT_ID(N'dam.EmployeeDirectory',N'U') IS NULL
BEGIN
    CREATE TABLE dam.EmployeeDirectory (
        TenantId nvarchar(128) NOT NULL,
        EmployeeId nvarchar(128) NOT NULL,
        ExternalId nvarchar(64) NOT NULL,
        DisplayName nvarchar(150) NOT NULL,
        Department nvarchar(100) NOT NULL,
        Site nvarchar(100) NOT NULL,
        EmploymentStatus nvarchar(20) NOT NULL,
        UpdatedUtc datetime2(3) NOT NULL CONSTRAINT DF_DAM_Employee_Utc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_DAM_Employee PRIMARY KEY (TenantId,EmployeeId),
        CONSTRAINT UQ_DAM_ExternalEmployee UNIQUE (TenantId,ExternalId),
        CONSTRAINT CK_DAM_EmployeeStatus CHECK (EmploymentStatus IN (N'Active',N'Inactive'))
    );
END;

IF OBJECT_ID(N'dam.Cases',N'U') IS NULL
BEGIN
    CREATE TABLE dam.Cases (
        TenantId nvarchar(128) NOT NULL,
        CaseId nvarchar(64) NOT NULL,
        EmployeeId nvarchar(128) NOT NULL,
        Department nvarchar(100) NOT NULL,
        CaseType nvarchar(64) NOT NULL,
        CaseStatus nvarchar(32) NOT NULL,
        Priority nvarchar(16) NOT NULL,
        OpenedDate date NOT NULL,
        ReviewDate date NOT NULL,
        OwnerId nvarchar(128) NULL,
        Version int NOT NULL,
        Body nvarchar(max) NOT NULL,
        UpdatedUtc datetime2(3) NOT NULL CONSTRAINT DF_DAM_Case_Utc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_DAM_Case PRIMARY KEY (TenantId,CaseId),
        CONSTRAINT FK_DAM_Case_Employee FOREIGN KEY (TenantId,EmployeeId) REFERENCES dam.EmployeeDirectory(TenantId,EmployeeId),
        CONSTRAINT CK_DAM_CaseVersion CHECK (Version>=1),
        CONSTRAINT CK_DAM_CaseDates CHECK (ReviewDate>=OpenedDate),
        CONSTRAINT CK_DAM_CaseStatus CHECK (CaseStatus IN (N'Intake',N'Assessment',N'Planning',N'Active',N'Monitoring',N'Closed')),
        CONSTRAINT CK_DAM_CasePriority CHECK (Priority IN (N'Normal',N'High',N'Urgent')),
        CONSTRAINT CK_DAM_CaseType CHECK (CaseType IN (N'Short-term disability',N'Long-term disability',N'Workplace accommodation',N'Workplace injury',N'Leave / absence')),
        CONSTRAINT CK_DAM_CaseJson CHECK (ISJSON(Body)=1)
    );
    CREATE INDEX IX_DAM_Case_Review ON dam.Cases(TenantId,CaseStatus,ReviewDate) INCLUDE (OwnerId,Priority);
    CREATE INDEX IX_DAM_Case_Employee ON dam.Cases(TenantId,EmployeeId,CaseId);
    CREATE INDEX IX_DAM_Case_Department ON dam.Cases(TenantId,Department,CaseId);
END;

IF OBJECT_ID(N'dam.AuditEvents',N'U') IS NULL
BEGIN
    CREATE TABLE dam.AuditEvents (
        EventId bigint IDENTITY(1,1) NOT NULL PRIMARY KEY,
        TenantId nvarchar(128) NOT NULL,
        CaseId nvarchar(64) NULL,
        ActorId nvarchar(128) NOT NULL,
        EventCode nvarchar(64) NOT NULL,
        EventKind nvarchar(8) NOT NULL,
        Details nvarchar(max) NOT NULL,
        OccurredUtc datetime2(3) NOT NULL CONSTRAINT DF_DAM_Audit_Utc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT CK_DAM_AuditKind CHECK (EventKind IN (N'Read',N'Write')),
        CONSTRAINT CK_DAM_AuditJson CHECK (ISJSON(Details)=1)
    );
    CREATE INDEX IX_DAM_Audit_Tenant_Case ON dam.AuditEvents(TenantId,CaseId,EventId DESC);
END;

IF OBJECT_ID(N'dam.TenantSettings',N'U') IS NULL
BEGIN
    CREATE TABLE dam.TenantSettings (
        TenantId nvarchar(128) NOT NULL,
        SettingKey nvarchar(64) NOT NULL,
        Version int NOT NULL,
        Body nvarchar(max) NOT NULL,
        UpdatedUtc datetime2(3) NOT NULL CONSTRAINT DF_DAM_Settings_Utc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_DAM_Settings PRIMARY KEY (TenantId,SettingKey),
        CONSTRAINT CK_DAM_SettingsVersion CHECK (Version>=1),
        CONSTRAINT CK_DAM_SettingsJson CHECK (ISJSON(Body)=1)
    );
END;

IF OBJECT_ID(N'dam.HrisImportReceipts',N'U') IS NULL
BEGIN
    CREATE TABLE dam.HrisImportReceipts (
        TenantId nvarchar(128) NOT NULL,
        ImportDigest char(64) NOT NULL,
        RosterRevision int NOT NULL,
        Receipt nvarchar(max) NOT NULL,
        AppliedUtc datetime2(3) NOT NULL CONSTRAINT DF_DAM_Import_Utc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_DAM_Import PRIMARY KEY(TenantId,ImportDigest),
        CONSTRAINT CK_DAM_ImportRevision CHECK (RosterRevision>=1),
        CONSTRAINT CK_DAM_ImportJson CHECK (ISJSON(Receipt)=1)
    );
END;

IF OBJECT_ID(N'dam.ReminderOutbox',N'U') IS NULL
BEGIN
    CREATE TABLE dam.ReminderOutbox (
        TenantId nvarchar(128) NOT NULL,
        DedupKey char(64) NOT NULL,
        ReminderId uniqueidentifier NOT NULL,
        CaseId nvarchar(64) NOT NULL,
        ObligationType nvarchar(32) NOT NULL,
        ObligationId nvarchar(128) NULL,
        DueDate date NOT NULL,
        OwnerId nvarchar(128) NULL,
        ReminderStage nvarchar(16) NOT NULL,
        ReminderStatus nvarchar(32) NOT NULL,
        QueuedUtc datetime2(3) NOT NULL CONSTRAINT DF_DAM_Outbox_Utc DEFAULT SYSUTCDATETIME(),
        ReviewedUtc datetime2(3) NULL,
        ReviewedBy nvarchar(128) NULL,
        CONSTRAINT PK_DAM_Outbox PRIMARY KEY(TenantId,DedupKey),
        CONSTRAINT UQ_DAM_OutboxId UNIQUE(TenantId,ReminderId),
        CONSTRAINT FK_DAM_Outbox_Case FOREIGN KEY(TenantId,CaseId) REFERENCES dam.Cases(TenantId,CaseId),
        CONSTRAINT CK_DAM_ReminderType CHECK (ObligationType IN (N'Case review',N'Case task')),
        CONSTRAINT CK_DAM_ReminderStage CHECK (ReminderStage IN (N'Reminder',N'Escalation')),
        CONSTRAINT CK_DAM_ReminderStatus CHECK (ReminderStatus IN (N'Pending review',N'Reviewed',N'Superseded'))
    );
    CREATE INDEX IX_DAM_Outbox_Pending ON dam.ReminderOutbox(TenantId,ReminderStatus,DueDate);
END;

IF NOT EXISTS(SELECT 1 FROM dam.SchemaMigrations WHERE MigrationId=N'001_dam_schema')
    INSERT INTO dam.SchemaMigrations(MigrationId) VALUES(N'001_dam_schema');

COMMIT TRANSACTION;
