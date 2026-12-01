"""Make a fake copy of a grade CSV (Gradescope or Canvas export) with the same columns.

Runs entirely on this computer. It reads the real file and writes <name>.FAKE.csv
next to it. It prints only column names and counts, never a student row.

    python anonymize_grades.py "C:\\path\\to\\export.csv"

What it does to each student row:
  - identity columns (name, SID, email, perm, login, section...) -> made-up values
  - numbers (scores)        -> random numbers between 0 and that column's highest value
  - dates / lateness        -> shuffled between rows
  - short labels (Graded..) -> shuffled between rows
  - any other free text     -> the word TEXT
  - row order               -> shuffled
Columns where every row has the same value (for example "Max Points") are kept.
Canvas's "Points Possible" / "Manual Posting" rows are kept as they are.
"""
import csv
import random
import re
import sys
from pathlib import Path

IDENTITY_HEADERS = {
    "name", "first name", "last name", "full name", "preferred name",
    "student", "student name", "sid", "student id", "id", "user id",
    "sis user id", "sis login id", "integration id", "login", "login id",
    "netid", "email", "e-mail", "email address", "perm", "perm number",
    "perm #", "section", "sections",
}
IDENTITY_WORDS = {"email", "e-mail", "perm", "sid", "netid"}
KEEP_ROWS = ("points possible", "manual posting")

NUMBER = re.compile(r"^-?\d+(\.\d+)?$")
TIME = re.compile(
    r"^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?(\.\d+)?( ?[-+]\d{2}:?\d{2}| ?[A-Z]{1,4})?"
    r"|\d+:\d{2}:\d{2})$"
)
MAX_LABELS = 10
MAX_LABEL_LEN = 16


def is_identity(header):
    h = header.strip().lower()
    return h in IDENTITY_HEADERS or bool(IDENTITY_WORDS & set(re.split(r"[^a-z#-]+", h)))


def fake_identity(header, n, real, section_map):
    h = header.strip().lower()
    if not real.strip():
        return ""
    if "section" in h:
        return section_map.setdefault(real, f"Section {len(section_map) + 1}")
    if "mail" in h:
        return f"student{n:03d}@example.edu"
    if "first" in h or "preferred" in h:
        return "Test"
    if "last" in h:
        return f"Student{n:03d}"
    if "name" in h or h == "student":
        return f"Student{n:03d}, Test"
    if "login" in h or "netid" in h:
        return f"student{n:03d}"
    return str(9000000 + n)


def fake_column(cells):
    """Return (new cells, True if free text was blanked)."""
    filled = [c.strip() for c in cells if c.strip()]
    if len(set(filled)) <= 1:
        return list(cells), False  # constant column, not per-student data

    numbers = [c for c in filled if NUMBER.match(c)]
    times = [c for c in filled if TIME.match(c)]
    labels = [c for c in filled if not NUMBER.match(c) and not TIME.match(c)]
    # Only short, repeated-looking labels survive; anything sentence-like is blanked.
    keep_labels = len(set(labels)) <= MAX_LABELS and all(len(c) <= MAX_LABEL_LEN for c in labels)
    random.shuffle(times)
    random.shuffle(labels)

    top = max((float(c) for c in numbers), default=0.0)
    decimals = max((len(c.split(".")[1]) for c in numbers if "." in c), default=0)

    out, blanked = [], False
    for cell in cells:
        c = cell.strip()
        if not c:
            out.append("")
        elif NUMBER.match(c):
            value = random.uniform(0, top) if top > 0 else 0.0
            out.append(f"{value:.{decimals}f}" if decimals else str(round(value)))
        elif TIME.match(c):
            out.append(times.pop())
        elif keep_labels:
            out.append(labels.pop())
        else:
            out.append("TEXT")
            blanked = True
    return out, blanked


def main():
    if len(sys.argv) != 2:
        sys.exit('usage: python anonymize_grades.py "path\\to\\export.csv"')
    src = Path(sys.argv[1])
    if src.suffix.lower() != ".csv":
        sys.exit("This only reads .csv files. In Excel or Sheets: File > Save As / Download > CSV.")
    dst = src.with_name(src.stem + ".FAKE.csv")

    with open(src, newline="", encoding="utf-8-sig") as f:
        rows = list(csv.reader(f))
    if len(rows) < 2:
        sys.exit("The file has no data rows.")
    header = rows[0]
    width = len(header)
    body = [(r + [""] * width)[:width] for r in rows[1:] if any(c.strip() for c in r)]

    kept = [r for r in body if r[0].strip().lower().startswith(KEEP_ROWS)]
    students = [r for r in body if not r[0].strip().lower().startswith(KEEP_ROWS)]
    random.shuffle(students)

    identity_cols, text_cols = [], []
    section_map = {}
    for col, name in enumerate(header):
        cells = [r[col] for r in students]
        if is_identity(name):
            identity_cols.append(name)
            new = [fake_identity(name, n, c, section_map) for n, c in enumerate(cells, 1)]
        else:
            new, blanked = fake_column(cells)
            if blanked:
                text_cols.append(name)
        for r, value in zip(students, new):
            r[col] = value

    with open(dst, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(header)
        writer.writerows(kept)
        writer.writerows(students)

    print(f"Student rows: {len(students)}   Columns: {width}")
    print("Replaced with made-up identities:", ", ".join(identity_cols) or "NONE FOUND")
    if text_cols:
        print("Free text replaced with TEXT:", ", ".join(text_cols))
    if not identity_cols:
        print("WARNING: no name/ID/email column was recognised. Do not share the output.")
    print(f"Wrote: {dst}")
    print("Open it and look it over before you share it.")


if __name__ == "__main__":
    main()
