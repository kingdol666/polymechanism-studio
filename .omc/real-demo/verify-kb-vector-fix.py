"""Verify the KB vector-chain fix end to end using the dedicated venv.

Steps:
1. Smoke-test the embedding stack in the venv (the anaconda base has a
   numpy-2-vs-scipy ABI break that degraded KB retrieval to keyword-only).
2. Rebuild vectors for the acceptance KB (kb_engine rebuild=true).
3. kb_stats must show vectors == chunks and healthy state.
4. Re-run the three acceptance queries and check top1 alignment.
Writes analysis/kb-vector-fix-261.json with the evidence.
"""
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


def engine_call(command: str, payload: dict, timeout: int = 600) -> dict:
    proc = subprocess.run(
        [VENV_PY, "-I", ENGINE, command],
        input=json.dumps(payload).encode("utf-8"),
        capture_output=True, timeout=timeout, env=ENV,
    )
    body = proc.stdout.decode("utf-8", "replace")
    try:
        return json.loads(body)
    except json.JSONDecodeError:
        return {"ok": False, "error": body[-400:], "stderr": proc.stderr.decode("utf-8", "replace")[-200:]}


def main() -> int:
    report: dict = {"venv": VENV_PY, "hfHome": ENV["HF_HOME"]}

    smoke = subprocess.run(
        [VENV_PY, "-I", "-c",
         "import numpy, scipy.sparse, torch; from sentence_transformers import SentenceTransformer;"
         "print('numpy', numpy.__version__, 'torch', torch.__version__)"],
        capture_output=True, timeout=600, env=ENV,
    )
    report["smoke"] = {
        "ok": smoke.returncode == 0,
        "stdout": smoke.stdout.decode("utf-8", "replace").strip()[-200:],
        "stderr": smoke.stderr.decode("utf-8", "replace").strip()[-400:],
    }
    print("SMOKE", json.dumps(report["smoke"], ensure_ascii=False)[:300])
    if not report["smoke"]["ok"]:
        OUT.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
        return 1

    rebuild = engine_call("ingest", {"kb_root": KB_ROOT, "rebuild": True})
    report["rebuild"] = {k: rebuild.get(k) for k in ("ok", "added", "updated", "skipped", "chunks", "vectors", "error")}
    print("REBUILD", json.dumps(report["rebuild"], ensure_ascii=False)[:300])

    stats = engine_call("stats", {"kb_root": KB_ROOT})
    report["stats"] = {k: stats.get(k) for k in ("ok", "docs", "chunks", "vectors", "vector_health", "error")}
    print("STATS", json.dumps(report["stats"], ensure_ascii=False)[:300])

    queries = []
    for qid, query, expected in QUERIES:
        res = engine_call("search", {"kb_root": KB_ROOT, "query": query, "top_k": 3})
        hits = res.get("hits") or []
        top = hits[0] if hits else {}
        top_file = str(top.get("file") or top.get("path") or "")
        queries.append({
            "id": qid, "query": query, "expected": expected,
            "mode": res.get("mode") or res.get("retrieval_mode"),
            "header": str(res.get("message") or "")[:120],
            "top1": top_file.split("/")[-1].split("\\")[-1],
            "aligned": expected in top_file,
            "hitCount": len(hits),
        })
        print("QUERY", qid, json.dumps(queries[-1], ensure_ascii=False)[:260])
    report["queries"] = queries
    report["aligned"] = sum(1 for q in queries if q["aligned"])
    report["vectorFixed"] = bool(report["stats"].get("ok")) and (
        (report["stats"].get("vectors") or 0) == (report["stats"].get("chunks") or -1))
    report["verdict"] = "PASS" if (report["vectorFixed"] and report["aligned"] == 3) else (
        "PARTIAL" if report["vectorFixed"] else "FAIL")
    OUT.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print("VERDICT", report["verdict"], "->", OUT)
    return 0


if __name__ == "__main__":
    sys.exit(main())
