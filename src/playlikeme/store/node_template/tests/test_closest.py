"""Run with `playlikeme nodes test <scenario>`: no game and no engine needed."""
import unittest

from nodes.closest import Closest
from playlikeme.nodes.protocol import Verdict
from playlikeme.nodes.testing import UNREAD, items, run

PARAMS = {"items": "result.rows", "field": "price", "target": 50}


class ClosestTest(unittest.TestCase):
    def test_the_closest_one(self):
        rows = items(price=[12, 47, 90])
        got = run(Closest, PARAMS, {"rows": rows})
        self.assertIs(got.verdict, Verdict.TRUE)
        self.assertIs(got.value, rows[1])
        self.assertEqual(got.position, rows[1].center())

    def test_one_not_read_might_be_closer(self):
        got = run(Closest, PARAMS, {"rows": items(price=[12, None, 90])})
        self.assertIs(got.verdict, Verdict.UNKNOWN)

    def test_the_list_was_not_read(self):
        self.assertIs(run(Closest, PARAMS, {"rows": UNREAD}).verdict, Verdict.UNKNOWN)

    def test_no_items(self):
        self.assertIs(run(Closest, PARAMS, {"rows": items(price=[])}).verdict, Verdict.FALSE)


if __name__ == "__main__":
    unittest.main()
