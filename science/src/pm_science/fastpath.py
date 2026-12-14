"""Six-curve fast path: one manifest in, compact summary + full report out.

The in-app agent used to burn millions of tokens iterating a report template.
This runner keeps the expensive parts in Python: it reads a manifest of curves,
runs the right analyser for each, writes the full results to disk, and returns
only scalar metrics plus QC status. It can also render the standard HTML/MD
report itself, so the agent gets a finished artifact in one tool call.

Manifest (paths relative to the manifest file):

    {
      "title": "PLA 六曲线快速分析",
      "curves": [
        {"id": "dsc-h2", "kind": "dsc", "path": "dsc.csv",
         "x": "temperature_C", "y": "heat_flow_mW",
         "args": {"polymer": "pla", "heatingRateCPerMin": 10, "sampleMassMg": 1}},
        {"id": "tt-am", "kind": "tensile", "path": "tt.csv",
         "x": "strain", "y": "stress_MPa"},
        {"id": "waxs", "kind": "waxs", "path": "waxs.csv",
         "x": "twoTheta_deg", "y": "intensity", "args": {"peakCenters": [16.5, 18.2]}}
      ],
      "report": {"generate": true, "name": "fastpath-report"}
    }

Supported kinds: dsc, tensile, rheology, waxs, ftir, saxs, saxs_pro. Series
arrays never enter the summary; figures are downsampled to keep the HTML
readable and the JSON small.
"""

from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime
from pathlib import Path

import numpy as np

from .dsc import dsc_analyze
from .dma import dma_analyze
from .ftir import ftir_peak_fit
from .qc import qc_series
from .report import render_report
from .rheology import rheology_analyze
from .saxs import saxs_reduce
from .saxs_pro import saxs_kratky, saxs_peaks, saxs_porod
from .tensile import tensile_analyze
from .tga import tga_analyze
from .waxs import waxs_crystallinity

__all__ = ["run_fastpath"]

_MAX_FIGURE_POINTS = 160

#: Manifest arguments use the tool-facing camelCase names; the engine uses
#: snake_case. Accept both and reject typos with an explicit allowed list.
_ARG_MAP: dict[str, dict[str, str]] = {
    "dsc": {
        "polymer": "polymer", "deltaH0Jg": "delta_h0_j_g", "endothermSign": "endotherm_sign",
        "heatingRateCPerMin": "heating_rate_c_per_min", "sampleMassMg": "sample_mass_mg",
        "tgRangeC": "tg_range_c", "heatFlowUnit": "heat_flow_unit",
        "transitionGate": "transition_gate",
    },
    "tensile": {"elasticWindow": "elastic_window", "yieldOffset": "yield_offset"},
    "rheology": {"referenceTemperatureC": "reference_temperature_c"},
    "waxs": {
        "haloCenter": "halo_center_guess", "peakCenters": "peak_centers_guess",
        "haloWidth": "halo_width_guess", "peakWidth": "peak_width_guess",
    },
    "ftir": {"peakCenters": "peak_centers_guess"},
    "saxs": {"guinierMaxQr": "guinier_max_qr", "porodQMin": "porod_q_min"},
    "saxs_pro": {"maxPeaks": "max_peaks", "qcKind": "qc_kind"},
    "tga": {"massUnit": "mass_unit", "heatingRateCPerMin": "heating_rate_c_per_min",
            "onsetFraction": "onset_fraction", "atmosphere": "atmosphere",
            "timeColumn": "time_column", "timeUnit": "time_unit"},
    "dma": {"plateauRangeC": "plateau_range_c", "tanDeltaPeakRangeC": "tan_delta_peak_range_c",
            "densityKgM3": "density_kg_m3",
            "lossColumn": "loss_column", "tanDeltaColumn": "tan_delta_column"},
}
_TUPLE_ARGS = {"tg_range_c", "elastic_window", "peak_centers_guess", "plateau_range_c", "tan_delta_peak_range_c"}


def _normalize_args(kind: str, raw: dict[str, object]) -> dict[str, object]:
    mapping = _ARG_MAP.get(kind, {})
    allowed = sorted(set(mapping.values()))
    args: dict[str, object] = {}
    for key, value in raw.items():
        if key in mapping:
            target = mapping[key]
        elif key in mapping.values():
            target = key
        else:
            raise ValueError(f"unknown {kind} arg {key!r}; allowed: {allowed}")
        if target in _TUPLE_ARGS and isinstance(value, list):
            value = tuple(value)
        args[target] = value
    return args


