"""How well do lazy strategies score on the multiple choice options? Chance is 25%.
Also lists questions whose right option shares the most words with the others.

Usage: python3 tools/guessability.py content/questions.txt content/choices/*.txt
"""
import random
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build  # noqa: E402


def words(text):
    return set(re.findall(r"\w{4,}", text.lower()))


def main(argv):
    topics = build.parse(Path(argv[0]).read_text(encoding="utf-8"))
    asked = {build.question_id(i["q"]): i["q"] for t in topics for i in t["items"]}
    found = {}
    for name in argv[1:]:
        found.update(build.parse_choices(Path(name).read_text(encoding="utf-8"), name, topics))
    rng = random.Random(1)

    def number(o):
        digits = re.findall(r"\d+", o.replace(",", ""))
        return float(digits[0]) if digits else 0

    def middle(q, options):
        ranked = sorted(options, key=number)
        return rng.choice(ranked[1:3]) if all(map(number, options)) else rng.choice(options)

    def typical(q, options):
        return max(options, key=lambda o: sum(len(words(o) & words(x)) for x in options if x != o))

    plans = {
        "longest": lambda q, o: max(o, key=len),
        "shortest": lambda q, o: min(o, key=len),
        "shares words with question": lambda q, o: max(o, key=lambda x: len(words(x) & words(q))),
        "middle number": middle,
        "most like the others": typical,
    }
    for name, plan in plans.items():
        right = total = 0
        for key, (good, bad) in found.items():
            for _ in range(40):
                options = [rng.choice(good), *rng.sample(bad, 3)]
                rng.shuffle(options)
                right += plan(asked[key], options) in good
                total += 1
        print(f"{name}: {100 * right / total:.0f}%")
    leaks = []
    for key, (good, bad) in found.items():
        wins = sum(typical("", [good[0], *rng.sample(bad, 3)][::-1]) in good for _ in range(60))
        if wins >= 42:
            leaks.append(f"{key} {asked[key]}")
    print(f"{len(found)} questions, {len(leaks)} where the right option is the one most like the others:")
    print("\n".join(leaks))


if __name__ == "__main__":
    main(sys.argv[1:])
