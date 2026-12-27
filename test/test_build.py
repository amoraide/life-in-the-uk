"""Black-box tests for tools/build.py. Run: python3 -I test/test_build.py"""

import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

BUILD = Path(__file__).resolve().parent.parent / "tools" / "build.py"
sys.path.insert(0, str(BUILD.parent))
import build  # noqa: E402

SENTINEL = "untouched\n"
WRONG = ["Cat Fox", "Dan Orr", "Eve Kay", "Fay Dow", "Gus Lowe", "Hal Moss", "Ivy Nash"]


class Repo:
    """A throwaway repo with its own copy of build.py, so the real one is never written."""

    def __init__(self, test):
        tmp = tempfile.TemporaryDirectory()
        test.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        for folder in ("tools", "content/story", "content/choices", "site"):
            (self.dir / folder).mkdir(parents=True)
        shutil.copy(BUILD, self.dir / "tools" / "build.py")
        self.qa = self.dir / "content" / "questions.txt"
        self.data = self.dir / "site" / "data.js"

    def write(self, path, text):
        (self.dir / path).write_text(text, encoding="utf-8")

    def fill(self, qa):
        """Write the questions plus a matching story and options, if the questions parse."""
        self.write("content/questions.txt", qa)
        try:
            topics = build.parse(qa)
        except build.BuildError:
            return
        options = []
        for number, topic in enumerate(topics):
            facts = " ".join("{w|%s}" % build.question_id(i["q"]) for i in topic["items"])
            self.write(f"content/story/{number:02}.txt",
                       f"# C\nshort: C\ntopic: {topic['topic']}\nwhen: now\n## 1 | S\n{facts}\n")
            for item in topic["items"]:
                options += [f"? {build.question_id(item['q'])} {item['q']}", "= Ann Lee",
                            *(f"- {o}" for o in WRONG)]
        self.write("content/choices/00.txt", "\n".join(options))

    def run(self, *args):
        return subprocess.run(
            [sys.executable, "-I", str(self.dir / "tools" / "build.py"), *args],
            capture_output=True, text=True, encoding="utf-8", cwd=self.dir, timeout=30,
        )

    def payload(self):
        text = self.data.read_text(encoding="utf-8")
        header, statement, end = text.split("\n")
        assert header.startswith("//") and "tools/build.py" in header and end == ""
        return re.fullmatch(r"globalThis\.studyPage=(.*);", statement).group(1)


class BuildTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Otherwise the failure cases would pass with no script to run.
        assert BUILD.is_file(), "build.py is missing"

    def setUp(self):
        self.repo = Repo(self)

    def build_ok(self, qa):
        self.repo.fill(qa)
        result = self.repo.run()
        self.assertEqual(result.returncode, 0, result.stderr)
        return self.repo.payload()

    def assert_fails(self, qa, lines=None):
        """Check failure with no output, then with existing output; qa=None leaves it missing."""
        if qa is not None:
            self.repo.fill(qa)
        for existing in (False, True):
            with self.subTest(existing_outputs=existing):
                if existing:
                    self.repo.data.write_text(SENTINEL, encoding="utf-8")
                else:
                    self.repo.data.unlink(missing_ok=True)
                result = self.repo.run()
                self.assertNotEqual(result.returncode, 0)
                self.assertTrue(result.stderr.strip(), "no message on stderr")
                self.assertNotIn("Traceback", result.stderr)
                if lines:
                    wanted = r"\bline (%s)\b" % "|".join(map(str, lines))
                    self.assertRegex(result.stderr, wanted)
                if existing:
                    self.assertEqual(self.repo.data.read_text(encoding="utf-8"), SENTINEL)
                else:
                    self.assertFalse(self.repo.data.exists(), "data.js was created")

    def test_success(self):
        qa = ("\n# First topic\nWhat is one? | Uno | a note\n\n"
              "Where is the café? | Here\n# Second topic\nWhat is two? | Dos\n")
        data = json.loads(self.build_ok(qa))
        self.assertEqual(list(data), ["topics", "story"])
        plain = [{"topic": t["topic"], "items": [{k: i[k] for k in ("q", "a", "n")} for i in t["items"]]}
                 for t in data["topics"]]
        self.assertEqual(plain, [
            {"topic": "First topic", "items": [
                {"q": "What is one?", "a": "Uno", "n": "a note"},
                {"q": "Where is the café?", "a": "Here", "n": ""}]},
            {"topic": "Second topic", "items": [
                {"q": "What is two?", "a": "Dos", "n": ""}]},
        ])
        first = data["topics"][0]["items"][0]
        self.assertEqual((first["right"], first["wrong"]), (["Ann Lee"], WRONG))
        self.assertEqual([c["topic"] for c in data["story"]], ["First topic", "Second topic"])

    def test_id_and_read(self):
        ids = [build.question_id(q) for q in ("Q1", "Q2", "Q3", "Q4")]
        self.repo.fill("# T\nQ1 | A\nQ2 | A\nQ3 | A\n# U\nQ4 | A\n")
        # T's chapter sorts second, and U's chapter mentions Q1 before T's own does.
        self.repo.write("content/story/00.txt",
                        "# U\nshort: U\ntopic: U\nwhen: now\n## 1 | S\n{x|%s} {y|%s}\n" % (ids[3], ids[0]))
        self.repo.write("content/story/01.txt",
                        "# T\nshort: T\ntopic: T\nwhen: now\n## 1 | S\n{b|%s}\n## 2 | S\n- {a|%s}\n- {b|%s}\n"
                        "## 3 | S\n1. {c|%s} {a|%s}\n" % (ids[1], ids[0], ids[1], ids[2], ids[0]))
        self.assertEqual(self.repo.run().returncode, 0)
        items = [i for t in json.loads(self.repo.payload())["topics"] for i in t["items"]]
        self.assertEqual([i["id"] for i in items], ids)
        self.assertEqual([i["read"] for i in items], [[1, 1], [1, 0], [1, 2], [0, 0]])

    def test_question_only_in_another_chapter_fails(self):
        topics = build.parse("# T\nQ1 | A\n# U\nQ2 | A\n")
        story = [{"topic": "T", "scenes": [{"paras": [["x"]]}]},
                 {"topic": "U", "scenes": [{"paras": [[["a", 0], ["b", 1]]]}]}]
        with self.assertRaisesRegex(build.BuildError, "Q1"):
            build.add_ids_and_read(topics, story)

    def test_check(self):
        self.repo.fill("# T\nQ | A\n")
        missing = self.repo.run("--check")
        self.assertEqual(missing.returncode, 1)
        self.assertFalse(self.repo.data.exists(), "--check wrote data.js")
        self.assertEqual(self.repo.run().returncode, 0)
        good = self.repo.data.read_bytes()
        self.assertEqual(self.repo.run("--check").returncode, 0)
        for bad in (good + b" ", good.replace(b'"A"', b'"B"'), good.replace(b"\n", b"\r\n")):
            with self.subTest(bad=bad[-20:]):
                self.repo.data.write_bytes(bad)
                result = self.repo.run("--check")
                self.assertEqual(result.returncode, 1)
                self.assertIn("does not match", result.stderr)
                self.assertEqual(self.repo.data.read_bytes(), bad)
        self.repo.data.write_bytes(good)
        self.repo.fill("# T\nQ | changed\n")
        self.assertEqual(self.repo.run("--check").returncode, 1)

    def test_unknown_argument(self):
        self.assertEqual(self.repo.run("--chek").returncode, 2)

    def test_changed_answer_shows_both_dates(self):
        payload = self.build_ok(
            "# T\nQ | 96 | now: 96 @ as of May 2026 | book: 60 @ as of 2013 | a note\n")
        item = json.loads(payload)["topics"][0]["items"][0]
        self.assertEqual(
            (item["a"], item["n"], item["now"], item["book"]),
            ("96", "a note", ["96", "as of May 2026"], ["60", "as of 2013"]))

    def test_changed_answer_must_be_complete(self):
        for bad in ("now: 96 @ as of 2026", "book: 60 @ as of 2013", "now: 96 | book: 60 @ as of 2013",
                    "now: 96 @ | book: 60 @ as of 2013", "now: 96 @ 2026 | book: 60 @ as of 2013",
                    "book: 60 @ as of 2013 | now: 96 @ as of 2026"):
            with self.subTest(bad):
                self.assert_fails("# T\nQ | A | " + bad + "\n", lines=[2])

    def test_escaping(self):
        attack = "</script><img src=x onerror=alert(1)>"
        other = "a & b \u2028 c"
        payload = self.build_ok("# T <b>\nQ one | %s\nQ two | %s\n" % (attack, "a & b"))
        for char in "<>&":
            self.assertNotIn(char, payload)
        for code in ("\\u003c", "\\u003e", "\\u0026"):
            self.assertIn(code, payload)
        data = json.loads(payload)
        self.assertEqual(data["topics"][0]["topic"], "T <b>")
        self.assertEqual([i["a"] for i in data["topics"][0]["items"]], [attack, "a & b"])
        self.assertEqual(build.script_json(other), '"a \\u0026 b \\u2028 c"')

    def test_one_field(self):
        self.assert_fails("# T\nQ | A\nonly one field\n", [3])

    def test_more_than_three_fields(self):
        self.assert_fails("# T\nQ | A | n | extra\n", [2])

    def test_empty_question(self):
        self.assert_fails("# T\n | A\n", [2])

    def test_empty_answer(self):
        self.assert_fails("# T\nQ | \n", [2])

    def test_trailing_empty_note(self):
        self.assert_fails("# T\nQ | A |\n", [2])

    def test_duplicate_question(self):
        self.assert_fails("# T\nWhat is it? | A\nWhat is it? | B\n", [3])

    def test_duplicate_question_case_space_across_topics(self):
        self.assert_fails(
            "# T\nWhat is it? | A\n# U\nWHAT   is  IT? | B\n", [4])

    def test_empty_topic_in_middle(self):
        # Either the empty heading or the heading that closes it.
        self.assert_fails("# T\nQ | A\n# Empty\n# U\nR | B\n", [3, 4])

    def test_empty_topic_at_end(self):
        self.assert_fails("# T\nQ | A\n# Empty\n", [3])

    def test_duplicate_topic(self):
        self.assert_fails("# T\nQ | A\n# T\nR | B\n", [3])

    def test_question_before_topic(self):
        self.assert_fails("Q | A\n# T\nR | B\n", [1])

    def test_empty_file(self):
        self.assert_fails("")

    def test_missing_input(self):
        self.assert_fails(None)


