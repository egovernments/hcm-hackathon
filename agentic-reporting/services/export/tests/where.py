"""Which services a test may ask: only the ones somebody named. On 24 December 2026 a run without addresses asked live's data service for a minute, so there is
no default any more. Tests that need no service run without any of this; one that does stops at its first question and says what to set."""
import os
from datetime import date
from urllib.parse import urlsplit

EXAMPLE = {"EXPORT_LENS": "http://127.0.0.1:18535", "EXPORT_URL": "http://127.0.0.1:18514"}
LIVE = {8535: "live's data service", 8514: "live's file service"}


class NoAddress(BaseException):
    """Not an Exception, so that no "try again" or "leave this part out" in the code under test hides it."""


class Nowhere(str):
    """Stands in for an address that wasn't given. Whoever builds a web address from it gets the reason instead."""
    def stop(self, *_):
        raise NoAddress(f"Nothing was asked: {str.__str__(self)}")
    __add__ = __radd__ = __format__ = __str__ = stop


def not_there(name, value, env):
    """Why a test can't ask there, or None."""
    if not value:
        return f"{name} is not set. Name the service to ask, such as {name}={EXAMPLE[name]}."
    try:
        port = urlsplit(value).port
    except ValueError:
        port = None
    if not port:
        return f"{name}={value} names no port."
    if port in LIVE and env.get("EXPORT_LIVE_OK") != date.today().isoformat():
        return f"{name}={value} is {LIVE[port]}. Use a copy. To compare with live on purpose, and with its owner's yes, also set EXPORT_LIVE_OK to today's date."
    return None


def address(name, env=os.environ):
    why = not_there(name, env.get(name), env)
    return Nowhere(why) if why else env[name].rstrip("/")


LENS, SERVICE = address("EXPORT_LENS"), address("EXPORT_URL")
