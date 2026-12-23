import h3
import pytest

from app.errors import CrosswalkError
from app.records import Observer, SeedRecords, summarise
from app.settings import load_settings
from tests.conftest import TENANT

RES = 8


def cell(latitude, longitude):
    return h3.latlng_to_cell(latitude, longitude, RES)


# The middle of a cell, rounded as the summary query rounds, and a point 110 m north of it.
LAT, LON = (round(value, 3) for value in h3.cell_to_latlng(cell(2.0, 2.0)))
NEAR = round(LAT + 0.001, 3)


class Counting(SeedRecords):
    def __init__(self, seed_dir):
        super().__init__(seed_dir)
        self.batches = []

    def bins(self, tenant, codes):
        self.batches.append(list(codes))
        return super().bins(tenant, codes)


def everything(bins, codes):
    return {code: kinds["all"] for code, kinds in summarise(bins, codes, RES, minimum=5).items()}


def observer(env=None):
    settings = load_settings(env or {})
    source = Counting(settings.seed_dir)
    return Observer(settings, source), source


def test_nearby_coordinates_add_up_in_one_cell_and_small_counts_are_dropped():
    bins = [("A", LAT, LON, 12, 0), ("A", NEAR, LON, 8, 0), ("A", LAT + 0.01, LON, 3, 0)]
    found = everything([*bins, ("B", LAT, LON, 4, 0)], ["A", "B", "C"])
    assert found["A"].cells == {cell(LAT, LON): 20}
    assert found["A"].cells_below_minimum == 1
    assert (found["B"].cells, found["B"].cells_below_minimum) == ({}, 1)
    assert (found["C"].cells, found["C"].cells_below_minimum) == ({}, 0)


def test_the_minimum_is_applied_per_code_before_any_sum():
    # 4 + 4 in one cell is 8, but neither code alone reaches 5: nothing may be shown.
    found = everything([("A", 2.0, 2.0, 4, 0), ("B", 2.0, 2.0, 4, 0)], ["A", "B"])
    assert found["A"].cells == found["B"].cells == {}


def test_records_with_no_usable_place_are_counted_not_mapped():
    bins = [
        ("A", 0.0, 0.0, 4, 0),
        ("A", 95.0, 10.0, 2, 0),
        ("A", 2.0, 2.0, 6, 0),
        ("Z", 2.0, 2.0, 9, 0),
    ]
    found = everything(bins, ["A"])
    assert found["A"].records_not_located == 6
    fewer = everything([("A", 0.0, 0.0, 4, 0)], ["A"])
    assert fewer["A"].records_not_located == 0  # below the minimum: not reported
    assert list(found["A"].cells.values()) == [6]
    assert "Z" not in found


def test_the_seed_summary_gives_each_village_one_cell(seed):
    watch, _ = observer()
    found = watch.observe(TENANT, ["V01", "V02", "V11", "V12"])
    assert found["V01"].cells == {cell(LAT, LON): 20}
    assert found["V01"].cells_below_minimum == 1
    assert found["V01"].cells.keys().isdisjoint(found["V02"].cells)
    assert found["V11"].cells == {}  # nothing filed there
    assert (found["V12"].cells, found["V12"].cells_below_minimum) == ({}, 1)


def test_codes_are_read_in_batches_and_kept_between_requests():
    watch, source = observer({"RECORDS_BATCH_CODES": "2"})
    watch.observe(TENANT, ["V01", "V02", "V03"])
    assert source.batches == [["V01", "V02"], ["V03"]]
    watch.observe(TENANT, ["V02", "V03", "V04"])
    assert source.batches[2:] == [["V04"]]


def test_a_request_for_too_many_codes_is_refused_before_any_read():
    watch, source = observer({"RECORDS_MAX_CODES": "2"})
    with pytest.raises(CrosswalkError, match="at most 2 boundary codes") as error:
        watch.observe(TENANT, ["V01", "V02", "V03"])
    assert (error.value.status, source.batches) == (422, [])


def test_a_tenant_without_records_is_refused():
    watch, _ = observer()
    assert watch.has(TENANT) and not watch.has("nowhere")
    with pytest.raises(CrosswalkError, match="not set up for tenant nowhere"):
        watch.observe("nowhere", ["V01"])


def test_households_are_counted_apart_from_all_records_and_cached_apart():
    watch, source = observer()
    everything = watch.observe(TENANT, ["V01", "V09"])
    homes = watch.observe(TENANT, ["V01", "V09"], "households")
    assert (sum(everything["V01"].cells.values()), sum(homes["V01"].cells.values())) == (20, 6)
    assert homes["V09"].cells == {} and homes["V09"].cells_below_minimum == 1
    assert len(source.batches) == 1  # both kinds come from one read


@pytest.mark.parametrize(
    "records,households,shown",
    [(20, 6, 6), (9, 5, 0), (9, 9, 9), (10, 5, 5), (6, 4, 0), (4, 4, 0)],
)
def test_a_household_count_is_withheld_when_the_difference_would_show_a_few_others(
    records, households, shown
):
    """all minus households is the count of the other records in the cell: it must be zero
    or at the minimum too, or subtracting one answer from the other would show it."""
    found = summarise([("A", LAT, LON, records, households)], ["A"], RES, minimum=5)["A"]
    assert sum(found["households"].cells.values()) == shown
    difference = sum(found["all"].cells.values()) - shown
    assert shown == 0 or difference == 0 or difference >= 5
    assert found["households"].cells_below_minimum == (0 if shown else 1)


def test_codes_near_a_set_of_cells_are_found_without_reading_counts():
    watch, source = observer({"RECORDS_SCAN_BATCH_CODES": "2"})
    cells = frozenset(watch.observe(TENANT, ["V01"])["V01"].cells)
    source.batches.clear()
    near = watch.codes_near(TENANT, ["V01", "V02", "W01", "W02", "W03"], cells)
    assert near == {"V01", "W01"}  # W01's records are in the same cell as V01's
    assert source.batches == [["V01", "V02"], ["W01", "W02"], ["W03"]]
    assert watch.codes_near(TENANT, ["W01"], frozenset()) == set()


def test_looking_through_too_many_codes_is_refused():
    watch, source = observer({"RECORDS_MAX_SCAN_CODES": "2"})
    with pytest.raises(CrosswalkError, match="at most 2 are looked through"):
        watch.codes_near(TENANT, ["V01", "V02", "V03"], frozenset({cell(LAT, LON)}))
    assert source.batches == []


def test_the_whole_look_through_has_one_time_limit():
    settings = load_settings(
        {"RECORDS_SCAN_BATCH_CODES": "1", "RECORDS_SCAN_TIMEOUT_SECONDS": "10"}
    )
    source = Counting(settings.seed_dir)
    now = [0.0]

    def clock():
        now[0] += 6  # every look at the clock is six seconds later
        return now[0]

    watch = Observer(settings, source, clock)
    with pytest.raises(CrosswalkError) as error:
        watch.codes_near(TENANT, ["V01", "V02", "V03", "V04"], frozenset({cell(LAT, LON)}))
    assert (error.value.status, len(source.batches)) == (504, 1)
