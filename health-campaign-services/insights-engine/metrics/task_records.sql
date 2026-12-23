-- One clean row per row of project_task_entity, from the campaign's start to the
-- day. Any metric that reads FROM task_records or placed_records gets this query
-- in front of it, so every rule cleans the data the same way.
--   FINAL: an edited record is stored again, and only the newest version counts.
--   task_id: one visit can have several rows (one per product), so count task_id, not rows.
--   child: individual_id is empty when the pipeline didn't find the person, so fall
--     back to the beneficiary, then the task. Otherwise they'd all count as one child.
--   vaccinated: the statuses are a campaign setting, because VISITED means vaccinated
--     in some campaigns and not treated in others.
--   refused: polio campaigns store ADMINISTRATION_FAILED with a reason instead of
--     BENEFICIARY_REFUSED. Same definition as the pipeline's missed children table.
--   recorded_at: created_time is the time on the device, in milliseconds.
--   selected_code: the carré selected in the app, at the campaign's carré level.
--   poor_gps: the reading was worse than the campaign's maxGpsAccuracyMetres, so
--     its lon and lat are 0, the same as no GPS. An accuracy of 0 means the app
--     didn't report one; those points are kept.
SELECT
  task_id, user_name, task_dates,
  multiIf(individual_id != '', individual_id,
          project_beneficiary_client_reference_id != '', project_beneficiary_client_reference_id,
          task_id) AS child,
  administration_status IN {vaccinatedStatuses:Array(String)} AND delivered_to = 'INDIVIDUAL' AS vaccinated,
  administration_status = 'BENEFICIARY_REFUSED' OR (administration_status = 'ADMINISTRATION_FAILED'
    AND JSONExtractString(arrayFirst(f -> JSONExtractString(f, 'key') = 'reason',
                                     JSONExtractArrayRaw(additional_details, 'fields')), 'value') = 'REFUSED') AS refused,
  fromUnixTimestamp64Milli(created_time, 'UTC') AS recorded_at,
  [level_one_code, level_two_code, level_three_code, level_four_code, level_five_code,
   level_six_code, level_seven_code, level_eight_code, level_nine_code][{carreLevel:UInt8}] AS selected_code,
  location_accuracy > {maxGpsAccuracyMetres:Float64} AS poor_gps,
  if(poor_gps, 0, longitude) AS lon,
  if(poor_gps, 0, latitude) AS lat
FROM project_task_entity FINAL
WHERE tenant_id = {tenant:String}
  AND campaign_number = {campaign:String}
  AND task_dates BETWEEN {startDate:Date} AND {day:Date}