def _json_default(value: object) -> object:
    if isinstance(value, np.ndarray):
        return value.tolist()
    if isinstance(value, (np.floating, np.integer)):
        return float(value)
    return str(value)


def _read_table(path: Path) -> tuple[list[str], np.ndarray]:
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    lines = [line.strip() for line in text.splitlines() if line.strip() and not line.lstrip().startswith("#")]
    if len(lines) < 2:
        raise ValueError(f"{path} has no data rows")
    delimiter = "\t" if "\t" in lines[0] else (";" if ";" in lines[0] else ",")
    header = [cell.strip().strip('"') for cell in lines[0].split(delimiter)]
    rows: list[list[float]] = []
    for line in lines[1:]:
        cells = line.split(delimiter)
        if len(cells) < 2:
            continue
        try:
            values = [float(cell.strip().strip('"').replace(",", ".")) for cell in cells]
        except ValueError:
            continue
        rows.append(values)
    if not rows:
        raise ValueError(f"{path} has no numeric rows")
    width = min(len(header), min(len(row) for row in rows))
    return header[:width], np.array([row[:width] for row in rows], dtype=float)


def _column(header: list[str], table: np.ndarray, name: str | int | None, fallback: int) -> np.ndarray:
    if name is None:
        return table[:, fallback]
    if isinstance(name, int):
        return table[:, name]
    for index, label in enumerate(header):
        if label.strip().lower() == str(name).strip().lower():
            return table[:, index]
    raise ValueError(f"column {name!r} not found; header: {header}")


def _downsample(x: np.ndarray, y: np.ndarray, limit: int = _MAX_FIGURE_POINTS) -> list[list[float]]:
    if x.size <= limit:
        step = 1
    else:
        step = int(math.ceil(x.size / limit))
    return [[float(a), float(b)] for a, b in zip(x[::step], y[::step]) if math.isfinite(float(a)) and math.isfinite(float(b))]


def _metrics(kind: str, result: dict[str, object]) -> dict[str, object]:
    if kind == "dsc":
        tg = result.get("glassTransition") or {}
        cold = result.get("coldCrystallization") or {}
        melt = result.get("melting") or {}
        return {
            "tgC": tg.get("midpoint_c"), "tccC": cold.get("peak_c"), "tmC": melt.get("peak_c"),
            "deltaHmJg": result.get("deltaHmJg"), "deltaHccJg": result.get("deltaHccJg"),
            "netDeltaHmJg": result.get("netDeltaHmJg"), "xcPercent": result.get("crystallinityPercent"),
        }
    if kind == "tensile":
        return {
            "modulusMpa": result.get("modulusMpa"), "yieldMpa": result.get("yieldStrengthMpa"),
            "utsMpa": result.get("utsMpa"), "elongationPercent": result.get("elongationPercent"),
            "toughnessMJm3": result.get("toughnessMJm3"),
        }
    if kind == "rheology":
        cross = result.get("crossModel") or {}
        lve = result.get("strainSweep") or {}
        tts = (result.get("tts") or {}).get("wlf") or {}
        return {
            "mode": result.get("mode"), "crossoverOmega": (result.get("crossover") or {}).get("omegaRadS"),
            "eta0PaS": cross.get("eta0PaS"), "crossM": cross.get("m"),
            "terminalStorageSlope": (result.get("terminal") or {}).get("storageSlope"),
            "terminalLossSlope": (result.get("terminal") or {}).get("lossSlope"),
            "lveLimitPercent": lve.get("lveLimitPercent"), "plateauStoragePa": lve.get("plateauStoragePa"),
            "wlfC1": tts.get("c1"), "wlfC2K": tts.get("c2K"),
        }
    if kind == "waxs":
        return {
            "status": result.get("status"), "crystallinityIndex": result.get("crystallinityIndex"),
            "peaks": [p.get("center2Theta") for p in (result.get("peaks") or [])],
            "r2": (result.get("fit") or {}).get("r2"),
        }
    if kind == "ftir":
        return {
            "status": result.get("status"), "hbondIndex": result.get("hbondIndex"),
            "carbonylIndex": result.get("carbonylIndex"), "r2": (result.get("fit") or {}).get("r2"),
            "peaks": [p.get("centerCm1") for p in (result.get("peaks") or [])],
        }
    if kind == "saxs":
        guinier = result.get("guinier") or {}
        porod = result.get("porod") or {}
        return {"status": result.get("status"), "rgAngstrom": guinier.get("rg"), "porodSlope": porod.get("slope")}
    if kind == "saxs_pro":
        metrics = {key: result.get(key) for key in ("peakCount", "qPeakNmInv", "dNm", "coherenceLengthNm",
                                                     "porodConstantKp", "surfaceToVolumeNmInv", "invariantQ",
                                                     "kratkyValue") if key in result}
        if isinstance(result.get("peaks"), list):
            metrics["peaks"] = [
                {"qPeakNmInv": p.get("qPeakNmInv"), "dNm": p.get("dNm"),
                 "fwhmNmInv": p.get("fwhmNmInv"), "amplitude": p.get("amplitude")}
                for p in result["peaks"]
            ]
        return metrics
    if kind == "tga":
        return {
            "onsetC": result.get("onsetC"), "tdC": result.get("tdC"),
            "residuePercent": result.get("residuePercent"), "massLossPercent": result.get("massLossPercent"),
            "dtgPercentPerC": result.get("dtgPercentPerC"),
        }
    if kind == "dma":
        return {
            "glassTransitionC": result.get("glassTransitionC"), "tanDeltaPeakC": result.get("tanDeltaPeakC"),
            "rubberyPlateauMPa": result.get("rubberyPlateauMPa"),
            "crosslinkDensityMolM3": result.get("crosslinkDensityMolM3"),
            "storageModulus25CMPa": result.get("storageModulus25CMPa"),
        }
    return {key: value for key, value in result.items() if isinstance(value, (str, int, float, bool)) or value is None}


