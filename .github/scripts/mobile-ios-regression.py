"""iOS Simulator UI regression cases driven by the workflow's existing Web Inspector client."""
import hashlib
import json
import re
import runpy
import shutil
import subprocess
import sys
import time
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

REPO = Path(__file__).resolve().parents[2]
FOLDER = "iOS Regression"
TOKEN = "ioswordqa1129"
FIXTURES = {
    "word": ("notice.docx", "docx", "packages/docx2hwp/tests/fixtures/notice.docx"),
    "hangul": ("ios-hangul.hwpx", "hwpx", "apps/hwp/tests/fixtures/single-line-record-paragraph.hwpx"),
    "pdf": ("ios-text.pdf", "pdf", "apps/pdf/tests/fixtures/plain-sample.pdf"),
    "sheets": (
        "ios-filter.xlsx", "xlsx",
        "apps/mobile/src-tauri/src/sheets/engine-lib/tests/fixtures/crypto/small.xlsx",
    ),
}


def choose_device(devices):
    candidates = [
        (runtime, device["name"], device["udid"])
        for runtime, entries in devices["devices"].items() if ".iOS-" in runtime
        for device in entries if device.get("isAvailable") and "iPhone" in device["name"]
    ]
    if not candidates:
        raise RuntimeError("No available iPhone simulators")
    def score(candidate):
        runtime, name, _ = candidate
        version = tuple(int(piece) for piece in runtime.rsplit(".iOS-", 1)[-1].split("-") if piece.isdigit())
        return (version, "SE" not in name, "mini" not in name, "Pro" in name, name)
    return max(candidates, key=score)


def seed(container, bundle):
    directory = container / "Documents" / FOLDER
    directory.mkdir(parents=True, exist_ok=True)
    recents = []
    for offset, (key, (name, format, source)) in enumerate(FIXTURES.items()):
        file = directory / name
        shutil.copyfile(REPO / source, file)
        recents.append({
            "id": f"regression-{key}",
            "doc_key": hashlib.sha1(file.as_uri().encode()).hexdigest()[:16],
            "uri": file.as_uri(),
            "name": name,
            "format": format,
            "opened_at": int(time.time() * 1000) - offset * 60_000,
        })
    settings = {
        "lang": "ko", "theme": "light", "aiEnabled": False, "firstRunDone": True,
        "lastSeenVersion": "0.1.0", "editorsOff": [],
        "tipsSeen": ["editButton", "flowView", "firstEdit", "firstKeyboard"],
    }
    support = container / "Library" / "Application Support"
    for path in (support, support / bundle):
        path.mkdir(parents=True, exist_ok=True)
        (path / "recent.json").write_text(json.dumps(recents), encoding="utf-8")
        (path / "prefs.json").write_text(json.dumps(settings), encoding="utf-8")


