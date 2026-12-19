-- Draft migration; run only after 001 under approved migration tooling.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
CREATE TABLE CRM.AuditEvents (
 TenantId nvarchar(128) NOT NULL,
 AuditId uniqueidentifier NOT NULL DEFAULT NEWID(),
 ActorId nvarchar(128) NOT NULL,
 ActorKind nvarchar(16) NOT NULL,
 Action nvarchar(64) NOT NULL,
 EntityType nvarchar(32) NOT NULL,
 EntityId nvarchar(128) NOT NULL,
 CorrelationId nvarchar(128) NULL,
 OccurredAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
 CONSTRAINT PK_CRM_AuditEvents PRIMARY KEY(TenantId,AuditId),
 CONSTRAINT CK_CRM_AuditActorKind CHECK(ActorKind IN (N'user',N'service'))
);
CREATE INDEX IX_CRM_AuditEntity ON CRM.AuditEvents(TenantId,EntityType,EntityId,OccurredAt);
COMMIT TRANSACTION;
