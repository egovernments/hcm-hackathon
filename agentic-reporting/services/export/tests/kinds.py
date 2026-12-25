"""Which measures are numbers, percentages and so on, as the data service says it."""
import functools
import json
import urllib.request


@functools.cache
def kinds(lens):
    ask = urllib.request.Request(f"{lens}/api/campaign", headers={"X-Demo-Role": "national", "X-Demo-Person": "national"})
    return {m["key"]: m.get("format", "number") for m in json.loads(urllib.request.urlopen(ask).read())["catalogue"]["measures"]}
