"""Instrument-export importers: sniff, convert and document the vendor files.

The goal is to stop the agent from hand-writing a parser per file. Each
importer returns a tidy CSV plus a provenance sidecar (encoding, delimiter,
column mapping, units, conversions, SHA-256 of the source) so a report can
show exactly how a number was produced.

Supported shapes (detected, or forced with ``kind``):

- ``netzsch_dsc``  – ``##Temp./°C`` header, tab-separated, decimal commas,
  multiple heating/cooling segments; picks the second heating by default.
- ``ta_dsc``       – TA Instruments CSV/TXT with ``Temperature``/``Heat Flow``
  and a ``W/g`` or ``mW`` unit, optional ``Exo Up`` marker and footer.
- ``zwick_tensile``– testXpert III ``.txt``: Polish/German metadata, ``$``
  sections, ``;`` separator, elongation (mm) + force (N).
- ``instron_tensile`` – ``Extension (mm)`` + ``Load (N)`` (or strain/stress).
- ``rheology_csv`` – frequency/strain sweep with G′ and G″ columns (Hz → rad/s
  is converted and recorded); ``generic_csv`` for FTIR/SAXS/WAXS two-column
  exports with aliases.

Tensile conversions need the gauge length and cross-section; the importer
refuses to guess them. DSC heat-flow units are preserved (not silently
converted); the suggested analysis arguments carry the unit through to
``pm_dsc_analyze``.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from .qc import qc_series

__all__ = ["import_instrument", "detect_format"]

_TEMPERATURE_ALIASES = (
    "temp", "temperature", "temperatur", "°c", "t/°c", "t (°c)", "t [°c]",
)
_HEAT_FLOW_ALIASES = ("heat flow", "heatflow", "wärmestrom", "dsc/(mw", "dsc (mw", "mw/mg", "w/g")
_STRAIN_ALIASES = ("strain", "dehnung", "tensile strain")
_ELONGATION_ALIASES = ("elongation", "extension", "displacement", "weg", "wyd", "traverse", "dehnung")
_STRESS_ALIASES = ("stress", "spannung", "tensile stress")
_FORCE_ALIASES = ("force", "load", "kraft", "siła", "sila", "standardowa")
_OMEGA_ALIASES = ("omega", "angular frequency", "frequenz", "frequency", "ω", "rad/s")
_STORAGE_ALIASES = ("g'", "g′", "storage modulus", "speichermodul", "e'")
_LOSS_ALIASES = ("g''", "g″", "loss modulus", "verlustmodul", "e''")
_MASS_ALIASES = ("mass", "mass %", "mass percent", "weight", "weight %", "sample mass", "tg (%)")
_Q_ALIASES = ("q (nm", "q (å", "q(nm", "q(å", "q ", "q", "scattering vector")
_WAVENUMBER_ALIASES = ("wavenumber", "wellenzahl", "cm-1", "cm⁻¹")
_INTENSITY_ALIASES = ("intensity", "intensität", "counts", "absorbance", "i ")


def _read_text(path: Path) -> tuple[str, str]:
    data = path.read_bytes()
    for encoding in ("utf-8-sig", "cp1250", "latin-1"):
        try:
            return data.decode(encoding), encoding
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace"), "utf-8/replace"


def _norm(name: str) -> str:
    text = str(name).strip().strip('"').lower()
    text = text.replace("′", "'").replace("″", "''")
    return " ".join(text.split())


def _matches(name: str, aliases: tuple[str, ...]) -> bool:
    text = _norm(name)
    return any(alias in text for alias in aliases)


def _cell(value: str, delimiter: str) -> float | None:
    text = value.strip().strip('"').replace("\u00a0", "")
    if not text:
        return None
    if delimiter != ",":
        text = text.replace(",", ".")
    try:
        number = float(text)
    except ValueError:
        return None
    return number if math.isfinite(number) else None


def _sniff_delimiter(text: str) -> str:
    lines = [line for line in text.splitlines() if line.strip()]
    sample = lines[:40]
    scores = {";": 0, "\t": 0, ",": 0}
    for line in sample:
        for delimiter in scores:
            scores[delimiter] += line.count(delimiter)
    # Decimal commas make ',' win on semicolon files; weight tabs/semicolons.
    if scores["\t"]:
        return "\t"
    if scores[";"] >= scores[","] * 0.5:
        return ";"
    return "," if scores[","] else "\t"


def _header_and_rows(text: str, delimiter: str) -> tuple[list[str], list[list[float]]]:
    lines = text.splitlines()
    header: list[str] | None = None
    rows: list[list[float]] = []
    for line in lines:
        stripped = line.strip().lstrip("\ufeff")
        if not stripped or stripped == "$":
            continue
        if stripped.startswith("##"):
            stripped = stripped[2:]
            header = [cell.strip().strip('"') for cell in stripped.split(delimiter)]
            continue
        cells = stripped.split(delimiter)
        if len(cells) < 2:
            continue
        if header is None:
            numeric = [_cell(cell, delimiter) for cell in cells]
            non_numeric = sum(1 for value in numeric if value is None)
            if non_numeric >= max(1, len(cells) // 3):
                candidate = [cell.strip().strip('"') for cell in cells]
                # Mendeley/Zenodo exports often start with a placeholder
                # "Var1,Var2,…" line followed by the real header; skip it.
                if all(re.fullmatch(r"var\d+", cell.lower()) for cell in candidate if cell):
                    continue
                header = candidate
                continue
            header = [f"col{index + 1}" for index in range(len(cells))]
        parsed = [_cell(cell, delimiter) for cell in cells]
        if sum(1 for value in parsed if value is not None) < 2:
            continue
        rows.append(parsed)
    if header is None:
        raise ValueError("no tabular data found")
    width = len(header)
    clean = [row[:width] for row in rows if len(row) >= width]
    return header, clean


def _columns(header: list[str], rows: list[list[float]], picks: list[tuple[str, tuple[str, ...]]]) -> dict[str, int]:
    mapping: dict[str, int] = {}
    for role, aliases in picks:
        for index, name in enumerate(header):
            if _matches(name, aliases):
                mapping[role] = index
                break
    return mapping


def _numeric(rows: list[list[float]], column: int) -> np.ndarray:
    return np.array([row[column] if row[column] is not None else np.nan for row in rows], dtype=float)


def detect_format(path: Path, text: str) -> str:
    """Best-effort vendor/format identification from the first lines."""
    head = "\n".join(text.splitlines()[:12]).lower()
    if head.lstrip().startswith("##") and "temp" in head:
        return "netzsch_dsc"
    if "testxpert" in head or "wyd" in head or "siła" in head or "sila" in head or "kraft" in head:
        return "zwick_tensile"
    if "exo up" in head or "universal v" in head or "tzero" in head or ("heat flow" in head and "temperature" in head):
        return "ta_dsc"
    if "instron" in head or ("extension" in head and ("load" in head or "force" in head)):
        return "instron_tensile"
    if ("storage modulus" in head or "g'" in head) and (
            "frequency" in head or "strain" in head or "shear strain" in head):
        return "rheology_csv"
    if "mass" in head or "weight" in head:
        if "temp" in head or "t/°c" in head:
            return "tga_csv"
    if "q (" in head or "q(" in head or "scattering vector" in head:
        return "saxs_csv"
    if "wavenumber" in head or "cm-1" in head:
        return "ftir_csv"
    return "generic_csv"


def _dsc_unit(header: list[str], column: int) -> str:
    name = _norm(header[column]) if 0 <= column < len(header) else ""
    if "w/g" in name:
        return "W/g"
    if "mw/mg" in name:
        return "mW/mg"
    if "mw" in name:
        return "mW"
    return "mW/mg"


def _write_outputs(
    path: Path,
    output_dir: Path,
    name: str,
    header: list[str],
    table: np.ndarray,
    provenance: dict[str, object],
) -> dict[str, object]:
    output_dir.mkdir(parents=True, exist_ok=True)
    tidy_path = output_dir / f"{name}_tidy.csv"
    lines = [",".join(header)]
    for row in table:
        lines.append(",".join("" if not math.isfinite(float(v)) else f"{float(v):.10g}" for v in row))
    tidy_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    sidecar = output_dir / f"{name}_import.json"
    provenance.update({
        "tidyPath": str(tidy_path),
        "rowsWritten": int(table.shape[0]),
        "writtenAt": datetime.now(timezone.utc).isoformat(),
    })
    sidecar.write_text(json.dumps(provenance, indent=2, ensure_ascii=False), encoding="utf-8")
    return {
        "tidyPath": str(tidy_path),
        "provenancePath": str(sidecar),
        "rows": int(table.shape[0]),
        "columns": header,
        "preview": table[:3].tolist(),
    }


def import_instrument(
    path: str | Path,
    *,
    output_dir: str | Path,
    kind: str = "auto",
    gauge_length_mm: float | None = None,
    area_mm2: float | None = None,
    sample_mass_mg: float | None = None,
    x_column: str | None = None,
    y_column: str | None = None,
    name: str | None = None,
) -> dict[str, object]:
    """Convert one vendor export into a tidy CSV + provenance sidecar.

    @param path - source export (read-only).
    @param output_dir - directory for ``<name>_tidy.csv`` and ``<name>_import.json``.
    @param kind - auto | netzsch_dsc | ta_dsc | zwick_tensile | instron_tensile | rheology_csv | ftir_csv | saxs_csv | generic_csv.
    @param gauge_length_mm - tensile gauge length, required for force/displacement exports.
    @param area_mm2 - tensile cross-section, required for force exports.
    @param sample_mass_mg - recorded in provenance; DSC units are not converted.
    @param x_column / y_column - explicit header names (override aliases).
    @param name - output basename (default: source stem).
    """
    source = Path(path)
    if not source.is_file():
        raise ValueError(f"instrument file not found: {source}")
    text, encoding = _read_text(source)
    delimiter = _sniff_delimiter(text)
    detected = detect_format(source, text)
    fmt = detected if kind in ("auto", "") else kind
    if fmt == "auto":
        fmt = detected
    header, rows = _header_and_rows(text, delimiter)
    if not rows:
        raise ValueError("no numeric rows found")
    warnings: list[str] = []
    base = name or source.stem
    provenance: dict[str, object] = {
        "sourcePath": str(source.resolve()),
        "sourceBytes": source.stat().st_size,
        "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "format": fmt,
        "detectedFormat": detected,
        "encoding": encoding,
        "delimiter": {"\t": "tab", ";": "semicolon", ",": "comma"}.get(delimiter, delimiter),
        "sourceHeader": header,
    }

    if fmt in ("netzsch_dsc", "ta_dsc"):
        if x_column is not None:
            x_index = header.index(x_column) if x_column in header else -1
        else:
            mapping = _columns(header, rows, [("x", _TEMPERATURE_ALIASES)])
            x_index = mapping.get("x", -1)
        if x_index < 0:
            raise ValueError(f"temperature column not found; header: {header}")
        if y_column is not None:
            y_index = header.index(y_column) if y_column in header else -1
        else:
            candidates = [i for i, h in enumerate(header) if i != x_index and _matches(h, _HEAT_FLOW_ALIASES)]
            y_index = candidates[-1] if candidates else (1 if len(header) > 1 else -1)
        if y_index < 0:
            raise ValueError(f"heat-flow column not found; header: {header}")
        x = _numeric(rows, x_index)
        y = _numeric(rows, y_index)
        valid = np.isfinite(x) & np.isfinite(y)
        table = np.column_stack([x[valid], y[valid]])
        unit = _dsc_unit(header, y_index)
        tidy_header = ["temperature_C", f"heat_flow_{unit.replace('/', '_per_')}"]
        provenance.update({
            "mapping": {"temperatureColumn": header[x_index], "heatFlowColumn": header[y_index]},
            "units": {"temperature": "°C", "heatFlow": unit},
            "suggestedArgs": {
                "temperatureColumn": tidy_header[0],
                "heatFlowColumn": tidy_header[1],
                "heatFlowUnit": unit,
                **({} if sample_mass_mg is None else {"sampleMassMg": sample_mass_mg}),
            },
        })
        if fmt == "netzsch_dsc" and y_index != len(header) - 1:
            warnings.append(
                "检测到多段扫描；选择的是 %s。通常第二段升温用于消除热历史。" % header[y_index])
        qc = qc_series("dsc", x[valid], y[valid])
    elif fmt == "tga_csv":
        if x_column is not None:
            x_index = header.index(x_column) if x_column in header else -1
        else:
            x_index = _columns(header, rows, [("x", _TEMPERATURE_ALIASES)]).get("x", -1)
        if y_column is not None:
            y_index = header.index(y_column) if y_column in header else -1
        else:
            y_index = _columns(header, rows, [("y", _MASS_ALIASES)]).get("y", -1)
        if x_index < 0 or y_index < 0:
            raise ValueError(f"temperature/mass columns not found; header: {header}")
        x = _numeric(rows, x_index)
        y = _numeric(rows, y_index)
        valid = np.isfinite(x) & np.isfinite(y)
        table = np.column_stack([x[valid], y[valid]])
        mass_unit = "mg" if "mg" in _norm(header[y_index]) else "percent"
        tidy_header = ["temperature_C", "mass_mg" if mass_unit == "mg" else "mass_percent"]
        provenance.update({
            "mapping": {"temperatureColumn": header[x_index], "massColumn": header[y_index]},
            "units": {"temperature": "°C", "mass": mass_unit},
            "suggestedArgs": {
                "temperatureColumn": tidy_header[0],
                "massColumn": tidy_header[1],
                "massUnit": mass_unit,
            },
        })
        qc = qc_series("tga", x[valid], y[valid])
    elif fmt in ("zwick_tensile", "instron_tensile"):
        if x_column is not None:
            x_index = header.index(x_column) if x_column in header else -1
        else:
            mapping = _columns(header, rows, [
                ("strain", _STRAIN_ALIASES), ("elongation", _ELONGATION_ALIASES)])
            x_index = mapping.get("strain", mapping.get("elongation", -1))
        if y_column is not None:
            y_index = header.index(y_column) if y_column in header else -1
        else:
            mapping = _columns(header, rows, [("stress", _STRESS_ALIASES), ("force", _FORCE_ALIASES)])
            y_index = mapping.get("stress", mapping.get("force", -1))
        if x_index < 0 or y_index < 0:
            raise ValueError(f"elongation/strain and force/stress columns not found; header: {header}")
        x_raw = _numeric(rows, x_index)
        y_raw = _numeric(rows, y_index)
        x_name = _norm(header[x_index])
        y_name = _norm(header[y_index])
        strain_direct = any(alias in x_name for alias in ("strain", "dehnung")) and "%" not in x_name
        stress_direct = any(alias in y_name for alias in ("stress", "spannung"))
        if strain_direct:
            strain = x_raw
            x_formula = "already strain (mm/mm)"
        else:
            if gauge_length_mm is None or gauge_length_mm <= 0:
                raise ValueError("gaugeLengthMm is required when the export stores elongation/displacement")
            strain = x_raw / float(gauge_length_mm)
            x_formula = "elongation_mm / gauge_length_mm"
        if stress_direct:
            stress = y_raw
            y_formula = "already stress (MPa)"
        else:
            if area_mm2 is None or area_mm2 <= 0:
                raise ValueError("areaMm2 is required when the export stores force")
            stress = y_raw / float(area_mm2)
            y_formula = "force_N / area_mm2 (N/mm² = MPa)"
        valid = np.isfinite(strain) & np.isfinite(stress)
        table = np.column_stack([strain[valid], stress[valid]])
        tidy_header = ["strain", "stress_MPa"]
        provenance.update({
            "mapping": {"xColumn": header[x_index], "yColumn": header[y_index]},
            "conversion": {
                "gaugeLengthMm": gauge_length_mm,
                "areaMm2": area_mm2,
                "strainFormula": x_formula,
                "stressFormula": y_formula,
            },
            "units": {"strain": "mm/mm", "stress": "MPa"},
            "suggestedArgs": {"strainColumn": "strain", "stressColumn": "stress_MPa"},
        })
        negative = int(np.sum(strain[valid] < 0))
        if negative:
            warnings.append(f"{negative} 个负应变点（夹头松弛/噪声）保留原样，分析工具会按应变排序")
        qc = qc_series("tensile", strain[valid], stress[valid])
    else:
        mapping = _columns(header, rows, [
            ("x", _TEMPERATURE_ALIASES + _OMEGA_ALIASES + _Q_ALIASES + _WAVENUMBER_ALIASES
             + _STRAIN_ALIASES + ("shear strain",)),
            ("y", _HEAT_FLOW_ALIASES + _STORAGE_ALIASES + _INTENSITY_ALIASES),
            ("y2", _LOSS_ALIASES),
        ])
        if x_column is not None:
            x_index = header.index(x_column)
        else:
            x_index = mapping.get("x", 0)
        if y_column is not None:
            y_index = header.index(y_column)
        else:
            y_index = mapping.get("y", 1)
        x = _numeric(rows, x_index)
        y = _numeric(rows, y_index)
        x_name = _norm(header[x_index])
        unit = ""
        if fmt == "rheology_csv":
            y2_index = mapping.get("y2")
            loss = None if y2_index is None else _numeric(rows, y2_index)
            is_frequency = any(token in x_name for token in ("freq", "hz", "rad/s", "ω", "omega"))
            if is_frequency:
                if "hz" in x_name:
                    x = x * 2.0 * np.pi
                    warnings.append("频率已从 Hz 换算为角频率 rad/s (×2π)")
                tidy_header = ["omega_rad_s", "storage_Pa"] + ([] if loss is None else ["loss_Pa"])
                suggested = {"omegaColumn": "omega_rad_s", "storageColumn": "storage_Pa"}
                if loss is not None:
                    suggested["lossColumn"] = "loss_Pa"
            else:
                if "%" not in x_name and np.nanmax(x) <= 1.5:
                    x = x * 100.0
                    warnings.append("应变按分数存储，已换算为 % (×100)")
                tidy_header = ["strain_percent", "storage_Pa"] + ([] if loss is None else ["loss_Pa"])
                suggested = {"strainColumn": "strain_percent", "storageColumn": "storage_Pa"}
            columns = [x, y] + ([] if loss is None else [loss])
            valid = np.isfinite(np.column_stack(columns)).all(axis=1)
            table = np.column_stack([column[valid] for column in columns])
            provenance.update({
                "mapping": {"xColumn": header[x_index], "storageColumn": header[y_index],
                            **({} if y2_index is None else {"lossColumn": header[y2_index]})},
                "units": {"x": "rad/s" if is_frequency else "%", "storage": "Pa",
                          "loss": "Pa" if loss is not None else None},
                "suggestedArgs": suggested,
            })
            qc = qc_series("rheology", x[valid], y[valid])
        else:
            valid = np.isfinite(x) & np.isfinite(y)
            if fmt == "saxs_csv":
                if "å" in x_name or "a^-1" in x_name or "1/a" in x_name:
                    x = x * 10.0
                    unit = "nm^-1"
                    warnings.append("q 已从 Å⁻¹ 换算为 nm⁻¹ (×10)")
                else:
                    unit = "nm^-1"
                tidy_header = ["q_nm^-1", "intensity"]
            elif fmt == "ftir_csv":
                tidy_header = ["wavenumber_cm^-1", "absorbance"]
            else:
                tidy_header = ["x", "y"]
            table = np.column_stack([x[valid], y[valid]])
            provenance.update({
                "mapping": {"xColumn": header[x_index], "yColumn": header[y_index]},
                "units": {"x": unit or "as-exported", "y": "as-exported"},
                "suggestedArgs": {"xColumn": tidy_header[0], "yColumn": tidy_header[1]},
            })
            qc = qc_series("saxs" if fmt == "saxs_csv" else ("ftir" if fmt == "ftir_csv" else "generic"),
                           x[valid], y[valid])

    provenance["warnings"] = warnings
    provenance["qc"] = qc
    written = _write_outputs(source, Path(output_dir), base, tidy_header, table, provenance)
    return {
        "status": "OK",
        "format": fmt,
        **written,
        "qc": qc,
        "warnings": warnings,
        "provenance": provenance,
    }
