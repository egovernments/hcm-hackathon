"""Safe formula evaluator (Layer 3). Never use Python ``eval``.

Grammar: numbers, variable names, + - * / % **, unary -, parentheses, and these functions:
round (half-up, like Excel), ceil, floor, min, max, abs.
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
        if isinstance(node, ast.Call) and not (isinstance(node.func, ast.Name) and node.func.id in _FUNCS):
            raise FormulaError(f"only {sorted(_FUNCS)} may be called in {expression!r}")
    return tree


def variables(expression: str) -> set[str]:
    return {n.id for n in ast.walk(parse(expression)) if isinstance(n, ast.Name) and n.id not in _FUNCS}


def evaluate(expression: str, env: Mapping[str, Any]) -> Number:
    def ev(node: ast.AST) -> Any:
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant):
            if isinstance(node.value, bool) or not isinstance(node.value, int | float):
                raise FormulaError(f"constant {node.value!r} is not a number")
            return node.value
        if isinstance(node, ast.Name):
            if node.id not in env or env[node.id] is None:
                raise FormulaError(f"missing value for {node.id!r}")
            value = env[node.id]
            if isinstance(value, bool) or not isinstance(value, int | float):
                raise FormulaError(f"{node.id!r} is not a number: {value!r}")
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
        if isinstance(node, ast.Call):
            assert isinstance(node.func, ast.Name)
            return _FUNCS[node.func.id](*[ev(a) for a in node.args])
        raise FormulaError(f"unsupported node {type(node).__name__}")

    result = ev(parse(expression))
    if isinstance(result, float) and result.is_integer():
        return int(result)
    return result  # type: ignore[no-any-return]
