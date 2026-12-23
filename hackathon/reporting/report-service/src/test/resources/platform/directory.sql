CREATE SCHEMA north;
CREATE SCHEMA south;
CREATE SCHEMA bare;
DO $$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['north', 'south'] LOOP
    EXECUTE format('CREATE TABLE %I.individual (id varchar, useruuid varchar, tenantid varchar, isdeleted boolean)', s);
    EXECUTE format('CREATE TABLE %I.eg_hrms_employee (uuid varchar, tenantid varchar, active boolean)', s);
    EXECUTE format('CREATE TABLE %I.eg_hrms_jurisdiction (uuid varchar, employeeid varchar, boundary varchar, boundarytype varchar, tenantid varchar, isactive boolean)', s);
    EXECUTE format('CREATE TABLE %I.eg_user (id bigint, uuid character(36), tenantid varchar, active boolean)', s);
    EXECUTE format('CREATE TABLE %I.eg_userrole_v1 (role_code varchar, role_tenantid varchar, user_id bigint, user_tenantid varchar)', s);
  END LOOP;
END $$;

INSERT INTO north.eg_user VALUES
  (1, '00000000-0000-4000-8000-000000000001', 'north', true), (2, '00000000-0000-4000-8000-000000000002', 'north', true),
  (3, '00000000-0000-4000-8000-000000000003', 'north', false), (4, '00000000-0000-4000-8000-000000000004', 'north', true),
  (5, '00000000-0000-4000-8000-000000000005', 'north', true), (6, '00000000-0000-4000-8000-000000000006', 'north', true);
INSERT INTO north.individual SELECT 'ind-' || id, uuid, tenantid, false FROM north.eg_user WHERE id <> 4;
INSERT INTO north.eg_hrms_employee SELECT id, tenantid, id <> 'ind-3' FROM north.individual;
INSERT INTO north.eg_hrms_jurisdiction VALUES
  ('j1', 'ind-1', 'OTHER_LAND_CODE', 'Country', 'north', true), ('j2', 'ind-2', 'N_D1', 'LGA', 'north', true),
  ('j2x', 'ind-2', 'N_D2', 'LGA', 'north', false), ('j3', 'ind-3', 'N_LAND', 'Country', 'north', true),
  ('j5', 'ind-5', 'COUNTRY_WIDE', 'COUNTRY', 'north', true), ('j6', 'ind-6', 'ELSEWHERE', 'LGA', 'north', true);
INSERT INTO north.eg_userrole_v1 VALUES
  ('NATIONAL_SUPERVISOR', 'north', 1, 'north'), ('DISTRICT_SUPERVISOR', 'north', 2, 'north'),
  ('NATIONAL_SUPERVISOR', 'south', 2, 'north'), ('NATIONAL_SUPERVISOR', 'north', 3, 'north'),
  ('NATIONAL_SUPERVISOR', 'north', 4, 'north'), ('HEALTH_FACILITY_SUPERVISOR', 'north', 5, 'north'),
  ('DISTRICT_SUPERVISOR', 'north', 6, 'north');

INSERT INTO south.eg_user VALUES (1, '00000000-0000-4000-8000-000000000101', 'south', true);
INSERT INTO south.individual VALUES ('ind-1', '00000000-0000-4000-8000-000000000101', 'south', false);
INSERT INTO south.eg_hrms_employee VALUES ('ind-1', 'south', true);
INSERT INTO south.eg_hrms_jurisdiction VALUES ('j1', 'ind-1', 'S_LAND', 'Country', 'south', true);
INSERT INTO south.eg_userrole_v1 VALUES ('FIELD_WORKER', 'south', 1, 'south');

INSERT INTO north.individual VALUES
  ('ind-7', '00000000-0000-4000-8000-000000000007', 'north', false), ('ind-8', '00000000-0000-4000-8000-000000000008', 'north', false);
INSERT INTO north.eg_hrms_employee VALUES ('ind-7', 'north', true), ('ind-8', 'north', true);
INSERT INTO north.eg_hrms_jurisdiction VALUES
  ('j7a', 'ind-7', 'N_P1', 'State', 'north', true), ('j7b', 'ind-7', 'N_D2', 'LGA', 'north', true),
  ('j8a', 'ind-8', 'N_D2', 'LGA', 'north', true), ('j8b', 'ind-8', 'N_D1', 'LGA', 'north', true);
