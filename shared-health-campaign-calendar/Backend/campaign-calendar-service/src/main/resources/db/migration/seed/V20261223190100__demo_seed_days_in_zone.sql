-- DEMO DATA ONLY: campaigns are saved as whole days in CALENDAR_TIMEZONE, but the sample campaigns above were written as
-- whole days in UTC. In any other zone their days were off by one (in Asia/Kolkata each ended a day late), and so were
-- calendar files, emails and match scores. This moves them to the same days in the service's zone. A sample campaign
-- whose dates were changed since is left as it is. With UTC nothing changes.
UPDATE calendar_campaign
   SET start_date = (EXTRACT(EPOCH FROM (to_timestamp(start_date / 1000) AT TIME ZONE 'UTC')
                             AT TIME ZONE '${calendar-timezone}') * 1000)::BIGINT,
       end_date   = (EXTRACT(EPOCH FROM (to_timestamp((end_date + 1) / 1000) AT TIME ZONE 'UTC')
                             AT TIME ZONE '${calendar-timezone}') * 1000)::BIGINT - 1
 WHERE id::text LIKE 'a1000000-0000-4000-8000-0000000000__'
   AND start_date % 86400000 = 0
   AND (end_date + 1) % 86400000 = 0;
