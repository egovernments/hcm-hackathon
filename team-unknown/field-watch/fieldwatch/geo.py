"""Small geometry helpers (pure Python, no shapely needed).

Polygons are lists of (lat, lon) tuples. Distances are in metres, using a local
equirectangular approximation that is accurate to well under 1% at campaign scale.
"""
import math

M_PER_DEG_LAT = 111_320.0


def m_per_deg_lon(lat: float) -> float:
    return M_PER_DEG_LAT * math.cos(math.radians(lat))


def point_in_polygon(lat: float, lon: float, poly) -> bool:
    """Ray casting. poly is a list of (lat, lon)."""
    inside = False
    n = len(poly)
    for i in range(n):
        lat1, lon1 = poly[i]
        lat2, lon2 = poly[(i + 1) % n]
        if (lon1 > lon) != (lon2 > lon):
            lat_at = lat1 + (lon - lon1) * (lat2 - lat1) / (lon2 - lon1)
            if lat < lat_at:
                inside = not inside
    return inside


def _seg_dist_m(plat, plon, a, b) -> float:
    k_lon = m_per_deg_lon(plat)
    ax, ay = (a[1] - plon) * k_lon, (a[0] - plat) * M_PER_DEG_LAT
    bx, by = (b[1] - plon) * k_lon, (b[0] - plat) * M_PER_DEG_LAT
    dx, dy = bx - ax, by - ay
    length2 = dx * dx + dy * dy
    if length2 == 0:
        return math.hypot(ax, ay)
    t = max(0.0, min(1.0, -(ax * dx + ay * dy) / length2))
    return math.hypot(ax + t * dx, ay + t * dy)


def dist_to_polygon_m(lat: float, lon: float, poly) -> float:
    """0 if the point is inside the polygon, else distance to its nearest edge."""
    if point_in_polygon(lat, lon, poly):
        return 0.0
    n = len(poly)
    return min(_seg_dist_m(lat, lon, poly[i], poly[(i + 1) % n]) for i in range(n))


def haversine_m(lat1, lon1, lat2, lon2) -> float:
    r = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))
