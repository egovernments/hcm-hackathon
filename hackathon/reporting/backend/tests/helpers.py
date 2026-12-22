from app.spec import ReportSpec


def spec(**kw):
    return ReportSpec(**{"columns": ["ward", "target", "reached", "coverage_pct"], **kw})
