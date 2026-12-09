"""Offline precompute of expected values for the 2.6.1 acceptance session.

Runs the same science engine the app uses (JSON stdin/stdout CLI), reading the
CSVs and passing arrays the way the Host does, so any agent-reported number
can be checked against this baseline. Writes one JSON next to the analysis.
"""
import csv
import json
import subprocess
import sys
from pathlib import Path

ENGINE = r"D:/codes/dsh_workspace/dsh-desktop/science/.venv/Scripts/python.exe"
CLI = r"D:/codes/dsh_workspace/dsh-desktop/science/src/pm_science/cli.py"
ROOT = Path(r"D:/pm-acceptance/ga-6curve-2026-12-03/polymer-research-2026-12-05")


def call(tool: str, args: dict) -> dict:
    proc = subprocess.run(
        [ENGINE, "-I", CLI],
        input=json.dumps({"tool": tool, "args": args}).encode("utf-8"),
        capture_output=True, timeout=300,
    )
    if proc.returncode != 0:
        return {"error": proc.stderr.decode("utf-8", "replace")[-400:]}
    payload = json.loads(proc.stdout.decode("utf-8"))
    return payload.get("data", payload)


def read_columns(path: Path, *names: str) -> dict[str, list[float]]:
    with path.open(newline="", encoding="utf-8-sig") as handle:
        rows = list(csv.DictReader(handle))
    return {name: [float(r[name]) for r in rows] for name in names}


def main() -> None:
    out: dict[str, dict] = {}

    for sample in ("c10", "c12"):
        cols = read_columns(ROOT / f"data/vitrimer/arrhenius_{sample}.csv", "temperature_K", "tau_s")
        out[f"arrhenius_{sample}"] = call("arrhenius", {
            "temperature": cols["temperature_K"], "value": cols["tau_s"],
            "temperatureUnit": "K", "valueName": "tau_s",
        })

    tga_cols = read_columns(
        ROOT / "data/vitrimer/tga_ppcf20.csv", "temperature_C", "mass_percent", "time_s")
    out["tga"] = call("tga", {
        "temperature": tga_cols["temperature_C"], "mass": tga_cols["mass_percent"],
        "time": tga_cols["time_s"], "massUnit": "percent", "heatingRateCPerMin": 10,
    })

    for sample in ("C10", "C12"):
        cols = read_columns(ROOT / f"data/vitrimer/avrami/{sample}.csv", "time_s", "crystallinity")
        out[f"avrami_{sample}"] = call("avrami", {
            "time": cols["time_s"], "crystallinity": cols["crystallinity"],
            "fitMin": 0.05, "fitMax": 0.85,
        })

    out["waxs_index"] = call("waxs_index", {
        "qPeaks": [14.568, 16.255], "polymer": "pe", "toleranceNmInv": 0.75,
    })

    dest = ROOT / "analysis" / "engine-baseline-261.json"
    dest.write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    print("WROTE", dest)
    for key, val in out.items():
        if "error" in val:
            print(key, "ERROR", str(val["error"])[:300])
            continue
        keep = {
            k: val[k] for k in (
                "activationEnergyKJmol", "r2", "points", "onsetC", "tdC",
                "residuePercent", "dtgPercentPerMin", "halfTimeS", "n", "k",
                "fitWindow", "status", "confidence", "quality")
            if k in val
        }
        print(key, json.dumps(keep, ensure_ascii=False)[:400])


if __name__ == "__main__":
    sys.exit(main())
