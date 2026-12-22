# Data engineer plan

Read `00-shared-context.md` and `data-context.md` first. You give the backend clean, documented data.

## Views (in `analytics`, every one with `tenant_id` and campaign)
| View | Likely source | Contents |
| --- | --- | --- |
| `rpt_area_names` | `boundary_hierarchy_localization_dim` | area code, English name |
| `rpt_areas` | `dm_campaign_hierarchy` | area level, code, parent level codes |
| `rpt_distribution_daily` | `dm_smc_administered_by_beneficiary` (successful, delivered to individual) | level codes, date, cycle, gender, age, administered, quantity |
| `rpt_targets` | `dm_targets_base` | level, code, target type, target |
| `rpt_registration` | `dm_household_registry` | level codes, household, members, children, date, cycle |
| `rpt_stock_movements` | `stock_entity`, linked through the project (see data context) | user, time, event and transaction type, sender, receiver, physical count, bales, waybill quantity |
| `rpt_stock_in_hand` | to build from stock transactions | one row per health facility and user (columns below) |
| `rpt_user_access` | `project_staff_entity` | user ID, role, area codes; not deleted |
| `rpt_smc_child_delivery` | `project_task_entity`, `project_beneficiary_entity`, `stg_individual` | one row per child and dose |

Child delivery columns: LGA, Ward, Health Facility, Community, Username, Task Dates, Product Name, Latitude, Longitude, Administration Status, Cycle, Child Name, Household Head Name, Beneficiary ID, Quantity Administered, Gender, Age, Redose.

Stock-in-hand columns: country, state, LGA, ward, health facility, user name, name of user, and for each of SPAQ 1 and SPAQ 2: received, administered, returned, stock in hand. User name and name of user are restricted. Confirm the stock-in-hand formula; do not assume it is received minus administered minus returned.

Verify each source; these are starting points, not confirmed.

## Rules
- Keep area codes; permissions filter on them.
- Keep targets and deliveries apart, and do not calculate percentages in views.
- Names, IDs, phone numbers and location appear only in restricted columns that a report needs.
- The child list source is large: load it once, filtered to the demo campaign.

## Stages
| Stage | Do | Output | Done when |
| --- | --- | --- | --- |
| 1 | Area names, areas, distribution, targets | 4 views | Totals match a direct query |
| 2 | Column dictionary (name, meaning, synonyms, restricted) | `hackathon/reporting/catalog/*.yaml` | Backend 1 can load it |
| 3 | Registration, user access, demo users | 2 views, 3 users | National, district and field users differ |
| 4 | Child delivery and stock | 2 views | One ward returns quickly |
| 5 | Five verified totals for QA | list, shared privately | QA has them |

## Check and report
- Coverage is per cycle against the same per-cycle target; summing cycles overstates it.
- Explain any cycle 0 records.
- Check duplicates and whether `FINAL` is needed.
- Simulate district and provincial supervisors if the staff table has none.
