-- Build 1.8, isolated FMS estate read model only. Not the operational FMS schema.
-- Run explicitly with a migration principal, not during application boot.
-- Azure SQL / SQL Server. A runtime read principal is granted SELECT separately.
SET XACT_ABORT ON;
BEGIN TRY
 BEGIN TRANSACTION;
 DECLARE @LockResult int;
 EXEC @LockResult = sys.sp_getapplock @Resource=N'Ruby.FMS.EstateMigration', @LockMode=N'Exclusive', @LockOwner=N'Transaction', @LockTimeout=10000;
 IF @LockResult < 0 THROW 51000, 'FMS migration lock unavailable', 1;
 IF SCHEMA_ID(N'FMS') IS NULL EXEC(N'CREATE SCHEMA FMS AUTHORIZATION dbo');
 IF OBJECT_ID(N'FMS.EstateMigration',N'U') IS NULL
  CREATE TABLE FMS.EstateMigration(Version int NOT NULL PRIMARY KEY, AppliedUtc datetime2(3) NOT NULL DEFAULT SYSUTCDATETIME());
 IF EXISTS (SELECT 1 FROM FMS.EstateMigration WHERE Version=1)
 BEGIN
  IF OBJECT_ID(N'FMS.EstateLocation',N'U') IS NULL OR OBJECT_ID(N'FMS.EstateAsset',N'U') IS NULL OR OBJECT_ID(N'FMS.EstateImport',N'U') IS NULL
   THROW 51001, 'FMS migration receipt exists but tables are missing', 1;
  COMMIT TRANSACTION;
  RETURN;
 END;
 -- Fail if preexisting objects are not accounted for by this migration.
 CREATE TABLE FMS.EstateLocation(
  TenantId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
  Id uniqueidentifier NOT NULL, SiteId uniqueidentifier NOT NULL, ParentId uniqueidentifier NULL,
  Kind varchar(8) COLLATE Latin1_General_100_BIN2 NOT NULL,
  Code nvarchar(80) COLLATE Latin1_General_100_BIN2 NOT NULL, Name nvarchar(200) NOT NULL, TimeZone nvarchar(80) NULL,
  CONSTRAINT PK_FMS_EstateLocation PRIMARY KEY(TenantId,Id),
  CONSTRAINT UQ_FMS_EstateLocation_Site UNIQUE(TenantId,SiteId,Id),
  CONSTRAINT UQ_FMS_EstateLocation_Code UNIQUE(TenantId,Code),
  CONSTRAINT FK_FMS_EstateLocation_Parent FOREIGN KEY(TenantId,SiteId,ParentId) REFERENCES FMS.EstateLocation(TenantId,SiteId,Id),
  CONSTRAINT CK_FMS_EstateLocation_Kind CHECK(
   (Kind='SITE' AND ParentId IS NULL AND SiteId=Id AND TimeZone IS NOT NULL)
   OR (Kind IN ('BUILDING','FLOOR','SPACE') AND ParentId IS NOT NULL AND SiteId<>Id AND TimeZone IS NULL))
 );
 CREATE TABLE FMS.EstateAsset(
  TenantId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL, Id uniqueidentifier NOT NULL,
  SiteId uniqueidentifier NOT NULL, LocationId uniqueidentifier NOT NULL,
  Tag nvarchar(80) COLLATE Latin1_General_100_BIN2 NOT NULL, Name nvarchar(200) NOT NULL, Category nvarchar(200) NOT NULL,
  Status varchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL, Manufacturer nvarchar(200) NULL, Model nvarchar(200) NULL,
  Serial nvarchar(200) NULL, Condition int NULL, Version int NOT NULL,
  CONSTRAINT PK_FMS_EstateAsset PRIMARY KEY(TenantId,Id),
  CONSTRAINT UQ_FMS_EstateAsset_Tag UNIQUE(TenantId,Tag),
  CONSTRAINT FK_FMS_EstateAsset_Location FOREIGN KEY(TenantId,SiteId,LocationId) REFERENCES FMS.EstateLocation(TenantId,SiteId,Id),
  CONSTRAINT CK_FMS_EstateAsset_Status CHECK(Status IN ('ACTIVE','OUT_OF_SERVICE','RETIRED')),
  CONSTRAINT CK_FMS_EstateAsset_Condition CHECK(Condition IS NULL OR Condition BETWEEN 1 AND 5),
  CONSTRAINT CK_FMS_EstateAsset_Version CHECK(Version>0)
 );
 CREATE INDEX IX_FMS_EstateAsset_Site ON FMS.EstateAsset(TenantId,SiteId,Id);
 CREATE TABLE FMS.EstateImport(
  TenantId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  SourceTenant nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL, Digest char(64) NOT NULL,
  LocationCount int NOT NULL, AssetCount int NOT NULL, ActorId nvarchar(200) NOT NULL,
  ImportedUtc datetime2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_FMS_EstateImport_Counts CHECK(LocationCount>0 AND AssetCount>=0)
 );
 INSERT FMS.EstateMigration(Version) VALUES(1);
 COMMIT TRANSACTION;
END TRY
BEGIN CATCH
 IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
 THROW;
END CATCH;