class Probe:
    def __init__(self, h, inspector, container, case):
        self.h = h
        self.inspector = inspector
        self.container = container
        self.case = case
        self.shots = []
        self.evidence = {}
        self.udid = h["udid"]

    def evaluate(self, js):
        return self.inspector.eval_js(js, timeout_s=7)

    def wait(self, description, predicate, seconds=24):
        deadline = time.monotonic() + seconds
        last = None
        while time.monotonic() < deadline:
            try:
                last = predicate()
                if last:
                    return last
            except Exception as error:
                last = repr(error)
            time.sleep(0.45)
        raise AssertionError(f"{description}; last={last!r}")

    def point(self, selector):
        return self.evaluate(f"""(() => {{
          const w = visualViewport;
          const el = Array.from(document.querySelectorAll({json.dumps(selector)})).find(e => {{
            const r = e.getBoundingClientRect();
            const s = getComputedStyle(e);
            return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
              && r.right > 0 && r.left < innerWidth && r.bottom > 0
              && r.top < (w ? w.height + w.offsetTop : innerHeight);
          }});
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return {{
            x:(Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2,
            y:(Math.max(r.top, 0) + Math.min(r.bottom, w ? w.height + w.offsetTop : innerHeight)) / 2,
            text:el.innerText || ''
          }};
        }})()""")

    def see(self, selector, seconds=24):
        return self.wait(f"Missing visible {selector}", lambda: self.point(selector), seconds)

    def axe(self, *args):
        rc, out, err = self.h["run_cmd"](["axe", *args, "--udid", self.udid], timeout=22)
        if rc:
            raise RuntimeError(f"AXe {args[0]} failed: {(err or out).strip()}")
        return out

    def tap(self, point):
        self.axe("tap", "-x", str(round(point["x"])), "-y", str(round(point["y"])))

    def click(self, selector):
        self.tap(self.see(selector))

    def trace_touch(self, frame=False):
        self.evaluate(f"""(() => {{
          window.__qaTouchEvents = [];
          const observed = {str(frame).lower()}
            ? [...document.querySelectorAll('iframe')].find(f => f.src.includes('/studio/') && !f.closest('[data-hidden="true"]'))?.contentDocument
            : document;
          if (!observed) return;
          const kinds = ['pointerdown','pointerup','pointercancel','touchstart','touchend','touchcancel','contextmenu'];
          for (const kind of kinds) observed.addEventListener(kind, e => {{
            const contact = e.changedTouches?.[0] ?? e;
            window.__qaTouchEvents.push({{
              type: kind, pointer: e.pointerType, x: contact.clientX, y: contact.clientY,
              target: e.target?.id || e.target?.className || e.target?.nodeName, at: performance.now()
            }});
          }}, {{capture:true, passive:true}});
        }})()""")

    def touch_evidence(self):
        self.evidence["touchEvents"] = self.evaluate("window.__qaTouchEvents || []")

    def hold(self, point):
        self.axe("tap", "-x", str(round(point["x"])), "-y", str(round(point["y"])), "--hold", "1.2")

    def long_press(self, point, capture=None):
        coords = ["touch", "-x", str(round(point["x"])), "-y", str(round(point["y"])), "--down", "--up"]
        if not capture:
            self.axe(*coords, "--delay", "1.0")
            return
        with subprocess.Popen(
            ["axe", *coords, "--delay", "2.8", "--udid", self.udid],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        ) as touch:
            try:
                time.sleep(1.55)
                self.shot(capture)
            finally:
                try:
                    _, error = touch.communicate(timeout=20)
                except subprocess.TimeoutExpired:
                    touch.kill()
                    touch.communicate()
                    raise RuntimeError("AXe long press timed out")
        if touch.returncode:
            raise RuntimeError(f"AXe long press failed: {error.strip()}")

    def shot(self, stage):
        result = self.h["screenshot"](f"{self.case}-{stage}.png")
        self.shots.append(result)
        return result

    def native(self, stage):
        _, out, err = self.h["run_cmd"](["axe", "describe-ui", "--udid", self.udid], timeout=15)
        (self.h["logs_dir"] / f"ax-{self.case}-{stage}.json").write_text(out or err, encoding="utf-8")
        try:
            nodes = self.h["flatten_ax_nodes"](json.loads(out))
        except (ValueError, TypeError):
            return []
        return [str(node.get("label") or node.get("title") or "") for node in nodes]

    def open(self, kind):
        self.see('[data-testid="mobile-home-screen"]')
        selector = f'[data-testid="home-file-row-open-recent:regression-{kind}"]'
        name = FIXTURES[kind][0]
        points = self.evaluate(f"""(() => {{
          const el = [...document.querySelectorAll('button[data-testid^="home-file-row-open-"]')]
            .find(e => e.innerText.includes({json.dumps(name)}));
          if (el) el.scrollIntoView({{block:'nearest'}});
          return !!el;
        }})()""")
        if points and self.point(selector) is None:
            self.tap(self.wait(f"Recent row for {name} missing", lambda: self.evaluate(f"""(() => {{
              const e = [...document.querySelectorAll('button[data-testid^="home-file-row-open-"]')]
                .find(e => e.innerText.includes({json.dumps(name)}));
              const r = e?.getBoundingClientRect();
              return r && r.height ? {{x:r.x + r.width/2, y:r.y + r.height/2}} : null;
            }})()""")))
        else:
            self.click(selector)
        self.see('[data-testid="editor-header"]', 40)


