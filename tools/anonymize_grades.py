"""Make a fake copy of a grade CSV (Gradescope or Canvas export) with the same columns.

Runs entirely on this computer. It reads the real file and writes <name>.FAKE.csv
next to it. It prints only column names and counts, never a student row.

    python anonymize_grades.py "C:\\path\\to\\export.csv"

What it does to each student row:
  - identity columns (name, SID, email, perm, login, section...) -> made-up values
  - numbers (scores)        -> random numbers between 0 and that column's highest value
  - dates / lateness        -> shuffled between rows
  - known labels (Graded, Missing, EX, letter grades...) -> shuffled between rows
  - any other text          -> the word TEXT, even if only one student has it
  - row order               -> shuffled
A number that is the same in every row (for example "Max Points") is kept.
Canvas's "Points Possible" / "Manual Posting" rows are kept as they are.
Row 1 is copied, so it must hold the column names. If it looks like a student, nothing is written.
"""
import csv
import io
import random
import re
import sys
from pathlib import Path

IDENTITY_HEADERS = {
    "name", "first name", "last name", "full name", "preferred name",
    "student", "student name", "sid", "student id", "id", "user id",
    "sis user id", "sis login id", "integration id", "login", "login id",
    "netid", "email", "e-mail", "email address", "perm", "perm number",
    "perm #", "section", "sections", "username", "user name", "student's name", "uid",
    "first", "last", "surname", "email id", "student email", "sis login", "sis id",
}
# One of these words anywhere in a column name is enough.
IDENTITY_WORDS = {"email", "e-mail", "perm", "perm#", "sid", "netid", "uid", "userid", "username", "user", "login",
                  "name", "firstname", "lastname", "surname", "github", "discord", "phone", "middle", "initial", "initials", "mi"}
KEEP_ROWS = ("points possible", "manual posting")

NUMBER = re.compile(r"^-?\d+(\.\d+)?$")
TIME = re.compile(
    r"^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?(\.\d+)?( ?[-+]\d{2}:?\d{2}| ?[A-Z]{1,4})?"
    r"|\d+:\d{2}:\d{2})$"
)
# The only text that is ever copied from a student row. Anything else could be a name or a comment.
LABELS = {
    "graded", "ungraded", "missing", "submitted", "not submitted", "late", "on time", "excused", "ex", "mi",
    "yes", "no", "y", "n", "true", "false", "x", "n/a", "na", "-", "--", "\u2014", "present", "absent",
    "pass", "fail", "p", "np", "s", "u", "i", "w", "complete", "incomplete",
    "a+", "a", "a-", "b+", "b", "b-", "c+", "c", "c-", "d+", "d", "d-", "f",
}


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
    """Return (new cells, True if text was blanked)."""
    filled = [c.strip() for c in cells if c.strip()]
    if len(filled) == len(cells) > 1 and len(set(filled)) == 1 and NUMBER.match(filled[0]):
        return list(cells), False  # the same number for everyone, such as "Max Points"

    numbers = [c for c in filled if NUMBER.match(c)]
    times = [c for c in filled if TIME.match(c)]
    labels = [c for c in filled if c.lower() in LABELS]
    if any(not NUMBER.match(c) and not TIME.match(c) and c.lower() not in LABELS for c in filled):
        labels = []  # other text in the column: then "A" or "Q" may be somebody's initial, so all of its text goes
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
        elif labels:
            out.append(labels.pop())
        else:
            out.append("TEXT")
            blanked = True
    return out, blanked


def open_rows(path):
    """Rows of a CSV saved as UTF-8, or in the Western encoding Excel on Windows uses."""
    with open(path, "rb") as f:
        raw = f.read()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1252", errors="replace")
    return list(csv.reader(io.StringIO(text, newline="")))


def is_kept(row):
    """Canvas's own rows under the column names. They hold no student."""
    first = row[0].strip().lower()
    filled = [c.strip().lower() for c in row if c.strip()]
    return first.startswith(KEEP_ROWS) or (not first and bool(filled) and all(c.startswith(KEEP_ROWS) for c in filled))


def row_1_problem(header, body):
    """Why row 1 may be a student instead of the column names, or None. Row 1 is copied, so a doubt stops the run."""
    filled = [h.strip() for h in header if h.strip()]
    for h in filled:
        if "@" in h or NUMBER.match(h) or TIME.match(h) or re.match(r"^[A-Za-z]{0,3}\d{5,}$", h):
            return "row 1 holds an email address, a number, an ID or a time, so it looks like a student."
    for col, h in enumerate(header):
        # a "Present" column may hold the word present; that says nothing about anyone
        if h.strip() and h.strip().lower() not in ("present", "absent", "late", "excused") and any(r[col].strip().lower() == h.strip().lower() for r in body):
            return "a cell of row 1 appears again further down in the same column, so it looks like a student."
    # The whole cell has to be a known column name. A word in it is not enough: "Sid Lee" is a person.
    known = []
    for col, h in enumerate(header):
        title = re.sub(r"\s*\(.*\)$", "", h.strip().lower()).rstrip(" #:")  # "Student Name (Last, First)", "Student #"
        if title not in IDENTITY_HEADERS:
            continue
        cells = [r[col] for r in body if r[col].strip()]
        if title == "sid" and 2 * sum(any(ch.isdigit() for ch in c) for c in cells) <= len(cells):
            continue  # Sid is a first name too; a column of student IDs has digits in it
        known.append(h)
    if not known:
        return "no column in row 1 is called Name, SID, Email or the like."
    return None


def main():
    if len(sys.argv) != 2:
        sys.exit('usage: python anonymize_grades.py "path\\to\\export.csv"')
    src = Path(sys.argv[1])
    if src.suffix.lower() != ".csv":
        sys.exit("This only reads .csv files. In Excel or Sheets: File > Save As / Download > CSV.")
    dst = src.with_name(src.stem + ".FAKE.csv")

    rows = open_rows(src)
    if len(rows) < 2:
        sys.exit("The file has no data rows.")
    header = rows[0]
    width = len(header)
    body = [(r + [""] * width)[:width] for r in rows[1:] if any(c.strip() for c in r)]

    problem = row_1_problem(header, body)
    if problem:
        sys.exit(f"Nothing was written: {problem}\n"
                 "Row 1 must hold the column names. If it does, rename the column that identifies students to Name or Student ID.")

    kept = [r for r in body if is_kept(r)]
    students = [r for r in body if not is_kept(r)]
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
    print("Replaced with made-up identities:", ", ".join(identity_cols))
    if text_cols:
        print("Text replaced with TEXT:", ", ".join(text_cols))
    print(f"Wrote: {dst}")
    print("Open it and look it over before you share it.")


if __name__ == "__main__":
    main()