def _fmt(value: object, digits: int = 4) -> str:
    if value is None:
        return "—"
    if isinstance(value, (int, float, np.floating, np.integer)):
        return f"{float(value):.{digits}g}"
    return str(value)


def _headline(kind: str, metrics: dict[str, object]) -> str:
    if kind == "dsc":
        return (f"Tg {_fmt(metrics.get('tgC'))} °C · Tm {_fmt(metrics.get('tmC'))} °C · "
                f"Xc {_fmt(metrics.get('xcPercent'))} %")
    if kind == "tensile":
        return (f"E {_fmt(metrics.get('modulusMpa'))} MPa · UTS {_fmt(metrics.get('utsMpa'))} MPa · "
                f"εb {_fmt(metrics.get('elongationPercent'))} %")
    if kind == "rheology":
        return f"η0 {_fmt(metrics.get('eta0PaS'))} Pa·s · LVE {_fmt(metrics.get('lveLimitPercent'))} %"
    if kind == "waxs":
        return f"Xc {_fmt(metrics.get('crystallinityIndex'))} · peaks {metrics.get('peaks')}"
    if kind == "ftir":
        return f"hbond {_fmt(metrics.get('hbondIndex'))} · carbonyl {_fmt(metrics.get('carbonylIndex'))}"
    if kind == "saxs":
        return f"Rg {_fmt(metrics.get('rgAngstrom'))} Å · Porod slope {_fmt(metrics.get('porodSlope'))}"
    if kind == "saxs_pro":
        return f"q* {_fmt(metrics.get('qPeakNmInv'))} nm⁻¹ · d {_fmt(metrics.get('dNm'))} nm"
    if kind == "tga":
        return f"Td {_fmt(metrics.get('tdC'))} °C · residue {_fmt(metrics.get('residuePercent'))} %"
    if kind == "dma":
        return f"Tg {_fmt(metrics.get('tanDeltaPeakC'))} °C · E′ plateau {_fmt(metrics.get('rubberyPlateauMPa'))} MPa"
    return str(metrics)


