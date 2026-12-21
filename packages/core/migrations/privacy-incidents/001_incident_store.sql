-- Ruby privacy incident store. SQL Server 2019+; database compatibility level >=130.
-- Apply via reviewed migration principal. Never run as the application principal.
SET XACT_ABORT ON;
GO
BEGIN TRY
 BEGIN TRAN;
 IF SCHEMA_ID(N'privacy') IS NULL EXEC(N'CREATE SCHEMA privacy AUTHORIZATION dbo');
 IF OBJECT_ID(N'privacy.Incidents',N'U') IS NULL
 CREATE TABLE privacy.Incidents (
   TenantId uniqueidentifier NOT NULL,
   IncidentId uniqueidentifier NOT NULL,
   Version int NOT NULL CHECK (Version > 0),
   Snapshot nvarchar(max) NOT NULL CHECK (ISJSON(Snapshot)=1),
   UpdatedAt datetime2(3) NOT NULL CONSTRAINT DF_Privacy_Updated DEFAULT SYSUTCDATETIME(),
   CONSTRAINT PK_PrivacyIncidents PRIMARY KEY (TenantId,IncidentId)
 );
 IF OBJECT_ID(N'privacy.IncidentEvents',N'U') IS NULL
 CREATE TABLE privacy.IncidentEvents(
   TenantId uniqueidentifier NOT NULL, IncidentId uniqueidentifier NOT NULL,
   Sequence int NOT NULL CHECK (Sequence>0),
   EventHash char(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
   PreviousHash varchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
   EventJson nvarchar(max) NOT NULL CHECK (ISJSON(EventJson)=1),
   RecordedAt datetime2(3) NOT NULL CONSTRAINT DF_Privacy_EventAt DEFAULT SYSUTCDATETIME(),
   CONSTRAINT PK_PrivacyEvents PRIMARY KEY (TenantId,IncidentId,Sequence),
   CONSTRAINT FK_PrivacyEvents_Incident FOREIGN KEY(TenantId,IncidentId) REFERENCES privacy.Incidents(TenantId,IncidentId)
 );
 IF OBJECT_ID(N'privacy.IncidentOutbox',N'U') IS NULL
 CREATE TABLE privacy.IncidentOutbox(
   EventId uniqueidentifier NOT NULL CONSTRAINT DF_Privacy_OutboxId DEFAULT NEWID(),
   TenantId uniqueidentifier NOT NULL, IncidentId uniqueidentifier NOT NULL, Sequence int NOT NULL,
   EventType varchar(50) NOT NULL, OccurredAt datetime2(3) NOT NULL,
   Payload nvarchar(max) NOT NULL CHECK (ISJSON(Payload)=1),
   PublishedAt datetime2(3) NULL,
   CONSTRAINT PK_PrivacyOutbox PRIMARY KEY(EventId),
   CONSTRAINT UQ_PrivacyOutbox_Event UNIQUE(TenantId,IncidentId,Sequence),
   CONSTRAINT FK_PrivacyOutbox_Event FOREIGN KEY(TenantId,IncidentId,Sequence) REFERENCES privacy.IncidentEvents(TenantId,IncidentId,Sequence)
 );
 IF NOT EXISTS(SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'privacy.IncidentOutbox') AND name=N'IX_PrivacyOutbox_Pending')
 CREATE INDEX IX_PrivacyOutbox_Pending ON privacy.IncidentOutbox(OccurredAt,EventId) WHERE PublishedAt IS NULL;
 IF DATABASE_PRINCIPAL_ID(N'ruby_privacy_runtime') IS NULL CREATE ROLE ruby_privacy_runtime AUTHORIZATION dbo;
 COMMIT;
END TRY
BEGIN CATCH
 IF XACT_STATE()<>0 ROLLBACK;
 THROW;
END CATCH
GO
-- One transaction per mutation; no mutable transaction state in the shared database provider.
CREATE OR ALTER PROCEDURE privacy.PutIncident
 @TenantId uniqueidentifier,@IncidentId uniqueidentifier,@ExpectedVersion int,@Snapshot nvarchar(max),@EventJson nvarchar(max)
