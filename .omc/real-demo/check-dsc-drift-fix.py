"""Count DSC QC statuses on the vitrimer manifest after the drift fix."""
import json
import subprocess
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ENGINE = r"D:/codes/dsh_workspace/dsh-desktop/science/.venv/Scripts/python.exe"
CLI = r"D:/codes/dsh_workspace/dsh-desktop/science/src/pm_science/cli.py"
MANIFEST = r"D:/pm-acceptance/ga-6curve-2026-12-03/polymer-research-2026-12-05/analysis/manifest-vitrimer.json"

proc = subprocess.run(
    [ENGINE, "-I", CLI],
    input=json.dumps({"tool": "fastpath", "args": {"manifestPath": MANIFEST}}).encode("utf-8"),
    capture_output=True, timeout=600,
)
payload = json.loads(proc.stdout.decode("utf-8"))
data = payload.get("data", payload)
curves = data.get("curves") or []
statuses = {}
for c in curves:
    if "dsc" not in str(c.get("curveId", "")).lower() and "dsc" not in str(c.get("kind", "")).lower():
        continue
    qc = c.get("qc") or {}
    drift = None
    for chk in qc.get("checks") or []:
        if chk.get("name") == "baseline_drift":
            drift = (chk.get("status"), chk.get("value"))
    statuses[c.get("curveId")] = (qc.get("status"), drift)
for cid, (status, drift) in sorted(statuses.items()):
    print(cid, status, drift)
from collections import Counter
print("QC totals:", Counter(s for s, _ in statuses.values()))
print("drift totals:", Counter(d[0] for _, d in statuses.values() if d))
