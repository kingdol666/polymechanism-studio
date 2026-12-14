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
import zipfile
import xml.etree.ElementTree as ET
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
_STORAGE_ALIASES = ("g'", "g′", "storage modulus", "speichermodul", "e'", "e′")
_LOSS_ALIASES = ("g''", "g″", "loss modulus", "verlustmodul", "e''", "e″")
_TAN_DELTA_ALIASES = ("tan delta", "tan δ", "tanδ", "tan d", "tan(d)", "loss factor",
                      "verlustfaktor", "damping factor", "dämpfungsfaktor")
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


_XLSX_NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}
#: Defense-in-depth cap for one workbook XML part (worksheets are untrusted).
_MAX_XML_BYTES = 64 * 1024 * 1024


def _read_part(archive: zipfile.ZipFile, name: str) -> bytes:
    """Decompress one workbook XML part only after its declared size is safe."""
    info = archive.getinfo(name)
    if info.file_size > _MAX_XML_BYTES:
        raise ValueError("workbook XML part exceeds 64 MiB (declared size); refuse to parse")
    data = archive.read(name)
    if len(data) > _MAX_XML_BYTES:
        raise ValueError("workbook XML part exceeds 64 MiB after decompression; refuse to parse")
    return data


def _xml_root(data: bytes, declared_size: int | None = None) -> ET.Element:
    """Parse workbook XML without DTD/entity support.

    ``ElementTree`` expands internal entities, so an untrusted .xlsx could
    exhaust memory ("billion laughs"). We have no defusedxml dependency in the
    packaged runtime; rejecting every DOCTYPE/ENTITY declaration before parsing
    and capping the part size (declared zip size *and* decompressed bytes)
    closes that vector for the workbook grammar we use.
    """
    if declared_size is not None and declared_size > _MAX_XML_BYTES:
        raise ValueError("workbook XML part exceeds 64 MiB (declared size); refuse to parse")
    if len(data) > _MAX_XML_BYTES:
        raise ValueError("workbook XML part exceeds 64 MiB; refuse to parse")
    lowered = data.lower()
    if b"<!doctype" in lowered or b"<!entity" in lowered:
        raise ValueError("workbook XML contains a DTD/entity declaration; refuse to parse")
    return ET.fromstring(data)


def _xlsx_sheets(path: Path) -> list[tuple[str, str]]:
    """List (sheet name, zip target) pairs from an .xlsx workbook."""
    with zipfile.ZipFile(path) as archive:
        workbook = _xml_root(_read_part(archive, "xl/workbook.xml"))
        relations = _xml_root(_read_part(archive, "xl/_rels/workbook.xml.rels"))
        targets = {node.get("Id"): node.get("Target") or "" for node in relations}
        sheets: list[tuple[str, str]] = []
        node = workbook.find("m:sheets", _XLSX_NS)
        for sheet in ([] if node is None else node):
            name = sheet.get("name") or f"sheet{len(sheets) + 1}"
            target = targets.get(sheet.get(f"{{{_XLSX_NS['r']}}}id"), "")
            if target.startswith("/"):
                target = target.lstrip("/")
            elif not target.startswith("xl/"):
                target = "xl/" + target
            sheets.append((name, target))
        return sheets


