"""Words that claim something, in English and French, and what each one needs."""
import re

I = re.IGNORECASE
rx = lambda s: re.compile(s, I)

EXCEED = {"en": rx(r"\b(surpass\w*|exceed\w*|beat|outperform\w*|topped|(?:above|over|beyond|more than) (?:the|its|their) (?:\w+ )?(?:target|goal|plan))\b"),
          "fr": rx(r"\b(dépass\w*|surpass\w*|excèd\w*|excéd\w*|au[- ]delà de|au-dessus de (?:la|sa|leur|l['’])\s?(?:cible|objectif))")}
MET = {"en": rx(r"\b(?:met|hit|achieved|reached|meeting|reaching|hitting) (?:the|its|their|his|her|all|every)(?: \w+['’]?s?){0,3} (?:targets?|goals?|plan)\b|\bon target\b|\btargets? (?:was|were) (?:met|reached|achieved)\b"),
       "fr": rx(r"\b(?:atteint|atteignent|atteindre) (?:la|sa|leur|l['’]|son|toutes|tous)\s?(?:\w+ )?(?:cibles?|objectifs?)\b|\b(?:cible|objectif) (?:est |a été )?atteinte?\b")}
SHORT = {"en": rx(r"\b(?:fell short|falls short|missed (?:the|its|their) (?:\w+ )?target|short of (?:the|its|their) (?:\w+ )?target|(?:below|under) (?:the|its|their) (?:\w+ )?(?:target|goal))\b"),
         "fr": rx(r"\b(?:n['’](?:a|ont) pas atteint|sous (?:la|sa|leur) cible|en deçà de)\b")}
RISE = {"en": rx(r"\b(rose|risen|increas\w*|grew|grown|climbed|went up|gained|up from)\b"), "fr": rx(r"\b(augment\w*|progress\w*|monté\w*|en hausse|hausse|passé\w* de)\b")}
FALL = {"en": rx(r"\b(fell(?! short)|fallen|dropped|declin\w*|decreas\w*|went down|slipped|slid|down from|lost ground)\b"), "fr": rx(r"\b(baiss\w*|recul\w*|diminu\w*|chut\w*|en baisse|baisse)\b")}
BETTER = {"en": rx(r"\b(improv\w*|better than|recover\w*|caught up)\b"), "fr": rx(r"\b(amélior\w*|mieux que|rattrap\w*)\b")}
WORSE = {"en": rx(r"\b(worsen\w*|deteriorat\w*|worse than)\b"), "fr": rx(r"\b(aggrav\w*|détérior\w*|dégrad\w*|pire que)\b")}
SECOND = {"en": rx(r"\b(?:next|second)[- ](lowest|highest)\b"), "fr": rx(r"\b(?:deuxième|second\w*|suivant\w*) (?:plus )?(faible|bas\w*|élevé\w*|haut\w*)\b|\b(?:plus )?(faible|bas\w*|élevé\w*) suivant\w*\b")}
NEXT = {"en": rx(r"\bcomes next\b"), "fr": rx(r"\bvient ensuite\b")}
LOWEST = {"en": rx(r"\b(lowest|weakest|smallest|fewest|least)\b"), "fr": rx(r"\b(?:la|le|les|résultat) (?:moins|plus) (faibles?|bas(?:se)?|petite?s?)\b")}
HIGHEST = {"en": rx(r"\b(highest|largest|biggest|strongest|top)\b"), "fr": rx(r"\b(?:la|le|les) plus (élevée?s?|hauts?|hautes?|grande?s?|fortes?)\b")}
WORST = {"en": rx(r"\bworst\b"), "fr": rx(r"\b(?:la|le|les) (?:pire|plus mauvais\w*)\b")}
BEST = {"en": rx(r"\bbest\b"), "fr": rx(r"\b(?:la|le|les) meilleure?s?\b")}
COMMONEST = {"en": rx(r"\bmost (?:common|frequent)\b"), "fr": rx(r"\bla plus (?:fréquente|courante)\b")}
FELL_MOST = {"en": rx(r"\b(?:fell|dropped|declined) (?:the )?(?:most|furthest|farthest)\b"), "fr": rx(r"\b(?:a )?(?:le plus (?:reculé|baissé|chuté))\b")}
ROSE_MOST = {"en": rx(r"\b(?:rose|improved|increased|grew) (?:the )?(?:most|furthest)\b"), "fr": rx(r"\ba le plus (?:progressé|augmenté)\b")}
BAND = {"en": rx(r"\b(low|moderate|high)\b(?=[ -](?:result|coverage|status|level|band|performance)\b)|\((low|moderate|high)\)"), "fr": rx(r"\b(?:résultat|niveau) (faible|moyen|élevé)\b|\((faible|moyen|élevé)\)")}
CAUSE = {"en": rx(r"\b(because|due to|caused|causing|as a result of|led to|leading to|thanks to|owing to|driven by|explained by|the reason (?:is|was)|since the rain)\b"),
         "fr": rx(r"\b(parce que?|à cause d\w*|en raison d\w*|grâce aux?|dû à|due à|dus à|causé\w*|expliqu\w* par|a entraîné|ont entraîné)")}
