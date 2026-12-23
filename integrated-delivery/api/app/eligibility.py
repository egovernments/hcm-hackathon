"""Evaluate HCM delivery conditions as they are stored in project type master data.

Forms seen on the sandbox:
    3<=age<11                      chained comparison, age in months
    1<=ageandage<=2                two clauses joined by "and"
    memberCount>=1andmaxCount<=3   household size; maxCount is the upper bound on memberCount
    MIN(CEIL(memberCount/2), 4)    not a test but a quantity formula (bed nets in Bihar)
"""
import ast
import math
import re

_TOKEN = re.compile(r"\s*(<=|>=|==|<|>|[0-9]+(?:\.[0-9]+)?|[A-Za-z_][A-Za-z_0-9]*)")
_OPS = {
    "<=": lambda a, b: a <= b,
    ">=": lambda a, b: a >= b,
    "<": lambda a, b: a < b,
    ">": lambda a, b: a > b,
    "==": lambda a, b: a == b,
}
_ALIASES = {"maxCount": "memberCount"}
_VARIABLES = ("age", "memberCount", "maxCount")
_AND = re.compile(r"\s+and\s+|(?<=[0-9A-Za-z])and(?=(?:{}|[0-9]))".format("|".join(_VARIABLES)), re.IGNORECASE)


class ConditionError(ValueError):
    pass


def _tokens(clause: str) -> list:
    out, pos = [], 0
    while pos < len(clause):
        match = _TOKEN.match(clause, pos)
        if not match:
            raise ConditionError(f"cannot read condition near '{clause[pos:]}'")
        out.append(match.group(1))
        pos = match.end()
    return out


def _value(token: str, facts: dict) -> float:
    if token[0].isdigit():
        return float(token)
    name = _ALIASES.get(token, token)
    if name not in facts or facts[name] is None:
        raise KeyError(name)
    return float(facts[name])


def evaluate(condition: str, facts: dict) -> bool:
    """True when every clause holds. A missing fact (for example an unknown age) makes it False."""
    if not condition or not condition.strip():
        return True
    for clause in _AND.split(condition.strip()):
        tokens = _tokens(clause)
        if len(tokens) < 3 or len(tokens) % 2 == 0:
            raise ConditionError(f"incomplete condition '{clause}'")
        try:
            for i in range(1, len(tokens), 2):
                op = _OPS.get(tokens[i])
                if op is None:
                    raise ConditionError(f"'{tokens[i]}' is not a comparison in '{clause}'")
                if not op(_value(tokens[i - 1], facts), _value(tokens[i + 1], facts)):
                    return False
        except KeyError:
            return False
    return True


_FUNCTIONS = {"MIN": min, "MAX": max, "CEIL": math.ceil, "FLOOR": math.floor, "ROUND": round}
_ARITHMETIC = {ast.Add: lambda a, b: a + b, ast.Sub: lambda a, b: a - b, ast.Mult: lambda a, b: a * b,
               ast.Div: lambda a, b: a / b}


def is_formula(condition: str) -> bool:
    """A condition with no comparison in it is a quantity formula."""
    return bool(condition and condition.strip()) and not re.search(r"[<>=]", condition)


def quantity(formula: str, facts: dict) -> float:
    """Evaluate a quantity formula. Only numbers, known facts, + - * / and MIN, MAX, CEIL, FLOOR, ROUND."""
    def walk(node):
        if isinstance(node, ast.Expression):
            return walk(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return node.value
        if isinstance(node, ast.Name):
            return _value(node.id, facts)
        if isinstance(node, ast.BinOp) and type(node.op) in _ARITHMETIC:
            return _ARITHMETIC[type(node.op)](walk(node.left), walk(node.right))
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id.upper() in _FUNCTIONS \
                and not node.keywords:
            return _FUNCTIONS[node.func.id.upper()](*[walk(a) for a in node.args])
        raise ConditionError(f"cannot evaluate '{formula}'")
    try:
        return float(walk(ast.parse(formula.strip(), mode="eval")))
    except SyntaxError:
        raise ConditionError(f"cannot read formula '{formula}'") from None
    except ZeroDivisionError:
        raise ConditionError(f"division by zero in '{formula}'") from None


def first_match(rules: list, facts: dict):
    """Return (rule, quantity) for the first delivery rule that applies, or None.

    A test such as 3<=age<11 gives the rule's own quantity. A formula gives the quantity itself,
    and applies when the result is above zero.
    """
    for rule in rules:
        condition = rule.get("condition", "")
        if is_formula(condition):
            try:
                amount = quantity(condition, facts)
            except KeyError:
                continue
            if amount > 0:
                return rule, amount * rule.get("quantity", 1)
        elif evaluate(condition, facts):
            return rule, rule.get("quantity", 1)
    return None
