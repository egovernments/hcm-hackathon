"""Every sentence the rules can write, in English and French. Slots become references; numbers are never typed here.
French was written by the author of this file and needs a check by a native speaker (see README)."""

EN = {
    # what is counted: {done_n} what was done, {goal_n} what was planned
    "nouns": {"SMC": {"done": "treatments given", "goal": "planned treatments", "unit": "treatments", "zero": "no treatments", "verb": "gave", "given": "given", "todo": "still to give"}, "SMC1": {"done": "children treated", "goal": "targeted children", "unit": "children", "zero": "no children treated", "verb": "treated", "given": "treated", "todo": "still to treat"}, "ITN": {"done": "nets given out", "goal": "planned nets", "unit": "nets", "zero": "no nets given out", "verb": "gave out", "given": "given out", "todo": "still to give out"}},
    "campaign": "The campaign", "everywhere": "the districts together", "ones": {"day_n": ("day", "days"), "case_n": ("case", "cases"), "phone_n": ("phone", "phones")}, "in_cycle": " in {cycle}",
    "overall": ["{Subj0} {verb} {done} of {goal} {goal_n}{tail}, {cov} of {its} ({band}).", "That leaves {gap} {goal_n} not {given}, a gap of {short} points.", "The whole campaign reached {all} of its target."],
    "overall_reached": ["{Subj0} {verb} {done} {unit} against a plan of {goal}, {cov} of {its}."],
    "overall_day": ["{Subj0} {verb} {done} of {goal} {goal_n}, {cov} of the day's target ({band}).", "That is a gap of {short} points."],
    "no_target": ["{Subj} {verb} {done} {unit}. No target was set, so nobody can say what share of the plan that is."],
    "whole_so_far": ["Of the whole campaign's target{in_place} of {goal}, {cov} was reached so far."],
    "whole_so_far_cycle": ["Of the whole target for {cyc}{in_place}, {goal}, {cov} was reached so far."],
    "lagging_area": ["{place} reached {cov} of {its}, the lowest of {n} districts.", "{place} alone was {gap} {unit} below plan, {gapshare} of the whole shortfall.", "After {place}, the next lowest is {next}, with {nextcov} of {its}.", "Phones in {place} synced by the end of the day on {areasync} of working days, against {sync} for {whole}."],
    "overall_bare": ["{Subj0} reached {cov} of {its}, which was {goal} {goal_n}{tail} ({band}).", "That is a gap of {short} points."],
    "overall_day_bare": ["{Subj0} reached {cov} of the day's target, which was {goal} {goal_n}{tail} ({band}).", "That is a gap of {short} points."],
    "overall_reached_bare": ["{Subj0} reached {cov} of {its}, which was {goal} {goal_n}."],
    "none_given": ["{Subj0} recorded {records} visits, with {zero}.", "The target was {goal}."],
    "outside_target": ["Another {extra} {unit} were {given} where no target is set, so they are not in the {cov}."],
    "places_heard": ["The places with records reached {covheard} of {their}; places with no records have a target of {none} {unit}."],
    "overall_part": ["{Subj0} {verb} {done} of {goal} {goal_n}, {cov} of {its}, with records in from {inn} of {n} districts."],
    "overall_part_bare": ["{Subj0} reached {cov} of {its}, with records in from {inn} of {n} districts."],
    "partial_one": ["{silent} district has sent no records yet: {p1}."],
    "partial_two": ["{silent} districts have sent no records yet: {p1} and {p2}."],
    "partial_three": ["{silent} districts have sent no records yet: {p1}, {p2} and {p3}."],
    "partial_many": ["{silent} districts have sent no records yet, among them {p1}, {p2} and {p3}."],
    "without_lowest": ["Without {place}, the other districts together reached {wo} of {their}."],
    "areas_close": ["The {n} districts are close together, from {cov} of {of_goal} in {place} to {topcov} in {top}."],
    "areas_range": ["The {n} districts range from {cov} of {of_goal} in {place} to {topcov} in {top}."],
    "areas_high": ["{high} of {n} districts reached {line} of target or more."],
    "areas_all_high": ["{high} of {n} districts reached {line} of target or more."],
    "cycles_fell": ["{Subj2} fell from {first} of its target in {c1} to {last} in {c2}, a loss of {change} points.", "This includes {quiet}, which had a target of {aim} for {c2} but no records.", "This includes places with a target of {none} for {c2} but no records.", "Counting only places with records, the result in {c2} was {heard} of target."],
    "cycles_rose": ["{Subj2} rose from {first} of its target in {c1} to {last} in {c2}."],
    "cycles_steady": ["{Subj2} reached {first} of target in {c1} and {last} in {c2}."],
    "area_fell_most": ["{place} fell most, from {first} of its target in {c1} to {last} in {c2}.", "This includes {quiet}, which had a target of {aim} for {c2} but no records.", "This includes places with a target of {none} for {c2} but no records.", "Counting only places with records, the result in {c2} was {heard} of target."],
    "days_fell": ["The daily result fell from {first} of the day's {goal_n} on {d1} to {last} on {d2}."],
    "facilities_low": ["{low} of {n} health facilities ended under {line} of {their}.", "Of these, {inplace} are in {place}."],
    "facilities_none_low": ["None of the {n} health facilities ended under {line} of {their}."],
    "facilities_low_some": ["{low} of the {n} health facilities with a target and records ended under {line} of {their}.", "Of these, {inplace} are in {place}."],
    "facilities_none_low_some": ["None of the {n} health facilities with a target and records ended under {line} of {their}."],
    "facility_quiet": ["{place} had a target of {aim} for {cyc} but no visit records, so its result may be higher than shown here."],
    "facility_most_missed": ["{place} has the largest number of {unit} {todo}: {gap} of {total} in {district}."],
    "refusals": ["In {place}, {refused} of {visits} visits were refused ({rate}).", "Refusals were {allrate} of visits across {whole}."],
    "refusals_ward": ["In {place}, {refused} of {visits} visits were refused ({rate}).", "Refusals were {allrate} of visits across {whole}.", "Of the {arearefused} refusals in {place}, {wardrefused} were in the ward of {ward}."],
    "missed_area": ["In {place}, {areamissed} of {areaenrolled} registered households were never visited ({arearate}).", "Across {whole}, {rate} of registered households were never visited."],
    "missed_all": ["{missed} of {enrolled} registered households were never visited ({rate})."],
    "missed_area_whole": ["Over the whole campaign, {areamissed} of {areaenrolled} registered households in {place} were never visited ({arearate}).", "Over the whole campaign, {rate} of registered households across {whole} were never visited."],
    "missed_all_whole": ["Over the whole campaign, {missed} of {enrolled} registered households were never visited ({rate})."],
    "full_course": ["{all} of {enrolled} enrolled children were treated in every cycle ({rate}).", "{never} enrolled children were never treated."],
    "over_target": ["{n} places went above their target. {place} went furthest: it recorded {done} {done_n} against a target of {goal}, {cov} of {its}."],
    "over_target_one": ["{place} recorded {done} {done_n} against a target of {goal}, {cov} of {its}."],
    "sync": ["Phones synced by the end of the day on {rate} of working days, so some visits may be missing from these figures."],
    "sync_never": ["Phones synced by the end of the day on {rate} of working days, so some visits may be missing from these figures.", "In {never} {case_n} a phone never synced during a whole cycle."],
    "sync_never_cycle": ["Phones synced by the end of the day on {rate} of working days, so some visits may be missing from these figures.", "In {cyc} as a whole, {never} {phone_n} never synced."],
    "quality": ["{bad} visit records ({rate}) have a problem, such as a missing location ({gps} records)."],
    "quality_plain": ["{bad} of {records} visit records have a problem ({rate})."],
    "stock_out": ["{n} health facilities ran out of stock. {place} had the most days without stock: {days}."],
    "stock_out_one": ["{place} in {area} ran out of stock on {days} {day_n}."],
    "stock_out_many": ["{n} health facilities ran out of stock at least once."],
    "nets_not_people": ["Nets given out reached {nets} of plan, but the people living in those households are only {people} of the target population.", "That is {covered} people covered, of {goal} people planned."],
    "households_visited": ["Teams visited {done} of {goal} target households ({cov})."],
    "its": "its target", "their": "their target", "its_day": "the day's target",
    "bands": ["Low", "Moderate", "High"],
    "top_reason": ["The most common reason was that {reason}: {top} of {total} visits."],
    "reasons": {"absent": "the person was absent", "refused": "the family refused", "ineligible": "the person was not eligible", "migrated": "the family had moved away", "house_closed": "the house was closed", "referred": "the child was referred", "failed": "the child vomited or the dose failed", "no_stock": "there was no stock"},
    "charts": {
        "lagging": "{place} is the lowest, at {cov} of {its}", "spread": "The {n} districts range from {cov} of {of_goal} to {topcov}", "trend_fell": "The result fell from {first} of target in {c1} to {last} in {c2}", "trend_rose": "The result rose from {first} of target in {c1} to {last} in {c2}",
        "trend_steady": "{c1} reached {first} of target, {c2} reached {last}", "last-days": "The last day reached {last} of the day's {goal_n}", "reasons": "The most common reason was that {reason}: {top} of {total} visits", "facility-gap": "{place} has the largest number of {unit} {todo}, {gap}",
    },
    "because": {
        "ask_low": "{Subj0} reached {cov} of {its}.", "sync_now": "Phones synced by the end of the day on only {rate} of working days.",
        "set_target": "{done} {done_n}, with no target to compare.", "ask_silent": "Records are in from {inn} of {n} districts.", "ask_none": "{records} visits were recorded, with {zero}.",
        "visit_area": "{place} reached {cov} of {its}. {next} comes next, with {nextcov}.", "ask_fall": "The result lost {change} points between {c1} and {c2}.", "ask_fall_quiet": "The result lost {change} points between {c1} and {c2}. Some places have no records for {c2}.", "talk_refusals": "In {place}, {rate} of visits were refused, against {allrate} across {whole}.",
        "revisit_households": "{areamissed} registered households in {place} were never visited.", "revisit_households_whole": "Over the whole campaign, {areamissed} registered households in {place} were never visited.", "plan_return": "{rate} of enrolled children were treated in every cycle.", "check_target": "{place} stands at {cov} of {its}.", "move_stock": "{place} had no stock on {days} {day_n}.",
        "ask_people": "{people} of the target population is covered, against {nets} of planned nets.",
    },
    "titles": {
        "overall_lagging": "{campaign} reached {cov} of its target{tail}; {place} reached {lagcov}",
        "overall": "{campaign} reached {cov} of its target{tail}",
        "overall_day": "{campaign}: {cov} of the day's target", "overall_day_area": "{place}: {cov} of the day's target",
        "area": "{place}: {cov} of target reached{tail}",
        "area_gap": "{place}: {gap} {unit} {todo}, and where to start",
        "people": "{campaign}: {nets} of planned nets given out, {people} of people covered",
        "no_target": "{campaign}: {done} {done_n}, with no target to compare",
        "overall_part": "{campaign}: {cov} of {its}, with {inn} of {n} districts in",
        "none_given": "{campaign}: {records} visits recorded, {zero}",
        "blocked": "The figures for {campaign} contradict each other",
    },
    "actions": {
        "visit_area": {"minister_day": "Agree who goes to {place} tomorrow to see what is holding the teams up.", "day": "Send a supervisor to {place} tomorrow to see what is holding the teams up.", "minister": "Agree whether {place} gets a catch-up round before the next campaign.", "review": "Plan extra teams and an earlier start in {place}.", "who": "State programme manager", "minister_who": "Ministry of Health"},
        "ask_fall": {"minister": "Ask the programme what happened between {c1} and {c2}, and what it needs to hold its level next year.", "review": "Ask the teams what happened between {c1} and {c2}, and write it down before memories fade.", "who": "State programme manager", "district_who": "District officer", "minister_who": "National programme"},
        "visit_facilities": {"district": "Visit {place} first, then the other facilities on the list.", "district_low": "Visit {first} first, then the other health facilities under {line} of their target.", "review": "Visit the health facilities that ended under {line} of their target, starting in {place}.", "plain": "Visit the health facilities that ended under {line} of their target, starting with {first}.", "who": "District officer"},
        "talk_refusals": {"minister": "Ask community and religious leaders in {place} to speak with families who refused.", "review": "Ask community leaders in {place}, and the families themselves, why they refused.", "who": "District health team", "minister_who": "State governor's office"},
        "revisit_households": {"minister": "Support a return visit to the households in {place} that were never visited.", "review": "Revisit the registered households in {place} that had no visit.", "who": "District officer", "minister_who": "Ministry of Health"},
        "plan_return": {"review": "Before the next campaign starts, give each family the dates of every cycle.", "who": "District health team"},
        "ask_low": {"minister": "Ask the programme what held the campaign back, and agree whether a catch-up round is needed.", "review": "Ask each district what held its teams back, starting with {low}.", "plain": "Ask each district what held its teams back.", "who": "State programme manager", "minister_who": "National programme"},
        "sync_now": {"minister": "Have every phone synced before anyone acts on these figures.", "review": "Sync every phone, then make this report again before acting on it.", "who": "District officer", "minister_who": "National programme"},
        "set_target": {"minister": "Ask the programme to set a target, so that this result can be judged.", "review": "Set a target for each district, then make this report again.", "who": "State programme manager", "minister_who": "National programme"},
        "check_target": {"review": "Check the target and look for duplicate records in {place} before calling this a success.", "who": "Data officer"},
        "ask_silent": {"minister": "Have the programme ask {some} whether work has started and whether their phones have synced.", "review": "Ask {some} whether work has started, and whether their phones have synced.", "who": "State programme manager", "minister_who": "National programme"},
        "ask_none": {"minister": "Ask the programme whether nothing was given in {campaign}, or whether it was given and not recorded.", "review": "Ask the teams of {campaign} whether nothing was given, or whether it was given and not recorded.", "who": "State programme manager", "district_who": "District officer", "minister_who": "National programme"},
        "sync_first": {"review": "Sync every phone, then read these figures again.", "who": "District officer"},
        "move_stock": {"review": "Review how stock was shared out, and agree a reorder level for each facility.", "who": "Supply officer"},
        "ask_people": {"minister": "Ask the programme how it will reach people in larger households, who may have too few nets.", "review": "Compare household size with nets given, and add nets where people were left without.", "who": "State programme manager", "minister_who": "National programme"},
    },
    "ui": {
        "campaign_review": "End-of-campaign review", "minister_brief": "Brief for the Minister", "district_action": "District action report", "dashboard": "Dashboard report",
        "contents": "Contents", "summary": "In short", "decisions": "For your decision", "careful": "Read with care", "districts": "Districts against their target", "cycles": "Each cycle against its target", "whole_time": "whole campaign", "silent_in": "Some places have no records for {c}.", "days": "Each day against its own target",
        "result": "What was achieved", "where": "Where it fell short", "by_place": "District by district", "also": "What else the figures show", "legend_low": "Low activity: fewer than 10 records.", "whom": "Who was missed, and why", "again": "Did children come back every cycle?", "trust": "Supplies, and how far to trust the figures", "next": "What to do next", "method": "How these figures are counted",
        "tables": "Full tables", "unknowns": "What these figures cannot tell us", "first": "Where to go first", "allfac": "Every facility in the district", "why": "Why visits did not end in treatment", "why_nets": "Why visits did not end with nets",
        "facility": "Health facility", "district": "District", "ward": "Ward", "day": "Day", "cycle": "Cycle", "still": "Still to treat", "still_nets": "Still to give", "lowest_first": "Districts, lowest first", "of_target": "Target achievement", "status": "Status", "who": "Who goes", "when": "By when", "seen": "What we found", "refused": "Refused", "absent": "Absent", "closed": "House closed", "visits": "Visits", "synced": "Phone sync",
        "target": "Target", "treated": "Treated", "given_nets": "Nets given", "never": "Never visited", "every": "Every cycle", "what": "What", "whose": "Who decides", "because": "Because", "notes": "Notes from the visit", "signed": "Filled in by", "date": "Date",
        "synthetic": "Made-up data", "checked": "All {m} figures were asked for again from the data, or worked out again from it, before this file was made.", "not_checked": "Not checked", "unchecked_after": "Text or numbers changed in this file after that are no longer checked.", "draft": "Draft, not approved", "approved": "Approved by {who} on {when}", "data_to": "Data up to {day}", "page": "Page", "of": "of", "internal": "Internal version", "partner": "Partner version", "native": "",
        "low": "Low", "moderate": "Moderate", "high": "High", "no_target": "No target", "no_records": "No records", "low_activity": "Low activity", "legend": "Low: under 70%. Moderate: 70% to under 95%. High: 95% or more.", "target_line": "Target", "others": "Other reasons",
        "cont": "continued", "quoted": "Title on the dashboard", "unchecked": "The title makes a claim. It is quoted as it stands and was not checked.", "lost": "What did not come across from the dashboard", "in_brief": "The dashboard in brief", "left_out": "Shown on the dashboard, not here", "formula": "Formula", "measure": "Measure", "no_action": "Nothing in these figures calls for a decision.", "hidden": "Counts under 10 are not shown, to protect families.", "reader": "For", "purpose": "Purpose",
        "worst_first": "Lowest first", "by": {"lga": "by district", "cycle": "by cycle", "facility": "by health facility", "ward": "by ward", "day": "day by day"}, "from_dash": "Made from the dashboard “{name}”. {kept} parts kept, {lost} left out.", "top_rows": "The {n} lowest are shown.", "part": "Part", "why_lost": "Why it is not here", "no_title": "Whole dashboard", "value": "Value", "counted": "How it is counted", "supplies": "Supplies", "received": "Received", "used": "Given to households", "returned": "Returned", "lost_s": "Lost or damaged", "level": "Level",
    },
    "notes": {
        "over": "A result above the target usually means that the target was too low or that some records are duplicates. It is not counted as success here.",
        "silent_cycle": "Some places have no records for a cycle. Their children count here as not treated in that cycle, so the true result may be better.",
        "cause": "The figures show what happened and where. They do not show why: that needs a visit.",
        "smc_target": "The target counts each child once per cycle, so over the whole campaign it counts treatments, not children.",
        "day_target": "The day's target is the cycle's target divided by the number of campaign days.",
        "smc": "Target achievement means treatments given ÷ target, counting only health facilities that have a target. A place with no visit records in our data shows “No records”. Duplicate records are included, as in today's field reports.",
        "itn": "Net coverage means nets given ÷ target nets, counting only health facilities that have a target. A place with no visit records in our data shows “No records”. Households visited, of target, counts a household once it was visited, even when no nets were given. People covered counts the members of households that got nets.",
        "sync": "Visits still on a phone are missing from every figure. A place can look worse than it is until its phones have synced.",
        "unknown_microplan": "People who were never registered appear in no figure, so the true number missed may be larger.",
        "unknown_issue": "The data does not record whether a problem was dealt with.",
        "sort": "The list starts with the facilities where a visit can gain most: those with the most {unit} {todo}.",
        "perfect": "No district, facility or cycle stands out as needing action. The checks that found nothing are listed on the run page.",
        "partner": "This version is for partners. It holds totals by district only.",
        "blocked": "This report was stopped before any results were written, because the data gives different answers to the same question. The disagreements are listed below. Someone who knows the data must settle them first.",
        "dashboard": "Every figure was read again from the approved measures. Nothing was copied from the dashboard's own queries.",
    },
}

