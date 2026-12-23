"""Safe formula evaluator (Layer 3). Never use Python ``eval``.

Grammar: numbers, 'text', variable names, + - * / % **, unary -, parentheses, and these functions:
round (half-up, like Excel), ceil, floor, min, max, abs, plus any the caller passes in, e.g.
``lookup('vehicle', transport_mode, 'bales_per_trip')`` (provided by the calculation service).

The result must be a number. Text is only useful as a function argument.
"""

from __future__ import annotations

import ast
import math
import operator
from collections.abc import Callable, Mapping
from functools import lru_cache
from typing import Any

Number = int | float


class FormulaError(ValueError):
    """Bad expression, unknown variable, or a value that is not a number."""


def round_half_up(x: Number, ndigits: int = 0) -> Number:
    factor = 10**ndigits
    value = math.floor(abs(x) * factor + 0.5) / factor
    value = math.copysign(value, x)
    return int(value) if ndigits == 0 else value


_FUNCS: dict[str, Callable[..., Number]] = {
    "round": round_half_up,
    "ceil": math.ceil,
    "floor": math.floor,
    "min": min,
    "max": max,
    "abs": abs,
}
_BINOPS: dict[type[ast.operator], Callable[[Any, Any], Any]] = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}


@lru_cache(maxsize=512)
def parse(expression: str) -> ast.Expression:
    try:
        tree = ast.parse(expression, mode="eval")
    except SyntaxError as exc:
        raise FormulaError(f"syntax error in {expression!r}") from exc
    for node in ast.walk(tree):
        allowed = (
            ast.Expression,
            ast.BinOp,
            ast.UnaryOp,
            ast.USub,
            ast.UAdd,
            ast.Constant,
            ast.Name,
            ast.Load,
            ast.Call,
            *_BINOPS,
        )
        if not isinstance(node, allowed):
            raise FormulaError(f"{type(node).__name__} not allowed in {expression!r}")
        if isinstance(node, ast.Call) and not isinstance(node.func, ast.Name):
            raise FormulaError(f"only plain function names may be called in {expression!r}")
    return tree


def variables(expression: str) -> set[str]:
    """Variable names used (function names excluded): useful for dependency ordering."""
    tree = parse(expression)
    called = {n.func.id for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)}
    return {n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and n.id not in called}


def lookups_used(expression: str) -> set[tuple[str, str]]:
    """(table, column) of every ``lookup('table', key, 'column')``. Both must be written as text."""
    found = set()
    for node in ast.walk(parse(expression)):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "lookup":
            match node.args:
                case [ast.Constant(value=str(table)), _, ast.Constant(value=str(column))]:
                    found.add((table, column))
                case _:
                    raise FormulaError(f"lookup needs 'table', key, 'column' in {expression!r}")
    return found


def evaluate(
    expression: str, env: Mapping[str, Any], functions: Mapping[str, Callable[..., Any]] | None = None
) -> Number:
    funcs: dict[str, Callable[..., Any]] = {**_FUNCS, **(functions or {})}

    def ev(node: ast.AST) -> Any:  # noqa: PLR0912  one branch per allowed node type
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant):
            if isinstance(node.value, bool) or not isinstance(node.value, int | float | str):
                raise FormulaError(f"constant {node.value!r} is not allowed")
            return node.value
        if isinstance(node, ast.Name):
            if node.id not in env or env[node.id] is None:
                raise FormulaError(f"missing value for {node.id!r}")
            value = env[node.id]
            if isinstance(value, bool) or not isinstance(value, int | float | str):
                raise FormulaError(f"{node.id!r} has an unsupported value: {value!r}")
            return value
        if isinstance(node, ast.UnaryOp):
            v = ev(node.operand)
            return -v if isinstance(node.op, ast.USub) else v
        if isinstance(node, ast.BinOp):
            left, right = ev(node.left), ev(node.right)
            try:
                return _BINOPS[type(node.op)](left, right)
            except ZeroDivisionError as exc:
                raise FormulaError("division by zero") from exc
            except TypeError as exc:
                raise FormulaError(f"cannot compute {left!r} and {right!r}: not numbers") from exc
        if isinstance(node, ast.Call):
            assert isinstance(node.func, ast.Name)
            fn = funcs.get(node.func.id)
            if fn is None:
                raise FormulaError(f"only {sorted(funcs)} may be called, not {node.func.id!r}")
            try:
                return fn(*[ev(a) for a in node.args])
            except (TypeError, ValueError, OverflowError) as exc:
                raise FormulaError(f"{node.func.id}() failed: {exc}") from exc
        raise FormulaError(f"unsupported node {type(node).__name__}")

    result = ev(parse(expression))
    if isinstance(result, bool) or not isinstance(result, int | float):
        raise FormulaError(f"{expression!r} did not produce a number: {result!r}")
    if isinstance(result, float) and not math.isfinite(result):
        raise FormulaError(f"{expression!r} is too large")
    if isinstance(result, float) and result.is_integer():
        return int(result)
    return result
