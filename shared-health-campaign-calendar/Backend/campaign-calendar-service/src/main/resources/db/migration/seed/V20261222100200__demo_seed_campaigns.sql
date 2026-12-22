-- DEMO DATA ONLY (loaded with the "demo" Spring profile). Tenant "mz", hierarchy ADMIN,
-- check level District. Boundary codes and campaign names are made up for testing.
--
-- What the seed shows (dates are 2027, UTC):
--   SMC Round 1 (HCM)          Moma + Angoche     cycles 1-5 Feb and 1-5 Mar
--   Polio NID (HCM)            Moma + Mogovolas   3-8 Feb   -> CLASH with SMC in Moma
--   Vitamin A (DHIS2)          Angoche            4-10 Feb  -> COMBINE with SMC (combinable pair)
--   Measles-Rubella (CSV)      Quelimane          1-10 Mar
--   Deworming (MANUAL)         Quelimane          18-22 Mar -> COMBINE_WITHIN_WINDOW with Measles-Rubella
--   Bednet distribution (HCM)  Pemba              Apr       -> nothing nearby
--   Polio mop-up (HCM, DRAFT)  Moma               Feb       -> ignored by checks (draft)
--   IRS (HCM, CANCELLED)       Nicoadala          Feb       -> ignored by checks (cancelled)

CREATE OR REPLACE FUNCTION pg_temp.cc_ms(ts TEXT) RETURNS BIGINT
    LANGUAGE sql IMMUTABLE AS $$ SELECT (EXTRACT(EPOCH FROM ts::timestamptz) * 1000)::BIGINT $$;

INSERT INTO calendar_campaign (id, tenant_id, source_system, external_id, campaign_number, name, project_type,
                               organisation_name, hierarchy_type, status, start_date, end_date,
                               additional_details, created_time, last_modified_time)
VALUES
 ('a1000000-0000-4000-8000-000000000001', 'mz', 'HCM', 'hcm-demo-smc-r1', 'CMP-2027-01-01-000101',
  'SMC Round 1 - Nampula', 'SMC', 'Ministry of Health', 'ADMIN', 'PLANNED',
  pg_temp.cc_ms('2027-02-01 00:00:00+00'), pg_temp.cc_ms('2027-03-05 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-01 00:00:00+00'), pg_temp.cc_ms('2026-12-01 00:00:00+00')),

 ('a1000000-0000-4000-8000-000000000002', 'mz', 'HCM', 'hcm-demo-polio-nid', 'CMP-2027-01-01-000102',
  'Polio NID - Nampula', 'POLIO', 'WHO', 'ADMIN', 'PLANNED',
  pg_temp.cc_ms('2027-02-03 00:00:00+00'), pg_temp.cc_ms('2027-02-08 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-02 00:00:00+00'), pg_temp.cc_ms('2026-12-02 00:00:00+00')),

 ('a1000000-0000-4000-8000-000000000003', 'mz', 'DHIS2', 'dhis2-demo-vita-01', NULL,
  'Vitamin A Supplementation - Angoche', 'VITAMIN_A', 'UNICEF', 'ADMIN', 'PLANNED',
  pg_temp.cc_ms('2027-02-04 00:00:00+00'), pg_temp.cc_ms('2027-02-10 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-03 00:00:00+00'), pg_temp.cc_ms('2026-12-03 00:00:00+00')),

 ('a1000000-0000-4000-8000-000000000004', 'mz', 'CSV', 'csv-demo-mr-01', NULL,
  'Measles-Rubella Catch-up - Quelimane', 'MEASLES_RUBELLA', 'Gavi partner NGO', 'ADMIN', 'PLANNED',
  pg_temp.cc_ms('2027-03-01 00:00:00+00'), pg_temp.cc_ms('2027-03-10 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-04 00:00:00+00'), pg_temp.cc_ms('2026-12-04 00:00:00+00')),

 ('a1000000-0000-4000-8000-000000000005', 'mz', 'MANUAL', 'manual-demo-deworm-01', NULL,
  'School Deworming - Quelimane', 'DEWORMING', 'Local NGO', 'ADMIN', 'PLANNED',
  pg_temp.cc_ms('2027-03-18 00:00:00+00'), pg_temp.cc_ms('2027-03-22 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-05 00:00:00+00'), pg_temp.cc_ms('2026-12-05 00:00:00+00')),

 ('a1000000-0000-4000-8000-000000000006', 'mz', 'HCM', 'hcm-demo-llin-01', 'CMP-2027-01-01-000106',
  'Bednet Distribution - Pemba', 'LLIN', 'Ministry of Health', 'ADMIN', 'PLANNED',
  pg_temp.cc_ms('2027-04-05 00:00:00+00'), pg_temp.cc_ms('2027-04-20 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-06 00:00:00+00'), pg_temp.cc_ms('2026-12-06 00:00:00+00')),

 ('a1000000-0000-4000-8000-000000000007', 'mz', 'HCM', 'hcm-demo-polio-mopup', 'CMP-2027-01-01-000107',
  'Polio Mop-up - Moma (draft)', 'POLIO', 'WHO', 'ADMIN', 'DRAFT',
  pg_temp.cc_ms('2027-02-01 00:00:00+00'), pg_temp.cc_ms('2027-02-04 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-07 00:00:00+00'), pg_temp.cc_ms('2026-12-07 00:00:00+00')),

 ('a1000000-0000-4000-8000-000000000008', 'mz', 'HCM', 'hcm-demo-irs-01', 'CMP-2027-01-01-000108',
  'Indoor Residual Spraying - Nicoadala (cancelled)', 'IRS', 'PMI', 'ADMIN', 'CANCELLED',
  pg_temp.cc_ms('2027-02-01 00:00:00+00'), pg_temp.cc_ms('2027-02-20 23:59:59.999+00'),
  '{"demo": true}', pg_temp.cc_ms('2026-12-08 00:00:00+00'), pg_temp.cc_ms('2026-12-08 00:00:00+00'))