FR = {
    "nouns": {"SMC": {"done": "traitements administrés", "goal": "traitements prévus", "unit": "traitements", "zero": "aucun traitement administré", "verb": "a administré", "given": ""}, "SMC1": {"done": "enfants traités", "goal": "enfants ciblés", "unit": "enfants", "zero": "aucun enfant traité", "verb": "a traité", "given": ""}, "ITN": {"done": "moustiquaires distribuées", "goal": "moustiquaires prévues", "unit": "moustiquaires", "zero": "aucune moustiquaire distribuée", "verb": "a distribué", "given": ""}},
    "campaign": "La campagne", "everywhere": "l'ensemble des districts", "ones": {"day_n": ("jour", "jours")}, "in_cycle": " au {cycle}",
    "overall": ["{Subj0} {verb} {done} des {goal} {goal_n}{tail}, soit {cov} de {its} ({band}).", "Il manque {gap} {goal_n}, soit un écart de {short} points.", "Toute la campagne a atteint {all} de sa cible."],
    "overall_reached": ["{Subj0} {verb} {done} {unit} pour {goal} prévus, soit {cov} de {its}."],
    "overall_day": ["{Subj0} {verb} {done} sur {goal} {goal_n}, soit {cov} de la cible du jour ({band}).", "Il manque {short} points."],
    "no_target": ["{Subj} {verb} {done} {unit}. Aucune cible n'a été fixée : on ne peut donc pas dire quelle part du plan cela représente."],
    "whole_so_far": ["À ce jour, {cov} de la cible de toute la campagne{in_place} ({goal}) a été atteinte."],
    "whole_so_far_cycle": ["À ce jour, {cov} de la cible totale du {cyc}{in_place} ({goal}) a été atteinte."],
    "lagging_area": ["{place} a atteint {cov} de {its}, le résultat le plus faible des {n} districts.", "À lui seul, {place} compte {gap} {unit} de moins que prévu, soit {gapshare} de tout l'écart.", "Vient ensuite {next}, avec {nextcov} de {its}.", "Les téléphones de {place} ont été synchronisés avant la fin de la journée {areasync} des jours de travail, contre {sync} pour {whole}."],
    "overall_bare": ["{Subj0} a atteint {cov} de {its}, qui était de {goal} {goal_n}{tail} ({band}).", "Il manque {short} points."],
    "overall_day_bare": ["{Subj0} a atteint {cov} de la cible du jour, qui était de {goal} {goal_n}{tail} ({band}).", "Il manque {short} points."],
    "overall_reached_bare": ["{Subj0} a atteint {cov} de {its}, qui était de {goal} {goal_n}."],
    "none_given": ["{Subj0} a enregistré {records} visites, et {zero}.", "La cible était de {goal}."],
    "outside_target": ["S'y ajoutent {extra} {unit} là où aucune cible n'est fixée, non compris dans les {cov}."],
    "places_heard": ["Les lieux avec des enregistrements ont atteint {covheard} de {their} ; les lieux sans aucun enregistrement ont une cible de {none} {unit}."],
    "overall_part": ["{Subj0} {verb} {done} des {goal} {goal_n}, soit {cov} de {its}, avec des enregistrements de {inn} des {n} districts."],
    "overall_part_bare": ["{Subj0} a atteint {cov} de {its}, avec des enregistrements de {inn} des {n} districts."],
    "partial_one": ["{silent} district n'a encore envoyé aucun enregistrement : {p1}."],
    "partial_two": ["{silent} districts n'ont encore envoyé aucun enregistrement : {p1} et {p2}."],
    "partial_three": ["{silent} districts n'ont encore envoyé aucun enregistrement : {p1}, {p2} et {p3}."],
    "partial_many": ["{silent} districts n'ont encore envoyé aucun enregistrement, dont {p1}, {p2} et {p3}."],
    "without_lowest": ["Sans {place}, les autres districts ont atteint ensemble {wo} de {their}."],
    "areas_close": ["Les {n} districts sont proches les uns des autres, de {cov} {of_goal} à {place} à {topcov} à {top}."],
    "areas_range": ["Les {n} districts vont de {cov} {of_goal} à {place} à {topcov} à {top}."],
    "areas_high": ["{high} des {n} districts ont atteint {line} de {their} ou plus."],
    "areas_all_high": ["Tous les {n} districts ont atteint {line} de {their} ou plus."],
    "cycles_fell": ["{Subj2} a reculé de {first} de la cible au {c1} à {last} au {c2}, soit {change} points de moins.", "Cela comprend {quiet}, avec une cible de {aim} pour le {c2} mais aucun enregistrement.", "Cela comprend des lieux avec une cible de {none} pour le {c2} mais aucun enregistrement.", "En ne comptant que les lieux avec des enregistrements, le résultat du {c2} est de {heard} de la cible."],
    "cycles_rose": ["{Subj2} a progressé de {first} de la cible au {c1} à {last} au {c2}."],
    "cycles_steady": ["{Subj2} a atteint {first} de la cible au {c1} et {last} au {c2}."],
    "area_fell_most": ["{place} a le plus reculé, de {first} de sa cible au {c1} à {last} au {c2}.", "Cela comprend {quiet}, avec une cible de {aim} pour le {c2} mais aucun enregistrement.", "Cela comprend des lieux avec une cible de {none} pour le {c2} mais aucun enregistrement.", "En ne comptant que les lieux avec des enregistrements, le résultat du {c2} est de {heard} de la cible."],
    "days_fell": ["Le résultat du jour a reculé de {first} des {goal_n} du jour le {d1} à {last} le {d2}."],
    "facilities_low": ["{low} des {n} établissements de santé ont fini sous {line} de {their}.", "Parmi eux, {inplace} se trouvent à {place}."],
    "facilities_none_low": ["Aucun des {n} établissements de santé n'a fini sous {line} de {its}."],
    "facilities_low_some": ["{low} des {n} établissements de santé qui ont une cible et des données ont fini sous {line} de {their}.", "Parmi eux, {inplace} se trouvent à {place}."],
    "facilities_none_low_some": ["Aucun des {n} établissements de santé qui ont une cible et des données n'a fini sous {line} de {its}."],
    "facility_quiet": ["{place} avait une cible de {aim} pour le {cyc}, mais aucune donnée de visite : son résultat est peut-être plus élevé qu'indiqué ici."],
    "facility_most_missed": ["{place} compte le plus grand nombre de {unit} qui manquent encore : {gap} des {total} qui manquent à {district}."],
    "refusals": ["À {place}, {refused} des {visits} visites ont été refusées ({rate}).", "Pour {whole}, les refus représentent {allrate} des visites."],
    "refusals_ward": ["À {place}, {refused} des {visits} visites ont été refusées ({rate}).", "Pour {whole}, les refus représentent {allrate} des visites.", "Sur les {arearefused} refus à {place}, {wardrefused} viennent du quartier de {ward}."],
    "missed_area": ["À {place}, {areamissed} des {areaenrolled} ménages enregistrés n'ont jamais été visités ({arearate}).", "Pour {whole}, {rate} n'ont jamais été visités."],
    "missed_all": ["{missed} des {enrolled} ménages enregistrés n'ont jamais été visités ({rate})."],
    "missed_area_whole": ["Sur toute la campagne, {areamissed} des {areaenrolled} ménages enregistrés à {place} n'ont jamais été visités ({arearate}).", "Sur toute la campagne, pour {whole}, {rate} des ménages enregistrés n'ont jamais été visités."],
    "missed_all_whole": ["Sur toute la campagne, {missed} des {enrolled} ménages enregistrés n'ont jamais été visités ({rate})."],
    "full_course": ["{all} des {enrolled} enfants inscrits ont été traités à chaque cycle ({rate}).", "{never} enfants inscrits n'ont jamais été traités."],
    "over_target": ["{n} lieux sont au-dessus de leur cible. {place} s'en éloigne le plus : {done} {done_n} pour une cible de {goal}, soit {cov} de {its}."],
    "over_target_one": ["{place} a enregistré {done} {done_n} pour une cible de {goal}, soit {cov} de {its}."],
    "sync": ["Les téléphones ont été synchronisés avant la fin de la journée {rate} des jours de travail : des visites peuvent donc manquer dans ces chiffres."],
    "sync_never": ["Les téléphones ont été synchronisés avant la fin de la journée {rate} des jours de travail : des visites peuvent donc manquer dans ces chiffres.", "Dans {never} cas, un téléphone n'a jamais été synchronisé pendant tout un cycle."],
    "sync_never_cycle": ["Les téléphones ont été synchronisés avant la fin de la journée {rate} des jours de travail : des visites peuvent donc manquer dans ces chiffres.", "Sur l'ensemble du {cyc}, {never} téléphones n'ont jamais été synchronisés."],
    "quality": ["{bad} enregistrements de visite ({rate}) ont un problème, par exemple une position manquante ({gps} enregistrements)."],
    "quality_plain": ["{bad} des {records} enregistrements de visite ont un problème ({rate})."],
    "stock_out": ["{n} établissements ont connu une rupture de stock. {place} compte le plus de jours sans stock : {days}."],
    "stock_out_one": ["{place}, à {area}, a connu {days} {day_n} de rupture de stock."],
    "stock_out_many": ["{n} établissements ont connu au moins une rupture de stock."],
    "nets_not_people": ["Les moustiquaires distribuées atteignent {nets} du plan, mais les personnes vivant dans ces ménages ne représentent que {people} de la population visée.", "Cela fait {covered} personnes couvertes sur {goal} personnes prévues."],
    "households_visited": ["Les équipes ont visité {done} des {goal} ménages visés ({cov})."],
    "its": "sa cible", "their": "leur cible", "its_day": "la cible du jour",
    "bands": ["Faible", "Moyen", "Élevé"],
    "top_reason": ["La raison la plus fréquente : {reason}, soit {top} des {total} visites."],
    "reasons": {"absent": "la personne était absente", "refused": "la famille a refusé", "ineligible": "la personne n'était pas éligible", "migrated": "la famille était partie ailleurs", "house_closed": "la maison était fermée", "referred": "l'enfant a été référé", "failed": "l'enfant a vomi ou la dose a échoué", "no_stock": "il n'y avait pas de stock"},
    "charts": {
        "lagging": "{place} a le résultat le plus faible, {cov} de {its}", "spread": "Les {n} districts vont de {cov} {of_goal} à {topcov}", "trend_fell": "Le résultat a reculé de {first} de la cible au {c1} à {last} au {c2}", "trend_rose": "Le résultat a progressé de {first} de la cible au {c1} à {last} au {c2}",
        "trend_steady": "Le {c1} a atteint {first} de la cible, le {c2} {last}", "last-days": "Le dernier jour a atteint {last} des {goal_n} du jour", "reasons": "La raison la plus fréquente : {reason}, soit {top} des {total} visites", "facility-gap": "{place} compte le plus grand nombre de {unit} qui manquent encore, {gap}",
    },
    "because": {
        "ask_low": "{Subj0} : {cov} de {its}.", "sync_now": "Les téléphones ont été synchronisés avant la fin de la journée {rate} des jours de travail seulement.",
        "set_target": "{done} {done_n}, sans cible pour comparer.", "ask_silent": "Des enregistrements sont arrivés de {inn} des {n} districts.", "ask_none": "{campaign} : {records} visites enregistrées et {zero}.",
        "visit_area": "{place} a atteint {cov} de {its}. Vient ensuite {next}, avec {nextcov}.", "ask_fall": "Le résultat a perdu {change} points entre le {c1} et le {c2}.", "ask_fall_quiet": "Le résultat a perdu {change} points entre le {c1} et le {c2}. Certains lieux n'ont aucun enregistrement pour le {c2}.", "talk_refusals": "À {place}, {rate} des visites ont été refusées, contre {allrate} pour {whole}.",
        "revisit_households": "{areamissed} ménages enregistrés de {place} n'ont jamais été visités.", "revisit_households_whole": "Sur toute la campagne, {areamissed} ménages enregistrés de {place} n'ont jamais été visités.", "plan_return": "{rate} des enfants inscrits ont été traités à chaque cycle.", "check_target": "{place} se situe à {cov} de {its}.", "move_stock": "{place} a connu {days} {day_n} de rupture de stock.",
        "ask_people": "{people} de la population visée est couverte, contre {nets} des moustiquaires prévues.",
    },
    "titles": {"overall_lagging": "{campaign} : {cov} de la cible atteints{tail} ; {place} : {lagcov}", "overall": "{campaign} : {cov} de la cible atteints{tail}", "overall_day": "{campaign} : {cov} de la cible du jour", "overall_day_area": "{place} : {cov} de la cible du jour", "area": "{place} : {cov} de la cible atteints{tail}", "area_gap": "{place} : {gap} {unit} manquent encore, et par où commencer",
               "people": "{campaign} : {nets} des moustiquaires prévues distribuées, {people} des personnes couvertes", "no_target": "{campaign} : {done} {done_n}, sans cible pour comparer", "overall_part": "{campaign} : {cov} de {its}, avec {inn} des {n} districts", "none_given": "{campaign} : {records} visites enregistrées, {zero}", "blocked": "Les chiffres de {campaign} se contredisent"},
    "actions": {
        "ask_low": {"minister": "Demander au programme ce qui a freiné la campagne, et décider si une tournée de rattrapage est nécessaire.", "review": "Demander à chaque district ce qui a freiné ses équipes, en commençant par {low}.", "plain": "Demander à chaque district ce qui a freiné ses équipes.", "who": "Responsable du programme de l'État", "minister_who": "Programme national"},
        "sync_now": {"minister": "Faire synchroniser tous les téléphones avant que quiconque agisse sur ces chiffres.", "review": "Synchroniser tous les téléphones, puis refaire ce rapport avant d'agir.", "who": "Responsable de district", "minister_who": "Programme national"},
        "set_target": {"minister": "Demander au programme de fixer une cible, pour pouvoir juger ce résultat.", "review": "Fixer une cible pour chaque district, puis refaire ce rapport.", "who": "Responsable du programme de l'État", "minister_who": "Programme national"},
        "visit_area": {"minister_day": "Décider qui se rend à {place} demain pour voir ce qui freine les équipes.", "day": "Envoyer un superviseur à {place} demain pour voir ce qui freine les équipes.", "minister": "Décider si {place} bénéficie d'une tournée de rattrapage avant la prochaine campagne.", "review": "Prévoir des équipes supplémentaires et un démarrage plus tôt à {place}.", "who": "Responsable du programme de l'État", "minister_who": "Ministère de la Santé"},
        "ask_fall": {"minister": "Demander au programme ce qui a changé entre le {c1} et le {c2}, et ce qu'il lui faut pour tenir son niveau l'an prochain.", "review": "Demander aux équipes de district ce qui a changé entre le {c1} et le {c2}, et le noter sans attendre.", "district_who": "Responsable de district", "who": "Responsable du programme de l'État", "minister_who": "Programme national"},
        "visit_facilities": {"district": "Visiter d'abord {place}, puis les autres établissements de la liste.", "district_low": "Visiter d'abord {first}, puis les autres établissements restés sous {line} de leur cible.", "review": "Visiter les établissements restés sous {line} de leur cible, en commençant par {place}.", "plain": "Visiter les établissements restés sous {line} de leur cible, en commençant par {first}.", "who": "Responsable de district"},
        "talk_refusals": {"minister": "Demander aux responsables communautaires et religieux de {place} de parler aux familles qui ont refusé.", "review": "Rencontrer les responsables communautaires de {place} et demander aux familles pourquoi elles ont refusé.", "who": "Équipe de santé du district", "minister_who": "Gouvernorat de l'État"},
        "revisit_households": {"minister": "Financer une nouvelle visite aux ménages de {place} que personne n'a visités.", "review": "Retourner voir les ménages enregistrés de {place} qui n'ont reçu aucune visite.", "who": "Responsable de district", "minister_who": "Ministère de la Santé"},
        "plan_return": {"review": "Avant la prochaine campagne, donner à chaque famille les dates de tous les cycles.", "who": "Équipe de santé du district"},
        "check_target": {"review": "Vérifier la cible et chercher des doublons à {place} avant de parler de succès.", "who": "Responsable des données"},
        "ask_silent": {"minister": "Faire demander à {some} si le travail a commencé et si les téléphones ont été synchronisés.", "review": "Demander à {some} si le travail a commencé, et si les téléphones ont été synchronisés.", "who": "Responsable du programme de l'État", "minister_who": "Programme national"},
        "ask_none": {"minister": "Demander au programme si rien n'a été remis pendant {campaign}, ou si cela n'a pas été enregistré.", "review": "Demander aux équipes de {campaign} si rien n'a été remis, ou si cela n'a pas été enregistré.", "who": "Responsable du programme de l'État", "district_who": "Responsable de district", "minister_who": "Programme national"},
        "sync_first": {"review": "Synchroniser tous les téléphones, puis relire ces chiffres.", "who": "Responsable de district"},
        "move_stock": {"review": "Revoir la répartition du stock et fixer un seuil de réapprovisionnement.", "who": "Responsable logistique"},
        "ask_people": {"minister": "Demander au programme comment atteindre les personnes des grands ménages, qui peuvent manquer de moustiquaires.", "review": "Comparer la taille des ménages et les moustiquaires remises, et compléter là où il en manque.", "who": "Responsable du programme de l'État", "minister_who": "Programme national"},
    },
    "ui": {"campaign_review": "Bilan de fin de campagne", "minister_brief": "Note pour le Ministre", "district_action": "Rapport d'action du district", "dashboard": "Rapport tiré d'un tableau de bord",
           "contents": "Sommaire", "summary": "En bref", "decisions": "À décider", "careful": "À lire avec prudence", "districts": "Les districts par rapport à leur cible", "cycles": "Chaque cycle par rapport à sa cible", "whole_time": "toute la campagne", "silent_in": "Certains lieux n'ont aucun enregistrement pour : {c}.", "days": "Chaque jour par rapport à sa propre cible",
           "result": "Ce qui a été fait", "where": "Où la cible n'est pas atteinte", "by_place": "District par district", "also": "Ce que montrent aussi les chiffres", "legend_low": "Peu d'activité : moins de 10 enregistrements.", "whom": "Qui a été manqué, et pourquoi", "again": "Les enfants sont-ils revenus à chaque cycle ?", "trust": "Les stocks, et la fiabilité des chiffres", "next": "Ce qu'il faut faire maintenant", "method": "Comment ces chiffres sont comptés",
           "tables": "Tableaux complets", "unknowns": "Ce que ces chiffres ne disent pas", "first": "Où aller d'abord", "allfac": "Tous les établissements du district", "why": "Pourquoi des visites n'ont pas abouti à un traitement", "why_nets": "Pourquoi des visites n'ont pas abouti à une remise",
           "facility": "Établissement de santé", "district": "District", "ward": "Quartier", "day": "Jour", "cycle": "Cycle", "still": "Reste à traiter", "still_nets": "Reste à donner", "lowest_first": "Districts, du plus faible au plus élevé", "of_target": "Part de la cible atteinte", "status": "Statut", "who": "Qui y va", "when": "Avant le", "seen": "Ce que nous avons constaté", "refused": "Refus", "absent": "Absents", "closed": "Maison fermée", "visits": "Visites", "synced": "Synchronisation",
           "target": "Cible", "treated": "Traités", "given_nets": "Moustiquaires remises", "never": "Jamais visités", "every": "Chaque cycle", "what": "Quoi", "whose": "Qui décide", "because": "Parce que", "notes": "Notes de la visite", "signed": "Rempli par", "date": "Date",
           "synthetic": "Données fictives", "checked": "Les {m} chiffres ont tous été redemandés aux données, ou recalculés, avant la création de ce fichier.", "not_checked": "Non vérifié", "unchecked_after": "Un texte ou un chiffre modifié ensuite dans ce fichier n'est plus vérifié.", "draft": "Brouillon, non approuvé", "approved": "Approuvé par {who} le {when}", "data_to": "Données jusqu'au {day}", "page": "Page", "of": "sur", "internal": "Version interne", "partner": "Version partenaires", "native": "Français à faire relire",
           "low": "Faible", "moderate": "Moyen", "high": "Élevé", "no_target": "Sans cible", "no_records": "Aucune donnée", "low_activity": "Peu d'activité", "legend": "Faible : moins de 70 % de la cible. Moyen : de 70 % à moins de 95 %. Élevé : 95 % ou plus.", "target_line": "Cible", "others": "Autres raisons",
           "cont": "suite", "quoted": "Titre sur le tableau de bord", "unchecked": "Le titre contient une affirmation. Il est cité tel quel et n'a pas été vérifié.", "lost": "Ce qui n'a pas été repris du tableau de bord", "in_brief": "Le tableau de bord en bref", "left_out": "Présent sur le tableau de bord, absent ici", "formula": "Formule", "measure": "Mesure", "no_action": "Rien dans ces chiffres n'appelle de décision.", "hidden": "Les nombres inférieurs à 10 ne sont pas montrés, pour protéger les familles.", "reader": "Pour", "purpose": "But",
           "worst_first": "Du plus faible au plus élevé", "by": {"lga": "par district", "cycle": "par cycle", "facility": "par établissement", "ward": "par quartier", "day": "jour par jour"}, "from_dash": "Établi à partir du tableau de bord « {name} ». {kept} éléments repris, {lost} laissés de côté.", "top_rows": "Seuls les {n} plus faibles sont montrés.", "part": "Élément", "why_lost": "Pourquoi il n'est pas repris", "no_title": "Tout le tableau de bord", "value": "Valeur", "counted": "Comment c'est compté", "supplies": "Stocks", "received": "Reçu", "used": "Remis aux ménages", "returned": "Retourné", "lost_s": "Perdu ou endommagé", "level": "Niveau"},
    "notes": {"over": "Un résultat au-dessus de la cible signifie le plus souvent que la cible était trop basse ou que des enregistrements sont en double. Il n'est pas compté ici comme un succès.",
              "silent_cycle": "Certains lieux n'ont aucun enregistrement pour un cycle. Leurs enfants comptent ici comme non traités à ce cycle : le vrai résultat est peut-être meilleur.",
              "cause": "Ces chiffres montrent ce qui s'est passé et où. Ils ne disent pas pourquoi : il faut une visite.", "smc_target": "La cible compte chaque enfant une fois par cycle : sur toute la campagne, elle compte donc des traitements, pas des enfants.",
              "day_target": "La cible du jour est la cible du cycle divisée par le nombre de jours de campagne.", "smc": "La part de la cible atteinte est le nombre de traitements administrés ÷ la cible, pour les seuls établissements qui ont une cible. Un lieu dont aucune visite ne figure dans nos données affiche « Aucune donnée ». Les doublons sont inclus, comme dans les rapports de terrain actuels.",
              "itn": "La couverture en moustiquaires est le nombre de moustiquaires remises ÷ le nombre prévu, pour les seuls établissements qui ont une cible. Un lieu dont aucune visite ne figure dans nos données affiche « Aucune donnée ». La part des ménages visités compte un ménage dès qu'il a été visité, même sans moustiquaire remise. Les personnes couvertes sont les membres des ménages servis.",
              "sync": "Les visites restées sur un téléphone manquent dans tous les chiffres. Un lieu peut paraître plus en retard qu'il ne l'est tant que ses téléphones ne sont pas synchronisés.",
              "unknown_microplan": "Les personnes jamais enregistrées n'apparaissent dans aucun chiffre : le nombre réel de personnes manquées peut être plus élevé.", "unknown_issue": "Les données ne disent pas si un problème a été traité.",
              "sort": "La liste commence par les établissements où une visite peut apporter le plus : ceux où il manque le plus de {unit}.", "perfect": "Aucun district, établissement ou cycle ne demande d'action particulière. Les contrôles effectués sont listés sur la page de suivi.",
              "partner": "Cette version est destinée aux partenaires. Elle ne contient que des totaux par district.", "blocked": "Ce rapport a été arrêté avant la rédaction des résultats, car les données donnent des réponses différentes à la même question. Les désaccords sont listés ci-dessous. Une personne qui connaît les données doit d'abord les régler.",
              "dashboard": "Chaque chiffre a été relu à partir des mesures approuvées. Rien n'a été copié des requêtes du tableau de bord."},
}
LABELS_FR = {"Treated, facilities with a target": "Traités, établissements avec une cible", "Nets given, facilities with a target": "Moustiquaires remises, établissements avec une cible", "Households visited, facilities with a target": "Ménages visités, établissements avec une cible", "People covered, facilities with a target": "Personnes couvertes, établissements avec une cible", "Target achievement": "Part de la cible atteinte", "Target": "Cible", "Treated": "Traités", "Visit records": "Visites enregistrées", "Not treated": "Non traités", "Refused": "Refus", "Absent": "Absents", "Net coverage": "Couverture en moustiquaires", "Target nets": "Moustiquaires prévues", "Nets given out": "Moustiquaires distribuées",
             "Households visited, of target": "Ménages visités, part de la cible", "Target households": "Ménages visés", "Households visited (bed nets)": "Ménages visités", "People covered, share of target": "Personnes couvertes, part de la cible", "Target people": "Personnes visées", "People covered by nets": "Personnes couvertes", "House closed": "Maison fermée", "Ineligible": "Non éligibles", "Migrated": "Partis ailleurs", "Referred": "Référés", "Vomited or failed": "Vomi ou échec", "No stock": "Pas de stock", "Died": "Décédés"}


