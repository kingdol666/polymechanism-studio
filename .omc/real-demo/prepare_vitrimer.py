"""Convert the ethylene-vitrimer figure data into tidy CSVs for the app tools."""

from __future__ import annotations

import csv
import json
import math
import sys
from pathlib import Path

DAYS = ['1', '2', '5', '10']
STATES = ['melt', '1 day', '150 days', 'annealed']
RATES = {'FigA1a.csv': 1, 'FigA1b.csv': 5, 'FigA1c.csv': 20}


def _rows(path: Path) -> list[list[str]]:
    return list(csv.reader(path.read_text(encoding='utf-8', errors='replace').splitlines()))


def _write(path: Path, header: list[str], rows: list[tuple[float, ...]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('w', encoding='utf-8', newline='') as handle:
        writer = csv.writer(handle)
        writer.writerow(header)
        for row in rows:
            writer.writerow([f'{value:.10g}' for value in row])


def dsc(raw: Path, out: Path) -> list[dict[str, object]]:
    made: list[dict[str, object]] = []
    for filename, rate in RATES.items():
        rows = _rows(raw / filename)
        for block, day in enumerate(DAYS):
            points: list[tuple[float, float]] = []
            for row in rows[3:]:
                try:
                    temperature = float(row[block * 2])
                    heat_flow = float(row[block * 2 + 1])
                except (ValueError, IndexError):
                    continue
                if math.isfinite(temperature) and math.isfinite(heat_flow):
                    points.append((temperature, heat_flow))
            target = out / 'dsc' / f'C10_{rate}C_{day}d.csv'
            _write(target, ['temperature_C', 'heat_flow_W_g'], points)
            made.append({'id': f'dsc_C10_{rate}C_{day}d', 'file': str(target), 'rate': rate,
                         'day': day, 'points': len(points)})
    return made


def waxs(raw: Path, out: Path) -> list[dict[str, object]]:
    made: list[dict[str, object]] = []
    for filename, sample in (('Fig3a.csv', 'C10'), ('Fig3b.csv', 'C12')):
        rows = _rows(raw / filename)
        blocks: list[tuple[str, list[tuple[float, float]]]] = []
        if filename == 'Fig3a.csv':
            for block, state in enumerate(STATES):
                points = []
                for row in rows[2:]:
                    try:
                        q = float(row[block * 2])
                        intensity = float(row[block * 2 + 1])
                    except (ValueError, IndexError):
                        continue
                    if math.isfinite(q) and math.isfinite(intensity) and q > 0:
                        points.append((q, intensity))
                blocks.append((state, points))
        else:
            for block, (q_col, i_col, state) in enumerate(((0, 1, 'melt'), (2, 3, '1 day'), (2, 4, '150 days'), (2, 5, 'annealed'))):
                points = []
                for row in rows[2:]:
                    try:
                        q = float(row[q_col])
                        intensity = float(row[i_col])
                    except (ValueError, IndexError):
                        continue
                    if math.isfinite(q) and math.isfinite(intensity) and q > 0:
                        points.append((q, intensity))
                blocks.append((state, points))
        for state, points in blocks:
            high_q = [(q, intensity) for q, intensity in points if q >= 10.0]
            target = out / 'waxs' / f'{sample}_{state.replace(" ", "_")}.csv'
            _write(target, ['q_nm^-1', 'intensity'], high_q)
            made.append({'id': f'waxs_{sample}_{state}', 'file': str(target), 'sample': sample,
                         'state': state, 'points': len(high_q)})
    return made


def avrami(raw: Path, out: Path) -> list[dict[str, object]]:
    made: list[dict[str, object]] = []
    for filename, sample in (('Fig2a.csv', 'C10'), ('Fig2b.csv', 'C12')):
        rows = _rows(raw / filename)
        points: list[tuple[float, float]] = []
        for row in rows[2:]:
            try:
                time_s = float(row[0])
                crystallinity = float(row[1])
            except (ValueError, IndexError):
                continue
            if math.isfinite(time_s) and math.isfinite(crystallinity):
                points.append((time_s, crystallinity))
        filtered = [(time_s, value) for time_s, value in points if 0.05 < value < 0.85]
        target = out / 'avrami' / f'{sample}.csv'
        _write(target, ['time_s', 'crystallinity'], filtered)
        made.append({'id': f'avrami_{sample}', 'file': str(target), 'sample': sample,
                     'points': len(filtered), 'total': len(points)})
    return made


def main() -> None:
    raw = Path(sys.argv[1]).resolve()
    out = Path(sys.argv[2]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    made = dsc(raw, out) + waxs(raw, out) + avrami(raw, out)
    (out / 'prepare.json').write_text(json.dumps(made, indent=2, ensure_ascii=False), encoding='utf-8')
    print(json.dumps({
        'dsc': sum(1 for item in made if item['id'].startswith('dsc_')),
        'waxs': sum(1 for item in made if item['id'].startswith('waxs_')),
        'avrami': sum(1 for item in made if item['id'].startswith('avrami_')),
    }))


if __name__ == '__main__':
    main()
