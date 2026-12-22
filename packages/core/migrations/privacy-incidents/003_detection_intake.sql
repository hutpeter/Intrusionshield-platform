-- Apply after 001 and 002 using the migration principal.
-- The detection receipt index commits atomically with incident, audit and outbox.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'privacy.DetectionReceipts',N'U') IS NULL
 CREATE TABLE privacy.DetectionReceipts(
 TenantId uniqueidentifier NOT NULL, ConnectorId uniqueidentifier NOT NULL, SourceEventId uniqueidentifier NOT NULL,
 IncidentId uniqueidentifier NOT NULL, Sequence int NOT NULL,
 CONSTRAINT PK_PrivacyDetectionReceipts PRIMARY KEY(TenantId,ConnectorId,SourceEventId),
 CONSTRAINT FK_PrivacyDetectionReceipt_Event FOREIGN KEY(TenantId,IncidentId,Sequence) REFERENCES privacy.IncidentEvents(TenantId,IncidentId,Sequence)
 );
GO
CREATE OR ALTER PROCEDURE privacy.FindDetection @TenantId uniqueidentifier,@ConnectorId uniqueidentifier,@EventId uniqueidentifier
AS
BEGIN
 SET NOCOUNT ON;
 IF @TenantId IS NULL OR @ConnectorId IS NULL OR @EventId IS NULL THROW 51000,'Invalid detection lookup.',1;
 SELECT IncidentId FROM privacy.DetectionReceipts WHERE TenantId=@TenantId AND ConnectorId=@ConnectorId AND SourceEventId=@EventId;
END
GO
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
         @Current int=NULL, @Head char(64)=NULL, @ConnectorId uniqueidentifier=NULL, @SourceEventId uniqueidentifier=NULL, @Receipt nvarchar(max)=NULL, @IndexedIncident uniqueidentifier=NULL;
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
 IF @Type IN ('DETECTION_REPORTED','DETECTION_CORRELATED')
 BEGIN
  SELECT TOP(1) @Receipt=[value] FROM OPENJSON(@Snapshot,'$.detections') ORDER BY TRY_CONVERT(int,[key]) DESC;
  SET @ConnectorId=TRY_CONVERT(uniqueidentifier,JSON_VALUE(@Receipt,'$.event.connectorId'));
  SET @SourceEventId=TRY_CONVERT(uniqueidentifier,JSON_VALUE(@Receipt,'$.event.eventId'));
  IF @ConnectorId IS NULL OR @SourceEventId IS NULL OR ISNULL(TRY_CONVERT(uniqueidentifier,JSON_VALUE(@Receipt,'$.event.tenantId')),'00000000-0000-0000-0000-000000000000')<>@TenantId
    OR (@Type='DETECTION_REPORTED' AND @ExpectedVersion<>0) OR (@Type='DETECTION_CORRELATED' AND @ExpectedVersion=0)
    THROW 51000,'Invalid detection receipt.',1;
 END;
 BEGIN TRY
  BEGIN TRAN;
  -- Lock the durable, tenant-scoped source event key before changing a case.
  IF @ConnectorId IS NOT NULL
  BEGIN
    SELECT @IndexedIncident=IncidentId FROM privacy.DetectionReceipts WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND ConnectorId=@ConnectorId AND SourceEventId=@SourceEventId;
    IF @IndexedIncident IS NOT NULL
    BEGIN
      ROLLBACK;
      SELECT CAST(0 AS bit) AS Applied;
      RETURN;
    END;
  END;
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
  IF @ConnectorId IS NOT NULL
    INSERT privacy.DetectionReceipts(TenantId,ConnectorId,SourceEventId,IncidentId,Sequence) VALUES(@TenantId,@ConnectorId,@SourceEventId,@IncidentId,@Version);
  COMMIT;
  SELECT CAST(1 AS bit) AS Applied;
 END TRY
 BEGIN CATCH
  IF XACT_STATE()<>0 ROLLBACK;
  THROW;
 END CATCH;
END
GO
GRANT EXECUTE ON privacy.FindDetection TO ruby_privacy_runtime;
GO