AS
BEGIN
 SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @TenantId IS NULL OR @IncidentId IS NULL OR @TenantId='00000000-0000-0000-0000-000000000000' OR @IncidentId='00000000-0000-0000-0000-000000000000' OR @ExpectedVersion IS NULL OR @ExpectedVersion<0 OR @ExpectedVersion>=2147483647
   OR @Snapshot IS NULL OR ISJSON(@Snapshot)<>1 OR @EventJson IS NULL OR ISJSON(@EventJson)<>1
   THROW 51000,'Invalid incident write.',1;
 DECLARE @Version int=@ExpectedVersion+1,
         @Hash varchar(4000)=JSON_VALUE(@EventJson,'$.hash'),
         @Previous varchar(4000)=JSON_VALUE(@EventJson,'$.previousHash'),
         @Type varchar(4000)=JSON_VALUE(@EventJson,'$.type'),
         @Current int=NULL, @Head char(64)=NULL;
 IF ISNULL(TRY_CONVERT(uniqueidentifier,JSON_VALUE(@Snapshot,'$.tenantId')),'00000000-0000-0000-0000-000000000000')<>@TenantId
   OR ISNULL(TRY_CONVERT(uniqueidentifier,JSON_VALUE(@Snapshot,'$.id')),'00000000-0000-0000-0000-000000000000')<>@IncidentId
   OR ISNULL(TRY_CONVERT(int,JSON_VALUE(@Snapshot,'$.version')),-1)<>@Version
   OR ISNULL(TRY_CONVERT(int,JSON_VALUE(@EventJson,'$.sequence')),-1)<>@Version
   OR @Hash IS NULL OR LEN(@Hash)<>64 OR @Hash COLLATE Latin1_General_100_BIN2 LIKE '%[^0-9a-f]%'
   OR @Previous IS NULL OR @Type IS NULL OR LEN(@Type)<1 OR LEN(@Type)>50 OR @Type COLLATE Latin1_General_100_BIN2 LIKE '%[^A-Z_]%'
   OR JSON_QUERY(@Snapshot,'$.timeline') IS NULL
   THROW 51000,'Invalid incident or event.',1;
 -- Only one new event is allowed, and the snapshot's event must exactly match.
 IF (SELECT COUNT(*) FROM OPENJSON(@Snapshot,'$.timeline'))<>@Version
   OR NOT EXISTS(SELECT 1 FROM OPENJSON(@Snapshot,'$.timeline') WHERE TRY_CONVERT(int,[key])=@Version-1 AND [value] COLLATE Latin1_General_100_BIN2=@EventJson COLLATE Latin1_General_100_BIN2)
   THROW 51000,'Invalid incident timeline.',1;
 BEGIN TRY
  BEGIN TRAN;
  SELECT @Current=Version FROM privacy.Incidents WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND IncidentId=@IncidentId;
  IF (@ExpectedVersion=0 AND @Current IS NOT NULL) OR (@ExpectedVersion>0 AND (@Current IS NULL OR @Current<>@ExpectedVersion))
  BEGIN
   ROLLBACK;
   SELECT CAST(0 AS bit) AS Applied;
   RETURN;
  END;
  IF @ExpectedVersion=0
  BEGIN
   IF @Previous<>'GENESIS' THROW 51000,'Invalid opening event.',1;
   INSERT privacy.Incidents(TenantId,IncidentId,Version,Snapshot) VALUES(@TenantId,@IncidentId,@Version,@Snapshot);
  END
  ELSE
  BEGIN
   SELECT @Head=EventHash FROM privacy.IncidentEvents WHERE TenantId=@TenantId AND IncidentId=@IncidentId AND Sequence=@ExpectedVersion;
   IF @Head IS NULL OR @Previous COLLATE Latin1_General_100_BIN2<>@Head
     OR (SELECT COUNT(*) FROM privacy.IncidentEvents WHERE TenantId=@TenantId AND IncidentId=@IncidentId)<>@ExpectedVersion
     OR EXISTS(
       SELECT 1 FROM privacy.IncidentEvents e
       LEFT JOIN OPENJSON(@Snapshot,'$.timeline') j ON TRY_CONVERT(int,j.[key])=e.Sequence-1
       WHERE e.TenantId=@TenantId AND e.IncidentId=@IncidentId AND (j.[value] IS NULL OR j.[value] COLLATE Latin1_General_100_BIN2<>e.EventJson COLLATE Latin1_General_100_BIN2)
     )
     THROW 51000,'Incident audit history mismatch.',1;
   UPDATE privacy.Incidents SET Version=@Version,Snapshot=@Snapshot,UpdatedAt=SYSUTCDATETIME()
     WHERE TenantId=@TenantId AND IncidentId=@IncidentId AND Version=@ExpectedVersion;
  END;
  INSERT privacy.IncidentEvents(TenantId,IncidentId,Sequence,EventHash,PreviousHash,EventJson)
    VALUES(@TenantId,@IncidentId,@Version,@Hash,@Previous,@EventJson);
  -- Event payload intentionally excludes narrative, actor details and affected-person data.
  INSERT privacy.IncidentOutbox(TenantId,IncidentId,Sequence,EventType,OccurredAt,Payload)
    VALUES(@TenantId,@IncidentId,@Version,@Type,SYSUTCDATETIME(),
      (SELECT @TenantId AS tenantId,@IncidentId AS incidentId,@Version AS version,@Type AS eventType FOR JSON PATH,WITHOUT_ARRAY_WRAPPER));
  COMMIT;
  SELECT CAST(1 AS bit) AS Applied;
 END TRY
 BEGIN CATCH
  IF XACT_STATE()<>0 ROLLBACK;
  THROW;
 END CATCH;
