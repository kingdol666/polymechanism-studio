"""Build the ethylene-vitrimer fastpath manifest."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path


def main() -> None:
    data = Path(sys.argv[1]).resolve()
    out = Path(sys.argv[2]).resolve()
    record = json.loads((data / 'prepare.json').read_text(encoding='utf-8'))
    curves: list[dict[str, object]] = []
    for item in record:
        path = Path(item['file']).resolve()
        relative = os.path.relpath(path, out.parent).replace('\\', '/')
        if item['id'].startswith('dsc_'):
            curves.append({
                'id': item['id'], 'kind': 'dsc', 'path': relative,
                'x': 'temperature_C', 'y': 'heat_flow_W_g',
                'args': {'polymer': 'generic', 'heatingRateCPerMin': item['rate'],
                         'sampleMassMg': 5.0, 'heatFlowUnit': 'W/g'},
            })
        elif item['id'].startswith('waxs_'):
            curves.append({
                'id': item['id'], 'kind': 'saxs_pro', 'path': relative,
                'x': 'q_nm^-1', 'y': 'intensity',
                'args': {'op': 'peaks', 'qUnit': 'nm^-1', 'maxPeaks': 3},
            })
    manifest = {
        'title': 'Ethylene vitrimer crystallization: DSC 12 + WAXS peaks 8',
        'curves': curves,
        'report': {'generate': True, 'name': 'vitrimer-fastpath', 'title': 'Ethylene vitrimer crystallization'},
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding='utf-8')
    print(json.dumps({kind: sum(1 for c in curves if c['kind'] == kind) for kind in ('dsc', 'saxs_pro')}))


if __name__ == '__main__':
    main()
