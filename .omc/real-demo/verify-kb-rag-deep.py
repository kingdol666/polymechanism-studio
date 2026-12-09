"""Compare kb_search (hybrid) vs kb_rag (deep + reranker) top1 on q1/q2/q3."""
import json
import os
import subprocess
import sys
from pathlib import Path

VENV_PY = r"C:/Users/87287/.pmstudio/kb-rag-venv/Scripts/python.exe"
ENGINE = r"D:/codes/dsh_workspace/dsh-desktop/vendor/dsh-kb-rag/kb_engine.py"
KB_ROOT = r"D:/pm-acceptance/ga-6curve-2026-12-03/.kb"
OUT = Path(r"D:/pm-acceptance/ga-6curve-2026-12-03/polymer-research-2026-12-05/analysis/kb-vector-fix-261.json")
ENV = dict(os.environ, HF_HOME=r"D:/Huggingface", PYTHONIOENCODING="utf-8")

QUERIES = [
    ("q1", "乙烯 vitrimer 等温结晶 半结晶时间 t1/2 机理", "vitrimer-crystallization-mechanism.md"),
    ("q2", "TGA 分解温度 Td onset 口径 等温段 dm/dt", "thermal-analysis-interpretation.md"),
    ("q3", "WAXS PE 正交晶系 晶型候选 q 量程 质检", "waxs-interpretation-and-qc.md"),
]


def call(command, payload, timeout=900):
    proc = subprocess.run(
        [VENV_PY, "-I", ENGINE, command],
        input=json.dumps(payload).encode("utf-8"),
        capture_output=True, timeout=timeout, env=ENV,
    )
    try:
        return json.loads(proc.stdout.decode("utf-8", "replace"))
    except json.JSONDecodeError:
        return {"ok": False, "raw": proc.stdout.decode("utf-8", "replace")[-300:],
                "stderr": proc.stderr.decode("utf-8", "replace")[-300:]}


def main():
    report = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    # Re-ingest the three cards synchronously (explicit paths + force): the
    # rebuild=true flag converts to an async background job, which does not
    # re-read edited files before the queries below run.
    KB_DIR = r"D:/pm-acceptance/ga-6curve-2026-12-03/polymer-research-2026-12-05/kb"
    rein = call("ingest", {
        "kb_root": KB_ROOT, "force": True,
        "paths": [
            KB_DIR + "/vitrimer-crystallization-mechanism.md",
            KB_DIR + "/thermal-analysis-interpretation.md",
            KB_DIR + "/waxs-interpretation-and-qc.md",
        ],
    })
    print("REINGEST", json.dumps({k: rein.get(k) for k in ("ok", "added", "updated", "skipped", "chunks", "vectors", "error")}, ensure_ascii=False)[:300])
    stats = call("stats", {"kb_root": KB_ROOT})
    report["statsAfterReingest"] = {k: stats.get(k) for k in ("ok", "docs", "chunks", "vectors")}
    print("STATS", json.dumps(report["statsAfterReingest"], ensure_ascii=False))
    rows = []
    for qid, query, expected in QUERIES:
        entry = {"id": qid, "query": query, "expected": expected}
        for command in ("search", "rag"):
            payload = {"kb_root": KB_ROOT, "query": query, "top_k": 3, "cache": False}
            if command == "rag":
                payload["depth"] = "deep"
            res = call(command, payload)
            items = res.get("results") or res.get("evidence") or []
            top = items[0] if items else {}
            fname = str(top.get("file") or "").split("\\")[-1].split("/")[-1]
            entry[command] = {
                "mode": res.get("mode_used"),
                "reranker": res.get("reranker"),
                "top1": fname,
                "score": top.get("score"),
                "aligned": fname == expected,
                "hits": [{"file": str(i.get("file") or "").split("\\")[-1], "score": i.get("score")} for i in items],
            }
            print(qid, command, json.dumps(entry[command], ensure_ascii=False)[:300])
        rows.append(entry)
    search_aligned = sum(1 for r in rows if r["search"]["aligned"])
    rag_aligned = sum(1 for r in rows if r["rag"]["aligned"])
    report["queriesDeep"] = rows
    report["searchAligned"] = search_aligned
    report["ragAligned"] = rag_aligned
    report["verdict"] = {
        "vectorFixed": report.get("vectorFixed", True),
        "kb_search": f"{search_aligned}/3",
        "kb_rag_deep": f"{rag_aligned}/3",
        "overall": "PASS" if (report.get("vectorFixed") and rag_aligned == 3) else "PARTIAL",
    }
    OUT.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print("VERDICT", json.dumps(report["verdict"], ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