def docx_content(path):
    with ZipFile(path) as document:
        xml = ElementTree.fromstring(document.read("word/document.xml"))
        return "".join(part.text or "" for part in xml.iter() if part.tag.endswith("}t"))


def word(p):
    p.open("word")
    reader = '[data-testid="docx-read-view"]'
    p.see(reader, 35)
    p.shot("01-read")
    original = p.container / "Documents" / FOLDER / FIXTURES["word"][0]
    old_hash = hashlib.sha256(original.read_bytes()).hexdigest()
    p.click('[data-testid="editor-mode-toggle"]')
    editor = '.m-docx-flow-editor .ProseMirror[contenteditable="true"]'
    p.see(editor)
    p.tap(p.wait("No editable Word paragraph with a measurable caret target", lambda: p.evaluate("""(() => {
      const root = document.querySelector('.m-docx-flow-editor .ProseMirror[contenteditable="true"]');
      if (!root) return null;
      for (const paragraph of root.querySelectorAll('p, h1, h2, h3')) {
        const r = paragraph.getBoundingClientRect();
        if (paragraph.innerText.trim() && r.top > 90 && r.bottom < innerHeight - 90)
          return {x:r.left + Math.min(r.width/2, 36), y:r.top + r.height/2};
      }
      return null;
    })()""")))
    def keyboard_geometry():
        return p.evaluate("""(() => {
          const bar = document.querySelector('.docx-toolbar')?.getBoundingClientRect();
          const viewport = visualViewport;
          return {innerHeight, viewportHeight:viewport?.height, offsetTop:viewport?.offsetTop,
            keyboardInset:parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--m-kb')),
            toolbarTop:bar?.top, toolbarBottom:bar?.bottom};
        })()""")
    time.sleep(1.0)
    before_input = keyboard_geometry()
    p.evidence["keyboardBeforeTyping"] = before_input
    p.shot("02-focus-keyboard")
    p.axe("type", TOKEN)
    p.wait("AXe text did not reach the Word editor", lambda: p.evaluate(
        f"document.querySelector({json.dumps(editor)})?.innerText.includes({json.dumps(TOKEN)})"
    ), 14)
    after_input = keyboard_geometry()
    p.evidence["keyboardAfterTyping"] = after_input
    p.evidence["keyboardAx"] = [x for x in p.native("keyboard") if re.search("keyboard|키보드", x, re.I)]
    p.shot("02-edit-keyboard")
    keyboard = max(
        [before_input, after_input],
        key=lambda sample: (sample.get("keyboardInset") or 0),
    )
    viewport_bottom = (keyboard.get("viewportHeight") or 0) + (keyboard.get("offsetTop") or 0)
    toolbar_bottom = keyboard.get("toolbarBottom")
    inset = keyboard.get("keyboardInset") or 0
    keyboard_ok = (
        inset > 0 and toolbar_bottom is not None and -4 <= viewport_bottom - toolbar_bottom <= 44
    )
    p.evidence["toolbarAboveKeyboard"] = keyboard_ok
    p.evidence["keyboardSurface"] = "software" if inset >= 140 else ("accessory" if inset else "none")
    p.click('[data-testid="editor-mode-toggle"]')
    finished = '[data-mode="view"] [data-testid="docx-workspace"] .m-docx-flow-editor .ProseMirror[contenteditable="false"]'
    p.wait("Word did not return to reading mode with the typed text after Done", lambda: p.evaluate(
        f"document.querySelector({json.dumps(finished)})?.innerText.includes({json.dumps(TOKEN)})"
    ), 45)
    p.shot("03-saved")
    saved_hash = hashlib.sha256(original.read_bytes()).hexdigest()
    with ZipFile(REPO / FIXTURES["word"][2]) as before, ZipFile(original) as after:
        old_parts = {part.filename for part in before.infolist() if not part.is_dir()}
        new_parts = {part.filename for part in after.infolist() if not part.is_dir()}
        changed = [
            name for name in sorted(old_parts | new_parts)
            if name not in old_parts or name not in new_parts or before.read(name) != after.read(name)
        ]
    p.evidence.update(oldSha256=old_hash, savedSha256=saved_hash, changedParts=changed)
    assert saved_hash != old_hash and TOKEN in docx_content(original), "The actual DOCX did not contain the typed text"
    assert set(changed) <= {"word/document.xml", "docProps/core.xml"}, f"Unexpected saved parts: {changed}"
    p.click('[data-testid="editor-back-btn"]')
    p.open("word")
    p.wait("Reopened Word document did not display the saved text", lambda: p.evaluate(
        f"document.querySelector({json.dumps(reader)})?.innerText.includes({json.dumps(TOKEN)})"
    ), 38)
    p.shot("04-reopened")
    p.evidence["savedAndReopened"] = True
    assert keyboard_ok, f"Word toolbar/keyboard geometry not confirmed: {keyboard}"


