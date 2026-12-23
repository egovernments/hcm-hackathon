"""Errors a command can raise. The API turns them into HTTP codes (404 / 409 / 413 / 422) in one place."""

from __future__ import annotations


class DomainError(Exception):
    """Base class: the request was understood but cannot be done."""


class NotFoundError(DomainError):
    """The thing asked for does not exist (HTTP 404)."""


class ConflictError(DomainError):
    """The request clashes with the current state, e.g. deciding an issue twice (HTTP 409)."""


class TooLargeError(DomainError):
    """The uploaded file is over the size limit (HTTP 413)."""


class InvalidInputError(DomainError):
    """The request itself is wrong, e.g. an unknown boundary code (HTTP 422)."""