def nothing_yet(brief, day, which, asked=""):
    """The whole answer when there are no records: one line, and when the last data is from. No status, no advice, no document."""
    from .words import clean, day_words
    fr, what = brief.language == "fr", ", ".join(clean(x) for x in (brief.area, brief.cycle, brief.day) if x) or clean(brief.campaign)
    if brief.dates:
        from .words import period_words
        what = (f"{clean(brief.area)}, " if brief.area else "") + period_words(brief.dates, brief.language)
    elif asked:
        what = (f"{clean(brief.area)}, " if brief.area else "") + f"{day_words(asked, brief.language)} ({', '.join(clean(x) for x in (brief.cycle, brief.day) if x)})"
    on, past = day and day_words(day, brief.language), bool(asked and day and day > asked)       # later days have records, so this is not a “yet”
    if fr:
        return f"{'Aucune donnée' if past else 'Pas encore de données'} pour {'le ' if asked and not brief.area and not brief.dates else ''}{what}", {"here": f"Les dernières données datent du {on}.", "elsewhere": f"Les dernières données de cette campagne, dans d'autres lieux, datent du {on}.", "never": "Cette campagne n'a encore aucune donnée.", "unknown": ""}[which]
    return f"No records {'' if past else 'yet '}for {what}", {"here": f"The last records are from {on}.", "elsewhere": f"The last records in this campaign, from other places, are from {on}.", "never": "This campaign has no records at all yet.", "unknown": ""}[which]