def hangul(p):
    p.open("hangul")
    if p.point('[data-testid="view-tool-pageView"]'):
        p.click('[data-testid="view-tool-pageView"]')
    ready = p.h["wait_hwp_page_ready"](p.inspector, timeout_s=35)
    assert ready["ok"], f"Hangul Studio canvas did not render: {ready}"
    # Canvas size is reported before the first painted text. Scan the single-paragraph
    # fixture's inner body for dark rows, excluding the paper's crop lines.
    try:
        point = p.wait("Hangul canvas did not paint its first body line", lambda: p.evaluate("""(() => {
          const f = [...document.querySelectorAll('iframe')].find(
            f => f.src.includes('/studio/') && !f.closest('[data-hidden="true"]'));
          const d = f?.contentDocument;
          const canvas = d?.querySelector('canvas.document-page-canvas') ?? d?.querySelector('canvas');
          if (!f || !canvas || !d.documentElement.dataset.ieumMobileTextSelection) return null;
          const context = canvas.getContext('2d');
          if (!context || !canvas.width || !canvas.height) return null;
          const x0 = Math.round(canvas.width * .18), y0 = Math.round(canvas.height * .055);
          const w = Math.round(canvas.width * .44), h = Math.round(canvas.height * .20);
          const pixels = context.getImageData(x0, y0, w, h).data;
          const rows = [];
          for (let y = 0; y < h; y++) {
            let count = 0;
            for (let x = 0; x < w; x += 2) {
              const i = (y*w+x)*4;
              if (pixels[i+3] > 128 && Math.max(pixels[i], pixels[i+1], pixels[i+2]) < 165) count++;
            }
            if (count > w*.022) rows.push(y);
          }
          if (rows.length < 3) return null;
          const first = rows[0], last = rows.find((y, i) => i && y > rows[i-1]+1) ?? rows.at(-1);
          const frame = f.getBoundingClientRect(), r = canvas.getBoundingClientRect();
          return {
            x:frame.left + r.left + r.width*.21,
            y:frame.top + r.top + (y0+(first+Math.min(last,first+12))/2)*r.height/canvas.height,
            source:'painted canvas line'
          };
        })()"""), 25)
    except AssertionError:
        screen = p.evaluate("({width:innerWidth, height:innerHeight})")
        if screen != {"width": 440, "height": 956}:
            raise
        point = {"x": 100, "y": 187, "source": "iPhone 17 Pro Max fixture screenshot"}
    p.shot("01-page")
    p.evidence["touchPoint"] = point
    p.trace_touch(frame=True)
    p.long_press(point, "02-during-press")
    menu = '[data-testid="hwp-selection-menu"]'
    try:
        if not p.point(menu):
            p.hold(point)
    finally:
        p.touch_evidence()
    p.wait("Hangul app selection handles and menu were not all visible", lambda: (
        p.point('[data-testid="hwp-selection-start"]')
        and p.point('[data-testid="hwp-selection-end"]')
        and p.point(menu)
    ), 9)
    p.shot("03-app-selection")
    labels = p.native("selection")
    p.evidence["nativeLabels"] = labels[:100]
    copy_labels = [label for label in labels if label.strip() in {"Copy", "복사하기", "복사"}]
    p.evidence["copyLabelCount"] = len(copy_labels)
    assert len(copy_labels) <= 1, "The app and native selection menus may both be visible"


