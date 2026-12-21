-- UBM proposed SQL Server persistence baseline. REVIEW ONLY — not applied or verified on SQL Server.
-- Align core tenant/identity contracts and migration runner before execution. Dedicated schema, no core changes.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF SCHEMA_ID(N'UBM') IS NULL EXEC(N'CREATE SCHEMA UBM AUTHORIZATION dbo');
IF OBJECT_ID(N'UBM.UtilityAccount', N'U') IS NOT NULL THROW 51000, 'UBM baseline already exists; use versioned migrations', 1;

CREATE TABLE UBM.UtilityAccount (
  TenantId nvarchar(128) NOT NULL,
  AccountId nvarchar(128) NOT NULL,
  ProviderId nvarchar(128) NOT NULL,
  AccountNumber nvarchar(128) NOT NULL,
  FacilityId nvarchar(128) NOT NULL,
  UtilityType varchar(32) NOT NULL,
  Unit nvarchar(32) NOT NULL,
  Currency char(3) NOT NULL,
  CurrencyExponent tinyint NOT NULL,
  CreatedUtc datetime2(3) NOT NULL CONSTRAINT DF_UBM_Account_Created DEFAULT SYSUTCDATETIME(),
  Version rowversion NOT NULL,
  CONSTRAINT PK_UBM_Account PRIMARY KEY (TenantId, AccountId),
  CONSTRAINT UQ_UBM_Account_External UNIQUE (TenantId, ProviderId, AccountNumber),
  CONSTRAINT UQ_UBM_Account_Measure UNIQUE (TenantId, AccountId, Unit, Currency, CurrencyExponent),
  CONSTRAINT CK_UBM_Account_Exponent CHECK (CurrencyExponent BETWEEN 0 AND 4),
  CONSTRAINT CK_UBM_Account_Utility CHECK (UtilityType IN ('electricity','gas','water','wastewater','district-heating','district-cooling','propane','oil','solar-export','waste'))
);

CREATE TABLE UBM.SourceDocument (
  TenantId nvarchar(128) NOT NULL,
  DocumentId nvarchar(128) NOT NULL,
  OriginalName nvarchar(255) NOT NULL,
  MediaType varchar(100) NOT NULL,
  Sha256 binary(32) NOT NULL,
  SizeBytes bigint NOT NULL,
  ObjectStorageKey nvarchar(512) NOT NULL,
  ScanStatus varchar(20) NOT NULL,
  UploadedBy nvarchar(128) NOT NULL,
  UploadedUtc datetime2(3) NOT NULL CONSTRAINT DF_UBM_Doc_Created DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_UBM_Doc PRIMARY KEY (TenantId, DocumentId),
  CONSTRAINT UQ_UBM_Doc_Hash UNIQUE (TenantId, Sha256),
  CONSTRAINT CK_UBM_Doc_Size CHECK (SizeBytes > 0),
  CONSTRAINT CK_UBM_Doc_Scan CHECK (ScanStatus IN ('quarantine','clean','rejected'))
);

CREATE TABLE UBM.ExtractionCandidate (
  TenantId nvarchar(128) NOT NULL,
  CandidateId uniqueidentifier NOT NULL,
  DocumentId nvarchar(128) NOT NULL,
  FieldName varchar(64) NOT NULL,
  RawValue nvarchar(4000) NOT NULL,
  SourcePage int NOT NULL,
  SourceExcerpt nvarchar(4000) NOT NULL,
  ExtractionMethod varchar(32) NOT NULL,
  ParserVersion nvarchar(64) NOT NULL,
  Confidence decimal(5,4) NULL,
  CreatedUtc datetime2(3) NOT NULL CONSTRAINT DF_UBM_Extract_Created DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_UBM_Candidate PRIMARY KEY (TenantId, CandidateId),
  CONSTRAINT FK_UBM_Extract_Doc FOREIGN KEY (TenantId, DocumentId) REFERENCES UBM.SourceDocument(TenantId, DocumentId),
  CONSTRAINT CK_UBM_Extract_Page CHECK (SourcePage >= 1),
  CONSTRAINT CK_UBM_Extract_Confidence CHECK (Confidence BETWEEN 0 AND 1)
);

