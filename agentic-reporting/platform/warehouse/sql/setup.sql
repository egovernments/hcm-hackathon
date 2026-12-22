-- Run by setup.sh as warehouse_admin. Safe to run again. People, roles, grants and row policies are NOT here: platform/access makes those.
CREATE DATABASE IF NOT EXISTS campaign COMMENT 'Made-up campaign data, one table per Parquet dataset';
CREATE DATABASE IF NOT EXISTS staging COMMENT 'Tables while they load. Nobody is given access';
CREATE DATABASE IF NOT EXISTS uploads COMMENT 'Tables made from files people brought in';
-- Limits for every signed-in person. CONST and MIN/MAX: a query can ask for less, never for more (0 would mean no limit, so the lowest is 1). readonly 2 = read only, but harmless settings may be set (desktop tools need that).
-- Never CREATE OR REPLACE this profile: users point at it by its hidden id, and a replaced one leaves them with no limits at all.
CREATE SETTINGS PROFILE IF NOT EXISTS person_limits;
ALTER SETTINGS PROFILE person_limits SETTINGS
  readonly = 2 CONST,
  max_execution_time = 20 MIN 1 MAX 20, timeout_overflow_mode = 'throw' CONST,
  max_result_rows = 10000 MIN 1 MAX 10000, max_result_bytes = 50000000 MIN 1 MAX 50000000, result_overflow_mode = 'break' CONST,
  max_memory_usage = 1000000000 MIN 1 MAX 1000000000, max_threads = 4 MIN 1 MAX 4,
  max_concurrent_queries_for_user = 3 CONST,
  max_rows_to_read = 200000000 CONST, max_bytes_to_read = 20000000000 CONST,
  allow_ddl = 0 CONST, allow_introspection_functions = 0 CONST;
