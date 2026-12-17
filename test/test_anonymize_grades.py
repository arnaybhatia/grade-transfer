"""Tests for tools/anonymize_grades.py. Made-up students only. Run: python test/test_anonymize_grades.py"""
import csv
import os
import subprocess
import sys
import tempfile
import unittest

TOOL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "anonymize_grades.py")


class Anonymize(unittest.TestCase):
    def run_tool(self, text, encoding="utf-8"):
        """-> (exit code, printed text, rows of the fake file or None)"""
        with tempfile.TemporaryDirectory() as d:
            src, dst = os.path.join(d, "x.csv"), os.path.join(d, "x.FAKE.csv")
            with open(src, "w", newline="", encoding=encoding) as f:
                f.write(text)
            r = subprocess.run([sys.executable, TOOL, src], capture_output=True, text=True)
            self.assertNotIn("Traceback", r.stderr)
            rows = None
            if os.path.exists(dst):
                with open(dst, newline="", encoding="utf-8") as f:
                    rows = list(csv.reader(f))
        return r.returncode, r.stdout + r.stderr, rows

    def gone(self, text, *secrets):
        code, out, rows = self.run_tool(text)
        self.assertEqual(code, 0, out)
        flat = "\n".join(",".join(r) for r in rows)
        for s in secrets:
            self.assertNotIn(s, flat)
        return rows

    def test_canvas_file(self):
        rows = self.gone(
            "Student,ID,SIS User ID,SIS Login ID,Section,Notes,HW (1),Max Points\n"
            ",,,,,,Manual Posting,\n"
            "    Points Possible,,,,,,10,\n"
            '"Birch, Blake",4411,A1,bbirch,Lec 1,"Medical withdrawal, call 805-555-0101",7.5,10\n'
            '"Cedar, Casey",4412,A2,ccedar,Lec 2,,9.25,10\n',
            "Birch", "Blake", "Cedar", "4411", "4412", "bbirch", "ccedar", "A1", "A2", "Lec ", "Medical", "805-555")
        self.assertEqual(rows[1][6], "Manual Posting")  # Canvas's own rows stay on top, as they were
        self.assertEqual(rows[2][0].strip(), "Points Possible")
        self.assertEqual([r[7] for r in rows[3:]], ["10", "10"])
        self.assertEqual(sorted(r[5] for r in rows[3:]), ["", "TEXT"])  # one comment in the whole column

    def test_names_under_other_headers(self):
        for head in ("Username", "User Name", "UID", "GitHub", "Student's name", "Discord handle", "Partner", "TA", "Nickname"):
            with self.subTest(head):
                self.gone(f"SID,{head},HW\n1,blakeb,3\n2,caseyc,4\n3,caseyc,5\n", "blakeb", "caseyc")

    def test_one_student(self):
        self.gone("Name,Quirk,Code\nBlake Birch,likes tea,81234567\n", "Blake", "tea", "81234567")

    def test_known_labels_and_layout_survive(self):
        rows = self.gone("SID,Status,HW\n1,Graded,3\n2,Missing,\n3,Graded,5\n")
        self.assertEqual(rows[0], ["SID", "Status", "HW"])
        self.assertEqual(sorted(r[1] for r in rows[1:]), ["Graded", "Graded", "Missing"])
        self.assertEqual(len(rows), 4)

    def test_nothing_is_written_without_a_header_row(self):
        for text in ("Blake Birch,7\nCasey Cedar,8\n",
                     "Sid Lee,sidlee7,Session 1\nAvery Alder,aalder,Session 1\n",  # a word of it is a column name
                     "Sid,Lee\nAvery,Alder\nBlake,Birch\n", "sid,Lee,Mon\nAvery,Alder,Tue\n",
                     "Name,Birch,Session 1\nAvery,Alder,Session 1\n", "SID,7\n1234,8\n", "Login,Graded,A7534500\nCasey,Graded,5430370\n", "Login,Birch,A7534500\nCasey,Cedar,5430370\n", "username@example.edu,7\nb@example.edu,8\n"):
            code, out, rows = self.run_tool(text)
            self.assertEqual(code, 1, out)
            self.assertIsNone(rows)
            self.assertIn("Nothing was written", out)

    def test_initials(self):
        self.gone("SID,MI,Letters\n1,Q,Z\n2,A,B\n", "Q", "A", "Z", "B")

        rows = self.gone("SID,MI\n1,A\n2,B\n")
        self.assertFalse({"A", "B"} & {r[1] for r in rows[1:]})

    def test_proper_headers_are_accepted(self):
        self.gone("Student,Present\nBlake Birch,present\nCasey Cedar,absent\n", "Blake Birch", "Casey Cedar")
        self.gone('"Student Name (Last, First)",HW\n"Birch, Blake",3\n"Cedar, Casey",4\n', "Birch, Blake", "Cedar, Casey")
        self.gone("Student #,HW\n1234567,3\n7654321,4\n", "1234567", "7654321")

    def test_windows_encoding(self):
        code, out, rows = self.run_tool("Name,HW\nRen\u00e9e O,3\nCasey C,4\n", "cp1252")
        self.assertEqual(code, 0, out)
        self.assertNotIn("Ren", str(rows[1:]))


if __name__ == "__main__":
    unittest.main()
