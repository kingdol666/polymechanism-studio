"""Convert the PP-CF vitrimer Zenodo export into tidy CSVs for the app tools.

Raw layout:
  data/DSC/<sample>_{heating,cooling}.txt  Mettler fixed-width, decimal comma
  data/FTIR/<sample>.txt                   cm-1 / %T, tab, decimal comma
  data/Tensile/<sample>.txt                Zwick testXpert text, 5 specimens

The raw files are treated as untrusted data. Paths are passed as arguments and
this script is run with ``python -I`` from a different directory.
"""

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path


def _num(text: str) -> float:
    return float(text.strip().strip('"').replace(',', '.'))


def _unescape(line: str) -> str:
    # Zwick wraps each line in quotes and doubles inner quotes; stripping the
    # outer pair and un-doubling gives a normal CSV line.
    value = line.strip()
    if value.startswith('"') and value.endswith('"'):
        value = value[1:-1].replace('""', '"')
    return value


def _parse_zwick_rows(line: str) -> list[str]:
    value = line.strip()
    if '\t' in value:
        return [cell.strip() for cell in value.split('\t')]
    return next(csv.reader([_unescape(line)])) if value else []


def dsc(raw: Path, out: Path) -> list[dict[str, object]]:
    made: list[dict[str, object]] = []
    folder = out / 'dsc'
    folder.mkdir(parents=True, exist_ok=True)
    for source in sorted((raw / 'DSC').glob('*.txt')):
        lines = source.read_text(encoding='utf-8', errors='replace').splitlines()
        rows: list[tuple[float, float]] = []
        for line in lines:
            cells = line.split()
            if len(cells) < 5:
                continue
            try:
                temperature = _num(cells[3])
                heat_flow = _num(cells[2])
            except ValueError:
                continue
            rows.append((temperature, heat_flow))
        if len(rows) < 20:
            print(f'WARN dsc {source.name}: only {len(rows)} rows', file=sys.stderr)
            continue
        target = folder / f'{source.stem.replace("FTPO_301025_AMDSC_", "")}.csv'
        with target.open('w', encoding='utf-8', newline='') as handle:
            writer = csv.writer(handle)
            writer.writerow(['temperature_C', 'heat_flow_W_g'])
            for row in rows:
                writer.writerow([f'{row[0]:.6f}', f'{row[1]:.9g}'])
        made.append({'kind': 'dsc', 'file': str(target), 'source': str(source), 'rows': len(rows)})
    return made


def ftir(raw: Path, out: Path) -> list[dict[str, object]]:
    import math

    made: list[dict[str, object]] = []
    full_folder = out / 'ftir_full'
    roi_folder = out / 'ftir'
    full_folder.mkdir(parents=True, exist_ok=True)
    roi_folder.mkdir(parents=True, exist_ok=True)
    for source in sorted((raw / 'FTIR').glob('*.txt')):
        rows: list[tuple[float, float]] = []
        for line in source.read_text(encoding='latin-1', errors='replace').splitlines()[1:]:
            parts = line.split('\t')
            if len(parts) < 2:
                continue
            try:
                wavenumber = _num(parts[0])
                transmittance = _num(parts[1])
            except ValueError:
                continue
            if not math.isfinite(transmittance):
                continue
            clamped = min(max(transmittance, 0.01), 100.0)
            absorbance = -math.log10(clamped / 100.0)
            rows.append((wavenumber, absorbance))
        rows.sort(key=lambda row: row[0])
        if len(rows) < 20:
            print(f'WARN ftir {source.name}: only {len(rows)} rows', file=sys.stderr)
            continue
        name = source.stem.replace('FTPO_301025_AMFTIR_', '')
        for folder, subset in ((full_folder, rows), (roi_folder, [row for row in rows if 1300.0 <= row[0] <= 1900.0])):
            target = folder / f'{name}.csv'
            with target.open('w', encoding='utf-8', newline='') as handle:
                writer = csv.writer(handle)
                writer.writerow(['wavenumber_cm-1', 'absorbance'])
                for row in subset:
                    writer.writerow([f'{row[0]:.4f}', f'{row[1]:.8f}'])
        made.append({'kind': 'ftir', 'file': str(roi_folder / f'{name}.csv'),
                     'full': str(full_folder / f'{name}.csv'), 'source': str(source), 'rows': len(rows)})
    return made


def _geometry(lines: list[str], limit: int = 30) -> dict[str, tuple[float, float, float]]:
    for index, line in enumerate(lines[:limit]):
        header = _parse_zwick_rows(line) if line.strip() else []
        if len(header) >= 3 and header[0].lower() == 'name' and 'thickness' in header[1].lower():
            geometry: dict[str, tuple[float, float, float]] = {}
            for candidate in lines[index + 2:]:
                cells = _parse_zwick_rows(candidate) if candidate.strip() else []
                if len(cells) < 4 or not cells[0]:
                    if geometry:
                        break
                    continue
                try:
                    geometry[cells[0]] = (_num(cells[1]), _num(cells[2]), _num(cells[3]))
                except ValueError:
                    continue
            if geometry:
                return geometry
    raise ValueError('geometry block not found')