def _xlsx_text(path: Path, sheet_name: str | None = None) -> tuple[str, str, list[str]]:
    """Render one worksheet as tab-separated text (stdlib zip + XML only).

    Cell values are the cached values Excel wrote (formulas are not evaluated).
    Selecting a sheet is explicit: the default is the first sheet and the
    provenance records every available name so the caller can retry.
    """
    with zipfile.ZipFile(path) as archive:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in archive.namelist():
            root = _xml_root(_read_part(archive, "xl/sharedStrings.xml"))
            for item in root.findall("m:si", _XLSX_NS):
                shared.append("".join(node.text or "" for node in item.iter(
                    f"{{{_XLSX_NS['m']}}}t")))
        sheets = _xlsx_sheets(path)
        if not sheets:
            raise ValueError("workbook has no worksheets")
        available = [name for name, _target in sheets]
        chosen = sheets[0]
        if sheet_name is not None and sheet_name != "":
            match = next((entry for entry in sheets if entry[0] == sheet_name), None)
            if match is None:
                raise ValueError(
                    "sheet %r not found; available: %s" % (sheet_name, ", ".join(available)))
            chosen = match
        root = _xml_root(_read_part(archive, chosen[1]))
        rows: list[list[str]] = []
        data = root.find("m:sheetData", _XLSX_NS)
        for row in ([] if data is None else data):
            cells: dict[int, str] = {}
            for cell in row.findall("m:c", _XLSX_NS):
                ref = cell.get("r") or ""
                match = re.match(r"([A-Z]+)", ref)
                if match is None:
                    continue
                column = 0
                for letter in match.group(1):
                    column = column * 26 + (ord(letter) - ord("A") + 1)
                kind = cell.get("t")
                raw = cell.find("m:v", _XLSX_NS)
                text = "" if raw is None or raw.text is None else raw.text
                if kind == "s" and text != "":
                    index = int(text)
                    value = shared[index] if 0 <= index < len(shared) else ""
                elif kind == "inlineStr":
                    inline = cell.find("m:is", _XLSX_NS)
                    value = "" if inline is None else "".join(
                        node.text or "" for node in inline.iter(f"{{{_XLSX_NS['m']}}}t"))
                else:
                    value = text
                cells[column - 1] = str(value).replace("\t", " ")
            rows.append([] if not cells else [cells.get(i, "") for i in range(max(cells) + 1)])
    header_index = next((i for i, row in enumerate(rows) if any(cell.strip() for cell in row)), None)
    if header_index is None:
        raise ValueError("worksheet is empty")
    body = ["\t".join(row) for row in rows[header_index:] if any(cell.strip() for cell in row)]
    return "\n".join(body), chosen[0], available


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
        unquoted = stripped.strip('"')
        if unquoted.startswith("##"):
            stripped = unquoted[2:]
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


def _modulus_scale(header: list[str], column: int) -> tuple[float, str | None]:
    """MPa scale factor for one modulus column, inferred from its header."""
    name = _norm(header[column]) if 0 <= column < len(header) else ""
    if "gpa" in name:
        return 1.0e3, "GPa -> MPa (x1000)"
    if "kpa" in name:
        return 1.0e-3, "kPa -> MPa (/1000)"
    if "mpa" in name:
        return 1.0, None
    if re.search(r"\bpa\b", name) or "/pa" in name:
        return 1.0e-6, "Pa -> MPa (/1e6)"
    return 1.0, None


