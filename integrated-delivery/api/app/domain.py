"""Records the service works with. Programme, household, worker and facility data come from HCM-shaped
sources; requests, tasks, visits and events are created here."""
from dataclasses import dataclass, field
from typing import Optional

OPEN, ASSIGNED, UNASSIGNED, DONE = "OPEN", "ASSIGNED", "UNASSIGNED", "DONE"

# HCM task statuses that count as a delivery
DELIVERED_STATUSES = {"DELIVERED", "ADMINISTRATION_SUCCESS"}
HCM_STATUSES = DELIVERED_STATUSES | {
    "ADMINISTRATION_FAILED", "BENEFICIARY_REFUSED", "CLOSED_HOUSEHOLD", "NOT_ADMINISTERED", "INELIGIBLE",
    "BENEFICIARY_DIED", "BENEFICIARY_MIGRATED", "BENEFICIARY_ABSENT", "BENEFICIARY_REFERRED", "VISITED",
    "VACCINATED_ELSEWHERE",
}

REASONS = {
    "NO_QUALIFIED_WORKER": "Nobody in the area has the skill",
    "NO_COLD_CHAIN": "Skilled workers exist, none with cold chain",
    "STOCK_SHORT": "Not enough stock at any pick-up point",
    "OUT_OF_RANGE": "The household is beyond every eligible worker's range of a stocked pick-up point",
    "NO_CAPACITY": "Workers exist, but the date window is full",
    "OUTSIDE_AREA": "The programme's boundaries do not cover the household",
}
# how far a worker got before failing; the furthest any worker got is the reason reported
REASON_ORDER = ["NO_QUALIFIED_WORKER", "NO_COLD_CHAIN", "STOCK_SHORT", "OUT_OF_RANGE", "NO_CAPACITY"]


@dataclass
class Programme:
    id: str                      # HCM project id of the programme's root project
    name: str
    intervention: str            # HCM project type code, e.g. POLIO
    hierarchy_type: str          # the programme's own boundary hierarchy
    beneficiary_type: str        # INDIVIDUAL or HOUSEHOLD
    rules: list                  # HCM dose criteria: [{condition, product, productVariantId, quantity}]
    needs_cold_chain: bool
    carry_units: float           # load of one delivered unit, in the worker's carry units
    boundaries: dict             # boundary code -> set of H3 cells (working resolution)
    hcm_project_id: Optional[str] = None   # project in the live HCM that deliveries are saved against
    hcm_boundary_code: Optional[str] = None                 # boundary code the live HCM knows, for saved records
    hcm_variants: dict = field(default_factory=dict)        # product name -> product variant id in the live HCM

    @property
    def cells(self) -> set:
        out = set()
        for cells in self.boundaries.values():
            out |= cells
        return out


@dataclass
class Member:
    id: str
    age_months: Optional[int]
    gender: Optional[str] = None


@dataclass
class Household:
    id: str
    lat: float
    lon: float
    member_count: int
    members: list
    cell: str = ""
    match_cell: str = ""
    source_programme: Optional[str] = None   # programme whose registration this record came from
    planned: bool = True                     # False: shown as a possible duplicate only, never given tasks


@dataclass
class Worker:
    id: str
    role: str
    interventions: list          # what they are qualified to deliver (from project staff assignments)
    transport: str               # added by us
    range_km: float              # added by us, follows from transport
    cold_chain: bool             # added by us
    carry_capacity: float
    max_visits_per_day: int


@dataclass
class Facility:
    id: str
    name: str
    kind: str
    lat: float
    lon: float
    stock: dict                  # product -> quantity available
    location_estimated: bool = False


@dataclass
class Request:
    id: str
    programme_id: str
    cells: set                   # where the programme wants delivery
    start_date: str
    days: int
    created_by: str
    created_at: float
    note: str = ""
    status: str = "OPEN"         # OPEN or CANCELLED
    assigned_at: Optional[float] = None


@dataclass
class Task:
    id: str
    request_id: str
    programme_id: str
    intervention: str
    household_id: str
    member_id: Optional[str]
    product: str
    product_variant_id: Optional[str]
    quantity: float
    needs_cold_chain: bool
    carry_units: float
    state: str = OPEN
    reason: Optional[str] = None
    visit_id: Optional[str] = None
    worker_id: Optional[str] = None
    date: Optional[str] = None
    hcm_status: Optional[str] = None
    completed_on: Optional[str] = None
    hcm_task_id: Optional[str] = None
    hcm_stored: Optional[bool] = None


@dataclass
class Visit:
    id: str
    household_id: str
    date: str
    worker_id: str
    task_ids: list
    pickups: list                # [{facility_id, product, quantity}]
    split: bool = False          # True when the household's tasks could not all go to one worker
    order: int = 0


@dataclass
class State:
    programmes: dict = field(default_factory=dict)
    households: dict = field(default_factory=dict)
    workers: dict = field(default_factory=dict)
    facilities: dict = field(default_factory=dict)
    requests: dict = field(default_factory=dict)
    tasks: dict = field(default_factory=dict)
    visits: dict = field(default_factory=dict)
    events: list = field(default_factory=list)
    source_note: str = ""
    seq: int = 0

    def next_id(self, prefix: str) -> str:
        self.seq += 1
        return f"{prefix}-{self.seq:05d}"
