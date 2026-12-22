"""The only columns a report may use. The AI picks from these; it never writes SQL."""
from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class Column:
    key: str
    label: str
    kind: str  # dimension | measure | derived
    description: str
    default: bool = False
    sensitivity: str = "open"


# Dimension key -> area level in the boundary hierarchy.
AREA_LEVELS = {"country": 1, "state": 2, "lga": 3, "ward": 4, "health_facility": 5, "community": 6}
LEVEL_WORDS = ["one", "two", "three", "four", "five", "six"]


def code_column(level: int) -> str:
    return f"level_{LEVEL_WORDS[level - 1]}_code"


COLUMNS = [
    Column("country", "Country", "dimension", "Country"),
    Column("state", "State", "dimension", "State"),
    Column("lga", "LGA", "dimension", "Local government area"),
    Column("ward", "Ward", "dimension", "Ward", default=True),
    Column("health_facility", "Health Facility", "dimension", "Health facility catchment"),
    Column("community", "Community", "dimension", "Community or settlement"),
    Column("cycle", "Cycle", "dimension", "SMC campaign cycle"),
    Column("target", "Target", "measure", "Children targeted per cycle", default=True),
    Column("reached", "Children reached", "measure", "Unique children successfully given SPAQ", default=True),
    Column("quantity", "Quantity given", "measure", "Product units administered"),
    Column("coverage_pct", "Coverage %", "derived", "Children reached / per-cycle target x 100", default=True),
    Column("gap", "Children not reached", "derived", "Per-cycle target minus children reached"),
]
BY_KEY = {c.key: c for c in COLUMNS}


def _restricted(key: str, label: str, description: str, default: bool = False) -> Column:
    return Column(key, label, "dimension", description, default, "restricted")


# One row per child and dose.
CHILD_COLUMNS = [
    Column("country", "Country", "dimension", "Country"),
    Column("state", "State", "dimension", "State, also called province"),
    Column("lga", "LGA", "dimension", "Local government area", True),
    Column("ward", "Ward", "dimension", "Ward", True),
    Column("health_facility", "Health Facility", "dimension", "Health facility catchment", True),
    Column("community", "Community", "dimension", "Community or settlement"),
    Column("date", "Date", "dimension", "Date of administration", True),
    Column("cycle", "Cycle", "dimension", "SMC campaign cycle", True),
    Column("dose", "Dose", "dimension", "Dose number within the cycle (redose)"),
    Column("product", "Product", "dimension", "Product given", True),
    Column("status", "Status", "dimension", "Administration status", True),
    Column("quantity", "Quantity", "dimension", "Units given", True),
    Column("gender", "Gender", "dimension", "Gender of the child", True),
    Column("age_months", "Age (months)", "dimension", "Age on the date of administration", True),
    _restricted("child_name", "Child name", "Name of the child", True),
    _restricted("household_head", "Household head", "Name of the household head", True),
    _restricted("beneficiary_id", "Beneficiary ID", "Readable ID of the child"),
    _restricted("username", "Username", "User who recorded the dose", True),
    _restricted("name_of_user", "Name of user", "Name of that user"),
    _restricted("latitude", "Latitude", "Where it was recorded"),
    _restricted("longitude", "Longitude", "Where it was recorded"),
]
CHILD_BY_KEY = {c.key: c for c in CHILD_COLUMNS}
DATASETS = {
    "distribution": ("Coverage and distribution", COLUMNS),
    "child_list": ("Children list, one row per child and dose", CHILD_COLUMNS),
}


def as_dicts(columns) -> list[dict]:
    return [asdict(c) for c in columns]
