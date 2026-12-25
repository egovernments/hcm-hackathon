"""Why a place with a lower share isn't in the list of the first places, and what stands over the list. A count from 1 to 9 is neither written nor
to be worked out."""
import unittest

from exporter import answer


def said(gap, share=.5, listed=((.6, 400), (.8, 300), (.85, 200))):
    """One place left out, with this share and this many still missing, beside three listed ones."""
    shown = [(f"P{i}", s, g) for i, (s, g) in enumerate(listed)]
    return answer.left_out([*shown, ("Small", share, gap)], shown, lambda x: x[0], lambda x: x[1], "still to treat", lambda x: x[2]).strip()


class LeftOut(unittest.TestCase):
    def test_from_ten_the_number_is_said(self):
        self.assertEqual(said(10), "Small has the lowest share, 50.0%, but fewer still to treat: 10.")
        self.assertEqual(said(150, .7), "Small has a lower share than P2, 70.0%, but fewer still to treat: 150.")

    def test_under_ten_neither_the_count_nor_a_way_to_it(self):
        """Every place with a target up to 500 and 1 to 9 missing: only two sentences, and each is true of every count from 1 to 9."""
        seen = {}
        for target in range(1, 501):
            for gap in range(1, min(10, target)):
                seen.setdefault(said(gap, 1 - gap / target, ((.96, 400), (.97, 300), (.98, 200))), set()).add(gap)
        seen.pop("", None)  # its share isn't lower than a listed one's
        self.assertEqual(seen, {"Small has the lowest share, but fewer than 10 still to treat.": set(range(1, 10)), "Small has a lower share than P2, but fewer than 10 still to treat.": set(range(1, 10))})

    def test_nothing_missing_nothing_said(self):
        for gap in (0, -3, -40):
            with self.subTest(gap):
                self.assertEqual(said(gap), "")

    def test_fewer_than_every_listed_place(self):
        """A listed place with few records counts too, and a place without records has no number to compare."""
        shown = [("Quiet", None, None), ("Few", .5, 20), ("Big", .8, 300)]
        text = lambda gap: answer.left_out([shown[2], ("Small", .6, gap)], shown, lambda x: x[0], lambda x: x[1], "still to treat", lambda x: x[2], [shown[1]]).strip()
        self.assertEqual(text(20), "")
        self.assertEqual(text(19), "Small has a lower share than Big, 60.0%, but fewer still to treat: 19.")  # not the lowest: Few reads 50%

    def test_not_when_the_list_needs_no_reason(self):
        self.assertEqual(said(150, .9), "")  # its share isn't lower than a listed one's
        self.assertEqual(said(200, .5), "")  # it lacks as much as a listed one
        self.assertEqual(said(5, .8502), "")  # it would read as the same share
