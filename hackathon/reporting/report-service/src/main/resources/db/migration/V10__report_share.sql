-- Who a run was sent to, by a share or by its schedule. A row lets the recipient open the run while their own scope covers it.
CREATE TABLE report_share (
    id             uuid NOT NULL,
    tenant_id      text NOT NULL,
    run_id         uuid NOT NULL REFERENCES report_run (id),
    recipient_uuid uuid NOT NULL,
    shared_by      uuid NOT NULL,
    created_at     timestamptz NOT NULL,
    PRIMARY KEY (id, recipient_uuid)
);

CREATE INDEX report_share_recipient ON report_share (tenant_id, run_id, recipient_uuid);