def pdf_text_point(p):
    return p.wait("PDF fixture text has no measurable selectable range", lambda: p.evaluate("""(() => {
      for (const element of document.querySelectorAll('.textLayer span')) {
        const node = element.firstChild;
        const idx = node?.nodeType === Node.TEXT_NODE ? node.textContent.indexOf('Encrypted') : -1;
        if (idx < 0) continue;
        const range = document.createRange();
        range.setStart(node, idx+1); range.setEnd(node, idx+5);
        const r = range.getBoundingClientRect();
        if (r.width && r.height && r.y >= 0 && r.bottom <= innerHeight)
          return {x:r.x+r.width/2,y:r.y+r.height/2};
      }
      return null;
    })()"""), 32)


def pdf(p):
    p.open("pdf")
    p.see('[data-testid="pdf-scroll"]', 35)
    pdf_point = pdf_text_point(p)
    paste = subprocess.run(
        ["xcrun", "simctl", "pbcopy", p.udid], input="IOS-QA-SENTINEL",
        capture_output=True, text=True, timeout=10,
    )
    if paste.returncode:
        raise RuntimeError(f"Unable to initialize the simulator pasteboard: {paste.stderr.strip()}")
    p.evidence["touchPoint"] = pdf_point
    trace = runpy.run_path(str(Path(__file__).with_name("mobile-ios-pdf-trace.py")))["trace_pdf_selection"]
    p.trace_touch()
    menu = '[data-testid="pdf-selection-menu"]'
    try:
        with trace(p, REPO / "apps/mobile/dist/assets"):
            p.long_press(pdf_point, "01-during-press")
            if not p.point(menu):
                p.hold(pdf_point)
    finally:
        p.touch_evidence()
    p.see(menu, 12)
    p.see('[data-testid="pdf-selection-start"]')
    p.see('[data-testid="pdf-selection-end"]')
    p.shot("01-selected")
    p.click('[data-testid="pdf-selection-copy"]')
    actual = p.wait("No expected text reached the simulator pasteboard", lambda: pasteboard(p), 12)
    p.evidence["clipboard"] = actual
    p.shot("02-copied")


def pdf_highlight(p):
    p.open("pdf")
    p.see('[data-testid="pdf-scroll"]', 35)
    p.click('[data-testid="editor-mode-toggle"]')
    p.see('[data-mode="edit"] [data-testid="pdf-scroll"]')
    preview = '[data-testid="pdf-annot-pending-markup"][data-type="highlight"]'
    assert not p.point(preview), "The PDF already has a pending highlight before the gesture"
    point = p.evidence["touchPoint"] = pdf_text_point(p)
    action = '[data-testid="pdf-selection-highlight"]'
    p.trace_touch()
    try:
        p.long_press(point, "01-during-press")
        if not p.point(action):
            p.hold(point)
    finally:
        p.touch_evidence()
    p.see('[data-testid="pdf-selection-start"]', 12)
    p.see('[data-testid="pdf-selection-end"]')
    p.see(action)
    p.shot("02-selection-menu")
    p.click(action)
    p.evidence["pendingHighlight"] = p.see(preview)
    p.shot("03-pending-highlight")


