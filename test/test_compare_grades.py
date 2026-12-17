"""Tests for tools/compare_grades.py. Made-up students only. Run: python test/test_compare_grades.py"""
import os
import subprocess
import sys
import tempfile
import unittest

TOOL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "compare_grades.py")
MINE = "Student,SIS Login ID,Course grade (%),Final letter,Left out,Status\n"
ONE, TWO = "A One,s1,91.5,A-,,final\n", "B Two,s2,80,B-,,final\n"
THEIRS = "NetID,Letter,Pct\n"
T1, T2 = "s1,A-,91.5\n", "s2,B-,80\n"
OPEN = "NOT FINAL: questions were still open when this file was made"


class Compare(unittest.TestCase):
    def run_tool(self, mine, theirs, args=None, name="mine.csv", encoding="utf-8", head=(MINE, THEIRS)):
        with tempfile.TemporaryDirectory() as d:
            paths = [os.path.join(d, name), os.path.join(d, "theirs.csv")]
            for path, text in zip(paths, (head[0] + mine, head[1] + theirs)):
                with open(path, "w", newline="", encoding=encoding) as f:
                    f.write(text)
            r = subprocess.run([sys.executable, TOOL, *paths, "--their-id", "NetID",
                                *(args or ["--their-letter", "Letter", "--their-percent", "Pct"])], capture_output=True, text=True)
        self.assertNotIn("Traceback", r.stderr)
        return r.returncode, r.stdout + r.stderr

    def passes(self, mine, theirs):
        code, out = self.run_tool(mine, theirs)
        self.assertEqual(code, 0, out)
        self.assertIn("Everything agrees.", out)
        self.assertNotIn("WARNING", out)
        return out

    def fails(self, mine, theirs, *texts):
        code, out = self.run_tool(mine, theirs)
        self.assertEqual(code, 1, out)
        self.assertNotIn("Everything agrees", out)
        for t in texts:
            self.assertIn(t, out)

    def test_agrees(self):
        self.passes(ONE + TWO, T1 + T2)
        self.passes(ONE + TWO, "S1 ,A-,0.915\ns2,B-,0.80\n")  # fractions, case and spaces

    def test_differences(self):
        self.fails(ONE + TWO, T1 + "s2,B,80\n", "letter B- here, B in your sheet", "do not fully agree")
        self.fails(ONE + TWO, T1 + "s2,B-,81\n", "off by -1")
        self.fails(ONE + TWO, T1, "Only in the results file (1): s2")
        self.fails(ONE, T1 + T2, "Only in your sheet (1): s2")

    def test_not_final(self):
        self.fails(ONE.replace("final", OPEN) + TWO, T1 + T2, "NOT FINAL", "NOT CONFIRMED")
        # also when a later row with the same ID is final
        self.fails("A One,s1,50,F,," + OPEN + "\n" + ONE + TWO, T1 + T2, "the results file says NOT FINAL")

    def test_duplicate_ids(self):
        self.fails("A One,s1,50,F,,final\n" + ONE + TWO, T1 + T2, "1 ID(s) appear more than once in the results file", "NOT CONFIRMED")
        self.fails(ONE + TWO, "s1,F,50\n" + T1 + T2, "1 ID(s) appear more than once in your sheet", "NOT CONFIRMED")
        self.fails(ONE + TWO, T1 + T1 + T1 + T2, "1 ID(s)")  # one ID, three rows

    def test_left_out_students_do_not_count(self):
        self.passes(ONE + TWO + "C Three,s3,10,F,yes,left out of the upload\n", T1 + T2)

    def test_rows_without_an_id(self):
        self.fails(ONE + TWO + "C Three,,70,C-,,final\n", T1 + T2, "1 student(s) in the results file have no ID", "NOT CONFIRMED")
        self.assertIn("Note: 1 row(s) of your sheet have no ID", self.passes(ONE + TWO, T1 + T2 + ",,85.75\n"))  # an average row

    def test_nothing_to_compare(self):
        self.fails("", "", "nothing was compared", "NOT CONFIRMED")
        self.fails(ONE + TWO.replace("80", "n/a"), T1 + "s2,B-,#REF!\n", "no number in either")
        self.fails(ONE + TWO, T1 + "s2,B-,nan\n", "percent 80 here, nan in your sheet")
        self.fails(ONE + TWO.replace("B-", ""), T1 + "s2,,80\n", "no letter in either file")

    def test_file_that_does_not_say_it_is_final(self):
        # an export built in the page can have the same column titles and no Status column
        head = ("SIS Login ID,Course grade (%),Final letter\n", THEIRS)
        code, out = self.run_tool("s1,91.5,A-\n", T1, head=head)
        self.assertEqual(code, 1, out)
        self.assertIn('no "Status" column', out)
        self.assertIn("NOT CONFIRMED", out)
        code, out = self.run_tool(ONE, T1, name="grade_results_NOT_FINAL_x.csv")
        self.assertEqual(code, 1, out)

    def test_percentages_only(self):
        only = ["--their-percent", "Pct"]
        code, out = self.run_tool("A One,s1,92.99,A-,,final\n", "s1,A,93.00\n", only)
        self.assertEqual(code, 0, out)
        self.assertIn("CHECK THE LETTER of 1 student(s)", out)
        self.assertIn("CHECK THE LETTER", self.run_tool("A One,s1,59.495,F,,final\n", "s1,D-,59.50\n", only)[1])
        self.assertIn("Letters were NOT compared", out)
        self.assertNotIn("Everything agrees", out)
        code, out = self.run_tool(ONE + TWO, "s1,A-,91.505\n" + T2, only)
        self.assertEqual(code, 0, out)
        self.assertIn("Letters were NOT compared", out)
        self.assertNotIn("Everything agrees", out)
        self.assertNotIn("CHECK THE LETTER", out)
        # with the letters compared too, the letters decide
        self.passes("A One,s1,92.99,A-,,final\n", "s1,A-,93.00\n")

    def test_files_as_people_save_them(self):
        code, out = self.run_tool("Renée O,s1,91.5,A-,,final\n", "s1,A-,91.5\n", encoding="cp1252")
        self.assertEqual(code, 0, out)
        code, out = self.run_tool(ONE, "s1,A-,91.5,B\n", head=(MINE, "NetID,Letter,Pct,letter\n"))
        self.assertEqual(code, 1, out)
        self.assertIn("more than one column", out)

    def test_part_with_the_same_title_as_the_grade(self):
        head = ("SIS Login ID,Course grade (%),Course grade (%),Final letter,Status\n", THEIRS)
        code, out = self.run_tool("s1,12,91.5,A-,final\n", T1, head=head)
        self.assertEqual(code, 0, out)
        code, out = self.run_tool("s1,91.5,12,A-,final\n", T1, head=head)
        self.assertEqual(code, 1, out)


if __name__ == "__main__":
    unittest.main()
