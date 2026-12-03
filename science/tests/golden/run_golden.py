"""Fixed-threshold golden regression runner.

Usage:
    python -I science/tests/golden/run_golden.py [--manifest PATH] [--json PATH]

Every entry runs the same analyser the tools use, then compares named metrics
against the manifest's fixed expectation. A mismatch exits non-zero, so the
release gate fails instead of silently drifting. Expectations are the 2.6.0
tool outputs on committed CC-BY curves (regression guard); independent truth
validation is in docs/polymechanism/acceptance/.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

# ``-I`` removes the script directory from sys.path; add the package root.
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "science" / "src"))

from pm_science.fastpath import _run_curve  # noqa: E402


def _lookup(metrics: dict[str, object], dotted: str) -> object:
    value: object = metrics
    for part in dotted.split("."):
        if isinstance(value, dict):
            value = value.get(part)
        elif isinstance(value, (list, tuple)):
            value = value[int(part)] if 0 <= int(part) < len(value) else None
        else:
            return None
    return value


def _compare(got: object, expected: dict[str, object]) -> tuple[bool, str]:
    target = float(expected["value"])
    if not isinstance(got, (int, float)) or isinstance(got, bool):
        return False, f"got {got!r}, expected numeric {target}"
    value = float(got)
    if "rel" in expected:
        tolerance = abs(target) * float(expected["rel"])
        rule = f"±{float(expected['rel']):.0%}"
    else:
        tolerance = float(expected.get("abs", 0.0))
        rule = f"±{tolerance:g}"
    delta = abs(value - target)
    return delta <= tolerance, f"{value:.6g} vs {target:.6g} ({rule}, Δ{delta:.3g})"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", default=str(Path(__file__).with_name("manifest.json")))
    parser.add_argument("--json", default=None, help="optional path for a machine-readable result")
    args = parser.parse_args()
    manifest_path = Path(args.manifest).resolve()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    entries = manifest.get("entries")
    if not isinstance(entries, list) or not entries:
        print("golden manifest has no entries", file=sys.stderr)
        return 2
    base = manifest_path.parent
    results = []
    passed = 0
    for entry in entries:
        entry_id = str(entry.get("id"))
        checks = []
        ok = True
        try:
            record, _result, _points = _run_curve(entry, base)
            metrics = record.get("metrics") or {}
            if record.get("status") != "OK":
                raise RuntimeError(str(record.get("error")))
            for metric, expected in (entry.get("expect") or {}).items():
                got = _lookup(metrics, metric)
                good, message = _compare(got, expected)
                checks.append({"metric": metric, "pass": good, "detail": message})
                ok = ok and good
        except Exception as cause:  # noqa: BLE001 - report and fail the entry
            ok = False
            checks.append({"metric": "(run)", "pass": False, "detail": str(cause)})
        passed += 1 if ok else 0
        results.append({"id": entry_id, "kind": entry.get("kind"), "pass": ok, "checks": checks})
        print(f"[{'PASS' if ok else 'FAIL'}] {entry_id}")
        for check in checks:
            print(f"       {check['metric']}: {check['detail']}")

    summary = {
        "manifest": str(manifest_path),
        "entries": len(results),
        "passed": passed,
        "failed": len(results) - passed,
        "results": results,
    }
    print(f"\nGOLDEN SUMMARY {passed}/{len(results)} passed")
    if args.json:
        Path(args.json).write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
