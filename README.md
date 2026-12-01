# Grade Transfer

A single web page that turns Gradescope exports (and any attendance or sign-in sheets) into final course grades and a file you can import straight into the Canvas gradebook.

It replaces the usual end-of-term spreadsheet full of `VLOOKUP`s: you drop your files in, describe how the grade is built, check the class on one screen, and download the Canvas file.

![Review step showing class statistics and the grade curve](docs/review.jpg)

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
| 4. Bonus | Say where bonus points come from and what they do: nothing, raise the letter past a cutoff, or add to the percentage. |
| 5. Letter grades | Set the cutoff for each letter and whether to round first. |
| 6. Review | Class statistics, the grade curve with cutoffs, the letter distribution before and after bonus, the spread of each part, and a sortable table. Click any student to see exactly how their grade was worked out. |
| 7. Send to Canvas | Choose which result goes into which Canvas column and download the import file. |

## It asks instead of guessing

A Canvas column is only downloadable once every open question that touches it is answered. The page stops and asks when:

- rows in a score file match nobody in Canvas (usually students who dropped): match each one by hand or mark it as not in the class
- a student appears more than once in a file: use the first row, the last, the highest, or the sum
- a score cell is not a number (for example `EX`): fix the file or count it as zero
- a file does not say what a column is out of
- a column your setup uses is missing from this term's file
- weights do not add up to 100%
- the bonus would lift the lowest letter (for example F to D-): yes or no
- a formula mentions a part that does not exist, or parts refer to each other in a circle
- letter cutoffs are out of order, duplicated, or leave some grades without a letter
- a Canvas column is about to receive letters, or is scaled to a different number of points than Canvas lists

A value that cannot be fully worked out is never written to the Canvas file.

## Partial results

You do not need everything before you can use it. If the final exam has not happened, or a bonus sheet is not ready:

- Every part that can be worked out is worked out. Parts that depend on something missing wait, and say what they are waiting for.
- On **Send to Canvas**, each column is marked **Ready** or **Waiting**. The Canvas file always has every column; only the ready ones are filled in, and a waiting column keeps what Canvas already had. So you can upload homework now and the final later.
- If a file does not exist yet (the final has not happened), mark it **Not done yet**. Everything that needs it is left as a placeholder: the Canvas file keeps what Canvas already has in those cells, nothing is written as 0, and no final letter is given. The page then shows "Ready, except what is not done yet" instead of an open question.
- If nothing will ever come for a file (a bonus sheet nobody signed), choose **Count it as 0** instead. Either choice can be undone, and neither matters once the file is added.
- **Review** shows the grade so far: the available parts re-scaled to 100, with how much of the grade that covers. No letter is given until the grade is complete.
- An open question only holds up the columns it affects. An unanswered bonus question does not block the homework column.

## Bad or tampered data

Files are treated as text and numbers, never as instructions:

- **Nothing in a cell is ever run.** A score cell holding `Max(100,score)`, `=1+1` or `=HYPERLINK(...)` is not a number, so it blocks until you fix the file or count it as zero. Excel formulas inside a workbook are ignored; only their saved values are read.
- **Only finite plain numbers are scores.** `1e999`, `Infinity`, `100%`, `1,000` and `0x64` are all rejected instead of guessed at.
- **Suspicious numbers need a yes.** A negative score, a score above what its column is out of, negative bonus, or two columns with the same name must each be confirmed before the download unlocks.
- **Names cannot inject anything.** Student names, section names, column names and file names are always shown as plain text, so HTML or script in them does nothing. Names that start with `=`, `+`, `-` or `@` are flagged, and the results file writes them with a leading apostrophe so a spreadsheet program will not run them. The Canvas file keeps those cells exactly as Canvas exported them.
- **Formulas you type are limited.** The grade formulas accept only numbers, your parts' short names, `+ - * /` and `max`, `min`, `avg`, `sum`. They are parsed by the page, not executed as code, and are capped in length and nesting.
- **Setup files are checked** before they are used, and a damaged one is refused.
- **Odd names are just names.** A column called `constructor` or `__proto__` behaves like any other column.
- If something still goes wrong, the page says so and locks the download instead of showing a wrong grade.