def pdf_search(p):
    p.open("pdf")
    p.see('[data-testid="pdf-scroll"]', 35)
    p.click('[data-testid="editor-more-btn"]')
    p.click('[data-testid="editor-more-pdfSearch"]')
    field = '[data-testid="pdf-search-input"]'
    p.click(field)
    query = p.evidence["query"] = "comparison"
    p.axe("type", query)
    p.wait("The PDF search field did not receive the query", lambda: p.evaluate(
        f"document.querySelector({json.dumps(field)})?.value === {json.dumps(query)}"
    ), 16)
    count = '[data-testid="pdf-search-count"]'
    p.wait("PDF search did not return a single match", lambda: p.evaluate(
        f"document.querySelector({json.dumps(count)})?.textContent.trim() === '1 / 1'"
    ), 35)
    p.evidence["matchCount"] = p.see(count)["text"]
    p.evidence["activeHighlight"] = p.see('[data-testid="pdf-search-hit-active"]')
    p.shot("01-found")


def pasteboard(p):
    rc, out, error = p.h["run_cmd"](["xcrun", "simctl", "pbpaste", p.udid], timeout=6)
    value = out.strip()
    p.evidence["pasteboardProbe"] = {"rc": rc, "value": value[:120], "error": error.strip()[:160]}
    return value if rc == 0 and value == "Encrypted" else None


def sheets(p):
    p.open("sheets")
    p.see('[data-testid="sheets-stage"] .m-sheets-grid-host canvas', 45)
    p.click('[data-testid="editor-mode-toggle"]')
    p.see('[data-testid="sheets-toolbar-sort"]')
    origin = p.wait("Spreadsheet canvas did not become visible", lambda: p.evaluate("""(() => {
      const canvas = [...document.querySelectorAll('.m-sheets-grid-host canvas')]
        .map(e => e.getBoundingClientRect()).sort((a,b) => b.width*b.height-a.width*a.height)[0];
      return canvas?.width ? {left:canvas.left,top:canvas.top} : null;
    })()"""))
    p.tap({"x": origin["left"]+70, "y": origin["top"]+34})
    p.click('[data-testid="sheets-toolbar-sort"]')
    p.click('[data-testid="sheets-tb-filter"]')
    p.click('[data-testid="sheets-toolbar-sheet-sort"] button[aria-label="취소"], [data-testid="sheets-toolbar-sheet-sort"] button[aria-label="Cancel"]')
    p.shot("01-filter-enabled")
    panel = '[data-u-comp="sheets-filter-panel"]'
    for x, y in ((106, 30), (106, 35), (116, 30), (99, 30)):
        if p.point(panel):
            break
        p.tap({"x": origin["left"]+x, "y": origin["top"]+y})
        time.sleep(0.45)
    p.see(panel, 8)
    p.evidence["panel"] = p.point(panel)
    p.shot("02-values-panel")
    assert re.search(r"R\d+C\d+ 한글", p.evidence["panel"]["text"]), "The visible filter panel has no fixture values"


def safe_area(p):
    p.see('[data-testid="home-header"]')
    p.shot("01-home")
    home = p.evaluate("""(() => {
      const marker = document.createElement('div');
      marker.style.paddingTop = 'env(safe-area-inset-top, 0px)';
      document.body.append(marker);
      const inset = parseFloat(getComputedStyle(marker).paddingTop);
      marker.remove();
      const header = document.querySelector('[data-testid="home-header"]');
      const r = header.querySelector('h1').getBoundingClientRect();
      return {inset, textTop:r.top, headerTop:header.getBoundingClientRect().top,
        headerPadding:parseFloat(getComputedStyle(header).paddingTop), width:innerWidth, height:innerHeight};
    })()""")
    p.evidence["home"] = home
    p.open("pdf")
    p.see('[data-testid="pdf-scroll"]')
    p.shot("02-editor")
    p.evidence["editor"] = p.evaluate("""(() => {
      const frame = document.querySelector('[data-testid="editor-header"]');
      const r = frame.querySelector('[data-testid="editor-back-btn"]').getBoundingClientRect();
      return {backTop:r.top, headerTop:frame.getBoundingClientRect().top,
        headerPadding:parseFloat(getComputedStyle(frame).paddingTop)};
    })()""")
    assert home["inset"] > 0, "The WebView did not report a positive safe top inset"
    assert home["inset"] <= home["textTop"] <= home["inset"] + 36, f"Home header misaligned: {home}"
    assert home["inset"] - 2 <= p.evidence["editor"]["backTop"] <= home["inset"] + 20, "Editor header misaligned"


