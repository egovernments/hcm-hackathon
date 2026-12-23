-- V002: source-snapshot tables (schema src). Generated once from allowlist.yml and kept in sync by tests/test_sql_migrations.py.
-- Run as anomaly_admin. No secrets. Worker identifiers are stored ONLY as HMAC pseudonyms (columns *_pseudo / *_ref).
-- Rows are keyed by the SOURCE primary key, so re-importing a snapshot upserts instead of duplicating.

CREATE TABLE IF NOT EXISTS src.import_batch (
  batch_id            uuid PRIMARY KEY,
  status              text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'COMPLETE', 'FAILED')),
  started_at          timestamptz NOT NULL DEFAULT now(),
  finished_at         timestamptz,
  scope_project_ids   text[],
  from_ms             bigint,
  to_ms               bigint,
  max_rows            bigint,
  allowlist_version   integer,
  allowlist_sha256    text,
  pseudonym_key_fp    text,
  source_server_version text,
  row_counts          jsonb,
  rejected_counts     jsonb,
  orphan_report       jsonb,
  note                text
);

CREATE TABLE IF NOT EXISTS src.project_task (
  id text NOT NULL,
  clientreferenceid text,
  tenantid text,
  projectid text,
  projectbeneficiaryid text,
  addressid text,
  status text,
  createdby_pseudo text,
  createdtime bigint,
  lastmodifiedtime bigint,
  clientcreatedtime bigint,
  clientcreatedby_pseudo text,
  isdeleted boolean,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  _batch_id uuid NOT NULL REFERENCES src.import_batch (batch_id),
  _imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_project_task_1 ON src.project_task (projectid, createdtime);
CREATE INDEX IF NOT EXISTS ix_project_task_2 ON src.project_task (createdby_pseudo, clientcreatedtime);
CREATE INDEX IF NOT EXISTS ix_project_task_3 ON src.project_task (projectbeneficiaryid);

CREATE TABLE IF NOT EXISTS src.task_resource (
  id text NOT NULL,
  taskid text,
  productvariantid text,
  quantity bigint,
  isdelivered boolean,
  createdtime bigint,
  lastmodifiedtime bigint,
  isdeleted boolean,
  _batch_id uuid NOT NULL REFERENCES src.import_batch (batch_id),
  _imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_task_resource_1 ON src.task_resource (taskid);

CREATE TABLE IF NOT EXISTS src.address (
  id text NOT NULL,
  latitude double precision,
  longitude double precision,
  locationaccuracy integer,
  type text,
  localitycode text,
  wardcode text,
  _batch_id uuid NOT NULL REFERENCES src.import_batch (batch_id),
  _imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS src.project (
  id text NOT NULL,
  tenantid text,
  projecttypeid text,
  projecttype text,
  projectsubtype text,
  projectnumber text,
  referenceid text,
  parent text,
  projecthierarchy text,
  startdate bigint,
  enddate bigint,
  istaskenabled boolean,
  isdeleted boolean,
  _batch_id uuid NOT NULL REFERENCES src.import_batch (batch_id),
  _imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS src.project_address (
  id text NOT NULL,
  projectid text,
  boundary text,
  boundarytype text,
  _batch_id uuid NOT NULL REFERENCES src.import_batch (batch_id),
  _imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_project_address_1 ON src.project_address (projectid);

CREATE TABLE IF NOT EXISTS src.project_target (
  id text NOT NULL,
  projectid text,
  beneficiarytype text,
  totalno bigint,
  targetno bigint,
  isdeleted boolean,
  _batch_id uuid NOT NULL REFERENCES src.import_batch (batch_id),
  _imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_project_target_1 ON src.project_target (projectid);

CREATE TABLE IF NOT EXISTS src.project_staff (
  id text NOT NULL,
  projectid text,
  staff_pseudo text,
  startdate bigint,
  enddate bigint,
  isdeleted boolean,
  _batch_id uuid NOT NULL REFERENCES src.import_batch (batch_id),
  _imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_project_staff_1 ON src.project_staff (projectid);
CREATE INDEX IF NOT EXISTS ix_project_staff_2 ON src.project_staff (staff_pseudo);

CREATE TABLE IF NOT EXISTS src.project_beneficiary (
  id text NOT NULL,
  tenantid text,
  projectid text,
  beneficiaryid text,
  beneficiaryclientreferenceid text,
  dateofregistration bigint,
  createdby_pseudo text,
  createdtime bigint,
  isdeleted boolean,
  _batch_id uuid NOT NULL REFERENCES src.import_batch (batch_id),
  _imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_project_beneficiary_1 ON src.project_beneficiary (projectid);
CREATE INDEX IF NOT EXISTS ix_project_beneficiary_2 ON src.project_beneficiary (beneficiaryid);

CREATE TABLE IF NOT EXISTS src.stock (
  id text NOT NULL,
  tenantid text,
  facilityid text,
  productvariantid text,
  quantity bigint,
  referenceid text,
  referenceidtype text,
  transactiontype text,
  transactionreason text,
  sender_ref text,
  sendertype text,
  receiver_ref text,
  receivertype text,
  dateofentry bigint,
  campaignnumber text,
  createdby_pseudo text,
  createdtime bigint,
  lastmodifiedtime bigint,
  clientcreatedtime bigint,
  clientcreatedby_pseudo text,
  isdeleted boolean,
  _batch_id uuid NOT NULL REFERENCES src.import_batch (batch_id),
  _imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ix_stock_1 ON src.stock (referenceid, createdtime);

INSERT INTO meta.schema_migrations (version, description) VALUES ('V002', 'src snapshot tables') ON CONFLICT (version) DO NOTHING;
