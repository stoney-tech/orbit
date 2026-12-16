"""Compare independent Robolectric runs, including restoration and identity churn."""
import sys
from pathlib import Path

def rows(path):
    lines = Path(path).read_text().splitlines()
    assert any("BUILD SUCCESSFUL" in line for line in lines), path
    return [line.split("ROW ", 1)[1].split("|") for line in lines
            if "ROW " in line and "ROW action" not in line]

before, after = map(rows, sys.argv[1:])
assert len(before) == len(after) and len(before) in (10, 13)
assert before[3][13] == "120"
assert before[5][1] == "stream/home" and int(before[5][13]) > 0
if len(before) == 13:
    assert before[10][12] == before[12][12] == "catalogue:movie/3"
    assert before[11][12] == "tv-dock:home"
errors = []
print("Action|+views|-views|renders|measure|layout|bytes|objects|wall μs|CPU μs|listeners|focus|scroll|SHA-256")
print("|".join(["---"] * 14))
for old, new in zip(before, after):
    assert len(old) == len(new) == 15
    for i in (0, 1, 4, 11, 12, 13, 14):
        if old[i] != new[i]:
            errors.append((old[0], i, old[i], new[i]))
    print("|".join((a or "–") if a == b else a+" → "+b
                   for i, (a, b) in enumerate(zip(old, new)) if i != 1))
for i in (2, 3):
    totals = [sum(int(row[i]) for row in run) for run in (before, after)]
    print("Added" if i == 2 else "Removed", *totals)
    if totals[0] <= totals[1]:
        errors.append(("No reduction", i))
if errors:
    raise SystemExit(str(errors))
