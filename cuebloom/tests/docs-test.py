#!/usr/bin/env python3
# CueBloom documentation checks. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later.
"""Check the offline guide's local links and example without third-party tools."""

import json
import re
import shutil
import tempfile
import unittest
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
DOCS = ("README.md", "USER-GUIDE.md")
PACKAGED_FILES = (*DOCS, "LICENSE", "examples/podcast-rundown.json")
LINK = re.compile(r"(?<!!)\[[^\]]+\]\(([^\s)]+)(?:\s+\"[^\"]*\")?\)")


def heading_ids(markdown):
    """Make the simple GitHub-style heading IDs used by these documents."""
    headings = re.findall(r"^#{1,6}\s+(.+?)\s*#*\s*$", markdown, re.MULTILINE)
    return {
        re.sub(r"[^\w -]", "", heading.lower()).replace(" ", "-")
        for heading in headings
    }


class DocumentationTests(unittest.TestCase):
    def test_relative_links_work_in_the_offline_package(self):
        # Stage only files intended for the ZIP, so a source-only link cannot
        # accidentally appear valid while being broken for offline readers.
        with tempfile.TemporaryDirectory() as directory:
            stage = Path(directory)
            for name in PACKAGED_FILES:
                target = stage / name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / name, target)
            for name in DOCS:
                document = stage / name
                for link in LINK.findall(document.read_text(encoding="utf-8")):
                    parsed = urlsplit(link)
                    if parsed.scheme or parsed.netloc:
                        continue
                    target = (document.parent / unquote(parsed.path)).resolve() if parsed.path else document
                    with self.subTest(document=name, link=link):
                        self.assertTrue(target.is_file(), f"Missing packaged link target: {target}")
                        if parsed.fragment:
                            self.assertIn(unquote(parsed.fragment), heading_ids(target.read_text(encoding="utf-8")))

    def test_example_follows_rundown_format_and_matches_the_guide(self):
        example_path = ROOT / "examples" / "podcast-rundown.json"
        raw = example_path.read_bytes()
        self.assertLessEqual(len(raw), 6 * 1024 * 1024)
        example = json.loads(raw.decode("utf-8"))
        self.assertEqual(example["version"], 1)
        cues = example["cues"]
        self.assertLessEqual(len(cues), 100)
        self.assertEqual(
            [(cue["title"], cue["seconds"]) for cue in cues],
            [("Welcome", 120), ("Guest conversation", 900), ("Audience questions", 0)],
        )
        ids = set()
        for cue in cues:
            identifier = cue["id"]
            self.assertIsInstance(identifier, str)
            self.assertRegex(identifier, r"^[0-9]+$")
            number = int(identifier)
            self.assertTrue(0 < number <= 2**64 - 1)
            self.assertNotIn(number, ids)
            ids.add(number)
            title, notes, seconds = cue["title"], cue["notes"], cue["seconds"]
            self.assertIsInstance(title, str)
            self.assertTrue(title.strip())
            self.assertLessEqual(len(title.encode("utf-8")), 480)
            self.assertFalse(any(ord(char) < 32 or ord(char) == 127 for char in title))
            self.assertIsInstance(notes, str)
            self.assertNotIn("\0", notes)
            self.assertLessEqual(len(notes.encode("utf-8")), 8000)
            self.assertIs(type(seconds), int)
            self.assertTrue(0 <= seconds <= 4 * 60 * 60)
        guide = (ROOT / "USER-GUIDE.md").read_text(encoding="utf-8")
        self.assertIn("examples/podcast-rundown.json", guide)
        for cue in cues:
            self.assertIn(cue["title"], guide)


if __name__ == "__main__":
    unittest.main()
