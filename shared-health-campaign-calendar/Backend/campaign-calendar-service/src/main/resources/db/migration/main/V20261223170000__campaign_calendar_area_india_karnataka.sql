-- India / Karnataka from HCM's boundary export for tenant kb (hierarchy ADMIN, ADMIN-boundaries-kb.csv), down to
-- its district level (LGA): the country, the state and its 21 LGAs, with their HCM codes. Campaigns HCM sends with
-- these codes (INA, IN_KA, IN_KA_001, ...) get India as their country; deeper codes (wards and below) count as their
-- LGA. Places already in the list are kept.

INSERT INTO calendar_area (area_key, name, name_key, level, level_name, parent_key, country_key, display_path, created_time) VALUES
('india', 'India', 'india', 1, 'Country', NULL, 'india', 'India', 1798002000000),
('india/karnataka', 'Karnataka', 'karnataka', 2, 'State', 'india', 'india', 'India / Karnataka', 1798002000000),
('india/karnataka/bangalore', 'Bangalore', 'bangalore', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Bangalore', 1798002000000),
('india/karnataka/bellary', 'Bellary', 'bellary', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Bellary', 1798002000000),
('india/karnataka/bellary north', 'Bellary North', 'bellary north', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Bellary North', 1798002000000),
('india/karnataka/chikmagalur', 'Chikmagalur', 'chikmagalur', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Chikmagalur', 1798002000000),
('india/karnataka/chitradurga', 'Chitradurga', 'chitradurga', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Chitradurga', 1798002000000),
('india/karnataka/chitradurga east', 'Chitradurga East', 'chitradurga east', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Chitradurga East', 1798002000000),
('india/karnataka/chitradurga north', 'Chitradurga North', 'chitradurga north', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Chitradurga North', 1798002000000),
('india/karnataka/chitradurga south', 'Chitradurga South', 'chitradurga south', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Chitradurga South', 1798002000000),
('india/karnataka/davanagere', 'Davanagere', 'davanagere', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Davanagere', 1798002000000),
('india/karnataka/davanagere north', 'Davanagere North', 'davanagere north', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Davanagere North', 1798002000000),
('india/karnataka/davanagere south', 'Davanagere South', 'davanagere south', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Davanagere South', 1798002000000),
('india/karnataka/gadag', 'Gadag', 'gadag', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Gadag', 1798002000000),
('india/karnataka/gadag north', 'Gadag North', 'gadag north', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Gadag North', 1798002000000),
('india/karnataka/haveri', 'Haveri', 'haveri', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Haveri', 1798002000000),
('india/karnataka/koppal', 'Koppal', 'koppal', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Koppal', 1798002000000),
('india/karnataka/koppal east', 'Koppal East', 'koppal east', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Koppal East', 1798002000000),
('india/karnataka/koppal north', 'Koppal North', 'koppal north', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Koppal North', 1798002000000),
('india/karnataka/koppal south', 'Koppal South', 'koppal south', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Koppal South', 1798002000000),
('india/karnataka/koppal west', 'Koppal West', 'koppal west', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Koppal West', 1798002000000),
('india/karnataka/tumkur ii', 'Tumkur II', 'tumkur ii', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Tumkur II', 1798002000000),
('india/karnataka/tumkur north', 'Tumkur North', 'tumkur north', 3, 'LGA', 'india/karnataka', 'india', 'India / Karnataka / Tumkur North', 1798002000000)
ON CONFLICT (area_key) DO NOTHING;

-- HCM's codes for these places (hierarchy ADMIN).
INSERT INTO calendar_area_alias (hierarchy_type, code, area_key) VALUES
('ADMIN', 'INA', 'india'),
('ADMIN', 'IN_KA', 'india/karnataka'),
('ADMIN', 'IN_KA_001', 'india/karnataka/bangalore'),
('ADMIN', 'IN_KA_002', 'india/karnataka/tumkur ii'),
('ADMIN', 'IN_KA_004', 'india/karnataka/davanagere'),
('ADMIN', 'IN_KA_005', 'india/karnataka/chitradurga'),
('ADMIN', 'IN_KA_008', 'india/karnataka/tumkur north'),
('ADMIN', 'IN_KA_009', 'india/karnataka/koppal'),
('ADMIN', 'IN_KA_012', 'india/karnataka/koppal north'),
('ADMIN', 'IN_KA_014', 'india/karnataka/gadag'),
('ADMIN', 'IN_KA_016', 'india/karnataka/chikmagalur'),
('ADMIN', 'IN_KA_018', 'india/karnataka/davanagere north'),
('ADMIN', 'IN_KA_020', 'india/karnataka/gadag north'),
('ADMIN', 'IN_KA_022', 'india/karnataka/chitradurga north'),
('ADMIN', 'IN_KA_024', 'india/karnataka/davanagere south'),
('ADMIN', 'IN_KA_026', 'india/karnataka/chitradurga south'),
('ADMIN', 'IN_KA_027', 'india/karnataka/koppal south'),
('ADMIN', 'IN_KA_029', 'india/karnataka/haveri'),
('ADMIN', 'IN_KA_032', 'india/karnataka/bellary'),
('ADMIN', 'IN_KA_034', 'india/karnataka/chitradurga east'),
('ADMIN', 'IN_KA_036', 'india/karnataka/koppal east'),
('ADMIN', 'IN_KA_038', 'india/karnataka/bellary north'),
('ADMIN', 'IN_KA_040', 'india/karnataka/koppal west')
ON CONFLICT (hierarchy_type, code) DO NOTHING;

-- India's levels are named State and LGA, so overlap checks run at its LGA level.
INSERT INTO calendar_clash_setting (tenant_id, check_boundary_type, window_days, flag_from_pct, strong_from_pct, busy_area_campaigns,
                                   place_weight, dates_weight, type_weight)
SELECT 'india', 'LGA', window_days, flag_from_pct, strong_from_pct, busy_area_campaigns, place_weight, dates_weight, type_weight
FROM calendar_clash_setting WHERE tenant_id = 'default'
ON CONFLICT (tenant_id) DO NOTHING;