END
GO
CREATE OR ALTER PROCEDURE privacy.GetIncident @TenantId uniqueidentifier,@IncidentId uniqueidentifier
AS
BEGIN
 SET NOCOUNT ON;
 SELECT i.TenantId,i.IncidentId,i.Version,i.Snapshot,
  e.EventHash AS HeadHash,
  (SELECT COUNT(*) FROM privacy.IncidentEvents a WHERE a.TenantId=i.TenantId AND a.IncidentId=i.IncidentId) AS EventCount,
  CAST(CASE WHEN EXISTS(
    SELECT 1 FROM privacy.IncidentEvents a
    LEFT JOIN OPENJSON(i.Snapshot,'$.timeline') j ON TRY_CONVERT(int,j.[key])=a.Sequence-1
    WHERE a.TenantId=i.TenantId AND a.IncidentId=i.IncidentId
      AND (j.[value] IS NULL OR j.[value] COLLATE Latin1_General_100_BIN2<>a.EventJson COLLATE Latin1_General_100_BIN2)
  ) THEN 0 ELSE 1 END AS bit) AS AuditMatches
 FROM privacy.Incidents i LEFT JOIN privacy.IncidentEvents e ON e.TenantId=i.TenantId AND e.IncidentId=i.IncidentId AND e.Sequence=i.Version
 WHERE i.TenantId=@TenantId AND i.IncidentId=@IncidentId;
END
GO
CREATE OR ALTER PROCEDURE privacy.PageIncidents @TenantId uniqueidentifier,@After uniqueidentifier=NULL,@Limit int=50
AS
BEGIN
 SET NOCOUNT ON;
 IF @TenantId IS NULL OR @Limit IS NULL OR @Limit<1 OR @Limit>100 THROW 51000,'Invalid page request.',1;
 SELECT TOP(@Limit) i.TenantId,i.IncidentId,i.Version,i.Snapshot,
  e.EventHash AS HeadHash,
  (SELECT COUNT(*) FROM privacy.IncidentEvents a WHERE a.TenantId=i.TenantId AND a.IncidentId=i.IncidentId) AS EventCount,
  CAST(CASE WHEN EXISTS(
    SELECT 1 FROM privacy.IncidentEvents a
    LEFT JOIN OPENJSON(i.Snapshot,'$.timeline') j ON TRY_CONVERT(int,j.[key])=a.Sequence-1
    WHERE a.TenantId=i.TenantId AND a.IncidentId=i.IncidentId
      AND (j.[value] IS NULL OR j.[value] COLLATE Latin1_General_100_BIN2<>a.EventJson COLLATE Latin1_General_100_BIN2)
  ) THEN 0 ELSE 1 END AS bit) AS AuditMatches
 FROM privacy.Incidents i LEFT JOIN privacy.IncidentEvents e ON e.TenantId=i.TenantId AND e.IncidentId=i.IncidentId AND e.Sequence=i.Version
 WHERE i.TenantId=@TenantId AND (@After IS NULL OR i.IncidentId>@After)
 ORDER BY i.IncidentId;
END
GO
-- No table DML or broad schema permissions for the runtime role.
DENY SELECT,INSERT,UPDATE,DELETE ON SCHEMA::privacy TO ruby_privacy_runtime;
GRANT EXECUTE ON privacy.PutIncident TO ruby_privacy_runtime;
GRANT EXECUTE ON privacy.GetIncident TO ruby_privacy_runtime;
GRANT EXECUTE ON privacy.PageIncidents TO ruby_privacy_runtime;
GO