def day_book(lang):
    """The words for one day. The day's target is not the cycle's, so it is named wherever a share stands."""
    W = book_of(lang)
    return {**W, "outside_target": [t.replace("{cov}", "{cov} de la cible du jour" if lang == "fr" else "{cov} of the day's target") for t in W["outside_target"]]}


def days_book(lang):
    """The same words for a range of days: “the day's target” becomes “the target for these days”."""
    def turn(x):
        if isinstance(x, dict):
            return {k: turn(v) for k, v in x.items()}
        if isinstance(x, list):
            return [turn(v) for v in x]
        return x.replace("of the day's target", "of the target for these days").replace("the day's target", "the target for these days").replace("la cible du jour", "la cible de ces jours") if isinstance(x, str) else x
    W = day_book(lang)
    # what holds for one day of a series stays as it is
    return {**W, **{k: turn(W[k]) for k in ("overall_day", "overall_day_bare", "its_day", "titles", "outside_target")}}


def book_of(lang):
    return FR if lang == "fr" else EN

LABELS_FR |= {'Children enrolled': 'Enfants inscrits', 'Children treated in every cycle': 'Enfants traités à chaque cycle', 'Treated in every cycle': 'Traités à chaque cycle', 'Children never treated': 'Enfants jamais traités', 'Drop-off, cycle 1 to 3': 'Abandon, cycle 1 à 3', 'Drop-off, cycle 1 to 2': 'Abandon, cycle 1 à 2', 'Drop-off, cycle 2 to 3': 'Abandon, cycle 2 à 3', 'Lost after cycle 1': 'Perdus après le cycle 1', 'Lost after cycle 2': 'Perdus après le cycle 2', 'Lost by cycle 3': 'Perdus avant le cycle 3', 'Records with a problem, share': 'Part des enregistrements avec un problème', 'Records with a problem': 'Enregistrements avec un problème', 'Missing location': 'Sans position', 'Duplicate records': 'Doublons', 'Duplicate rate': 'Part de doublons', 'Never visited, share': 'Part jamais visitée', 'Households never visited': 'Ménages jamais visités', 'Enrolled households': 'Ménages enregistrés', 'Sync rate': 'Synchronisation', 'Days synced': 'Jours synchronisés', 'Distributor days': 'Jours de travail', 'Records that arrived late': 'Enregistrements arrivés en retard', 'Distributors': 'Distributeurs', 'Never synced': 'Jamais synchronisés', 'Low sync': 'Synchronisation faible', 'Stopped syncing': 'Synchronisation arrêtée', 'Days out of stock': 'Jours de rupture de stock', 'Still to reach': 'Reste à faire', 'SPAQ 1 children': 'Enfants SPAQ 1', 'SPAQ 2 children': 'Enfants SPAQ 2', 'Health facilities': 'Établissements de santé', 'Households visited': 'Ménages visités', 'Population coverage': 'Couverture de la population', 'Given a second dose': 'Deuxième dose donnée', 'Referrals': 'Références', 'Households registered': 'Ménages enregistrés', 'People registered': 'Personnes enregistrées', 'Target, cycle 1': 'Cible, cycle 1', 'Treated, cycle 1': 'Traités, cycle 1', 'Target achievement, cycle 1': 'Part de la cible atteinte, cycle 1', 'Children treated in cycle 1': 'Enfants traités au cycle 1', 'Target, cycle 2': 'Cible, cycle 2', 'Treated, cycle 2': 'Traités, cycle 2', 'Target achievement, cycle 2': 'Part de la cible atteinte, cycle 2', 'Children treated in cycle 2': 'Enfants traités au cycle 2', 'Target, cycle 3': 'Cible, cycle 3', 'Treated, cycle 3': 'Traités, cycle 3', 'Target achievement, cycle 3': 'Part de la cible atteinte, cycle 3', 'Children treated in cycle 3': 'Enfants traités au cycle 3'}


def label(text, lang):
    return LABELS_FR.get(text) or f"{text} (en anglais)" if lang == "fr" else text
