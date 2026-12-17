# Grade Transfer

A single web page that turns Gradescope exports (and any attendance or sign-in sheets) into final course grades and a file you can import straight into the Canvas gradebook.

It replaces the usual end-of-term spreadsheet full of `VLOOKUP`s: you drop your files in, describe how the grade is built, check the class on one screen, and download the Canvas file.

![Review step showing class statistics and the grade curve](docs/review.png)

## Privacy

Student grades are protected records, so the page is built to keep them on your computer:

- It is one file, `index.html`. It works with no internet connection.
- It has no server, no account, no analytics and no external scripts.
- A Content Security Policy in the page blocks every network request, so the page cannot send data anywhere even by mistake.
- The first time it opens, it asks whether to keep work in progress in the browser. Say no and nothing about students is stored at all (see below).

All data in this repository, including the built-in sample class and the screenshot, is made up.

## Use it

1. Download [`index.html`](index.html) (or clone the repository).
2. Open it in Chrome, Edge, Firefox or Safari.
3. Click **Try it with made-up data** to walk through every step with a pretend class of 72 before using real files.

## The seven steps

| Step | What you do |
|---|---|
| 1. Class list | Drop in the Canvas gradebook export (Grades, Export, Export Entire Gradebook). It is the roster everything is matched against. |
| 2. Score files | Add each file with scores: the Gradescope course export, a single-assignment export, attendance sheets, sign-in lists. |
| 3. Course grade | List the parts of the grade (homework, exams, ...) and their weights. A part is either score columns from a file or a formula of other parts. |
| 4. Bonus | Say where bonus points come from and what they do: nothing, raise the letter past a cutoff, add to the percentage, or follow rules you write yourself. |
| 5. Letter grades | Set the cutoff for each letter and whether to round first. |
| 6. Review | Class statistics, the grade curve with cutoffs, the letter distribution before and after bonus, the spread of each part, and a sortable table. Click any student to see exactly how their grade was worked out. |
| 7. Send to Canvas | Choose which result goes into which Canvas column and download the import file. You can also build your own export with the columns and students you choose. |

## It asks instead of guessing

A Canvas column is only downloadable once every open question that touches it is answered. The page stops and asks when:

