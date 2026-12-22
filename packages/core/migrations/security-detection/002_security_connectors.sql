-- Independent shared Core security connector schema. DEV first; migration principal only.
SET XACT_ABORT ON;
GO
BEGIN TRY
 BEGIN TRAN;
 IF SCHEMA_ID(N'security_connectors') IS NULL EXEC(N'CREATE SCHEMA security_connectors AUTHORIZATION dbo');
 IF OBJECT_ID(N'security_connectors.TenantState',N'U') IS NULL
 CREATE TABLE security_connectors.TenantState(
 TenantId uniqueidentifier NOT NULL PRIMARY KEY, Version int NOT NULL CHECK(Version>0),
 Snapshot nvarchar(max) NOT NULL CHECK(ISJSON(Snapshot)=1));
 IF OBJECT_ID(N'security_connectors.AuditEvents',N'U') IS NULL
 CREATE TABLE security_connectors.AuditEvents(
 TenantId uniqueidentifier NOT NULL, Sequence int NOT NULL, EventHash char(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
 EventJson nvarchar(max) NOT NULL CHECK(ISJSON(EventJson)=1),
 PRIMARY KEY(TenantId,Sequence), FOREIGN KEY(TenantId) REFERENCES security_connectors.TenantState(TenantId));
 IF DATABASE_PRINCIPAL_ID(N'ruby_security_connectors_runtime') IS NULL CREATE ROLE ruby_security_connectors_runtime AUTHORIZATION dbo;
 COMMIT;
END TRY
BEGIN CATCH
 IF XACT_STATE()<>0 ROLLBACK;
 THROW;
END CATCH;
GO
CREATE OR ALTER PROCEDURE security_connectors.GetState @TenantId uniqueidentifier
AS
BEGIN
 SET NOCOUNT ON;
 SELECT s.Version,s.Snapshot,a.EventHash AS HeadHash,
 CAST(CASE WHEN (SELECT COUNT(*) FROM security_connectors.AuditEvents WHERE TenantId=s.TenantId)<>s.Version
 OR EXISTS(SELECT 1 FROM security_connectors.AuditEvents ev LEFT JOIN OPENJSON(s.Snapshot,'$.audit') j ON TRY_CONVERT(int,j.[key])=ev.Sequence-1 WHERE ev.TenantId=s.TenantId AND (j.[value] IS NULL OR j.[value] COLLATE Latin1_General_100_BIN2<>ev.EventJson COLLATE Latin1_General_100_BIN2)) THEN 0 ELSE 1 END AS bit) AS AuditMatches
 FROM security_connectors.TenantState s LEFT JOIN security_connectors.AuditEvents a ON a.TenantId=s.TenantId AND a.Sequence=s.Version WHERE s.TenantId=@TenantId;
END;
GO
CREATE OR ALTER PROCEDURE security_connectors.PutState @TenantId uniqueidentifier,@ExpectedVersion int,@Snapshot nvarchar(max),@AuditJson nvarchar(max)
AS
BEGIN
 SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @TenantId IS NULL OR @TenantId='00000000-0000-0000-0000-000000000000' OR @ExpectedVersion IS NULL OR @ExpectedVersion<0 OR @ExpectedVersion>=5000 OR @Snapshot IS NULL OR ISJSON(@Snapshot)<>1 OR @AuditJson IS NULL OR ISJSON(@AuditJson)<>1
 THROW 51000,'Invalid security state write.',1;
 DECLARE @Version int=@ExpectedVersion+1,@Current int=NULL,@Head char(64)=NULL,@Hash varchar(4000)=JSON_VALUE(@AuditJson,'$.hash'),@Previous varchar(4000)=JSON_VALUE(@AuditJson,'$.previousHash');
 IF ISNULL(TRY_CONVERT(uniqueidentifier,JSON_VALUE(@Snapshot,'$.tenantId')),'00000000-0000-0000-0000-000000000000')<>@TenantId
 OR ISNULL(TRY_CONVERT(int,JSON_VALUE(@Snapshot,'$.version')),-1)<>@Version OR ISNULL(TRY_CONVERT(int,JSON_VALUE(@AuditJson,'$.sequence')),-1)<>@Version
 OR @Hash IS NULL OR LEN(@Hash)<>64 OR @Hash COLLATE Latin1_General_100_BIN2 LIKE '%[^0-9a-f]%' OR @Previous IS NULL
 OR (SELECT COUNT(*) FROM OPENJSON(@Snapshot,'$.audit'))<>@Version
 OR NOT EXISTS(SELECT 1 FROM OPENJSON(@Snapshot,'$.audit') WHERE TRY_CONVERT(int,[key])=@Version-1 AND [value] COLLATE Latin1_General_100_BIN2=@AuditJson COLLATE Latin1_General_100_BIN2)
 THROW 51000,'Invalid audit state.',1;
 BEGIN TRY
  BEGIN TRAN;
  SELECT @Current=Version FROM security_connectors.TenantState WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId;
  IF ISNULL(@Current,0)<>@ExpectedVersion BEGIN ROLLBACK; SELECT CAST(0 AS bit) AS Applied; RETURN; END;
  IF @ExpectedVersion=0
  BEGIN
   IF @Previous<>'GENESIS' THROW 51000,'Invalid genesis.',1;
   INSERT security_connectors.TenantState VALUES(@TenantId,@Version,@Snapshot);
  END
  ELSE
  BEGIN
   SELECT @Head=EventHash FROM security_connectors.AuditEvents WHERE TenantId=@TenantId AND Sequence=@ExpectedVersion;
   IF @Head IS NULL OR @Head<>@Previous COLLATE Latin1_General_100_BIN2 OR (SELECT COUNT(*) FROM security_connectors.AuditEvents WHERE TenantId=@TenantId)<>@ExpectedVersion
   OR EXISTS(SELECT 1 FROM security_connectors.AuditEvents ev LEFT JOIN OPENJSON(@Snapshot,'$.audit') j ON TRY_CONVERT(int,j.[key])=ev.Sequence-1 WHERE ev.TenantId=@TenantId AND (j.[value] IS NULL OR j.[value] COLLATE Latin1_General_100_BIN2<>ev.EventJson COLLATE Latin1_General_100_BIN2))
   THROW 51000,'Audit history mismatch.',1;
   UPDATE security_connectors.TenantState SET Version=@Version,Snapshot=@Snapshot WHERE TenantId=@TenantId;
  END;
  INSERT security_connectors.AuditEvents VALUES(@TenantId,@Version,@Hash,@AuditJson);
  COMMIT;
  SELECT CAST(1 AS bit) AS Applied;
 END TRY
 BEGIN CATCH
  IF XACT_STATE()<>0 ROLLBACK;
  THROW;
 END CATCH;
END;
GO
DENY SELECT,INSERT,UPDATE,DELETE ON SCHEMA::security_connectors TO ruby_security_connectors_runtime;
GRANT EXECUTE ON security_connectors.GetState TO ruby_security_connectors_runtime;
GRANT EXECUTE ON security_connectors.PutState TO ruby_security_connectors_runtime;
GO
