-- Apply after 001. Dedicated publisher principal, never the web API identity.
SET XACT_ABORT ON;
GO
BEGIN TRY
 BEGIN TRAN;
 IF COL_LENGTH(N'privacy.IncidentOutbox',N'LeaseId') IS NULL
  ALTER TABLE privacy.IncidentOutbox ADD LeaseId uniqueidentifier NULL,LeaseUntil datetime2(3) NULL,
    Attempts int NOT NULL CONSTRAINT DF_PrivacyOutbox_Attempts DEFAULT 0,
    NextAttemptAt datetime2(3) NOT NULL CONSTRAINT DF_PrivacyOutbox_Next DEFAULT SYSUTCDATETIME(),
    DeadLetteredAt datetime2(3) NULL;
 IF DATABASE_PRINCIPAL_ID(N'ruby_privacy_publisher') IS NULL CREATE ROLE ruby_privacy_publisher AUTHORIZATION dbo;
 COMMIT;
END TRY
BEGIN CATCH
 IF XACT_STATE()<>0 ROLLBACK;
 THROW;
END CATCH
GO
CREATE OR ALTER PROCEDURE privacy.ClaimOutbox
 @TenantId uniqueidentifier,@Limit int=25,@LeaseSeconds int=60
AS
BEGIN
 SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @TenantId IS NULL OR @Limit IS NULL OR @Limit<1 OR @Limit>100 OR @LeaseSeconds IS NULL OR @LeaseSeconds<15 OR @LeaseSeconds>900
  THROW 51000,'Invalid outbox claim.',1;
 DECLARE @Now datetime2(3)=SYSUTCDATETIME();
 DECLARE @Claimed TABLE(EventId uniqueidentifier,TenantId uniqueidentifier,IncidentId uniqueidentifier,Sequence int,
  EventType varchar(50),Payload nvarchar(max),LeaseId uniqueidentifier,Attempts int);
 BEGIN TRY
  BEGIN TRAN;
  -- Expired final-attempt leases cannot remain stranded indefinitely.
  UPDATE privacy.IncidentOutbox SET DeadLetteredAt=@Now,LeaseId=NULL,LeaseUntil=NULL
    WHERE TenantId=@TenantId AND PublishedAt IS NULL AND DeadLetteredAt IS NULL AND Attempts>=8
      AND (LeaseUntil IS NULL OR LeaseUntil<=@Now);
  ;WITH candidates AS (
   SELECT TOP(@Limit) * FROM privacy.IncidentOutbox WITH(UPDLOCK,HOLDLOCK)
    WHERE TenantId=@TenantId AND PublishedAt IS NULL AND DeadLetteredAt IS NULL
      AND Attempts<8 AND NextAttemptAt<=@Now AND (LeaseUntil IS NULL OR LeaseUntil<=@Now)
    ORDER BY OccurredAt,EventId
  )
  UPDATE candidates SET LeaseId=NEWID(),LeaseUntil=DATEADD(second,@LeaseSeconds,@Now),Attempts=Attempts+1
    OUTPUT inserted.EventId,inserted.TenantId,inserted.IncidentId,inserted.Sequence,inserted.EventType,inserted.Payload,inserted.LeaseId,inserted.Attempts INTO @Claimed;
  COMMIT;
  SELECT * FROM @Claimed;
 END TRY
 BEGIN CATCH
  IF XACT_STATE()<>0 ROLLBACK;
  THROW;
 END CATCH;
END
GO
CREATE OR ALTER PROCEDURE privacy.CompleteOutbox
 @TenantId uniqueidentifier,@EventId uniqueidentifier,@LeaseId uniqueidentifier,@Delivered bit
AS
BEGIN
 SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @TenantId IS NULL OR @EventId IS NULL OR @LeaseId IS NULL OR @Delivered IS NULL THROW 51000,'Invalid outbox receipt.',1;
 DECLARE @Now datetime2(3)=SYSUTCDATETIME(),@Applied int;
 -- Lease token + tenant prevents a stale or foreign worker acknowledging another lease.
 UPDATE privacy.IncidentOutbox
  SET PublishedAt=CASE WHEN @Delivered=1 THEN @Now ELSE NULL END,
      DeadLetteredAt=CASE WHEN @Delivered=0 AND Attempts>=8 THEN @Now ELSE NULL END,
      NextAttemptAt=CASE WHEN @Delivered=0 THEN DATEADD(second,CONVERT(int,15*POWER(2,Attempts-1)),@Now) ELSE NextAttemptAt END,
      LeaseId=NULL,LeaseUntil=NULL
 WHERE TenantId=@TenantId AND EventId=@EventId AND LeaseId=@LeaseId AND LeaseUntil>@Now AND PublishedAt IS NULL AND DeadLetteredAt IS NULL;
 SET @Applied=@@ROWCOUNT;
 SELECT CONVERT(bit,@Applied) AS Applied;
END
GO
DENY SELECT,INSERT,UPDATE,DELETE ON SCHEMA::privacy TO ruby_privacy_publisher;
GRANT EXECUTE ON privacy.ClaimOutbox TO ruby_privacy_publisher;
GRANT EXECUTE ON privacy.CompleteOutbox TO ruby_privacy_publisher;
GO
