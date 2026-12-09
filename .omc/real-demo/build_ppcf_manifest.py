"""Build the PP-CF fastpath manifest from the tidy conversion record."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

FIT_PEAKS = [1850, 1785, 1740, 1510, 1450, 1375]


def main() -> None:
    data = Path(sys.argv[1]).resolve()
    out = Path(sys.argv[2]).resolve()
    record = json.loads((data / 'prepare.json').read_text(encoding='utf-8'))
    curves: list[dict[str, object]] = []
    for item in record:
        path = item.get('file')
        if not path:
            continue
        relative = os.path.relpath(Path(path).resolve(), out.parent).replace('\\', '/')
        if item['kind'] == 'dsc':
            name = Path(path).stem
            sample = name.replace('_heating', '').replace('_cooling', '')
            if name.endswith('_heating'):
                curves.append({
                    'id': f'dsc_{sample}',
                    'kind': 'dsc',
                    'path': relative,
                    'x': 'temperature_C',
                    'y': 'heat_flow_W_g',
                    'args': {
                        'polymer': 'pp',
                        'heatingRateCPerMin': 10,
                        'sampleMassMg': 5.0,
                        'heatFlowUnit': 'W/g',
                    },
                })
            elif name.endswith('_cooling'):
                curves.append({
                    'id': f'tc_{sample}',
                    'kind': 'dsc',
                    'path': relative,
                    'x': 'temperature_C',
                    'y': 'heat_flow_W_g',
                    'args': {
                        'polymer': 'pp',
                        'heatingRateCPerMin': 10,
                        'sampleMassMg': 5.0,
                        'heatFlowUnit': 'W/g',
                        'endothermSign': 1,
                    },
                })
        elif item['kind'] == 'ftir':
            curves.append({
                'id': f'ftir_{Path(path).stem}',
                'kind': 'ftir',
                'path': relative,
                'x': 'wavenumber_cm-1',
                'y': 'absorbance',
                'args': {'peakCenters': FIT_PEAKS},
            })
        elif item['kind'] == 'tensile':
            curves.append({
                'id': f'tensile_{Path(path).stem}',
                'kind': 'tensile',
                'path': relative,
                'x': 'strain',
                'y': 'stress_MPa',
                'args': {'elasticWindow': [0.0005, 0.0025], 'yieldOffset': 0.002},
            })
    manifest = {
        'title': 'PP-CF vitrimer 论文复现：DSC 6 + FTIR 6 + 拉伸 30',
        'curves': curves,
        'report': {'generate': True, 'name': 'ppcf-fastpath', 'title': 'PP-CF vitrimer fastpath'},
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding='utf-8')
    print(json.dumps({kind: sum(1 for c in curves if c['kind'] == kind)
                      for kind in ('dsc', 'ftir', 'tensile')}))


if __name__ == '__main__':
    main()