- rows in a score file match nobody in Canvas (usually students who dropped): match each one by hand or mark it as not in the class. Either choice can be undone
- a Canvas student would get 0 from a file that also has rows matching nobody: they may be the same person under another name or ID, so the zero has to be confirmed. The same goes when another student has two rows in that file (a mistyped ID puts one student's row under another's name), and for bonus sheets and sign-in lists, where the zero is a lost bonus
- a row was matched only by the part of an email before the `@`: that can be a different person, so it has to be confirmed
- the first row of a sheet looks like data instead of column names (a number, an e-mail address, a date with a time, a student's ID or name, or a student column whose "name" does not read like `Name`, `NetID`, `Email` and the like): is it really the header row?
- a row was matched by its ID to a Canvas student whose name has nothing in common with the name in that row
- a student appears more than once in a file: use the first row, the last row, the highest value in each column (taken column by column, so it can mix rows), or the rows added together
- a row has cells to the right of the last column name (in a hand-made CSV, usually an unquoted comma that pushed the row's scores into the wrong columns)
- a score cell is not a number (for example `EX`): fix the file or count it as zero
- score cells are written as percentages (`85%`): each is counted as that share of what its column is out of, and that has to be confirmed
- a file does not say what a column is out of, or the maximum you typed for a column differs from the one in the file
- the "Out of" you typed for a part is not what its columns add up to (two versions of an exam in two columns, each student sitting one, is recognised and not questioned)
- a "points per student" bonus does not say which column holds the points
- a part has both an "Out of" value and "Drop the lowest", or "Drop the lowest" is not a whole number
- a part drops the lowest of scores that are out of different amounts (see the rule under Grading rules)
- a part comes out below 0% or above 100% for a student (for example an "Out of" smaller than what the columns add up to)
- nobody, or only a handful of students, has a score in a column a part uses (not graded yet?), since a blank counts as 0
- no student has a score in more than one column of a part and no "Out of" is typed: that is what versions of one exam look like, and each student would be graded out of all versions together
- a formula gives a result below 0% or above 100% (for example `A + B` where `avg(A, B)` was meant)
- the number of decimal places for the file is not a whole number from 0 to 6
- a column your setup uses is missing from this term's file
- weights do not add up to 100%
- the bonus would lift the lowest letter (for example F to D-): yes or no
- a formula mentions a part that does not exist, or parts refer to each other in a circle
- letter cutoffs are out of order, duplicated, or leave some grades without a letter
- a Canvas column is about to receive letters, or is scaled to a different number of points than Canvas lists
- a new column has the name of a column that is already in Canvas (Canvas would write into the existing one)
- a Canvas column has no usable Points Possible, so the scaling cannot be checked
- a column is set to the grade or letter "with bonus" after the bonus rule was changed so that it no longer produces one
- a column gets the letter or grade *before* bonus while the bonus rule changes it and no column gets the result
- a column gets the bonus total while nothing earns bonus
- the bonus cutoff is so low that every student passes it, including students with no bonus
- a maximum typed for a column is not a number
- a bonus source is multiplied by a negative number, or a bonus point is set to take percentage points away

A value that cannot be fully worked out is never written to the Canvas file.

## Partial results

You do not need everything before you can use it. If the final exam has not happened, or a bonus sheet is not ready:

- Every part that can be worked out is worked out. Parts that depend on something missing wait, and say what they are waiting for.
- On **Send to Canvas**, each column is marked **Ready** or **Waiting**. The Canvas file always has every column; only the ready ones are filled in, and a waiting column keeps what Canvas already had. So you can upload homework now and the final later.
- If a file does not exist yet (the final has not happened), mark it **Not done yet**. Everything that needs it is left as a placeholder: the Canvas file keeps what Canvas already has in those cells, nothing is written as 0, and no final letter is given. The page then shows "Ready, except what is not done yet" instead of an open question.
- If nothing will ever come for a file (a bonus sheet nobody signed), choose **Count it as 0** instead. For a file that grades come from, that choice gives every student a 0 that looks final, so it has to be confirmed. Either choice can be undone, and neither matters once the file is added.
- **Review** shows the grade so far: the available parts re-scaled to 100, with how much of the grade that covers. No letter is given until the grade is complete.
- An open question only holds up the columns it affects. An unanswered bonus question does not block the homework column. A question on the Letter grades step holds the letter columns and the course percentage, because the written percentage depends on the rounding rule and the cutoffs.
- A file downloaded while something is still open says so in its name: `canvas_upload_PARTIAL_...` when columns are missing from it, `canvas_upload_NOT_FINAL_...` when every column is there but a question is still open, and `grade_results_NOT_FINAL_...`.

## Bad or tampered data

Files are treated as text and numbers, never as instructions:

- **Nothing in a cell is ever run.** A score cell holding `Max(100,score)`, `=1+1` or `=HYPERLINK(...)` is not a number, so it blocks until you fix the file or count it as zero. Excel formulas inside a workbook are ignored; only their saved values are read, and a formula with no saved value blocks instead of counting as an empty score.
- **Settings you type are plain decimal numbers too.** A weight, cutoff, maximum or "Drop the lowest" typed as `0x10`, `8,5` or a word is refused, not interpreted.
- **Only finite plain numbers are scores.** `1e999`, `Infinity`, `1,000` and `0x64` are all rejected instead of guessed at. The one other form that is understood is a plain percentage such as `85%`, which means 85% of what the column is out of and always has to be confirmed.
- **Suspicious numbers need a yes.** A negative score, a score above what its column is out of, negative bonus, a formula result outside 0 to 100%, or two columns with the same name must each be confirmed before the download unlocks.
- **A yes belongs to one situation.** Every confirmation is stored together with exactly what it was about: which students, which cells, which numbers. If any of that changes, the question comes back, even when the count is the same as before. Replace, remove or re-match a file and every answer given about it is forgotten, including which of a student's duplicate rows counts and which row holds the column names. The choice of which duplicate row counts covers the students and rows that were listed when you made it: if another student turns up with several rows, the page lists them all and asks again. A setup file never carries answers, only rules. When replacing or re-matching a file would throw away hand matches or confirmed questions, the page asks first.
- **Names cannot inject anything.** Student names, section names, column names and file names are always shown as plain text, so HTML or script in them does nothing. Names that start with `=`, `+`, `-` or `@` are flagged, and the results file writes them with a leading apostrophe so a spreadsheet program will not run them. The Canvas file keeps those cells exactly as Canvas exported them.
- **Formulas you type are limited.** The grade formulas accept only numbers, your parts' short names, `+ - * /` and `max`, `min`, `avg`, `sum`. They are parsed by the page, not executed as code, and are capped in length and nesting.
- **Setup files are checked** before they are used, and a damaged one is refused.
- **Odd names are just names.** A column called `constructor` or `__proto__` behaves like any other column.
- If something still goes wrong, the page says so and locks the download instead of showing a wrong grade.

## Files it reads

- CSV, TSV and semicolon-separated text, including quoted cells, embedded line breaks and a byte-order mark. UTF-8 is expected; a file that is not valid UTF-8 (a CSV saved by Excel on Windows) is read in the Western Windows encoding instead, so accented names survive
- Excel `.xlsx` workbooks (you pick the sheet). A cell that Excel shows as a percentage is read as that percentage (`85%`), not as the 0.85 Excel stores. A workbook whose cells point at text missing from the file is refused with the sheet and cell named, instead of being read with blanks.
- Cells pasted straight from Excel or Google Sheets
- A title row above the column names is detected, and you can set the header row yourself. That choice belongs to the file it was made for: the next file is looked at fresh

Students are matched on whichever pair of columns lines up best (for example Gradescope `SID` with Canvas `SIS Login ID`), ignoring case and surrounding spaces. Columns whose values are identical to the Canvas IDs are always preferred. The part of an email before the `@` can also match a Canvas login, but only as a last resort, and every row matched that way is listed and has to be confirmed, because `jsmith@gmail.com` is not proof of being the login `jsmith`. Names match regardless of order, punctuation or accents (`Alder, Avery` matches `Avery Alder`). IDs are always treated as text, so leading zeros survive.

## Grading rules it supports

- **Parts from columns:** add up any set of score columns, out of the max points in the file or a number you type, with an optional "drop the lowest N". The scores dropped are the ones with the lowest percentage. When the columns are out of different amounts that is not always the choice that gives the highest grade (other gradebooks may pick differently), so the page asks you to confirm the rule in that case.
- **Parts from formulas:** `max`, `min`, `avg`, `sum`, `+ - * /` and parentheses over other parts, for rules like `max(MT1, avg(MT2, FINAL))`.
- **Columns nobody uses:** score columns in a graded file that no part of the grade uses are listed in a note, so an assignment that is new this term is not overlooked.
- **Weights:** any percentages. A weight of 0 keeps a part for information only.
- **Bonus sources:** score columns, a points-per-student sheet, or a count of how many times a student appears in a sign-in list (optionally once per event).
- **Bonus rule:** raise the letter by N steps past a cutoff (`more than` or `at least`), add points to the percentage with an optional cap, or write your own rules (next section).
- **Letters:** any scale, exact or rounded percentages. A grade exactly on a cutoff gets that letter, and floating-point noise cannot push a grade below a cutoff it actually reached. A percentage shown on screen or written to a file is never rounded up across a cutoff the grade did not reach: 92.996 with an A cutoff of 93 is written as 92.99, not 93, so a percentage written out of 100 agrees with the letter. (If you scale a column to very few points with few decimals, such as out of 1 with one decimal, the written number is too coarse to show the letter either way.) With rounding switched on, the rounded percentage is the grade: it decides the letter and it is the number written to Canvas and to the results files.

## Custom bonus rules

When the two built-in bonus rules are not enough, choose **Custom rules** on the Bonus step. Each rule has a *when* and a *then*:

| When | Then |
|---|---|
| `HANDOUTS >= 20 and FINAL > 0` | move the letter up 1 step |
| `BONUS > 35 or SECTION >= 8` | move the letter up 1 step |
| `FINAL > 0` | add `min(BONUS / 10, 2)` percentage points to the course grade |
| `FINAL >= 90%` | make the letter at least A- |
| `FINAL = 0` | make the letter at most F |

**Names.** Every part of the grade goes by its short name (`HW`, `FINAL`, ...) and every bonus source by the short name you give it in its box (`HANDOUTS`). `GRADE` is the course grade before bonus and `BONUS` is the bonus total. The page lists them all next to the rules. Capital letters matter.

**Shares and points.** A part and `GRADE` are shares, so half is written `50%` (or `0.5`). Bonus names are points, written as plain numbers. `GRADE` is the grade the letters are decided on: with rounding switched on it is the rounded percentage, so `GRADE >= 89.5%` agrees with the number shown. Mixing the two scales up is the easiest mistake to make, so the page refuses a rule where a number could be read two ways, and says how to write it instead:

- a plain number far too large for the share next to it: `FINAL > 50` (write `50%`), also inside a function, a weighted sum, an addition or an `if`: `average(HW, FINAL) >= 65`, `(2 * HW + 3 * FINAL) / 5 >= 90`, `FINAL >= HW + 10`, `GRADE >= if(HANDOUTS >= 20, 85, 90%)`
- `1` or more compared with a share: `FINAL >= 1` could mean full marks or one point, so write `100%` (and `105%` for extra credit)
- points next to a percentage: `HANDOUTS >= 20%`
- points added to a share: `GRADE + BONUS`, `GRADE + HANDOUTS / 10`. Work in percent instead: `GRADE * 100 + BONUS >= 90`. (A point worth a hundredth or less, as in `GRADE + BONUS / 100 >= 90%`, is accepted.)
- a share multiplied up to percent next to a `%` number, a plain fraction, or a share that was not multiplied: `FINAL * 100 > 50%`, `GRADE * 100 >= 0.9`, `FINAL * 100 > HW`

`and` and `or` stop as soon as the answer is known, so a guard can come first: `HW > 0 and FINAL / HW >= 110%`.

**What you can write.** Compare with `>` `>=` `<` `<=` `=` `!=`; join tests with `and`, `or`, `not` and brackets; use `+ - * /`, `max`, `min`, `avg`, `sum`, `abs`, `round`, `floor`, `ceil` and `if(test, then, otherwise)`.

**Several rules.** You choose whether every rule that fits a student counts, or only the first one from the top (use that for tiers: the highest tier first). Whatever order the rules are listed in, a student's final letter is worked out in the same order: percentage points are added first, then the letter moves up, then "at least" applies, and "at most" applies last, so a cap always holds. Percentage points are added to the exact course grade, and the rounding rule is applied to the result. Whether a student "has the lowest letter" is decided once, from the letter after any percentage points and before any rule moves it up.

**It still asks instead of guessing.** A rule is never half-applied. The page stops and asks when:

- a rule cannot be read, uses a name that does not exist (it suggests the right spelling), or gives a number where a yes/no test belongs
- a value a rule needs is not known yet for a student (a file that is not done, an unreadable cell): that student gets no final letter until it is
- a student with the lowest letter fits a rule that moves the letter up: yes or no, per rule
- a rule fits every student, fits no student, or can never take effect because a rule above it always applies first
- one test inside a rule comes out the same for every student (`FINAL > 0` when everybody sat the final, but also `GRADE + 5 >= 90%`, which is always true): a part like that does nothing in this class, and it is what a wrong number looks like, so the page shows which part and asks
- an amount is a share on its own (`90% - GRADE` is at most a fraction of one point: write `(90% - GRADE) * 100`; refused), is a share times a small number so that it can never add more than about two points (`GRADE * 5%`), comes out negative, so the rule would lower grades, has a number written with `%` in it (`2%`, `min(HANDOUTS / 10, 2%)`, `HANDOUTS * 0.1%`: the amount is already in percentage points, so `2%` is a fiftieth of one), adds less than half a percentage point to every student it is used for, or makes a bonus point worth a hundredth of a percentage point or less (`0.02`, `BONUS / 100`, `HANDOUTS / 1000`: what "2%" or "1% per bonus point" looks like when written as a fraction), or adds more than 10 percentage points to a student, on its own or together with the other rules (an amount of `BONUS` adds a whole point of grade per bonus point)
- a test inside an amount, or a `min` / `max` against a fixed number, comes out the same for every student whose amount goes through it (`if(HANDOUTS >= 200, 2, 1)`: nobody gets the 2; `min(HANDOUTS, 2)`: everybody, or all but a few, get the 2), so that part of the amount makes no difference
- a student fits an "at least" rule and an "at most" rule that disagree
- a rule divides by zero for some student

Every confirmation is tied to the rule as written, to how the grade and the bonus are built, and to what it said about the class: change the rule, a part, a weight or a bonus source and it is asked again, and so is a new file when it changes what was confirmed (which students, how many, or how much). Each rule shows how many students it fits, with a **Show who** list of their names, letters before and after, and the points the rule added. The Review step shows, for each student, which rules were used, and the results files say so in the Notes column.

## Saving: three different things

| | What it holds | Student data? | Use it for |
|---|---|---|---|
| **Autosave** | The files you opened and every answer, kept in this browser | Yes, but only if you turn it on | Closing the tab and carrying on later on the same computer |
| **Save work / Open work** | The same, as a file you download | Yes | Moving to another computer, or a backup |
| **Save setup / Load setup** | Weights, formulas, cutoffs, bonus rule, column choices | **No** | Reusing your grading rules next term, or sharing them |

- **Autosave is your choice.** The first time the page opens it asks. If you say no, nothing about students is kept in the browser. You can change it from the autosave status at the bottom left, and turning it off erases what was stored.
- With autosave on, reopening the page in the same browser picks up where you stopped, on the same step.
- Closing or reloading the tab with work open brings up the browser's "Leave site?" prompt first.
- A work file contains student names, IDs and grades. Keep it where only you can open it and delete it when grades are done.
- A setup file holds your rules and the *names of columns*, never rows of student data. (Give every sheet a row of column names. When the first row looks like data instead, or the column that identifies students is not named like one, the page asks before treating that row as names, so a student's values do not end up as "column names" in a setup.) Opened next term, the page finds each Canvas column again by name when only its ID changed, and asks when a column is missing, was renamed, or is worth a different number of points.
- Nothing here is ever sent anywhere. On a shared computer, leave autosave off or use **Start over** when you finish.

### Files from older versions

A setup file or work file saved by any released version opens in every later version, and so does work that an older version autosaved in the browser. The version is shown under the name at the top left and written into each saved file.

- Anything a newer version added is filled in with its default when an older file is opened.
- Older versions asked what to do with a Canvas student who has no row. Now such a student counts as 0, and the page asks for confirmation whenever the same file also has rows that match nobody. Work saved by an older version reopens with those questions.
- A confirmation saved by an older version did not record what it was about. Where that matters (negative scores, scores above the maximum, cells counted as zero and the like) the question is asked once more.
- If a file uses a bonus or rounding rule this version does not know, the page says so when it opens the file instead of quietly switching the rule off. The same goes for a custom rule or an export column with a setting this version does not know: it is kept in place with nothing chosen, and the page asks.
- Custom bonus rules and custom exports were added in version 1.7. A setup that uses custom rules, opened in an older version of the page, opens with the bonus switched off and a note saying so.
- Opening a file from a *newer* version than the page you are using still works: it opens with a note, and anything the older page does not understand is left alone or ignored.
- A setup file handed to **Open work**, or a work file handed to **Load setup**, is refused with a message naming the right button.
- **Open work**, **Load setup** and choosing a different class list all ask before they replace what is open, and a file that cannot be opened changes nothing.

## The Canvas file

The download is your Canvas export with data added. Every cell of the export is in the same place, including blank lines and empty columns at the end, and only the grade cells you mapped are filled in. The Manual Posting and Points Possible rows, the read-only totals, the override columns, columns you did not map, and students you left out keep the values Canvas wrote. A column that is new to Canvas is added at the far right. The file is always written as a standard comma-separated CSV in UTF-8, so quoting can differ from the original even though the values do not. It starts with a byte-order mark only if your export did.

What counts as 0:

- a blank score cell, or one that only holds a dash (`-`, `--`, `—`), which is how some exports show nothing submitted
- a Canvas student who has no row in a score file (reported as a note, or as a question to confirm when that file also has rows matching nobody). For a file that grades come from you can leave such students out of the upload instead; a bonus sheet never removes anyone from the upload, and the students without a row in it are listed in a note
- a whole file you chose to count as 0 for now

Those are written to the file as `0`, not left blank. A cell that holds something else that is not a number is never guessed at: it blocks until you fix it or confirm it as 0.

**Start from a fresh export.** The file holds every column as it was when you exported the gradebook. If someone changed a grade in Canvas after that export, uploading the file would put the old value back. If the gradebook may have changed, export it again, add the new export on step 1, and download again.

When importing (Grades, Import), Canvas shows every change before saving and marks grades that would go down in red. Read that screen: it should list only the columns you filled in. If it lists any other column, stop and start again from a fresh export. Letters import only into a column whose "Display Grade as" is Letter Grade and only if they are in that column's grading scheme. A column name Canvas does not recognise is offered as a new assignment.

### Before you send real grades

The page checks its inputs; these checks are yours:

1. Export the gradebook from Canvas right before you start, and do not let anyone edit grades in Canvas until you have imported.
2. Give every hand-made sheet (attendance, sign-ins) a first row of column names.
3. On **Score files**, read the "Check the matching" table of every file, and every question about students who get 0.
4. On **Review**, read the "Where each part comes from" table (file, columns, out of, class average), then open two or three students you know and compare each part with your own calculation. Look at everyone marked close to a cutoff.
5. Download the Excel copy of the results and keep it. It records what was sent.
6. In Canvas, read the list of changes before you click Save. It should list only the columns you filled in.
7. After importing, open the same two or three students in Canvas and check that the numbers and letters are the ones on the Review step.

### Checking against a spreadsheet you already trust

If you already work the grades out another way, compare every student before you upload. Download the results CSV, save your own sheet as CSV, and run this on your own computer:

```
python tools/compare_grades.py grade_results_2026-12-10.csv my_sheet.csv --their-id NetID --their-letter "Final Grade" --their-percent "Total %"
```

It pairs students on the ID column and lists every student whose letter or percentage differs, and every student who is in only one of the two files. It says "Everything agrees" only when every student was really compared: a results file that is marked `NOT FINAL` or has no Status column, an ID that appears twice, a student without an ID, or a grade that is missing or unreadable in both files fails the check (exit code 1). With `--their-percent` alone it says that letters were not compared, and it lists the students to check by hand because their two percentages are close but on two sides of a whole or half number, such as 92.99 and 93, and could be two different letters. Percentages are compared with the grade before bonus; if your sheet holds the grade with bonus points, add `--mine-percent "Course grade with bonus (%)"`. It reads the two files and prints; nothing is written or sent.

## Excel and CSV copies of the results

For your own records you can download everything the page worked out, as an Excel workbook (`.xlsx`) or a CSV:

- **Grades** sheet: one row per student with every part, the course grade, letters, bonus, notes and a Status column that says `final` or `NOT FINAL` (questions were still open when the file was made). Scores are real numbers, IDs stay text so leading zeros survive.
- **Canvas upload** sheet: the same data that goes to Canvas.
- **Summary** sheet: class statistics, each part's weight and average, the letter counts, the bonus rule, and any questions that were still open.

The workbook holds values, not formulas, and it works with partial results. Canvas cannot import it; it is for you.

### Build your own export

Under the standard copy on the last step, **Build an export** lets you decide exactly what goes into a file:

- **Columns**, in your order and with your own titles: student name and IDs, section, each part (as a percentage, as points, or what it is out of), any single score column, the course grade, letters before and after bonus, each bonus source, the bonus total, which bonus rules were used, notes, status, the same text on every row, or **a formula you write** with the names and functions described under *Custom bonus rules* (plus `GRADE_WITH_BONUS`). A formula that is a test, such as `FINAL >= 60% and HW >= 50%`, is written as yes or no.
- **Rows:** every student in the upload, everyone on the class list, only students who were left out, only students whose letter the bonus changed, or only students who meet a condition you write (`GRADE < 70% or FINAL = 0`).
- **Order:** the class list's order, or sorted by any column. Numbers sort as numbers and empty cells go last.
- Download as Excel or CSV. You can keep several exports; they are saved with your setup (which still holds no student data), so they are there again next term.

An export is never written with holes it cannot explain: if a column has no title, two columns share a title, a formula cannot be read, or a part it shows no longer exists, the page says which column and the download stays off until it is fixed. A value that is simply not known yet (a file that is not done) is left empty, and the file name says `NOT_FINAL` while questions are open. The course grade columns, and a formula column that is the grade itself (`GRADE` shown as a percentage, or `GRADE * 100`), follow the same rounding rule as the Canvas file; any other formula column is the number it works out to, at the decimals you chose (a formula that already multiplies by 100 cannot also be shown "times 100, as a %"), and text that a spreadsheet would run as a formula is written as plain text.

## Anonymizing a file

`tools/anonymize_grades.py` makes a fake copy of a Gradescope or Canvas CSV with the same columns, for sharing a file's layout without sharing students:

```
python tools/anonymize_grades.py "path/to/export.csv"
```

It replaces names, IDs, emails and sections, randomizes scores, and shuffles the rows. The only text it copies from a student row is a short list of known labels (Graded, Missing, letter grades and the like); any other text becomes `TEXT`. Submission times are real but shuffled between rows. Row 1 is copied, so it must hold the column names: if it looks like a student, or no name, ID or email column is recognised there, nothing is written. Look the output over before sharing it.

## Development

The page is built from four source files in `src/` into the single `index.html`:

```
python build.py          # rebuild index.html
node test/test_engine.js # run the engine tests
python test/test_compare_grades.py   # test the two scripts in tools/
python test/test_anonymize_grades.py
```

- `src/engine.js`: all parsing, matching and grading logic, plus the Excel writer. Pure functions with no browser dependencies.
- `src/app.js`: the interface.
- `src/style.css`, `src/shell.html`: styles and the page skeleton.

**Keeping saved files compatible.** `test/fixtures` holds real setup, work and autosave files saved by each released version of the page. The tests open every one of them and check that all 72 sample students get exactly the grades they got when the file was saved. Before changing anything that is saved:

1. Never rename or remove a saved field. Add new fields as optional and give them a default in `GB.readSetup`.
2. If a field's meaning must change, raise `GB.FILE_FORMAT` and add a step to `MIGRATIONS` in `src/engine.js`. Never edit a step that has shipped.
3. After a release, save a setup and a work file with it and add them to `test/fixtures` (see the note in that folder).

The tests check the engine against an independent spreadsheet-style calculation for every student in the sample class, the edge cases listed above, and a set of hostile inputs (formula-like cells, overflowing numbers, injected names, random garbage).

## Design

The interface is deliberately quiet: neutral surfaces, thin borders, near-black primary buttons and one calm teal accent. Colour is kept for status (red needs an answer, amber needs confirming, green is done) and for charts.

- A sidebar lists the seven steps and shows which ones still need you.
- Light and dark themes are both built in. The **Theme** button switches between Light, Dark and Auto (follow the system).
- Text and controls are checked for contrast in both themes.
- It uses the interface font already on the computer (Inter if installed, San Francisco on Apple devices, Segoe UI on Windows), so nothing is downloaded.

## Limits

- It reads `.xlsx`, not the old `.xls` format.
- Dates in Excel cells come through as Excel's serial numbers.
- It is not affiliated with Canvas, Instructure, Gradescope or Turnitin. Always check Canvas's own confirmation screen before saving an import.

## License

MIT. See [LICENSE](LICENSE).
