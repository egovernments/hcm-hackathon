"""One error type for everything the caller should be told about."""

from __future__ import annotations


class CrosswalkError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def not_found(message: str) -> CrosswalkError:
    return CrosswalkError(404, "NOT_FOUND", message)


def invalid(message: str) -> CrosswalkError:
    return CrosswalkError(422, "INVALID_REQUEST", message)