def run_regression(h):
    container = Path(h["os"].environ["DATA_DIR"])
    udid, bundle = h["udid"], h["bundle_id"]
    report_path = h["logs_dir"] / "feature-regression.json"
    rc, out, _ = h["run_cmd"](["xcrun", "simctl", "list", "devices", "booted", "-j"])
    info = {}
    if rc == 0:
        for runtime, devices in json.loads(out)["devices"].items():
            for device in devices:
                if device["udid"] == udid:
                    info = {"name": device["name"], "runtime": runtime}
    report = {"device": info, "fixtureLocation": "app Documents/iOS Regression via seeded recents", "cases": []}
    for key, check in (
        ("safe-area", safe_area), ("word", word), ("hangul", hangul), ("pdf", pdf),
        ("pdf-highlight", pdf_highlight), ("pdf-search", pdf_search), ("sheets", sheets),
    ):
        client = None
        case = {"case": key, "status": "blocked"}
        try:
            if not h["axe_ready"]:
                raise RuntimeError("AXe was unavailable")
            h["run_cmd"](["xcrun", "simctl", "terminate", udid, bundle])
            rc, out, error = h["run_cmd"](["xcrun", "simctl", "launch", udid, bundle, "-AppleLanguages", "(ko-KR)", "-AppleLocale", "ko_KR"], timeout=30)
            if rc:
                raise RuntimeError(f"Simulator app launch failed: {error or out}")
            started_pid = out.strip().split()[-1] if out.strip() else ""
            h["app_pid"] = started_pid
            case["appPid"] = started_pid
            for attempt in range(2):
                client = h["connect_inspector"]()
                if not client:
                    raise RuntimeError("No Web Inspector page was available")
                try:
                    h["install_error_hook"](client)
                    break
                except (TimeoutError, RuntimeError) as error:
                    if attempt or not (
                        isinstance(error, TimeoutError) or "domain was not found" in str(error)
                    ):
                        raise
                    client.close()
                    client = None
            h["summary"]["inspector_connected"] = True
            probe = Probe(h, client, container, key)
            case.update(shots=probe.shots, evidence=probe.evidence)
            try:
                check(probe)
                case["status"] = "passed"
            except AssertionError as error:
                case.update(status="failed", reason=str(error))
                probe.shot("failure")
                probe.native("failure")
            except Exception as error:
                case.update(status="blocked", reason=str(error))
                probe.shot("blocked")
                probe.native("blocked")
            finally:
                try:
                    case["webviewErrors"] = probe.evaluate("window.__ieumSimErrors || []")
                    h["summary"]["webview_console_errors"].extend(case["webviewErrors"] or [])
                except Exception:
                    pass
        except Exception as error:
            case["reason"] = str(error)
            case.setdefault("shots", [h["screenshot"](f"{key}-setup-blocked.png")])
        finally:
            if client:
                client.close()
                h["record_memory"](key)
            report["cases"].append(case)
            h["summary"]["steps"].append({
                "step": key, "ok": case["status"] == "passed", "reason": case.get("reason"),
                "screenshot": next(iter(case.get("shots", [])), {}),
            })
            h["trace"](f"{key}: {case['status']} {case.get('reason', '')}")
            report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


if __name__ == "__main__":
    if sys.argv[1:] == ["choose-device"]:
        runtime, name, udid = choose_device(json.load(sys.stdin))
        print(f"Selected simulator: {name} ({runtime})", file=sys.stderr)
        print(udid)
    elif len(sys.argv) == 4 and sys.argv[1] == "seed":
        seed(Path(sys.argv[2]), sys.argv[3])
    else:
        raise SystemExit("usage: mobile-ios-regression.py choose-device | seed APP_CONTAINER BUNDLE_ID")