CREATE TABLE UBM.ImportBatch (
  TenantId nvarchar(128) NOT NULL,
  BatchId uniqueidentifier NOT NULL,
  DocumentId nvarchar(128) NULL,
  MappingVersion nvarchar(64) NOT NULL,
  [Status] varchar(20) NOT NULL,
  CreatedBy nvarchar(128) NOT NULL,
  CreatedUtc datetime2(3) NOT NULL CONSTRAINT DF_UBM_Batch_Created DEFAULT SYSUTCDATETIME(),
  Version rowversion NOT NULL,
  CONSTRAINT PK_UBM_Batch PRIMARY KEY (TenantId, BatchId),
  CONSTRAINT FK_UBM_Batch_Doc FOREIGN KEY (TenantId, DocumentId) REFERENCES UBM.SourceDocument(TenantId, DocumentId),
  CONSTRAINT CK_UBM_Batch_Status CHECK ([Status] IN ('staged','committed','partial','rolled-back','failed'))
);

CREATE TABLE UBM.Bill (
  TenantId nvarchar(128) NOT NULL,
  BillId nvarchar(128) NOT NULL,
  AccountId nvarchar(128) NOT NULL,
  InvoiceNumber nvarchar(128) NOT NULL,
  RevisionNo int NOT NULL CONSTRAINT DF_UBM_Bill_Rev DEFAULT 1,
  SupersedesBillId nvarchar(128) NULL,
  SourceDocumentId nvarchar(128) NULL,
  BatchId uniqueidentifier NULL,
  PeriodStart date NOT NULL,
  PeriodEnd date NOT NULL, -- exclusive
  InvoiceDate date NOT NULL,
  DueDate date NOT NULL,
  Quantity decimal(24,8) NOT NULL,
  Unit nvarchar(32) NOT NULL,
  Currency char(3) NOT NULL,
  CurrencyExponent tinyint NOT NULL,
  SubtotalMinor bigint NOT NULL,
  TaxMinor bigint NOT NULL,
  TotalMinor bigint NOT NULL,
  [Status] varchar(16) NOT NULL,
  ApprovedBy nvarchar(128) NULL,
  ApprovedUtc datetime2(3) NULL,
  CreatedUtc datetime2(3) NOT NULL CONSTRAINT DF_UBM_Bill_Created DEFAULT SYSUTCDATETIME(),
  Version rowversion NOT NULL,
  CONSTRAINT PK_UBM_Bill PRIMARY KEY (TenantId, BillId),
  CONSTRAINT UQ_UBM_Bill_Account UNIQUE (TenantId, AccountId, BillId),
  CONSTRAINT UQ_UBM_Bill_Invoice UNIQUE (TenantId, AccountId, InvoiceNumber, RevisionNo),
  CONSTRAINT FK_UBM_Bill_Account FOREIGN KEY (TenantId, AccountId, Unit, Currency, CurrencyExponent) REFERENCES UBM.UtilityAccount(TenantId, AccountId, Unit, Currency, CurrencyExponent),
  CONSTRAINT FK_UBM_Bill_Prior FOREIGN KEY (TenantId, AccountId, SupersedesBillId) REFERENCES UBM.Bill(TenantId, AccountId, BillId),
  CONSTRAINT FK_UBM_Bill_Doc FOREIGN KEY (TenantId, SourceDocumentId) REFERENCES UBM.SourceDocument(TenantId, DocumentId),
  CONSTRAINT FK_UBM_Bill_Batch FOREIGN KEY (TenantId, BatchId) REFERENCES UBM.ImportBatch(TenantId, BatchId),
  CONSTRAINT CK_UBM_Bill_Dates CHECK (PeriodStart < PeriodEnd AND InvoiceDate <= DueDate),
  CONSTRAINT CK_UBM_Bill_Revision CHECK (RevisionNo >= 1 AND (SupersedesBillId IS NULL OR SupersedesBillId <> BillId)),
  CONSTRAINT CK_UBM_Bill_Status CHECK ([Status] IN ('review','approved','rejected','void')),
  CONSTRAINT CK_UBM_Bill_Approval CHECK ([Status] <> 'approved' OR (SourceDocumentId IS NOT NULL AND ApprovedBy IS NOT NULL AND ApprovedUtc IS NOT NULL AND Quantity >= 0 AND CAST(SubtotalMinor AS decimal(38,0))+CAST(TaxMinor AS decimal(38,0))=CAST(TotalMinor AS decimal(38,0))))
);
CREATE INDEX IX_UBM_Bill_Period ON UBM.Bill(TenantId, AccountId, PeriodStart, PeriodEnd);
CREATE INDEX IX_UBM_Bill_Review ON UBM.Bill(TenantId, [Status], InvoiceDate) INCLUDE (AccountId, Currency, TotalMinor);
CREATE UNIQUE INDEX UX_UBM_Bill_Supersedes ON UBM.Bill(TenantId, SupersedesBillId) WHERE SupersedesBillId IS NOT NULL;

