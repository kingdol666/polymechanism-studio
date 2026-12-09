"""Probe the raw kb_engine search response shape (field names differ per mode)."""
import json
import os
import subprocess

VENV_PY = r"C:/Users/87287/.pmstudio/kb-rag-venv/Scripts/python.exe"
ENGINE = r"D:/codes/dsh_workspace/dsh-desktop/vendor/dsh-kb-rag/kb_engine.py"
KB_ROOT = r"D:/pm-acceptance/ga-6curve-2026-12-03/.kb"
ENV = dict(os.environ, HF_HOME=r"D:/Huggingface", PYTHONIOENCODING="utf-8")

proc = subprocess.run(
    [VENV_PY, "-I", ENGINE, "search"],
    input=json.dumps({"kb_root": KB_ROOT, "query": "乙烯 vitrimer 等温结晶 半结晶时间 t1/2 机理", "top_k": 3}).encode(),
    capture_output=True, timeout=600, env=ENV,
)
body = proc.stdout.decode("utf-8", "replace")
print("STDOUT:", body[:2500])
print("STDERR:", proc.stderr.decode("utf-8", "replace")[-400:])
