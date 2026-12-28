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


def _header_and_rows(text: str, delimiter: str) -> tuple[list[str], list[list[float]], list[dict[str, object]]]:
    lines = text.splitlines()
    header: list[str] | None = None
    rows: list[list[float]] = []
    anomalies: list[dict[str, object]] = []
    skipped_non_numeric: list[dict[str, object]] = []
    skipped_non_numeric_total = 0
    for line_number, line in enumerate(lines, start=1):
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
            skipped_non_numeric_total += 1
            if len(skipped_non_numeric) < 8:
                bad_columns = [index + 1 for index, value in enumerate(parsed)
                               if value is None and cells[index].strip()]
                skipped_non_numeric.append({
                    "line": line_number,
                    "badValueColumns": bad_columns,
                    "sample": stripped[:160],
                })
            continue
        rows.append(parsed)
    if header is None:
        raise ValueError("no tabular data found")
    if skipped_non_numeric_total:
        anomalies.append({
            "kind": "nonNumericCells",
            "count": skipped_non_numeric_total,
            "detail": "rows with fewer than 2 numeric cells (e.g. corrupted Excel time strings like [h]:mm:ss) were dropped",
            "examples": skipped_non_numeric,
        })
    width = len(header)
    clean: list[list[float]] = []
    dropped_short = 0
    for row in rows:
        if len(row) >= width:
            clean.append(row[:width])
        else:
            dropped_short += 1
    if dropped_short:
        anomalies.append({
            "kind": "raggedRows",
            "count": dropped_short,
            "detail": "rows shorter than the header were dropped",
        })
    return header, clean, anomalies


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
    """Best-effort vendor/format identification from the leading lines."""
    lines = text.splitlines()
    # Netzsch files may carry 30+ lines of `#KEY:VALUE` preamble before the
    # `##Temp./°C;...` header; scan far enough to find the real header.
    head_lines = lines[:80]
    head = "\n".join(head_lines).lower()
    # Zenodo/Mendeley re-exports quote every cell, so the structural `##`
    # marker may carry a leading quote; compare on the unquoted view.
    plain = head.replace('"', "")
    hash_header = next((line.strip().strip('"') for line in lines[:160]
                        if line.strip().strip('"').startswith("##")), "")
    hash_lower = hash_header.lower()
    has_hash_header = hash_header != ""
    has_mass = "mass" in plain or "weight" in plain
    # DMA before DSC: Proteus DMA exports share the `##` header shape with DSC.
    dma_columns = (
        ("e'" in plain or "e′" in plain or "storage modulus" in plain)
        and ("tan" in plain or "e''" in plain or "e″" in plain or "loss modulus" in plain)
    )
    if dma_columns and ("temp" in plain or "temperature" in plain):
        return "netzsch_dma" if has_hash_header else "ta_dma"
    # TGA before DSC: `##`-style Netzsch TGA exports (Temp.; Time; Mass%; DTG)
    # share the `##Temp.` header shape with DSC and were misrouted to DSC,
    # which then picked the Time column as heat flow.
    if has_hash_header and ("temp" in hash_lower or "temperature" in hash_lower):
        if "mass" in hash_lower or "weight" in hash_lower:
            return "tga_csv"
        if "integral" in hash_lower:
            return "netzsch_dsc_iso"
        return "netzsch_dsc"
    if "spherulite" in head and "radius" in head:
        return "sgr_table"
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
    lines = [",".join(str(name) for name in header)]

    def _format_cell(value: object) -> str:
        if isinstance(value, str):
            return value.replace(",", " ")
        if isinstance(value, (int, float, np.integer, np.floating)):
            number = float(value)
            return f"{number:.10g}" if math.isfinite(number) else ""
        return ""

    for row in table:
        lines.append(",".join(_format_cell(v) for v in row))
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
    heating_rate_c_per_min: float | None = None,
    x_column: str | None = None,
    y_column: str | None = None,
    sheet_name: str | None = None,
    name: str | None = None,
) -> dict[str, object]:
    """Convert one vendor export into a tidy CSV + provenance sidecar.

    @param path - source export (read-only).
    @param output_dir - directory for ``<name>_tidy.csv`` and ``<name>_import.json``.
    @param kind - auto | netzsch_dsc | netzsch_dsc_iso | ta_dsc | netzsch_dma |
    ta_dma | tga_csv | sgr_table | zwick_tensile | instron_tensile |
    rheology_csv | ftir_csv | saxs_csv | generic_csv.
    @param gauge_length_mm - tensile gauge length, required for force/displacement exports.
    @param area_mm2 - tensile cross-section, required for force exports.
    @param sample_mass_mg - recorded in provenance; DSC units are not converted.
    @param heating_rate_c_per_min - TGA ramp rate; used to synthesize time/DTG
    when a 2-column TGA export omits them (inferred from the filename if omitted).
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
    header, rows, parse_anomalies = _header_and_rows(text, delimiter)
    if not rows:
        raise ValueError("no numeric rows found")
    warnings: list[str] = []
    anomalies: list[dict[str, object]] = list(parse_anomalies)
    if encoding not in ("utf-8", "utf-8-sig", "xlsx"):
        anomalies.append({
            "kind": "nonUtf8Encoding",
            "encoding": encoding,
            "detail": "vendor export was not UTF-8; decoded with %s (e.g. °C bytes)" % encoding,
        })
    duplicate_headers: dict[str, int] = {}
    for column_name in header:
        key = _norm(column_name)
        duplicate_headers[key] = duplicate_headers.get(key, 0) + 1
    repeated = {key: count for key, count in duplicate_headers.items() if count > 1}
    if repeated:
        anomalies.append({
            "kind": "duplicateColumnNames",
            "columns": repeated,
            "detail": "identical header names repeated; columns are preserved with _1.._N suffixes",
        })
    missing_cells: dict[str, int] = {}
    for row in rows:
        for column_index, value in enumerate(row):
            if value is None and column_index < len(header):
                missing_cells[header[column_index]] = missing_cells.get(header[column_index], 0) + 1
    if missing_cells:
        anomalies.append({
            "kind": "missingCells",
            "byColumn": missing_cells,
            "detail": "empty or non-numeric cells were kept as missing (NaN) inside retained rows",
        })
    data_sample = "\n".join(line for line in text.splitlines()[:200] if not line.lstrip().startswith("#"))
    decimal_style = "comma" if delimiter != "," and re.search(r"\d,\d", data_sample) else "point"
    preamble_mass: float | None = None
    mass_match = re.search(r"#\s*SAMPLE MASS\s*/mg\s*:\s*([0-9]+(?:[.,][0-9]+)?)",
                           "\n".join(text.splitlines()[:120]), re.IGNORECASE)
    if mass_match:
        try:
            preamble_mass = float(mass_match.group(1).replace(",", "."))
        except ValueError:
            preamble_mass = None
    inferred_rate: float | None = None
    rate_match = re.search(r"(\d+(?:[.,]\d+)?)\s*o\s*c\s*min", source.stem, re.IGNORECASE)
    if rate_match:
        try:
            inferred_rate = float(rate_match.group(1).replace(",", "."))
        except ValueError:
            inferred_rate = None
    base = name or source.stem
    provenance: dict[str, object] = {
        "sourcePath": str(source.resolve()),
        "sourceBytes": source.stat().st_size,
        "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "format": fmt,
        "detectedFormat": detected,
        "encoding": encoding,
        "delimiter": {"\t": "tab", ";": "semicolon", ",": "comma"}.get(delimiter, delimiter),
        "separator": {"\t": "tab", ";": "semicolon", ",": "comma"}.get(delimiter, delimiter),
        "decimalStyle": decimal_style,
        "sourceHeader": header,
        **({} if excel_sheet is None else {
            "excel": {"sheet": excel_sheet, "sheets": excel_sheets},
        }),
        **({} if preamble_mass is None else {"preamble": {"sampleMassMg": preamble_mass}}),
        **({} if inferred_rate is None else {"filenameHeatingRateCPerMin": inferred_rate}),
    }

    if fmt in ("netzsch_dsc", "ta_dsc", "netzsch_dsc_iso"):
        if x_column is not None:
            x_index = header.index(x_column) if x_column in header else -1
        else:
            mapping = _columns(header, rows, [("x", _TEMPERATURE_ALIASES)])
            x_index = mapping.get("x", -1)
        if x_index < 0:
            raise ValueError(f"temperature column not found; header: {header}")
        time_index = -1
        integral_index = -1
        for index, name in enumerate(header):
            if index == x_index:
                continue
            norm_name = _norm(name)
            if time_index < 0 and re.search(r"\btime\b", norm_name):
                time_index = index
            elif integral_index < 0 and "integral" in norm_name:
                integral_index = index
        hf_indices = [
            i for i, h in enumerate(header)
            if i not in (x_index, time_index, integral_index)
            and not _matches(h, ("sensit", "uv/mw", "temp", "time"))
            and _matches(h, _HEAT_FLOW_ALIASES)
        ]
        if y_column is not None:
            y_index = header.index(y_column) if y_column in header else -1
        else:
            y_index = hf_indices[-1] if hf_indices else (1 if len(header) > 1 else -1)
        if y_index < 0:
            raise ValueError(f"heat-flow column not found; header: {header}")
        if y_index in (x_index, time_index, integral_index):
            raise ValueError(f"heat-flow column resolves to a non-heat-flow column; header: {header}")
        if y_index not in hf_indices:
            hf_indices = sorted([*hf_indices, y_index])
        x = _numeric(rows, x_index)
        unit = _dsc_unit(header, y_index)
        hf_unit_name = unit.replace("/", "_per_")
        is_iso = fmt == "netzsch_dsc_iso" or integral_index >= 0

        tidy_header = ["temperature_C"]
        column_arrays = [x]
        suggested_args: dict[str, object] = {
            "temperatureColumn": "temperature_C",
            "heatFlowUnit": unit,
        }
        mapping: dict[str, object] = {
            "temperatureColumn": header[x_index],
        }
        units: dict[str, object] = {"temperature": "°C", "heatFlow": unit}

        if time_index >= 0:
            time_array = _numeric(rows, time_index)
            time_header_norm = _norm(header[time_index])
            time_unit = "min" if "min" in time_header_norm else (
                "s" if re.search(r"(^|[/\s_])s($|[/\s_])", time_header_norm) or "sec" in time_header_norm else "min")
            time_tidy = f"time_{time_unit}"
            tidy_header.append(time_tidy)
            column_arrays.append(time_array)
            mapping["timeColumn"] = header[time_index]
            units["time"] = time_unit
            suggested_args.update({"timeColumn": time_tidy, "timeUnit": time_unit})

        hf_columns: list[tuple[str, np.ndarray]] = []
        for position, column_index in enumerate(hf_indices):
            array = _numeric(rows, column_index)
            if len(hf_indices) == 1:
                tidy_name = f"heat_flow_{hf_unit_name}"
            else:
                tidy_name = f"heat_flow_{hf_unit_name}_{position + 1}"
            hf_columns.append((tidy_name, array))
            tidy_header.append(tidy_name)
            column_arrays.append(array)
            mapping[f"heatFlowColumn{position + 1}" if len(hf_indices) > 1 else "heatFlowColumn"] = header[column_index]
            if column_index == y_index:
                suggested_args["heatFlowColumn"] = tidy_name
        if len(hf_columns) > 1:
            suggested_args["allHeatFlowColumns"] = [name for name, _array in hf_columns]
            warnings.append(
                "检测到 %d 个同名热流列，已全部保留为 %s；suggestedArgs.heatFlowColumn 默认取最后一个（通常二次升温），"
                "可按需改用 allHeatFlowColumns 中的其他列。"
                % (len(hf_columns), ", ".join(name for name, _array in hf_columns)))
        elif fmt == "netzsch_dsc" and y_index != len(header) - 1 and not is_iso:
            warnings.append(
                "检测到多段扫描；选择的是 %s。通常第二段升温用于消除热历史。" % header[y_index])

        if integral_index >= 0:
            integral_array = _numeric(rows, integral_index)
            integral_header = header[integral_index]
            integral_is_pct = "%" in integral_header or "pct" in integral_header.lower()
            integral_tidy = "integral_pct" if integral_is_pct else "integral"
            tidy_header.append(integral_tidy)
            column_arrays.append(integral_array)
            mapping["integralColumn"] = integral_header
            units["integral"] = "%" if integral_is_pct else "as-exported"
            source_header_original = integral_header.strip()
            suggested_args["conversionColumn"] = integral_tidy
            suggested_args["integralHeader"] = source_header_original
            if time_index >= 0:
                suggested_args["isothermalCrystallization"] = {
                    "timeColumn": suggested_args.get("timeColumn"),
                    "conversionColumn": integral_tidy,
                    "timeUnit": suggested_args.get("timeUnit", "min"),
                }

        valid = np.isfinite(x)
        hf_finite = np.zeros_like(valid)
        for _name, array in hf_columns:
            hf_finite |= np.isfinite(array)
        valid &= hf_finite
        if not np.any(valid):
            raise ValueError("no finite temperature/heat-flow row found")
        table = np.column_stack([column[valid] for column in column_arrays])
        primary_array = next(array for name, array in hf_columns if name == suggested_args.get("heatFlowColumn"))
        sample_mass_suggested = sample_mass_mg if sample_mass_mg is not None else preamble_mass
        if sample_mass_suggested is not None:
            suggested_args["sampleMassMg"] = float(sample_mass_suggested)
        provenance.update({
            "mapping": mapping,
            "units": units,
            "suggestedArgs": suggested_args,
            **({} if integral_index < 0 else {
                "integral": {
                    "sourceHeader": header[integral_index],
                    "windowNote": header[integral_index],
                },
            }),
        })
        if is_iso and time_index >= 0:
            time_array = column_arrays[1]
            qc = qc_series("dsc_iso", time_array[valid], primary_array[valid])
        else:
            qc = qc_series("dsc", x[valid], primary_array[valid])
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
        dma_axis, dma_inverse = np.unique(x[valid], return_inverse=True)
        dma_counts = np.bincount(dma_inverse, minlength=dma_axis.size).astype(float)
        dma_storage = np.bincount(dma_inverse, weights=storage[valid], minlength=dma_axis.size) / dma_counts
        qc = qc_series("dma", dma_axis, dma_storage)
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
        time_index = next((i for i, h in enumerate(header)
                           if i not in (x_index, y_index) and "time" in _norm(h)), -1)
        dtg_index = next((i for i, h in enumerate(header)
                          if i not in (x_index, y_index, time_index) and "dtg" in _norm(h)), -1)
        x = _numeric(rows, x_index)
        y = _numeric(rows, y_index)
        mass_unit = "mg" if "mg" in _norm(header[y_index]) else "percent"
        mass_name = "mass_mg" if mass_unit == "mg" else "mass_percent"
        rate = heating_rate_c_per_min if heating_rate_c_per_min is not None else inferred_rate
        tidy_header = ["temperature_C", mass_name]
        column_arrays: list[np.ndarray] = [x, y]
        suggested_args: dict[str, object] = {
            "temperatureColumn": "temperature_C",
            "massColumn": mass_name,
            "massUnit": mass_unit,
        }
        mapping: dict[str, object] = {
            "temperatureColumn": header[x_index],
            "massColumn": header[y_index],
        }
        derived_columns: list[dict[str, object]] = []
        if time_index >= 0:
            time_array = _numeric(rows, time_index)
            time_header_norm = _norm(header[time_index])
            time_unit = "min" if "min" in time_header_norm else (
                "s" if "sec" in time_header_norm or re.search(r"(^|[/\s_])s($|[/\s_])", time_header_norm) else "min")
            time_tidy = f"time_{time_unit}"
            tidy_header.append(time_tidy)
            column_arrays.append(time_array)
            mapping["timeColumn"] = header[time_index]
            suggested_args.update({"timeColumn": time_tidy, "timeUnit": time_unit})
        if dtg_index >= 0:
            dtg_array = _numeric(rows, dtg_index)
            dtg_header_norm = _norm(header[dtg_index])
            dtg_is_min = "min" in dtg_header_norm or "%/min" in dtg_header_norm or "°c" not in dtg_header_norm
            if dtg_is_min:
                dtg_name = "dtg_percent_per_min" if mass_unit == "percent" else "dtg_mg_per_min"
            else:
                dtg_name = "dtg_percent_per_c" if mass_unit == "percent" else "dtg_mg_per_c"
            tidy_header.append(dtg_name)
            column_arrays.append(dtg_array)
            mapping["dtgColumn"] = header[dtg_index]
            suggested_args["dtgColumn"] = dtg_name
        if time_index < 0 and rate is not None and rate > 0:
            time_derived = (x - x[0]) / float(rate)
            tidy_header.append("time_min")
            column_arrays.append(time_derived)
            derived_columns.append({
                "name": "time_min",
                "method": "(temperature_C - T0) / heatingRateCPerMin",
                "heatingRateCPerMin": float(rate),
            })
            mapping["timeColumn"] = "(derived) time_min"
            suggested_args.update({"timeColumn": "time_min", "timeUnit": "min"})
            if dtg_index < 0:
                dtg_derived = np.gradient(y, time_derived)
                dtg_name = "dtg_percent_per_min" if mass_unit == "percent" else "dtg_mg_per_min"
                tidy_header.append(dtg_name)
                column_arrays.append(dtg_derived)
                derived_columns.append({
                    "name": dtg_name,
                    "method": "np.gradient(mass, time_min): numerical derivative of the exported mass column",
                })
                mapping["dtgColumn"] = "(derived) " + dtg_name
                suggested_args["dtgColumn"] = dtg_name
            warnings.append(
                "TGA export lacks Time/DTG; derived %s using heatingRateCPerMin=%g "
                "(numerical DTG is noisier than an instrument DTG column)."
                % ("time_min and numerical DTG" if dtg_index < 0 else "time_min", float(rate)))
        elif time_index < 0:
            warnings.append(
                "TGA export has no Time column and heatingRateCPerMin was neither provided nor inferred "
                "from the filename; time/DTG were not synthesized.")
        if rate is not None:
            suggested_args["heatingRateCPerMin"] = float(rate)
        valid = np.isfinite(x) & np.isfinite(y)
        table = np.column_stack([column[valid] for column in column_arrays])
        provenance.update({
            "mapping": mapping,
            "units": {
                "temperature": "°C",
                "mass": mass_unit,
                **({} if time_index < 0 and not (rate and rate > 0) else {"time": "min"}),
                **({} if dtg_index >= 0 or (rate and rate > 0 and time_index < 0) else {}),
            },
            "derivedColumns": derived_columns,
            "suggestedArgs": suggested_args,
        })
        qc = qc_series("tga", x[valid], y[valid])
    elif fmt == "sgr_table":
        if x_column is not None:
            time_index = header.index(x_column) if x_column in header else -1
        else:
            time_index = next((i for i, h in enumerate(header) if "time" in _norm(h)), 0)
        if y_column is not None:
            radius_index = header.index(y_column) if y_column in header else -1
        else:
            radius_index = next((i for i, h in enumerate(header) if "radius" in _norm(h)), 1)
        if time_index < 0 or radius_index < 0:
            raise ValueError(f"time/radius columns not found; header: {header}")
        time_array = _numeric(rows, time_index)
        radius_array = _numeric(rows, radius_index)
        stem = source.stem
        sample_match = re.match(r"^SGR[_-](.+?)(?:[_-]\d+(?:\.\d+)?oC)?$", stem, re.IGNORECASE)
        sample_label = sample_match.group(1) if sample_match else stem
        temp_match = re.search(r"(\d+(?:\.\d+)?)oC", stem, re.IGNORECASE)
        condition = f"{temp_match.group(1)}C" if temp_match else None
        sample_array = np.array([sample_label] * len(rows), dtype=object)
        valid = np.isfinite(time_array) & np.isfinite(radius_array)
        table = np.column_stack([
            np.array([sample_label] * int(valid.sum()), dtype=object),
            time_array[valid],
            radius_array[valid],
        ])
        tidy_header = ["sample", "time_min", "radius_um"]
        provenance.update({
            "mapping": {
                "sampleColumn": "(derived from filename)",
                "timeColumn": header[time_index],
                "radiusColumn": header[radius_index],
            },
            "units": {"time": "min", "radius": "µm"},
            "sample": sample_label,
            **({} if condition is None else {"condition": condition}),
            "suggestedArgs": {
                "sampleColumn": "sample",
                "timeColumn": "time_min",
                "radiusColumn": "radius_um",
                "timeUnit": "min",
                "reference": "PLA",
            },
        })
        qc = qc_series("sgr_table", time_array[valid], radius_array[valid])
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
    provenance["anomalies"] = anomalies
    provenance["columns"] = {"source": header, "tidy": tidy_header}
    provenance["qc"] = qc
    written = _write_outputs(source, Path(output_dir), base, tidy_header, table, provenance)
    return {
        "status": "OK",
        "format": fmt,
        **written,
        "qc": qc,
        "warnings": warnings,
        "anomalies": anomalies,
        "provenance": provenance,
    }
