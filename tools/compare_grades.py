#!/usr/bin/env python3
"""Compare the grades Grade Transfer worked out with grades you already trust.

Run it yourself, on your own computer. It reads two CSV files and prints where they
differ. Nothing is sent anywhere and nothing is written.

  mine    the results CSV downloaded from Grade Transfer ("Download as CSV")
  theirs  a CSV saved from your own spreadsheet, with one row per student

Example:

  python compare_grades.py grade_results_2026-12-10.csv my_sheet.csv \
      --their-id NetID --their-letter "Final Grade" --their-percent "Total %"

Students are paired on an ID column (case and surrounding spaces do not matter).
Letters must be identical. Percentages may differ by --tolerance (default 0.01).
The exit code is 0 only when every student was compared and everything agrees. It is 1
when anything differs, and also when the check proves nothing: the results file is NOT
FINAL (or does not say), an ID appears twice, a student has no ID, or there is nothing to
compare.

Percentages are compared with "Course grade (%)", the grade before bonus. If your sheet
holds the grade with bonus points, add --mine-percent "Course grade with bonus (%)".
"""
import argparse
import csv
import io
import math
import os
import sys


def open_rows(path):
    """Rows of a CSV saved as UTF-8, or in the Western encoding Excel on Windows uses."""
    with open(path, "rb") as f:
        raw = f.read()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1252", errors="replace")
    return list(csv.reader(io.StringIO(text, newline="")))


def read(path, header_row):
    rows = open_rows(path)
    if len(rows) < header_row:
        sys.exit(f"{path}: has no row {header_row}")
    head = [h.strip() for h in rows[header_row - 1]]
    return head, [r for r in rows[header_row:] if any(c.strip() for c in r)]


def column(head, name, path, last=False):
    if name is None:
        return None
    low = [h.lower() for h in head]
    if name.strip().lower() not in low:
        sys.exit(f"{path}: no column called \"{name}\". Columns are: {', '.join(h for h in head if h)}")
    if last:
        # in the results file a part of the grade may have the same title; the page writes the parts first
        return len(low) - 1 - low[::-1].index(name.strip().lower())
    if low.count(name.strip().lower()) > 1:
        sys.exit(f"{path}: more than one column is called \"{name}\". Rename one, so it is clear which is compared.")
    return low.index(name.strip().lower())


