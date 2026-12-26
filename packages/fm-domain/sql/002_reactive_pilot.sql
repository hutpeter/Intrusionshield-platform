-- Build 1.9 reactive operational PILOT tables. No historical operational import.
-- Review and execute explicitly in a disposable local SQL Server first.
SET XACT_ABORT ON;
BEGIN TRY
 BEGIN TRANSACTION;
 DECLARE @MigrationLock int;
 EXEC @MigrationLock=sys.sp_getapplock @Resource=N'Ruby.FMS.EstateMigration',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
 IF @MigrationLock < 0 THROW 51010,'FMS migration lock unavailable',1;
 IF OBJECT_ID(N'FMS.EstateMigration',N'U') IS NULL THROW 51011,'Apply estate migration first',1;
 IF NOT EXISTS(SELECT 1 FROM FMS.EstateMigration WHERE Version=1) THROW 51012,'Estate migration receipt missing',1;
 IF EXISTS(SELECT 1 FROM FMS.EstateMigration WHERE Version=2)
 BEGIN
  IF OBJECT_ID(N'FMS.PilotRequest',N'U') IS NULL OR OBJECT_ID(N'FMS.PilotWork',N'U') IS NULL OR OBJECT_ID(N'FMS.PilotEvent',N'U') IS NULL OR OBJECT_ID(N'FMS.PilotCommand',N'U') IS NULL
   THROW 51013,'Pilot migration receipt exists but tables are missing',1;
  COMMIT TRANSACTION;
  RETURN;
 END;
 ALTER TABLE FMS.EstateAsset ADD CONSTRAINT UQ_FMS_EstateAsset_PilotLocation UNIQUE(TenantId,SiteId,LocationId,Id);
 CREATE TABLE FMS.PilotRequest(
  TenantId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
  SiteId uniqueidentifier NOT NULL, Id uniqueidentifier NOT NULL,
  LocationId uniqueidentifier NOT NULL, AssetId uniqueidentifier NULL,
  Requester nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL, Description nvarchar(3000) NOT NULL,
  Status varchar(12) COLLATE Latin1_General_100_BIN2 NOT NULL, CreatedUtc datetime2(3) NOT NULL, Version int NOT NULL,
  CONSTRAINT PK_FMS_PilotRequest PRIMARY KEY(TenantId,SiteId,Id),
  CONSTRAINT FK_FMS_PilotRequest_Location FOREIGN KEY(TenantId,SiteId,LocationId) REFERENCES FMS.EstateLocation(TenantId,SiteId,Id),
  CONSTRAINT FK_FMS_PilotRequest_Asset FOREIGN KEY(TenantId,SiteId,LocationId,AssetId) REFERENCES FMS.EstateAsset(TenantId,SiteId,LocationId,Id),
  CONSTRAINT CK_FMS_PilotRequest_Status CHECK(Status IN('SUBMITTED','ACCEPTED','REJECTED')),
  CONSTRAINT CK_FMS_PilotRequest_Version CHECK(Version>0)
 );
 CREATE INDEX IX_FMS_PilotRequest_Owner ON FMS.PilotRequest(TenantId,SiteId,Requester,Id);
 CREATE TABLE FMS.PilotWork(
  TenantId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
  SiteId uniqueidentifier NOT NULL, Id uniqueidentifier NOT NULL, RequestId uniqueidentifier NOT NULL,
  Assignee nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
  Priority char(2) COLLATE Latin1_General_100_BIN2 NOT NULL, Status varchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL,
  CreatedUtc datetime2(3) NOT NULL, ResponseDueUtc datetime2(3) NOT NULL, ResolutionDueUtc datetime2(3) NOT NULL,
  PolicySnapshot nvarchar(max) NOT NULL, RespondedUtc datetime2(3) NULL,
  CompletedBy nvarchar(200) COLLATE Latin1_General_100_BIN2 NULL, CompletedUtc datetime2(3) NULL, ClosedUtc datetime2(3) NULL,
  Version int NOT NULL,
  CONSTRAINT PK_FMS_PilotWork PRIMARY KEY(TenantId,SiteId,Id),
  CONSTRAINT UQ_FMS_PilotWork_Request UNIQUE(TenantId,SiteId,RequestId),
  CONSTRAINT FK_FMS_PilotWork_Request FOREIGN KEY(TenantId,SiteId,RequestId) REFERENCES FMS.PilotRequest(TenantId,SiteId,Id),
  CONSTRAINT CK_FMS_PilotWork_Priority CHECK(Priority IN('P1','P2','P3','P4')),
  CONSTRAINT CK_FMS_PilotWork_Status CHECK(Status IN('ASSIGNED','IN_PROGRESS','ON_HOLD','COMPLETED','CLOSED','CANCELED')),
  CONSTRAINT CK_FMS_PilotWork_Due CHECK(ResponseDueUtc<=ResolutionDueUtc),
  CONSTRAINT CK_FMS_PilotWork_Policy CHECK(ISJSON(PolicySnapshot)=1),
  CONSTRAINT CK_FMS_PilotWork_Version CHECK(Version>0)
 );
 CREATE INDEX IX_FMS_PilotWork_Assignee ON FMS.PilotWork(TenantId,SiteId,Assignee,Id);
 CREATE TABLE FMS.PilotEvent(
  Sequence bigint IDENTITY(1,1) NOT NULL PRIMARY KEY,
  TenantId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL, SiteId uniqueidentifier NOT NULL,
  RecordId uniqueidentifier NOT NULL, RecordType varchar(8) COLLATE Latin1_General_100_BIN2 NOT NULL,
  Actor nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
  Action varchar(32) NOT NULL, AtUtc datetime2(3) NOT NULL, Detail nvarchar(max) NOT NULL,
  CONSTRAINT CK_FMS_PilotEvent_Type CHECK(RecordType IN('REQUEST','WORK')),
  CONSTRAINT CK_FMS_PilotEvent_Detail CHECK(ISJSON(Detail)=1)
 );
 CREATE INDEX IX_FMS_PilotEvent_Record ON FMS.PilotEvent(TenantId,SiteId,RecordType,RecordId,Sequence);
 CREATE TABLE FMS.PilotCommand(
  TenantId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL, SiteId uniqueidentifier NOT NULL,
  Actor nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL, CommandId uniqueidentifier NOT NULL,
  Digest char(64) COLLATE Latin1_General_100_BIN2 NOT NULL, RecordId uniqueidentifier NOT NULL,
  RecordType varchar(8) COLLATE Latin1_General_100_BIN2 NOT NULL, ResultVersion int NOT NULL, ResultStatus varchar(16) NOT NULL,
  AtUtc datetime2(3) NOT NULL,
  CONSTRAINT PK_FMS_PilotCommand PRIMARY KEY(TenantId,SiteId,Actor,CommandId),
  CONSTRAINT CK_FMS_PilotCommand_Record CHECK(RecordType IN('REQUEST','WORK')),
  CONSTRAINT CK_FMS_PilotCommand_Version CHECK(ResultVersion>0)
 );
 INSERT FMS.EstateMigration(Version) VALUES(2);
 COMMIT TRANSACTION;
END TRY
BEGIN CATCH
 IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
 THROW;
END CATCH;
