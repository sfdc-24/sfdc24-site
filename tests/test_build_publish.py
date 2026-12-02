"""The published tree holds the site and nothing else (tools/build_publish.py)."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
import build_publish as bp  # noqa: E402


class PublishAllowlist(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files, cls.problems = bp.classify(bp.tracked())
        cls.out = tempfile.mkdtemp()
        bp.build(os.path.join(cls.out, "site"), cls.files)
        cls.site = os.path.join(cls.out, "site")

    def exists(self, rel):
        return os.path.exists(os.path.join(self.site, *rel.split("/")))

    def test_every_top_level_entry_is_classified(self):
        self.assertEqual(self.problems, [])

    def test_the_public_pages_and_the_guest_seat_are_published(self):
        for rel in ("index.html", "404.html", "about/index.html", "members/index.html", "guest/index.html",
                    "assets/guest-room.js", "assets/members.js", "assets/chrome.js", "data/guest-join.json",
                    "data/members.json", "present/index.html", "CNAME"):
            self.assertTrue(self.exists(rel), rel)

    def test_no_repo_internals_are_published(self):
        for rel in ("tools", "tests", "docs", ".github", "services", "node_modules", "package.json",
                    "package-lock.json", "playwright.config.cjs", "assets/make_og.py", "assets/triage.py",
                    "assets/.ship-ping", "xp/README.md", "ops/BACKLOG-FUNNEL.md", "SITE_REFRESH_SOURCES.md",
                    "data/sfdc24_model_bench_expanded.md", "data/sfdc24_model_bench_expanded.csv"):
            self.assertFalse(self.exists(rel), rel)
        for rel in (f for f in self.files if "/" in f):
            self.assertIn(os.path.splitext(rel)[1].lower(), bp.WEB_TYPES, rel)

    def test_no_published_file_is_a_link(self):
        self.assertEqual(bp.links(self.files), [])

    def test_a_tracked_symlink_is_refused(self):
        from unittest import mock
        listing = b"100644 aaa 0\tassets/ok.js\x00120000 bbb 0\tassets/evil.js\x00"
        with mock.patch.object(bp.subprocess, "run", return_value=mock.Mock(stdout=listing)):
            self.assertEqual(bp.links(["assets/ok.js", "assets/evil.js"]), ["assets/evil.js"])

    def test_an_unclassified_top_level_entry_stops_the_build(self):
        _, problems = bp.classify(["index.html", "secrets/key.txt", "notes.md"])
        self.assertEqual(len(problems), 2)


if __name__ == "__main__":
    unittest.main()
