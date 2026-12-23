-- Report files for the db file store: a file row and its chunks, written in one transaction. A run also names the attempt that holds it.
CREATE TABLE report_file (
    id           uuid PRIMARY KEY,
    tenant_id    text NOT NULL,
    file_name    text NOT NULL,
    content_type text NOT NULL,
    chunks       integer NOT NULL CHECK (chunks >= 0),
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE report_file_chunk (
    file_id uuid NOT NULL REFERENCES report_file (id) ON DELETE CASCADE,
    seq     integer NOT NULL CHECK (seq >= 0),
    data    bytea NOT NULL,
    PRIMARY KEY (file_id, seq)
);

ALTER TABLE report_run ADD COLUMN attempt_id uuid;
