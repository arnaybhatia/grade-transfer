"""Build the single-file app: inline src/style.css, src/engine.js and src/app.js into index.html.

    python build.py
"""
from pathlib import Path

root = Path(__file__).parent
src = root / "src"
page = (src / "shell.html").read_text(encoding="utf-8")
for mark, name in (("/*__CSS__*/", "style.css"), ("/*__ENGINE__*/", "engine.js"), ("/*__APP__*/", "app.js")):
    text = (src / name).read_text(encoding="utf-8")
    # A script block ends at "</script" and a style block at "</style" followed by ">" or a space.
    closer = "</style>" if name.endswith(".css") else "</script"
    if closer in text.lower():
        raise SystemExit(f"{name} contains {closer!r}, which would end its block early and break the page")
    if page.count(mark) != 1:
        raise SystemExit(f"marker {mark} must appear exactly once in shell.html")
    page = page.replace(mark, text)
out = root / "index.html"
out.write_text(page, encoding="utf-8", newline="\n")
print(f"wrote {out.name} ({len(page) // 1024} KB)")