class StoryTest(unittest.TestCase):
    QA = "# T\nQ1 | A1\nQ2 | A2\n"

    def setUp(self):
        self.repo = Repo(self)
        self.dir = self.repo.dir
        self.repo.fill(self.QA)
        out = self.repo.run("ids", "T").stdout.splitlines()
        self.ids = [line.split(" | ")[0] for line in out]

    def check(self, body, head="# C\nshort: C\ntopic: T\nwhen: now\n"):
        chapter = self.dir / "c.txt"
        chapter.write_text(head + body, encoding="utf-8")
        return self.repo.run("check", str(chapter))

    def good(self):
        return "## 1066 | S\nOne {a1|%s} two {a2|%s}.\n" % tuple(self.ids)

    def test_complete_chapter_passes(self):
        result = self.check(self.good())
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_missing_question_is_named(self):
        result = self.check("## 1066 | S\nOnly {a1|%s}.\n" % self.ids[0])
        self.assertEqual(result.returncode, 1)
        self.assertIn("Q2", result.stderr)

    def test_bad_input_fails(self):
        for body in ("## no bar\ntext\n", self.good() + "{x|nope}\n", self.good() + "open {brace\n",
                     self.good() + "## 1 | Empty\n"):
            with self.subTest(body=body):
                self.assertEqual(self.check(body).returncode, 1)
        self.assertEqual(self.check(self.good(), head="# C\nshort: C\ntopic: Other\nwhen: now\n").returncode, 1)
        self.assertIn("no short", self.check(self.good(), head="# C\ntopic: T\nwhen: now\n").stderr)

    def test_lists_and_diagrams(self):
        folder = self.dir / "diagrams"
        folder.mkdir()
        body = self.good() + "- one\n- two\n1. first\ndiagram: d | What it shows\n"
        self.assertEqual(self.check(body).returncode, 1)  # no such picture yet
        for svg, code in (('<svg viewBox="0 0 1 1"><text>a</text></svg>', 0),
                          ("<svg ><script>1</script></svg>", 1), ('<svg onload="x()"></svg>', 1),
                          ('<svg onLoad ="x()"></svg>', 1), ('<svg style="fill:red"></svg>', 1),
                          ('<svg ><rect STYLE = "x"/></svg>', 1), ('<svg ><rect/style="x"/></svg>', 1),
                          ("<svg ><style>text{}</style></svg>", 1),
                          ('<svg ><text>Tudor style</text></svg>', 0)):
            with self.subTest(svg=svg):
                (folder / "d.svg").write_text(svg, encoding="utf-8")
                self.assertEqual(self.check(body).returncode, code)
        self.assertEqual(self.check(self.good() + "- {x|nope}\n").returncode, 1)
        self.assertEqual(self.check(self.good() + "diagram: ../c | x\n").returncode, 1)

    def test_story_reaches_the_page_escaped(self):
        self.repo.write("content/story/00.txt", "# C</script>\nshort: C\ntopic: T\nwhen: now\n" + self.good())
        self.assertEqual(self.repo.run().returncode, 0)
        payload = self.repo.payload()
        self.assertNotIn("<", payload)
        story = json.loads(payload)["story"]
        self.assertEqual(story[0]["title"], "C</script>")
        self.assertEqual(story[0]["scenes"][0]["paras"], [["One ", ["a1", 0], " two ", ["a2", 1], "."]])

    def test_writer_commands(self):
        choices = self.dir / "content" / "choices" / "00.txt"
        self.assertEqual(len(self.ids), 2)
        self.assertEqual(self.repo.run("choices", str(choices)).returncode, 0)
        choices.write_text("? 000000 Nope\n", encoding="utf-8")
        self.assertEqual(self.repo.run("choices", str(choices)).returncode, 1)


