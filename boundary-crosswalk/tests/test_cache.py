from app.cache import TreeCache
from app.tree import build_tree


class Clock:
    now = 0.0

    def __call__(self):
        return self.now


def loader(calls, name):
    def load():
        calls.append(name)
        return build_tree("demo", name, [{"code": name, "children": []}], None)

    return load


def test_a_tree_is_loaded_once_within_the_time_limit():
    calls, clock = [], Clock()
    cache = TreeCache(max_trees=2, ttl_seconds=60, clock=clock)
    first = cache.get(("demo", "A"), loader(calls, "A"))
    clock.now = 59
    assert cache.get(("demo", "A"), loader(calls, "A")) is first
    assert calls == ["A"]
    assert (cache.hits, cache.loads) == (1, 1)


def test_a_tree_is_loaded_again_after_the_time_limit():
    calls, clock = [], Clock()
    cache = TreeCache(max_trees=2, ttl_seconds=60, clock=clock)
    cache.get(("demo", "A"), loader(calls, "A"))
    clock.now = 60
    cache.get(("demo", "A"), loader(calls, "A"))
    assert calls == ["A", "A"]


def test_the_least_recently_used_tree_is_dropped_at_the_cap():
    calls = []
    cache = TreeCache(max_trees=2, ttl_seconds=60, clock=Clock())
    for name in ("A", "B"):
        cache.get(("demo", name), loader(calls, name))
    cache.get(("demo", "A"), loader(calls, "A"))  # A is now the most recently used
    cache.get(("demo", "C"), loader(calls, "C"))
    assert cache.keys() == [("demo", "A"), ("demo", "C")]


def test_the_same_type_in_two_tenants_is_two_entries():
    calls = []
    cache = TreeCache(max_trees=2, ttl_seconds=60, clock=Clock())
    cache.get(("one", "A"), loader(calls, "A"))
    cache.get(("two", "A"), loader(calls, "A"))
    assert calls == ["A", "A"]