CREATE TABLE UBM.ImportRow (
  TenantId nvarchar(128) NOT NULL,
  BatchId uniqueidentifier NOT NULL,
  SourceRow int NOT NULL,
  RawJson nvarchar(max) NOT NULL,
  ErrorCode nvarchar(64) NULL,
  BillId nvarchar(128) NULL,
  CONSTRAINT PK_UBM_ImportRow PRIMARY KEY (TenantId, BatchId, SourceRow),
  CONSTRAINT FK_UBM_Row_Batch FOREIGN KEY (TenantId, BatchId) REFERENCES UBM.ImportBatch(TenantId, BatchId),
  CONSTRAINT FK_UBM_Row_Bill FOREIGN KEY (TenantId, BillId) REFERENCES UBM.Bill(TenantId, BillId),
  CONSTRAINT CK_UBM_Row_No CHECK (SourceRow >= 1),
  CONSTRAINT CK_UBM_Row_Json CHECK (ISJSON(RawJson)=1)
);

CREATE TABLE UBM.AuditEvent (
  TenantId nvarchar(128) NOT NULL,
  EventId uniqueidentifier NOT NULL,
  ActorId nvarchar(128) NOT NULL,
  ActionCode nvarchar(64) NOT NULL,
  EntityId nvarchar(128) NOT NULL,
  Reason nvarchar(500) NULL,
  BeforeJson nvarchar(max) NULL,
  AfterJson nvarchar(max) NULL,
  OccurredUtc datetime2(3) NOT NULL CONSTRAINT DF_UBM_Audit_Created DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_UBM_Audit PRIMARY KEY (TenantId, EventId),
  CONSTRAINT CK_UBM_Audit_Before CHECK (BeforeJson IS NULL OR ISJSON(BeforeJson)=1),
  CONSTRAINT CK_UBM_Audit_After CHECK (AfterJson IS NULL OR ISJSON(AfterJson)=1)
);
CREATE INDEX IX_UBM_Audit_Entity ON UBM.AuditEvent(TenantId, EntityId, OccurredUtc);

CREATE TABLE UBM.ExportBatch (
  TenantId nvarchar(128) NOT NULL,
  ExportId uniqueidentifier NOT NULL,
  Target nvarchar(128) NOT NULL,
  ProfileVersion nvarchar(64) NOT NULL,
  IdempotencyKey nvarchar(128) NOT NULL,
  PayloadSha256 binary(32) NOT NULL,
  PayloadStorageKey nvarchar(512) NOT NULL,
  [Status] varchar(24) NOT NULL,
  ExternalReference nvarchar(128) NULL,
  CreatedUtc datetime2(3) NOT NULL CONSTRAINT DF_UBM_Export_Created DEFAULT SYSUTCDATETIME(),
  Version rowversion NOT NULL,
  CONSTRAINT PK_UBM_Export PRIMARY KEY (TenantId, ExportId),
  CONSTRAINT UQ_UBM_Export_Idempotency UNIQUE (TenantId, Target, IdempotencyKey),
  CONSTRAINT CK_UBM_Export_Status CHECK ([Status] IN ('queued','exported','acknowledged','rejected','reconciled'))
);
CREATE TABLE UBM.ExportBill (
  TenantId nvarchar(128) NOT NULL,
  ExportId uniqueidentifier NOT NULL,
  BillId nvarchar(128) NOT NULL,
  Currency char(3) NOT NULL,
  TotalMinor bigint NOT NULL,
  CONSTRAINT PK_UBM_ExportBill PRIMARY KEY (TenantId, ExportId, BillId),
  CONSTRAINT FK_UBM_ExportBill_Export FOREIGN KEY (TenantId, ExportId) REFERENCES UBM.ExportBatch(TenantId, ExportId),
  CONSTRAINT FK_UBM_ExportBill_Bill FOREIGN KEY (TenantId, BillId) REFERENCES UBM.Bill(TenantId, BillId)
);

COMMIT TRANSACTION;
-- Before production: composite core identity/tenant references and row-level security; storage URI
-- authorization; serializable overlap/idempotency checks; immutable approval/audit procedures;
-- transactional outbox; import rollback policy; migrations and SQL acceptance tests.