## Files it reads

- CSV, TSV and semicolon-separated text, including quoted cells, embedded line breaks and a byte-order mark
- Excel `.xlsx` workbooks (you pick the sheet)
- Cells pasted straight from Excel or Google Sheets
- A title row above the column names is detected, and you can set the header row yourself

Students are matched on whichever pair of columns lines up best (for example Gradescope `SID` with Canvas `SIS Login ID`), ignoring case and surrounding spaces. Names match regardless of order, punctuation or accents (`Alder, Avery` matches `Avery Alder`). IDs are always treated as text, so leading zeros survive.

## Grading rules it supports

- **Parts from columns:** add up any set of score columns, out of the max points in the file or a number you type, with an optional "drop the lowest N".
- **Parts from formulas:** `max`, `min`, `avg`, `sum`, `+ - * /` and parentheses over other parts, for rules like `max(MT1, avg(MT2, FINAL))`.
- **Weights:** any percentages. A weight of 0 keeps a part for information only.
- **Bonus sources:** score columns, a points-per-student sheet, or a count of how many times a student appears in a sign-in list (optionally once per event).
- **Bonus rule:** raise the letter by N steps past a cutoff (`more than` or `at least`), or add points to the percentage with an optional cap.
- **Letters:** any scale, exact or rounded percentages. A grade exactly on a cutoff gets that letter, and floating-point noise cannot push a grade below a cutoff it actually reached.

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
- A setup file never contains student data. Opened next term, the page re-links everything it can and asks about anything that changed (a renamed assignment, a new Canvas column ID).
- Nothing here is ever sent anywhere. On a shared computer, leave autosave off or use **Start over** when you finish.

### Files from older versions

A setup file or work file saved by any released version opens in every later version, and so does work that an older version autosaved in the browser. The version is shown under the name at the top left and written into each saved file.

- Anything a newer version added is filled in with its default when an older file is opened.
- Opening a file from a *newer* version than the page you are using still works: it opens with a note, and anything the older page does not understand is left alone or ignored.
- A setup file handed to **Open work**, or a work file handed to **Load setup**, is refused with a message naming the right button.

## The Canvas file

The download is your Canvas export with data added. It has every column and every row of the export, in the same order, and only the grade cells you mapped are filled in. The Manual Posting and Points Possible rows, the read-only totals, the override columns, columns you did not map, and students you left out are exactly as Canvas wrote them. A column that is new to Canvas is added at the far right.

What counts as 0:

- a blank score cell, or one that only holds a dash (`-`, `--`, `—`), which is how some exports show nothing submitted
- a Canvas student who has no row in a score file (reported as a note, with the option to leave them out instead)
- a whole file you chose to count as 0 for now

Those are written to the file as `0`, not left blank. A cell that holds something else that is not a number is never guessed at: it blocks until you fix it or confirm it as 0.

When importing (Grades, Import), Canvas shows every change before saving and marks grades that would go down in red. Read that screen. Letters import only into a column whose "Display Grade as" is Letter Grade and only if they are in that column's grading scheme. A column name Canvas does not recognise is offered as a new assignment.

## Excel and CSV copies of the results

For your own records you can download everything the page worked out, as an Excel workbook (`.xlsx`) or a CSV:

- **Grades** sheet: one row per student with every part, the course grade, letters, bonus and notes. Scores are real numbers, IDs stay text so leading zeros survive.
- **Canvas upload** sheet: the same data that goes to Canvas.
- **Summary** sheet: class statistics, each part's weight and average, the letter counts, the bonus rule, and any questions that were still open.

The workbook holds values, not formulas, and it works with partial results. Canvas cannot import it; it is for you.

## Anonymizing a file

`tools/anonymize_grades.py` makes a fake copy of a Gradescope or Canvas CSV with the same columns, for sharing a file's layout without sharing students:

```
python tools/anonymize_grades.py "path/to/export.csv"
```

It replaces names, IDs, emails and sections, randomizes scores, blanks free text, and shuffles the rows. Look the output over before sharing it.

## Development

The page is built from four source files in `src/` into the single `index.html`:

```
python build.py          # rebuild index.html
node test/test_engine.js # run the engine tests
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