def _summary(lines: list[str]) -> dict[str, list[dict[str, object]]]:
    specimens: list[dict[str, object]] = []
    averages: list[dict[str, object]] = []
    in_table = False
    for line in lines:
        cells = _parse_zwick_rows(line) if line.strip() else []
        if len(cells) >= 5 and cells[0].lower() == 'name' and 'e modul' in cells[1].lower():
            in_table = True
            continue
        if not in_table:
            continue
        if not cells:
            continue
        if cells[0].lower() in ('parameter', 'unit'):
            continue
        try:
            values = {
                'material': cells[0],
                'modulus_gpa': _num(cells[1]),
                'uts_mpa': _num(cells[2]),
                'strain_strength_pct': _num(cells[3]),
                'strain_break_pct': _num(cells[4]),
            }
        except (ValueError, IndexError):
            continue
        if cells[0].lower() in ('average', 'totalaverage'):
            averages.append(values)
        elif cells[0].lower() not in ('standard deviation', 'totalstandard deviation'):
            specimens.append(values)
    return {'specimens': specimens, 'averages': averages}


def _data_blocks(
    lines: list[str], geometry: dict[str, tuple[float, float, float]],
) -> list[tuple[str, list[tuple[float, float]]]]:
    blocks: list[tuple[str, list[tuple[float, float]]]] = []
    current: list[tuple[float, float]] | None = None
    label = ''
    gauge = next(iter(geometry.values()))[2]
    last_text = ''
    for line in lines:
        cells = _parse_zwick_rows(line) if line.strip() else []
        if cells and cells[0].lower() == 'time':
            if current is not None:
                blocks.append((label, current))
            label = last_text
            gauge = geometry.get(label, next(iter(geometry.values())))[2]
            current = []
            continue
        if current is None:
            if cells and cells[0]:
                last_text = cells[0]
            continue
        if len(cells) < 4:
            if len(current) > 10:
                blocks.append((label, current))
                current = None
            continue
        try:
            force = _num(cells[1])
            extension = _num(cells[2])
        except ValueError:
            continue
        current.append((extension / gauge, force))
    if current is not None and len(current) > 10:
        blocks.append((label, current))
    return blocks


def tensile(raw: Path, out: Path) -> list[dict[str, object]]:
    made: list[dict[str, object]] = []
    folder = out / 'tensile'
    folder.mkdir(parents=True, exist_ok=True)
    for source in sorted((raw / 'Tensile').glob('*.txt')):
        text = source.read_text(encoding='cp1250', errors='replace').replace('PPV-0,5', 'PPV-0.5')
        lines = text.splitlines()
        geometry = _geometry(lines)
        blocks = _data_blocks(lines, geometry)
        label = source.stem.replace('FTPO_301025_AMTensile_', '')
        made.append({
            'kind': 'tensile', 'file': None, 'source': str(source),
            'label': label, 'geometry': geometry, 'blocks': len(blocks),
            'summary': _summary(lines),
        })
        for number, (material, block) in enumerate(blocks, 1):
            thickness, width, gauge = geometry.get(material, next(iter(geometry.values())))
            area = thickness * width
            target = folder / f'{label}_s{number}.csv'
            with target.open('w', encoding='utf-8', newline='') as handle:
                writer = csv.writer(handle)
                writer.writerow(['strain', 'stress_MPa'])
                for strain, force in block:
                    writer.writerow([f'{strain:.8f}', f'{force / area:.8f}'])
            made.append({'kind': 'tensile', 'file': str(target), 'source': str(source),
                         'label': f'{label}_s{number}', 'material': material, 'rows': len(block),
                         'area_mm2': area, 'gauge_mm': gauge})
    return made


def main() -> None:
    raw = Path(sys.argv[1]).resolve()
    out = Path(sys.argv[2]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    made: list[dict[str, object]] = []
    made.extend(dsc(raw, out))
    made.extend(ftir(raw, out))
    made.extend(tensile(raw, out))
    (out / 'prepare.json').write_text(json.dumps(made, indent=2, ensure_ascii=False), encoding='utf-8')
    print(json.dumps({
        'dsc': sum(1 for item in made if item['kind'] == 'dsc' and item.get('file')),
        'ftir': sum(1 for item in made if item['kind'] == 'ftir' and item.get('file')),
        'tensile': sum(1 for item in made if item['kind'] == 'tensile' and item.get('file')),
    }))


if __name__ == '__main__':
    main()
