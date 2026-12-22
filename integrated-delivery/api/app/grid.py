"""H3 helpers. Resolution 9 is the working grid, 7 the overview, 12 flags possible same-household records."""
import h3

WORK_RES = 9
OVERVIEW_RES = 7
MATCH_RES = 12


def cell(lat: float, lon: float, res: int = WORK_RES) -> str:
    return h3.latlng_to_cell(lat, lon, res)


def parent(cell_id: str, res: int) -> str:
    return h3.cell_to_parent(cell_id, res)


def polygon_cells(ring: list, res: int = WORK_RES) -> set:
    """Cells whose centre falls inside a polygon given as [[lon, lat], ...] (GeoJSON order)."""
    return set(h3.polygon_to_cells(h3.LatLngPoly([(lat, lon) for lon, lat in ring]), res))


def boundary_of(cell_id: str) -> list:
    """Cell outline as [[lon, lat], ...] for drawing."""
    return [[lon, lat] for lat, lon in h3.cell_to_boundary(cell_id)]


def km(a: tuple, b: tuple) -> float:
    return h3.great_circle_distance(a, b, unit="km")
