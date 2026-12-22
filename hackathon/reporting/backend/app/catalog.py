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
# SPAQ stock, one row per holder, with a set of quantities for each product.
PRODUCTS = {"spaq1": "SPAQ 1", "spaq2": "SPAQ 2"}
_PLACE = [
    Column("country", "Country", "dimension", "Country", True),
    Column("state", "State", "dimension", "State, also called province", True),
    Column("lga", "LGA", "dimension", "Local government area", True),
    Column("ward", "Ward", "dimension", "Ward", True),
    Column("health_facility", "Health Facility", "dimension", "Health facility", True),
]


def _quantities(*measures: tuple[str, str, str, bool]) -> list[Column]:
    return [
        Column(f"{key}_{m}", f"{name} {label}", "measure", f"{description} ({name})", default)
        for key, name in PRODUCTS.items()
        for m, label, description, default in measures
    ]


_RECEIVED = ("received", "received", "Accepted stock received", True)
_RETURNED = ("returned", "returned", "Stock returned", True)
_LOST = ("lost", "lost or damaged", "Lost or damaged", False)
_TRANSIT = ("in_transit", "in transit", "Sent to the holder, not yet accepted", True)
_IN_HAND = ("in_hand", "in hand", "Stock in hand", True)
STOCK_FACILITY_COLUMNS = _PLACE + _quantities(
    _RECEIVED, ("issued", "issued", "Issued to users or other facilities", True), _RETURNED, _LOST, _TRANSIT, _IN_HAND
)
STOCK_USER_COLUMNS = (
    _PLACE
    + [
        _restricted("username", "Username", "User holding the stock", True),
        _restricted("name_of_user", "Name of user", "Name of that user", True),
    ]
    + _quantities(
        _RECEIVED,
        ("administered", "administered", "Used in successful administrations", True),
        ("issued", "passed on", "Passed on to another holder", False),
        _RETURNED,
        _LOST,
        _TRANSIT,
        _IN_HAND,
    )
)

DATASETS = {
    "distribution": ("Coverage and distribution", COLUMNS),
    "child_list": ("Children list, one row per child and dose", CHILD_COLUMNS),
    "stock_facility": ("SPAQ stock in hand by health facility", STOCK_FACILITY_COLUMNS),
    "stock_user": ("SPAQ stock in hand by user", STOCK_USER_COLUMNS),
}


def mask(key: str, value):
    if value in (None, ""):
        return value
    if key in ("latitude", "longitude"):
        return "hidden"
    text = str(value)
    if key in ("beneficiary_id", "username"):
        return "***" + text[-3:]
    return " ".join(word[0] + "***" for word in text.split())


def as_dicts(columns) -> list[dict]:
    return [asdict(c) for c in columns]