def _run_curve(
    curve: dict[str, object],
    base: Path,
    workspace_root: Path | None = None,
) -> tuple[dict[str, object], dict[str, object], list[list[float]]]:
    kind = str(curve.get("kind", "")).lower()
    curve_id = str(curve.get("id") or kind or "curve")
    source = Path(str(curve["path"]))
    if not source.is_absolute():
        source = (base / source).resolve()
    else:
        source = source.resolve()
    if workspace_root is not None:
        try:
            source.relative_to(workspace_root)
        except ValueError:
            raise ValueError(f"curve path escapes the workspace: {source}") from None
    header, table = _read_table(source)
    x = _column(header, table, curve.get("x"), 0)
    y = _column(header, table, curve.get("y"), 1)
    args = dict(curve.get("args") or {})
    if kind == "dsc":
        result = dsc_analyze(x, y, **_normalize_args(kind, args))
    elif kind == "tensile":
        result = tensile_analyze(x, y, **_normalize_args(kind, args))
    elif kind == "rheology":
        mode = str(args.pop("mode", "frequency"))
        if mode == "strain":
            result = rheology_analyze(storage=y, strain=x, **_normalize_args(kind, args))
        else:
            loss_name = args.pop("lossColumn", None)
            loss = _column(header, table, loss_name, 2) if loss_name is not None or table.shape[1] > 2 else None
            result = rheology_analyze(omega=x, storage=y, loss=loss, **_normalize_args(kind, args))
    elif kind == "waxs":
        result = waxs_crystallinity(x, y, **_normalize_args(kind, args))
    elif kind == "ftir":
        result = ftir_peak_fit(x, y, **_normalize_args(kind, args))
    elif kind == "saxs":
        q_unit = str(args.pop("qUnit", "A^-1"))
        q = x * 0.1 if q_unit in ("nm^-1", "1/nm") else x
        result = saxs_reduce(q, y, **_normalize_args(kind, args))
    elif kind == "saxs_pro":
        op = str(args.pop("op", "peaks"))
        q_unit = str(args.pop("qUnit", "nm^-1"))
        if op == "peaks":
            centers = args.pop("peakCenters", None)
            result = saxs_peaks(x, y, q_unit=q_unit,
                                peak_centers=None if not centers else tuple(centers),
                                **_normalize_args(kind, args))
        elif op == "porod":
            fit_range = args.pop("fitRange", None)
            result = saxs_porod(x, y, q_unit=q_unit,
                                fit_range=None if fit_range is None else (float(fit_range[0]), float(fit_range[1])),
                                **_normalize_args(kind, args))
        elif op == "kratky":
            result = saxs_kratky(x, y, q_unit=q_unit, **_normalize_args(kind, args))
        else:
            raise ValueError(f"unknown saxs_pro op {op!r}")
    elif kind == "tga":
        time_name = args.pop("timeColumn", args.pop("time_column", None))
        time = None if time_name is None else _column(header, table, time_name, 2)
        result = tga_analyze(x, y, time_s=time, **_normalize_args(kind, args))
    elif kind == "dma":
        loss_name = args.pop("lossColumn", args.pop("loss_column", None))
        tan_name = args.pop("tanDeltaColumn", args.pop("tan_delta_column", None))
        loss = None
        tan = None
        if loss_name is not None:
            loss = _column(header, table, loss_name, 2)
        if tan_name is not None:
            tan = _column(header, table, tan_name, 2)
        result = dma_analyze(x, y, loss_modulus_mpa=loss, tan_delta=tan,
                             **_normalize_args(kind, args))
    else:
        raise ValueError(f"unknown fastpath kind {kind!r}")
    metrics = _metrics(kind, result)
    qc = result.get("qc")
    if not isinstance(qc, dict):
        qc = qc_series(kind if kind in ("dsc", "tensile", "rheology", "waxs", "ftir", "saxs", "tga", "dma") else "generic", x, y)
        result["qc"] = qc
    record = {
        "id": curve_id,
        "kind": kind,
        "status": "OK",
        "qc": qc.get("status"),
        "metrics": metrics,
        "headline": _headline(kind, metrics),
        "sourcePath": str(source),
        "points": int(x.size),
    }
    return record, result, _downsample(x, y)