def number(text):
    t = text.strip().rstrip("%").strip()
    try:
        v = float(t)
    except ValueError:
        return None
    return v if math.isfinite(v) else None


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("mine", help="results CSV from Grade Transfer")
    p.add_argument("theirs", help="CSV saved from your own spreadsheet")
    p.add_argument("--their-id", required=True, help="column in your sheet that identifies the student")
    p.add_argument("--their-letter", help="column in your sheet with the letter grade")
    p.add_argument("--their-percent", help="column in your sheet with the percentage")
    p.add_argument("--their-header-row", type=int, default=1, help="row of your sheet that holds the column names (default 1)")
    p.add_argument("--mine-id", default="SIS Login ID", help='ID column in the results file (default "SIS Login ID")')
    p.add_argument("--mine-letter", default="Final letter", help='letter column in the results file (default "Final letter")')
    p.add_argument("--mine-percent", default="Course grade (%)", help='percentage column in the results file (default "Course grade (%%)")')
    p.add_argument("--tolerance", type=float, default=0.01, help="how far two percentages may be apart (default 0.01)")
    a = p.parse_args()
    if not a.their_letter and not a.their_percent:
        sys.exit("Give --their-letter, --their-percent, or both.")

    mh, mrows = read(a.mine, 1)
    th, trows = read(a.theirs, a.their_header_row)
    mi, ti = column(mh, a.mine_id, a.mine), column(th, a.their_id, a.theirs)
    ml = column(mh, a.mine_letter, a.mine, True) if a.their_letter else None
    tl = column(th, a.their_letter, a.theirs)
    mp = column(mh, a.mine_percent, a.mine, True) if a.their_percent else None
    tp = column(th, a.their_percent, a.theirs)
    status = [h.lower() for h in mh].index("status") if "status" in [h.lower() for h in mh] else None
    left_out = [h.lower() for h in mh].index("left out") if "left out" in [h.lower() for h in mh] else None

    def cell(row, i):
        return row[i].strip() if i is not None and i < len(row) else ""

    doubts = []  # reasons why "everything agrees" would not be a safe answer

    def doubt(text):
        doubts.append(text)
        print(f"WARNING: {text}")

    def table(rows, idc, what):
        out, twice = {}, []
        for r in rows:
            k = cell(r, idc).lower()
            if not k:
                continue
            if k in out:
                twice.append(k)
            out[k] = r
        if twice:
            ids = sorted(set(twice))
            doubt(f"{len(ids)} ID(s) appear more than once in {what}; only the last row of each is compared: {', '.join(ids[:10])}{' ...' if len(ids) > 10 else ''}")
        return out

    sent = [r for r in mrows if not (left_out is not None and cell(r, left_out).lower() == "yes")]
    mine = table(sent, mi, "the results file")
    theirs = table(trows, ti, "your sheet")

    if status is None:
        doubt('the results file has no "Status" column, so it cannot show that the grades are final. Use "Download as CSV", or add Status to your own export.')
    elif any(cell(r, status).upper().startswith("NOT FINAL") for r in sent):
        doubt("the results file says NOT FINAL: questions were still open when it was downloaded.")
    elif "not_final" in os.path.basename(a.mine).lower():
        doubt("the name of the results file says NOT_FINAL: questions were still open when it was downloaded.")
    no_id = sum(1 for r in sent if not cell(r, mi))
    if no_id:
        doubt(f"{no_id} student(s) in the results file have no ID, so they were not compared.")
    no_id = sum(1 for r in trows if not cell(r, ti))
    if no_id:
        # often an average or a notes row; a real student missing here shows up as "only in the results file"
        print(f"Note: {no_id} row(s) of your sheet have no ID and were skipped.")

    # your sheet may hold 0.87 where the results file holds 87
    scale = 1.0
    if tp is not None:
        vals = [number(cell(r, tp)) for r in theirs.values()]
        vals = [v for v in vals if v is not None]
        if vals and max(vals) <= 1.5:
            scale = 100.0
            print("Note: the percentages in your sheet look like fractions (0.87), so they are read as 87.")

    only_mine = sorted(set(mine) - set(theirs))
    only_theirs = sorted(set(theirs) - set(mine))
    both = sorted(set(mine) & set(theirs))
    diffs, near = [], []
    for k in both:
        m, t = mine[k], theirs[k]
        why = []
        if tl is not None and not cell(m, ml) and not cell(t, tl):
            why.append("no letter in either file, nothing to compare")
        elif tl is not None and cell(m, ml) != cell(t, tl):
            why.append(f"letter {cell(m, ml) or '(blank)'} here, {cell(t, tl) or '(blank)'} in your sheet")
        if tp is not None:
            x, y = number(cell(m, mp)), number(cell(t, tp))
            if x is None or y is None:
                why.append(f"percent {cell(m, mp) or '(blank)'} here, {cell(t, tp) or '(blank)'} in your sheet"
                           + (", no number in either to compare" if x is None and y is None else ""))
            elif abs(x - y * scale) > a.tolerance + 1e-9:
                why.append(f"percent {x:g} here, {y * scale:g} in your sheet (off by {x - y * scale:+.4g})")
            elif tl is None and math.floor(2 * x + 1e-9) != math.floor(2 * y * scale + 1e-9):
                near.append(f"{k} ({x:g} and {y * scale:g})")  # 92.99 and 93 are within the tolerance but can be two different letters
        if why:
            diffs.append((k, why))

    if not both:
        doubt("no student is in both files, so nothing was compared. Check the ID columns.")
    print("Compared: " + ", ".join(
        ([f'letter ("{a.mine_letter}" with "{a.their_letter}")'] if tl is not None else []) +
        ([f'percent ("{a.mine_percent}" with "{a.their_percent}")'] if tp is not None else [])))
    print(f"Students in both files: {len(both)}")
    print(f"Agree: {len(both) - len(diffs)}    Differ: {len(diffs)}")
    if only_mine:
        print(f"Only in the results file ({len(only_mine)}): {', '.join(only_mine[:20])}{' ...' if len(only_mine) > 20 else ''}")
    if only_theirs:
        print(f"Only in your sheet ({len(only_theirs)}): {', '.join(only_theirs[:20])}{' ...' if len(only_theirs) > 20 else ''}")
    for k, why in diffs[:200]:
        print(f"  {k}: " + "; ".join(why))
    if len(diffs) > 200:
        print(f"  ... and {len(diffs) - 200} more")
    if near:
        print(f"CHECK THE LETTER of {len(near)} student(s): the percentages are close enough, but on two sides of a whole or half number, where a cutoff may be: {', '.join(near[:20])}{' ...' if len(near) > 20 else ''}")
    same = not diffs and not only_mine and not only_theirs
    if not same:
        print("The two files do not fully agree. Look at each line above before uploading.")
    elif doubts:
        print("NOT CONFIRMED: no difference was found, but this check does not count until every WARNING above is fixed.")
    elif tl is None:
        print("The percentages agree. Letters were NOT compared: add --their-letter to check them too.")
    else:
        print("Everything agrees.")
    sys.exit(0 if same and not doubts else 1)


if __name__ == "__main__":
    main()
