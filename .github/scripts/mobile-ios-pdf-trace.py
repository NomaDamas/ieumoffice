"""Record PDF long-press locals through Web Inspector breakpoint evaluations."""
import json
import re
from contextlib import contextmanager


BREAKPOINTS = {
    "pointer": (
        "event.pointerType !==",
        "{type:event.pointerType, primary:event.isPrimary, target:target.tagName, "
        "rendered:target.closest('.m-pdf-page')?.dataset.rendered ?? null, "
        "editable:!!target.closest('textarea,input,[contenteditable]')}",
    ),
    "armed": (
        "const runs = loadRuns(pageIndex)",
        "{pageIndex, rect:page.getBoundingClientRect().toJSON(), point:[p.x,p.y]}",
    ),
    "resolved": (
        "request !== generation.current || page !==",
        "{count:list.length, rect:page.getBoundingClientRect().toJSON(), clientToPdf:at, geom, "
        "generationMatches:request===generation.current, pageConnected:page.isConnected, "
        "runs:list.slice(0,6).map(({str,x,y,width,height,ascent}) => ({str,x,y,width,height,ascent}))}",
    ),
    "word": (
        "if (!p.word) {",
        "{wordAt:p.word}",
    ),
}


def breakpoint_positions(assets):
    for asset in assets.glob("*.js"):
        source = asset.read_text(encoding="utf-8")
        anchor = source.find(".m-pdf-text-insert-preview, .m-pdf-text-edit-preview")
        if anchor < 0:
            continue
        start = source.rfind("const down = ", 0, anchor)
        end = source.find("const move = ", anchor)
        if start >= 0 and end > anchor and "loadRuns(pageIndex)" in source[start:end]:
            positions = {}
            for name, (marker, _) in BREAKPOINTS.items():
                offset = source.index(marker, start, end)
                line_start = source.rfind("\n", 0, offset) + 1
                positions[name] = (source.count("\n", 0, offset), len(source[line_start:offset]) - len(source[line_start:offset].lstrip()))
            return asset.name, positions
    raise RuntimeError("PDF text selection handler not found in the unminified Vite bundle")


def request(inspector, method, params=None):
    response = inspector.request(method, params)
    if "error" in response:
        raise RuntimeError(f"{method}: {response['error']}")
    return response.get("result", {})


@contextmanager
def trace_pdf_selection(probe, assets):
    evidence = probe.evidence["selectionTrace"] = {"breakpoints": {}, "entries": []}
    enabled = False
    try:
        probe.evaluate("window.__iosQaPdfSelection = []")
        asset, positions = breakpoint_positions(assets)
        request(probe.inspector, "Debugger.enable")
        enabled = True
        for name, (line, column) in positions.items():
            value = BREAKPOINTS[name][1]
            expression = (
                "void window.__iosQaPdfSelection.push("
                f"{{step:{json.dumps(name)}, ms:performance.now(), ...{value}}})"
            )
            evidence["breakpoints"][name] = request(probe.inspector, "Debugger.setBreakpointByUrl", {
                "urlRegex": re.escape(asset) + "$",
                "lineNumber": line,
                "columnNumber": column,
                "options": {"actions": [{"type": "evaluate", "data": expression}], "autoContinue": True},
            })
    except Exception as error:
        evidence["setupError"] = str(error)

    try:
        yield
    finally:
        try:
            evidence["entries"] = probe.evaluate("window.__iosQaPdfSelection ?? []")
            probe.evaluate("delete window.__iosQaPdfSelection")
        except Exception as error:
            evidence["readError"] = str(error)
        if enabled:
            try:
                request(probe.inspector, "Debugger.disable")
            except Exception as error:
                evidence["cleanupError"] = str(error)
