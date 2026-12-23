"""Where a result is low, moderate or high: docs/data/DEFINITIONS.md, "Status of an area"."""

LOW, HIGH = 0.70, 0.95
BANDS = ("low", "moderate", "high")


def band(share):
    """Exactly 70% is moderate and exactly 95% is high."""
    return "low" if share < LOW else "moderate" if share < HIGH else "high"
