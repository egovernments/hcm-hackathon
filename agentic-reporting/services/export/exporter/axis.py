"""The steps of a chart's number axis, for every file. Counts get whole steps: there is no half a call."""
import math


def whole(d):
    """Whether a chart shows nothing but whole numbers, so its axis must too."""
    return d["format"] != "percent" and all(float(v or 0).is_integer() for _, vs in d["series"] for v in vs)


def nice(lo, hi, n=4, whole=False):
    """Round axis steps."""
    if hi <= lo:
        hi = lo + 1
    raw = (hi - lo) / n
    p = 10 ** math.floor(math.log10(raw))
    step = next(m * p for m in (1, 2, 2.5, 5, 10) if m * p >= raw * 0.999 and (not whole or m * p >= 1 and float(m * p).is_integer()) or m == 10)
    step = max(1, step) if whole else step
    a = math.floor(lo / step) * step
    out = [a]
    while out[-1] < hi - step * 1e-6:
        out.append(out[-1] + step)
    return out


def office_step(d, stack=False):
    """The step to set in an Office chart, or None where Office picks a whole one by itself. Its axis labels are rounded, so half steps would read 0, 1, 1, 2, 2."""
    if not whole(d):
        return None
    vals = [sum(vs[i] or 0 for _, vs in d["series"]) for i in range(len(d["cats"]))] if stack else [v or 0 for _, vs in d["series"] for v in vs]
    lo, hi = min(0, *vals, 0), max(0, *vals, 0)
    if hi - lo > 10:
        return None
    t = nice(lo, hi or 1, whole=True)
    return int(t[1] - t[0])
