"""Which tenant and campaign the current request is about.

For now the screen sends them and the server falls back to its settings. When sign-in exists,
take both from the signed-in user instead: only `use` needs to change its caller.
"""

import re
from contextvars import ContextVar

from . import config

VALID = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
_current: ContextVar[tuple[str, str] | None] = ContextVar("scope", default=None)


def use(tenant: str | None, campaign: str | None) -> tuple[str, str]:
    """Set the scope for this request. Both are given, or neither."""
    if bool(tenant) != bool(campaign):
        raise ValueError("Give both the tenant and the campaign number.")
    chosen = (tenant.strip(), campaign.strip()) if tenant else (config.TENANT, config.CAMPAIGN)
    if tenant and not all(VALID.match(v) for v in chosen):
        raise ValueError("The tenant or campaign number has characters that are not allowed.")
    _current.set(chosen)
    return chosen


def tenant_only(tenant: str | None) -> str:
    """A tenant on its own, to list its campaigns."""
    chosen = (tenant or config.TENANT).strip()
    if not VALID.match(chosen):
        raise ValueError("Enter a tenant, using letters, numbers, dots or dashes.")
    return chosen


def current() -> tuple[str, str]:
    return _current.get() or (config.TENANT, config.CAMPAIGN)
