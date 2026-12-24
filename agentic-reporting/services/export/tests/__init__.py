"""Every test starts here, so none can reach a data service that nobody named (where.py)."""
from exporter import policy

from .where import LENS

policy.LENS = LENS
