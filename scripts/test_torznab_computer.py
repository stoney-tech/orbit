"""Offline regression checks for the paired Torznab response window."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("bridge", Path(__file__).with_name("torznab-computer.py"))
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


def item(index, label, poor=False):
    return {"magnet": f"magnet:?xt=urn:btih:{index:040x}", "title": label,
            "size_bytes": 12345, "poor_source": poor}


class PairedWindow(unittest.TestCase):
    def rows(self, items, show="Juniper Route", season=1, episode=1, year=2018):
        params = {"title": [show], "season": [str(season)], "episode": [str(episode)], "year": [str(year)]}
        # Exercise the same request boundary as the HTTPS handler.
        t, q = bridge.query_for(params)
        self.assertIn(t, q)
        return bridge.lookup_rows(items, params)

    def test_low_ranked_episode_survives_first_thirty(self):
        items = [item(k, "Another Juniper Route S01E01") for k in range(100)]
        items[44] = item(100, "Juniper.Route.S01E01.Introduction.1080p")
        rows = self.rows(items)
        self.assertEqual(len(rows), 30)
        self.assertEqual(rows[0]["title"], items[44]["title"])
        self.assertEqual(rows[1]["title"], items[0]["title"])


    def test_other_series_and_non_padded_coordinate(self):
        rows = self.rows([item(1, "Across the Sky 2021 2x07"), item(2, "Blue_Station_2021_2x07")],
                         "Blue Station", 2, 7, 2021)
        self.assertEqual(rows[0]["title"], "Blue_Station_2021_2x07")

    def test_order_and_dedup_with_same_file_and_changed_tracker(self):
        a = item(2, "Juniper Route S1E1")
        duplicate = {**a, "magnet": a["magnet"] + "&tr=fixture"}
        b = item(1, "Juniper Route S01E01")
        rows = self.rows([item(3, "Other S01E01"), a, duplicate, b])
        self.assertEqual([r["title"] for r in rows], [a["title"], b["title"], "Other S01E01"])

    def test_weak_or_mismatched_labels_do_not_displace_target(self):
        bad = ["S01E10", "S02E01", "2019 S01E01", "S01E01E02", "S01E01-E02",
               "S01E01 Sample", "S01E01 trailer", "S01E01.S02E01", "S01 Complete", "Pilot", "01"]
        items = [item(i, "Juniper Route " + label) for i, label in enumerate(bad)]
        items.append(item(45, "Juniper Route 2018 S01E01"))
        self.assertEqual(self.rows(items)[0]["title"], items[-1]["title"])

    def test_invalid_magnet_and_low_quality_still_excluded(self):
        bad = {**item(3, "Juniper Route S01E01"), "magnet": "magnet:?xt=invalid"}
        self.assertEqual(self.rows([bad, item(4, "Juniper Route S01E01", True)]), [])

    def test_movies_and_unrelated_order_unchanged(self):
        items = [item(i, "Summer Lights 2023") for i in range(40)]
        self.assertEqual(bridge.lookup_rows(items, {"title": ["Summer Lights"], "year": ["2023"]}),
                         bridge.release_rows(items))
        self.assertEqual(self.rows(items), bridge.release_rows(items))

    def test_invalid_coordinates_rejected_at_request_boundary(self):
        for number in ("0", "invalid", "-2"):
            with self.assertRaises(ValueError):
                bridge.query_for({"title": ["Juniper Route"], "season": ["1"], "episode": [number]})

    def test_response_has_no_uri_or_private_fields(self):
        row = self.rows([{**item(1, "Juniper Route S01E01"), "credential": "synthetic-only"}])[0]
        self.assertEqual(set(row), {"title", "size", "hash"})


if __name__ == "__main__":
    unittest.main()