class ChoicesTest(unittest.TestCase):
    """The multiple choice options file."""

    QA = "# T\nWho won? | Ann Lee | now: Ann Lee @ as of 2026 | book: Bob Ray @ as of 2013\n"

    def read(self, right=("Ann Lee",), wrong=None, head=None):
        topics = build.parse(self.QA)
        head = head or f"? {build.question_id('Who won?')} Who won?"
        lines = [head, *(f"= {o}" for o in right), *(f"- {o}" for o in (WRONG if wrong is None else wrong))]
        return build.parse_choices("\n".join(lines), "c.txt", topics)

    def test_good_file(self):
        self.assertEqual(list(self.read().values()), [(["Ann Lee"], WRONG)])

    def test_refuses_unfair_or_broken_options(self):
        cases = {
            "too few wrong": dict(wrong=WRONG[:-1]),
            "no right": dict(right=()),
            "same as right": dict(wrong=WRONG + ["ann lee."]),
            "2013 answer offered as wrong": dict(wrong=WRONG + ["Bob Ray"]),
            "right is longest": dict(right=("Ann Lee, who won it in the year 1950",)),
            "right is shortest": dict(right=("Ann Lee of York",), wrong=[f"{w}, who came from far away in {k}" for k, w in enumerate(WRONG)]),
            "too long": dict(wrong=WRONG + ["x" * 91]),
            "unknown question": dict(head="? 000000 Who won?"),
            "reworded question": dict(head=f"? {build.question_id('Who won?')} Who lost?"),
        }
        for name, change in cases.items():
            with self.subTest(name), self.assertRaises(build.BuildError):
                self.read(**change)

    def test_every_question_needs_options(self):
        with tempfile.TemporaryDirectory() as folder, self.assertRaises(build.BuildError):
            build.add_choices(folder, build.parse(self.QA))


if __name__ == "__main__":
    unittest.main()