ON CONFLICT (tenant_id, source_system, external_id) DO NOTHING;

-- Boundaries at every level, the way HCM sends them. Only District is compared.
INSERT INTO calendar_campaign_boundary (campaign_id, boundary_code, boundary_type) VALUES
 ('a1000000-0000-4000-8000-000000000001', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000001', 'MZ_NAMPULA', 'Province'),
 ('a1000000-0000-4000-8000-000000000001', 'MZ_NAMPULA_MOMA', 'District'),
 ('a1000000-0000-4000-8000-000000000001', 'MZ_NAMPULA_MOMA_CHALAUA', 'Locality'),
 ('a1000000-0000-4000-8000-000000000001', 'MZ_NAMPULA_ANGOCHE', 'District'),
 ('a1000000-0000-4000-8000-000000000001', 'MZ_NAMPULA_ANGOCHE_NAMETORIA', 'Locality'),

 ('a1000000-0000-4000-8000-000000000002', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000002', 'MZ_NAMPULA', 'Province'),
 ('a1000000-0000-4000-8000-000000000002', 'MZ_NAMPULA_MOMA', 'District'),
 ('a1000000-0000-4000-8000-000000000002', 'MZ_NAMPULA_MOGOVOLAS', 'District'),

 ('a1000000-0000-4000-8000-000000000003', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000003', 'MZ_NAMPULA', 'Province'),
 ('a1000000-0000-4000-8000-000000000003', 'MZ_NAMPULA_ANGOCHE', 'District'),

 ('a1000000-0000-4000-8000-000000000004', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000004', 'MZ_ZAMBEZIA', 'Province'),
 ('a1000000-0000-4000-8000-000000000004', 'MZ_ZAMBEZIA_QUELIMANE', 'District'),

 ('a1000000-0000-4000-8000-000000000005', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000005', 'MZ_ZAMBEZIA', 'Province'),
 ('a1000000-0000-4000-8000-000000000005', 'MZ_ZAMBEZIA_QUELIMANE', 'District'),

 ('a1000000-0000-4000-8000-000000000006', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000006', 'MZ_CABO_DELGADO', 'Province'),
 ('a1000000-0000-4000-8000-000000000006', 'MZ_CABO_DELGADO_PEMBA', 'District'),

 ('a1000000-0000-4000-8000-000000000007', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000007', 'MZ_NAMPULA', 'Province'),
 ('a1000000-0000-4000-8000-000000000007', 'MZ_NAMPULA_MOMA', 'District'),

 ('a1000000-0000-4000-8000-000000000008', 'MZ', 'Country'),
 ('a1000000-0000-4000-8000-000000000008', 'MZ_ZAMBEZIA', 'Province'),
 ('a1000000-0000-4000-8000-000000000008', 'MZ_ZAMBEZIA_NICOADALA', 'District')
ON CONFLICT (campaign_id, boundary_code) DO NOTHING;

-- SMC delivers in two cycles; the others use their whole campaign window.
INSERT INTO calendar_campaign_window (campaign_id, seq, start_date, end_date) VALUES
 ('a1000000-0000-4000-8000-000000000001', 1, pg_temp.cc_ms('2027-02-01 00:00:00+00'), pg_temp.cc_ms('2027-02-05 23:59:59.999+00')),
 ('a1000000-0000-4000-8000-000000000001', 2, pg_temp.cc_ms('2027-03-01 00:00:00+00'), pg_temp.cc_ms('2027-03-05 23:59:59.999+00'))
ON CONFLICT (campaign_id, seq) DO NOTHING;