MAYBE = {"en": rx(r"\b(may|might|could|possibly|perhaps|whether|if)\b"), "fr": rx(r"\b(peut|peuvent|pourrai\w*|peut-être|si)\b")}
PAST = {"en": rx(r"\b(yesterday|the day before|last (?:week|month|year|campaign|round)|previous (?:day|week|month|year|campaign|round)|since last)\b"),
        "fr": rx(r"\b(hier|la veille|(?:semaine|année|campagne) (?:dernière|précédente)|l['’]an dernier)\b")}
DONE = {"en": rx(r"\b(resolved|fixed|solved|closed out|dealt with)\b"), "fr": rx(r"\b(résolu\w*|réglé\w*|corrigé\w*)\b")}
SYNCED = {"en": rx(r"\bsynced\b"), "fr": rx(r"\bsynchronisé\w*\b")}
CUTOFF = {"en": rx(r"\bby (?:the )?(?:\d{1,2}[:.]\d\d|end of|midnight)"), "fr": rx(r"\b(?:avant|à) (?:\d{1,2}\s?h|la fin)")}
UNKNOWN = {"en": rx(r"\b(unknown|not recorded|unspecified)\b(?=\s+(?:had|has|have|was|were|is|are|did|reached|needs?|came)\b)"), "fr": rx(r"\b(inconnue?s?|non renseigné\w*)\b(?=\s+(?:a|ont|avait|est|sont|atteint)\b)")}
ACCUSE = {"en": rx(r"\b(fraud\w*|falsif\w*|fabricat\w*|cheat\w*|lazy|laziness|stole|steal\w*|theft|dishonest\w*|incompeten\w*|careless\w*|invented records?|fake\w*|suspicious\w*|negligen\w*)\b"),
          "fr": rx(r"\b(fraud\w*|falsifi\w*|trich\w*|paresse\w*|vol[eé]\w*|malhonnête\w*|incompéten\w*|négligen\w*|suspect\w*)\b")}
WORKER = rx(r"\bCDD[-_ ]?\d+\b")
WORTH = {"en": rx(r"\bworth checking\b"), "fr": rx(r"\bà vérifier\b")}
VAGUE = {"en": rx(r"\b(significant\w*|substantial\w*|dramatic\w*|doubled|halved|tripled|majority|minority|most (?:districts?|areas?|facilit\w+|children|households?|people|of)|nearly all|almost all|hugely?|massive\w*|vast)\b"),
         "fr": rx(r"\b(significati\w*|considérabl\w*|doublé|triplé|divisé par deux|la majorité|la plupart|presque tou\w+|énorm\w*|massi\w+)\b")}