def run_fastpath(
    manifest: dict[str, object],
    *,
    manifest_path: str | Path | None = None,
    output_dir: str | Path | None = None,
    generate_report: bool | None = None,
    workspace_root: str | Path | None = None,
) -> dict[str, object]:
    """Run every curve in *manifest* and write a compact summary + optional report.

    @param manifest - parsed manifest object.
    @param manifest_path - used to resolve relative curve paths and as the default output root.
    @param output_dir - output root (default: manifest directory / fastpath-<timestamp>).
    @param generate_report - override manifest.report.generate.
    @param workspace_root - when set, every curve file must resolve inside it.
    @returns compact summary; full per-curve results live on disk.
    """
    if not isinstance(manifest, dict):
        raise ValueError("fastpath manifest must be an object")
    curves = manifest.get("curves")
    if not isinstance(curves, list) or not curves:
        raise ValueError("fastpath manifest needs a non-empty curves list")
    base = Path(manifest_path).resolve().parent if manifest_path is not None else Path.cwd()
    root_path = None if workspace_root is None else Path(workspace_root).resolve()
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    out_root = Path(output_dir) if output_dir is not None else base / f"fastpath-{stamp}"
    out_root = out_root.resolve()
    if root_path is not None:
        try:
            out_root.relative_to(root_path)
        except ValueError:
            raise ValueError(f"fastpath output directory escapes the workspace: {out_root}") from None
    out_root.mkdir(parents=True, exist_ok=True)
    curves_dir = out_root / "curves"
    curves_dir.mkdir(parents=True, exist_ok=True)

    records: list[dict[str, object]] = []
    figures: dict[str, list[list[float]]] = {}
    for curve in curves:
        if not isinstance(curve, dict):
            records.append({"id": "invalid", "status": "FAIL", "error": "curve entry must be an object"})
            continue
        curve_id = str(curve.get("id") or curve.get("kind") or f"curve{len(records) + 1}")
        try:
            record, result, points = _run_curve(curve, base, root_path)
            full_path = curves_dir / f"{curve_id.replace('/', '_')}.json"
            full_path.write_text(json.dumps(result, indent=2, ensure_ascii=False, default=_json_default), encoding="utf-8")
            record["fullResultPath"] = str(full_path)
            record["sourceSha256"] = hashlib.sha256(
                Path(str(record["sourcePath"])).read_bytes()).hexdigest()
            records.append(record)
            figures[str(curve_id)] = points
        except Exception as cause:  # noqa: BLE001 - one bad curve must not kill the batch
            records.append({"id": curve_id, "status": "FAIL", "error": str(cause)})

    ok = [row for row in records if row.get("status") == "OK"]
    qc_counts = {"PASS": 0, "WARN": 0, "FAIL": 0}
    for row in ok:
        key = str(row.get("qc"))
        if key in qc_counts:
            qc_counts[key] += 1
    summary: dict[str, object] = {
        "status": "OK" if len(ok) == len(records) else "PARTIAL",
        "curveCount": len(records),
        "okCount": len(ok),
        "failedCount": len(records) - len(ok),
        "qc": qc_counts,
        "curves": records,
        "outputDir": str(out_root),
    }

    report_spec = manifest.get("report") if isinstance(manifest.get("report"), dict) else {}
    want_report = bool(report_spec.get("generate", True)) if generate_report is None else bool(generate_report)
    if want_report:
        title = str(report_spec.get("title") or manifest.get("title") or "快速分析报告")
        kpis = [{"label": str(row.get("id")), "value": str(row.get("headline")), "note": f"QC {row.get('qc')}"} for row in ok]
        sections = []
        for row in ok:
            metrics = row.get("metrics") or {}
            table_rows = [[key, "" if value is None else value] for key, value in metrics.items()]
            section: dict[str, object] = {
                "heading": f"{row.get('id')} · {row.get('kind')}",
                "narrative": f"{row.get('headline')}。QC {row.get('qc')}；{row.get('points')} 点。",
                "table": {"headers": ["量", "值"], "rows": table_rows},
            }
            points = figures.get(str(row.get("id")))
            if points and len(points) >= 2:
                section["figure"] = {
                    "title": str(row.get("id")),
                    "xLabel": "x",
                    "yLabel": "signal",
                    "series": [{"name": str(row.get("id")), "points": points}],
                }
            sections.append(section)
        failed = [row for row in records if row.get("status") == "FAIL"]
        if failed:
            sections.append({
                "heading": "失败的曲线",
                "narrative": "以下曲线未产出数字，需先修数据或列映射。",
                "table": {"headers": ["id", "error"], "rows": [[row.get("id"), row.get("error")] for row in failed]},
            })
        payload = {
            "title": title,
            "subtitle": f"{len(ok)}/{len(records)} 条曲线；QC PASS {qc_counts['PASS']} / WARN {qc_counts['WARN']} / FAIL {qc_counts['FAIL']}",
            "date": datetime.now().date().isoformat(),
            "kpis": kpis,
            "sections": sections,
            "conclusions": [f"{row.get('id')}: {row.get('headline')}（QC {row.get('qc')}）" for row in ok],
            "nextSteps": [
                "核对所有 WARN/FAIL 项并在正文中说明；",
                "自动报告是数据底稿，机理结论需另行给出假设与证据；",
                "关键数字引用 curves/*.json 与源文件哈希。",
            ],
            "artifacts": [{"name": "完整结果", "path": str(out_root / "curves")}],
        }
        name = str(report_spec.get("name") or "fastpath-report")
        rendered = render_report(payload, str(out_root), name)
        summary["report"] = {"htmlPath": rendered["htmlPath"], "markdownPath": rendered["markdownPath"]}

    summary_path = out_root / "fastpath-summary.json"
    summary["summaryPath"] = str(summary_path)
    summary_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False, default=_json_default), encoding="utf-8")
    return summary
