-- Sierra Leone's places now come from OpenStreetMap (provinces and districts, loaded at start because it is in
-- calendar.countries). The 13 districts added before as the DHIS2 demo names them, right under the country, are
-- removed so no district is in the list twice; their DHIS2 codes go with them. The country itself is kept. No
-- campaign used them on a shared environment (DHIS2 campaigns are matched by name again when published).
DELETE FROM calendar_area
WHERE country_key = 'sierra leone' AND level = 2
  AND area_key IN ('sierra leone/bo', 'sierra leone/bombali', 'sierra leone/bonthe', 'sierra leone/kailahun',
                   'sierra leone/kambia', 'sierra leone/kenema', 'sierra leone/koinadugu', 'sierra leone/kono',
                   'sierra leone/moyamba', 'sierra leone/port loko', 'sierra leone/pujehun', 'sierra leone/tonkolili',
                   'sierra leone/western area');