ALL = {"en": rx(r"\b(?:all|every|no|none of the|each)\b(?: \{\{fact:[^}]+\}\})?(?: of the)? (?:the )?(?:other )?(districts?|areas?|facilit\w+|wards?)\b"), "fr": rx(r"\b(?:tous les|toutes les|aucun\w*|chaque)\b(?: \{\{fact:[^}]+\}\})?(?: autres)? (districts?|zones?|établissements?|centres?)\b")}
JUDGE = {"en": rx(r"\b(success\w*|fail(?:ed|ure|s|ing)?|well|poor\w*|excellent\w*|good|bad|strong\w*|weak\w*|great|outstanding|impressive\w*|disappoint\w*|remarkabl\w*|serious\w*|alarming\w*|behind|ahead|widespread|common|rare\w*|enough|sufficient\w*|complete\w*|everywhere)\b"),
         "fr": rx(r"\b(succès|réussi\w*|échec|échou\w*|bien|bon(?:ne)?s?|mauvais\w*|excellent\w*|fort\w*|faible\w*|remarquabl\w*|alarmant\w*|grave\w*|en retard|en avance|partout|suffisant\w*|rare\w*)\b")}
NOT = {"en": rx(r"(?:\b(?:not|never|without|nor|no|yet to|failed to|to|if|whether|should|would|could|can)\s+(?:\w+\s+){0,2}|n['’]t\s+(?:\w+\s+){0,2})$"), "fr": rx(r"(?:\bn['’]\w*\s(?:\w+\s+)?(?:pas\s+|jamais\s+)?|\b(?:pas|jamais|sans|aucun\w*|pour|si)\s+(?:\w+\s+){0,2})$")}
NUMBER_WORDS = {"en": rx(r"\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|half|third of|thirds|quarters?|dozens?|twice|double|triple|one (?:in|out of|district|facility|area|ward))\b"),
                "fr": rx(r"\b(deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingt|trente|quarante|cinquante|soixante|cents?|mille|milliers?|millions?|moitié|tiers|quart|double|triple|dizaines?)\b")}
DAY_TARGET = {"en": rx(r"\b(daily target|day['’]s target|day['’]s (?:planned|targeted) \w+|target (?:for|of) (?:the day|these days|those days))\b"), "fr": rx(r"\b((?:cible|objectif) (?:journali[eè]re?|quotidien\w*|du jour|de ces jours|de la journée)|(?:prévue?s?|ciblée?s?) du jour)\b")}
WHOLE_TARGET = {"en": rx(r"\b((?:overall|whole|total|full|entire|final|cumulative) (?:campaign(?:['’]s)? )?(?:target|coverage)|whole campaign['’]s target|campaign['’]?s? target|cumulative)\b"), "fr": rx(r"\b((?:cible|objectif|couverture) (?:totale?|globale?|finale?|cumulée?|de (?:toute )?la campagne))\b")}
COVERAGE = {"en": rx(r"\b(?:(\w+) )?coverage\b(?! of (?:the|its|their)\b)"), "fr": rx(r"\bcouverture\b(?! (?:de |du |des |en )\w+)")}
COVERAGE_OK = {"en": {"net", "household", "population", "treatment", "people"}, "fr": set()}

