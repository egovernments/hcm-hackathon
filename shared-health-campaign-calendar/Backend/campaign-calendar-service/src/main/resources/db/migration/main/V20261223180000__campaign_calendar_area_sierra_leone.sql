-- Sierra Leone's districts as the DHIS2 demo (play.im.dhis2.org) names them: the country and its 13 districts.
-- Campaigns added from DHIS2 (POST /v1/connectors/dhis2/_publish) have their places rolled up to these districts,
-- so they get country "sierra leone" and are compared with HCM's and partners' campaigns there. The DHIS2
-- organisation unit ids are kept as codes (hierarchy DHIS2). Places already in the list are kept.

INSERT INTO calendar_area (area_key, name, name_key, level, level_name, parent_key, country_key, display_path, created_time) VALUES
('sierra leone', 'Sierra Leone', 'sierra leone', 1, 'Country', NULL, 'sierra leone', 'Sierra Leone', 1798002000000),
('sierra leone/bo', 'Bo', 'bo', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Bo', 1798002000000),
('sierra leone/bombali', 'Bombali', 'bombali', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Bombali', 1798002000000),
('sierra leone/bonthe', 'Bonthe', 'bonthe', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Bonthe', 1798002000000),
('sierra leone/kailahun', 'Kailahun', 'kailahun', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Kailahun', 1798002000000),
('sierra leone/kambia', 'Kambia', 'kambia', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Kambia', 1798002000000),
('sierra leone/kenema', 'Kenema', 'kenema', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Kenema', 1798002000000),
('sierra leone/koinadugu', 'Koinadugu', 'koinadugu', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Koinadugu', 1798002000000),
('sierra leone/kono', 'Kono', 'kono', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Kono', 1798002000000),
('sierra leone/moyamba', 'Moyamba', 'moyamba', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Moyamba', 1798002000000),
('sierra leone/port loko', 'Port Loko', 'port loko', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Port Loko', 1798002000000),
('sierra leone/pujehun', 'Pujehun', 'pujehun', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Pujehun', 1798002000000),
('sierra leone/tonkolili', 'Tonkolili', 'tonkolili', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Tonkolili', 1798002000000),
('sierra leone/western area', 'Western Area', 'western area', 2, 'District', 'sierra leone', 'sierra leone', 'Sierra Leone / Western Area', 1798002000000)
ON CONFLICT (area_key) DO NOTHING;

INSERT INTO calendar_area_alias (hierarchy_type, code, area_key) VALUES
('DHIS2', 'ImspTQPwCqd', 'sierra leone'),
('DHIS2', 'O6uvpzGd5pu', 'sierra leone/bo'),
('DHIS2', 'fdc6uOvgoji', 'sierra leone/bombali'),
('DHIS2', 'lc3eMKXaEfw', 'sierra leone/bonthe'),
('DHIS2', 'jUb8gELQApl', 'sierra leone/kailahun'),
('DHIS2', 'PMa2VCrupOd', 'sierra leone/kambia'),
('DHIS2', 'kJq2mPyFEHo', 'sierra leone/kenema'),
('DHIS2', 'qhqAxPSTUXp', 'sierra leone/koinadugu'),
('DHIS2', 'Vth0fbpFcsO', 'sierra leone/kono'),
('DHIS2', 'jmIPBj66vD6', 'sierra leone/moyamba'),
('DHIS2', 'TEQlaapDQoK', 'sierra leone/port loko'),
('DHIS2', 'bL4ooGhyHRQ', 'sierra leone/pujehun'),
('DHIS2', 'eIQbndfxQMb', 'sierra leone/tonkolili'),
('DHIS2', 'at6UHUQatSo', 'sierra leone/western area')
ON CONFLICT (hierarchy_type, code) DO NOTHING;