def detect_format(path: Path, text: str) -> str:
    """Best-effort vendor/format identification from the first lines."""
    head = "\n".join(text.splitlines()[:12]).lower()
    # Zenodo/Mendeley re-exports quote every cell, so the structural `##`
    # marker may carry a leading quote; compare on the unquoted view.
    plain = head.replace('"', "")
    has_hash_header = plain.lstrip().startswith("##")
    has_mass = "mass" in plain or "weight" in plain
    # DMA before DSC: Proteus DMA exports share the `##` header shape with DSC.
    dma_columns = (
        ("e'" in head or "e′" in head or "storage modulus" in head)
        and ("tan" in head or "e''" in head or "e″" in head or "loss modulus" in head)
    )
    if dma_columns and ("temp" in head or "temperature" in head):
        return "netzsch_dma" if has_hash_header else "ta_dma"
    # TGA before DSC: `##`-style Netzsch TGA exports (Temp.; Time; Mass%; DTG)
    # share the `##Temp.` header shape with DSC and were misrouted to DSC,
    # which then picked the Time column as heat flow.
    if has_hash_header and ("temp" in plain or "temperature" in plain) and has_mass:
        return "tga_csv"
    if has_hash_header and ("temp" in plain or "temperature" in plain):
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
    sheet_name: str | None = None,
    name: str | None = None,
) -> dict[str, object]:
    """Convert one vendor export into a tidy CSV + provenance sidecar.

    @param path - source export (read-only).
    @param output_dir - directory for ``<name>_tidy.csv`` and ``<name>_import.json``.
    @param kind - auto | netzsch_dsc | ta_dsc | netzsch_dma | ta_dma | tga_csv |
    zwick_tensile | instron_tensile | rheology_csv | ftir_csv | saxs_csv | generic_csv.
    @param gauge_length_mm - tensile gauge length, required for force/displacement exports.
    @param area_mm2 - tensile cross-section, required for force exports.
    @param sample_mass_mg - recorded in provenance; DSC units are not converted.
    @param x_column / y_column - explicit header names (override aliases).
    @param sheet_name - .xlsx worksheet name (default: first sheet; the error
    lists every available sheet).
    @param name - output basename (default: source stem).
    """
    source = Path(path)
    if not source.is_file():
        raise ValueError(f"instrument file not found: {source}")
    suffix = source.suffix.lower()
    excel_sheet: str | None = None
    excel_sheets: list[str] = []
    if suffix in (".xlsx", ".xlsm"):
        text, excel_sheet, excel_sheets = _xlsx_text(source, sheet_name)
        encoding = "xlsx"
    elif suffix == ".xls":
        raise ValueError(
            "旧版 .xls (BIFF) 需要 xlrd，未随运行时分发；请在 Excel/LibreOffice 中另存为 .xlsx 或 CSV 后重试")
    else:
        text, encoding = _read_text(source)
        if suffix == ".dm8d" and ("\x00" in text[:2048]
                                  or "temp" not in text[:2048].lower()):
            raise ValueError(
                ".dm8d 是 Netzsch 二进制格式，无法直接解析；请在 Proteus 中导出为 "
                "ASCII/TXT（含 Temp./°C、E'/MPa、E''/MPa、tan delta 列）后重试")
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
        **({} if excel_sheet is None else {
            "excel": {"sheet": excel_sheet, "sheets": excel_sheets},
        }),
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
    elif fmt in ("netzsch_dma", "ta_dma"):
        if x_column is not None:
            x_index = header.index(x_column) if x_column in header else -1
        else:
            x_index = _columns(header, rows, [("x", _TEMPERATURE_ALIASES)]).get("x", -1)
        if x_index < 0:
            raise ValueError(f"temperature column not found; header: {header}")
        storage_index = -1
        loss_index = -1
        tan_index = -1
        for index, name in enumerate(header):
            if index == x_index:
                continue
            if storage_index < 0 and not _matches(name, _LOSS_ALIASES) \
                    and not _matches(name, _TAN_DELTA_ALIASES) \
                    and _matches(name, _STORAGE_ALIASES):
                storage_index = index
            elif loss_index < 0 and _matches(name, _LOSS_ALIASES):
                loss_index = index
            elif tan_index < 0 and _matches(name, _TAN_DELTA_ALIASES):
                tan_index = index
        if storage_index < 0:
            raise ValueError(f"storage-modulus column not found; header: {header}")
        x = _numeric(rows, x_index)
        storage = _numeric(rows, storage_index)
        storage_scale, storage_note = _modulus_scale(header, storage_index)
        loss = None if loss_index < 0 else _numeric(rows, loss_index)
        tan = None if tan_index < 0 else _numeric(rows, tan_index)
        loss_scale, loss_note = (1.0, None) if loss_index < 0 else _modulus_scale(header, loss_index)
        storage = storage * storage_scale
        if loss is not None:
            loss = loss * loss_scale
        columns = [x, storage] + ([] if loss is None else [loss]) + ([] if tan is None else [tan])
        valid = np.isfinite(np.column_stack(columns)).all(axis=1)
        tidy_header = ["temperature_C", "storage_MPa"]
        if loss is not None:
            tidy_header.append("loss_MPa")
        if tan is not None:
            tidy_header.append("tan_delta")
        table = np.column_stack([column[valid] for column in columns])
        if storage_note is not None:
            warnings.append("储能模量单位已换算：" + storage_note)
        if loss_note is not None:
            warnings.append("损耗模量单位已换算：" + loss_note)
        provenance.update({
            "mapping": {
                "temperatureColumn": header[x_index],
                "storageColumn": header[storage_index],
                **({} if loss_index < 0 else {"lossColumn": header[loss_index]}),
                **({} if tan_index < 0 else {"tanDeltaColumn": header[tan_index]}),
            },
            "units": {
                "temperature": "°C",
                "storage": "MPa",
                **({} if loss is None else {"loss": "MPa"}),
                **({} if tan is None else {"tanDelta": "1"}),
            },
            "suggestedArgs": {
                "temperatureColumn": "temperature_C",
                "storageColumn": "storage_MPa",
                **({} if loss is None else {"lossColumn": "loss_MPa"}),
                **({} if tan is None else {"tanDeltaColumn": "tan_delta"}),
            },
        })
        if tan is None and loss is None:
            warnings.append("导出既无 E'' 也无 tanδ：pm_dma_analyze 只能用 E′ 拐点估计 Tg，误差大")
        qc = qc_series("dma", x[valid], storage[valid])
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