# What a sentence must mention for a number of this kind to be described truly.
ABOUT = {
    "target_achievement": (r"target|planned", r"cibl|prévu"), "target": (r"target|planned|aim", r"cibl|prévu"), "treated": (r"treat|gave|given|reached|got|recei", r"trait|administr|reçu|donné"),
    "target_gap": (r"not given|still|miss|short|not (?:given|reached|done|treated)|fewer|below plan|left", r"manqu|reste|non |pas |de moins|sous le plan"), "not_treated": (r"visits|not treated|no treatment|did not end", r"visites|non trait|sans trait|pas (?:été )?trait|pas abouti"),
    "records": (r"visit|record", r"visite|enregistr"), "refused": (r"refus", r"refus"), "refused_rate": (r"refus", r"refus"), "absent": (r"absent|not (?:at )?home|away", r"absent"), "absent_rate": (r"absent|away", r"absent"),
    "population_coverage": (r"visit|record|population", r"visite|population"), "treatment_coverage": (r"visit|treatment coverage", r"visite|couverture"),
    "net_coverage": (r"net|of (?:its|their|the)(?: day's)? target\b(?! (?:pop|hous|peop))", r"moustiquaire|de (?:sa|la|leur) cible"), "target_nets": (r"net", r"moustiquaire"), "nets_distributed": (r"net", r"moustiquaire"), "household_coverage": (r"household|home", r"ménage"),
    "target_households": (r"household", r"ménage"), "households_visited": (r"household|visit", r"ménage"), "people_coverage": (r"people|live|population", r"personne|habit|population"), "people_covered": (r"people|live", r"personne|habit"), "target_people": (r"people", r"personne"),
    "missed_rate": (r"visit|missed", r"visit"), "households_missed": (r"visit|missed", r"visit"), "households_enrolled": (r"household|registered|enrolled", r"ménage"),
    "full_course_rate": (r"every cycle|all cycles", r"chaque cycle|tous les cycles"), "children_all_cycles": (r"every cycle|all cycles", r"chaque cycle|tous les cycles"), "children_enrolled": (r"enrolled|registered", r"inscrit|enregistr"),
    "children_never": (r"never|not once|no cycle", r"jamais|aucun cycle"), "dropoff_1_to_3": (r"drop|lost|did not|not treated|missed", r"perdu|abandon|n['’]ont pas|pas (?:été )?trait"), "children_lost_1_to_3": (r"drop|lost|did not|not treated|missed", r"perdu|n['’]ont pas|pas (?:été )?trait"),
    "sync_rate": (r"sync|phone", r"synchron|téléphone"), "days_synced": (r"sync", r"synchron"), "sync_days_due": (r"sync|phone|day", r"synchron|jour"), "late_records": (r"late|after", r"retard|après"),
    "distributors_never_synced": (r"never", r"jamais"), "distributors": (r"distributor|worker|phone", r"distributeur|agent|téléphone"), "record_issue_rate": (r"problem|error|gap", r"problème|erreur"), "records_with_issue": (r"problem|error", r"problème|erreur"),
    "missing_gps": (r"location|gps|position", r"position|gps|localis"), "duplicates": (r"duplicat|twice", r"doublon|double"), "stock_out_days": (r"stock|ran out|run out|without", r"stock|rupture"),
    "balance_lost": (r"lost|damaged", r"perdu|endommag"), "balance_returned": (r"return", r"retourn|rendu"), "balance_received": (r"receiv", r"reçu"), "balance_used": (r"given|used", r"donné|utilis|administr"),
    "gap_share": (r"short|miss|still", r"manqu|écart|déficit"), "cov_without": (r"without|other", r"sans|autres"), "short": (r"short|below|gap", r"en deçà|sous|manqu|écart"),
    "whole_target": (r"target", r"cible|objectif"), "whole_coverage": (r"whole campaign['’]s target|whole target|so far", r"toute la campagne|cible totale|à ce jour"), "treated_so_far": (r"so far|since|from the first", r"à ce jour|depuis"),
}
ABOUT |= {k: ABOUT[v] for k, v in (("treated_in_coverage", "treated"), ("nets_in_coverage", "nets_distributed"), ("households_in_coverage", "households_visited"), ("people_in_coverage", "people_covered"))}
ABOUT |= {k: (r"no target|without a target", r"aucune cible|sans cible") for k in ("treated_without_target", "nets_without_target")} | {k: (r"no records", r"sans aucun enregistrement|aucun enregistrement") for k in ("target_without_records", "target_nets_without_records")}
ABOUT |= {"n_areas_silent": (r"no records", r"aucun enregistrement"), "cov_heard": (r"places with records", r"lieux avec des enregistrements"), "target_heard": (r"places with records", r"lieux avec des enregistrements")}
ABOUT = {k: {"en": rx(a), "fr": rx(b)} for k, (a, b) in ABOUT.items()}
CAMPAIGN_WORDS = {"en": rx(r"\b(campaign|overall|together|in total|across|districts|all|others|elsewhere|facilities|programme|average)\b"), "fr": rx(r"\b(campagne|ensemble|au total|tous|toutes|autres|ailleurs|districts|établissements|moyenne)\b")}
LOW_IS_GOOD = rx(r"refus|absent|miss|never|dropoff|lost|not_treated|issue|duplicat|gap|stock_out|died|migrated|closed|late|under|low")
