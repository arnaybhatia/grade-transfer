# Saved-file fixtures

Real files saved by released versions of the page, used by `test/test_engine.js` to prove that old files keep opening.
All data in them is the built-in made-up sample class. **Never edit these files.** Add new ones.

| File | What it is |
|---|---|
| `setup_<commit>.json` | What **Save setup** wrote in that release |
| `work_<commit>.json` | What **Save work** wrote (the button exists from `9229007` on) |
| `autosave_<commit>.json` | The session that release autosaved in the browser |
| `*_38a5d22.json` | The same three files from v1.5.0, the first release that writes its version into them |
| `*_6c3273f.json` | The same three files from v1.6.0, the first release that stores each confirmation together with what it was about |
| `*_e11fb08.json` | The same three files from v1.7.1, the first release with custom bonus rules and custom exports (v1.7.0, `17f7e17`, was replaced by it the same day) |
| `*_e11fb08_custom.json` | A setup and a work file from v1.7.1 for the same class, saved with the bonus switched to a custom rule (`BONUS > 30`, which gives the same letters) and one custom export |
| `expected_sample.json` | Every student's grade, letter and bonus at the moment those files were saved |

## Adding fixtures for a new release

1. Open the released `index.html`, click **Try it with made-up data**, and answer every question until the page says it is ready (mark the unmatched rows as not in the class, lift the lowest letter: yes, confirm the letter columns).
2. Click **Save setup** and **Save work**. Rename the downloads to `setup_<commit>.json` and `work_<commit>.json` and put them here.
3. Add the commit to the `RELEASES` list and the work file to the list in the work-file test in `test/test_engine.js`.
4. Run `node test/test_engine.js`. If an older fixture stops opening, fix the reader or add a migration. Do not change the fixture.
