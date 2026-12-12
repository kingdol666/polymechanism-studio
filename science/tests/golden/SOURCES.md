# Golden regression fixtures — sources and coverage

These are small, curated subsets of open datasets, committed so `verify:golden`
runs offline in CI. They are regression fixtures, not a new truth claim: the
expectations in `manifest.json` are the 2.6.0 tool outputs with fixed
tolerances, so any analyser drift fails the gate. The independent paper
validation (22 DSC samples, 110 tensile curves) is documented in
`docs/polymechanism/acceptance/2026-11-30-characterization-suite-2.6.md`.

## Sources

| Files | Dataset | Paper | License |
| --- | --- | --- | --- |
| `dsc_PLA_AM_h2.csv`, `dsc_10PN_AM_h2.csv`, `dsc_20PN_CR_h2.csv`, `tt_PLA_AM_1.csv`, `tt_10PN_AM_1.csv`, `tt_20PN_CR_1.csv` | Zenodo [18979413](https://zenodo.org/records/18979413) — PLA + pine/fir needle composites, Netzsch DSC and Zwick tensile raw exports | Cellulose 2025, DOI [10.1007/s10570-025-06798-z](https://doi.org/10.1007/s10570-025-06798-z) | CC-BY-4.0 |
| `waxs_nail_meridional.csv`, `waxs_nail_equatorial.csv` | Zenodo [22100448](https://zenodo.org/records/22100448) — XRD data of human nails | none linked; standalone dataset | CC-BY-4.0 |
| `alginate_unsterilized_s2.csv` | Zenodo [19230556](https://zenodo.org/records/19230556) — Ca-alginate strain sweep (tidy conversion of `Unsterilized_sample2.csv`) | Gels 2026, 12(6), 478, DOI [10.3390/gels12060478](https://doi.org/10.3390/gels12060478); Data in Brief 2026, 113336 | CC-BY-4.0 |
| `xanthan_NaCl_0_XG_freq.csv` | Mendeley Data [10.17632/ntgfb38k69.3](https://doi.org/10.17632/ntgfb38k69.3) — xanthan gum frequency sweep (tidy conversion; Hz → rad/s) | Data in Brief 2023, 108865, DOI [10.1016/j.dib.2022.108865](https://doi.org/10.1016/j.dib.2022.108865) | CC-BY-4.0 |
| `tga_pla_phsq.csv`, `tga_pla_05phsq.csv`, `tga_pla_5phsq.csv`, `dma_pla_05phsq.csv`, `dma_pla_2phsq.csv` | Zenodo [18939740](https://zenodo.org/records/18939740) — PLA + octa-phenyl-silsesquioxane (phSQ) TGA and DMA vendor exports | J. Mater. Sci. 2024, DOI [10.1007/s10853-024-10328-w](https://doi.org/10.1007/s10853-024-10328-w) | CC-BY-4.0 |

The committed CSVs are lossless reductions of the raw exports to the two
columns the analysers consume (temperature/heat flow, strain/stress,
2θ/intensity). The raw vendor files stay in the acceptance workspace and are
not committed.

## Coverage (honest)

| Technique | Papers with committed real data | Independent truth validation |
| --- | --- | --- |
| DSC | 1 | 22 samples vs paper Table 4 (2026-11-30 acceptance) |
| Tensile | 1 | 110 curves; 3 paper text anchors |
| WAXS | 1 | peak/crystallinity sanity on the nail dataset |
| FTIR | 0 | synthetic truth-recovery in `selftest.py` |
| SAXS | 0 | synthetic truth-recovery in `selftest.py` |
| Rheology | 2 | alginate plateau/tanδ vs paper (13.25 vs 14.1 kPa; 0.303 vs 0.30); xanthan crossover/LVE dataset-derived |
| TGA | 1 (3 curves) | 2.7.0 engine regression on PLA/phSQ (paper claim "no thermal-stability improvement" reproduced by Td ordering) |
| DMA | 1 (2 curves) | 2.7.0 engine regression; PLA excluded because its global tanδ peak (114 °C) is a flow artifact |

The GA target of ≥3 papers per technique is **not yet met**. TGA/DMA now have a
real paper each; FTIR/SAXS still have no committed paper dataset. Adding one is
data acquisition only (tidy CSV + manifest entry, no code change); source search
is tracked as a user-input item in the v2.7.0 plan.

## Refresh procedure

1. Re-run the analysers on the current fixtures (the manifest was generated
   from `2.6.0` outputs).
2. Change a manifest expectation only when the change is deliberate and
   documented in the acceptance notes; otherwise treat a mismatch as a
   regression.
3. Keep tolerances fixed: DSC transitions ±2 °C, Xc ±2.5 pp, tensile UTS
   ±2 MPa, modulus ±8 %, WAXS Xc ±0.012 and peak ±0.15°.
