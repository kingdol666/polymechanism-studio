"""PolyMechanism science self-test: truth-recovery checks for every analysis
and simulation module. Usage: python -I src/pm_science/selftest.py"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pm_science.avrami import avrami_fit, avrami_predict  # noqa: E402
from pm_science.chain_mech import chain_mechanics, kbt_pn_nm  # noqa: E402
from pm_science.chain_stats import chain_stats  # noqa: E402
from pm_science.diffusion import arrhenius_fit, vrentas_duda  # noqa: E402
from pm_science.flory import critical_point, flory_huggins, spinodal_chi  # noqa: E402
from pm_science.md import build_deck, parse_pm_results, parse_rg_file, parse_thermo  # noqa: E402
from pm_science.ftir import ftir_peak_fit  # noqa: E402
from pm_science.orientation import hermans_factor  # noqa: E402
from pm_science.relax import fit_relaxation  # noqa: E402
from pm_science.rubber import (  # noqa: E402
    neo_hookean_work,
    nominal_stress_uniaxial,
    rubber_elasticity,
    work_density_uniaxial,
)
from pm_science.saxs import saxs_reduce  # noqa: E402
from pm_science.tg_blend import fox_flory_fit, gordon_taylor  # noqa: E402
from pm_science.viscoelastic import rouse_spectrum, shift_factors  # noqa: E402
from pm_science.waxs import waxs_crystallinity  # noqa: E402
from pm_science.waxs_pro import air_remove, orientation_hermans, peak_fit_pro  # noqa: E402
from pm_science.report import render_report, validate_payload  # noqa: E402
from pm_science.mechanism_screen import screen as mechanism_screen  # noqa: E402
from pm_science.dsc import dsc_analyze  # noqa: E402
from pm_science.tensile import tensile_analyze  # noqa: E402
from pm_science.rheology import rheology_analyze  # noqa: E402
from pm_science.saxs_pro import saxs_kratky, saxs_peaks, saxs_porod  # noqa: E402
from pm_science.qc import qc_series  # noqa: E402


def check(results: dict[str, bool]) -> int:
    failed = [name for name, ok in results.items() if not ok]
    for name, ok in results.items():
        print(f"  [{'ok' if ok else 'FAIL'}] {name}")
    return 1 if failed else 0


def main() -> int:
    if len(sys.argv) > 1:
        print("usage: python -I src/pm_science/selftest.py (no arguments)", file=sys.stderr)
        return 2
    rng = np.random.default_rng(42)
    checks: dict[str, bool] = {}

    # 1) WAXS: synth halo+peaks, expect crystallinity near the injected area fraction.
    x = np.linspace(10.0, 35.0, 300)
    halo = 100.0 * np.exp(-((x - 20.0) ** 2) / (4.0 * 5.0**2))
    peak = 60.0 * np.exp(-((x - 22.5) ** 2) / (4.0 * 1.0**2))
    y = halo + peak + rng.normal(0, 1.0, x.size)
    waxs = waxs_crystallinity(x, y)
    peak_centers = [float(p["center2Theta"]) for p in waxs["peaks"]]
    checks["waxs_crystallinity_recovered"] = (
        waxs["status"] == "CONVERGED"
        and isinstance(waxs["crystallinityIndex"], float)
        and 0.05 < float(waxs["crystallinityIndex"]) < 0.25
        and float(waxs["fit"]["r2"]) > 0.95
        and any(abs(center - 22.5) < 0.2 for center in peak_centers)
    )

    # 1b) WAXS pro: air_remove k recovery, bounded peak-fit truth, Hermans fit.
    xp = np.linspace(4.0, 26.0, 200)
    air_profile = 100.0 + 5.0 * (xp - 4.0)
    sample_profile = 1.5 * air_profile + 300.0 * np.exp(-0.5 * ((xp - 19.5) / 1.0) ** 2)
    removed = air_remove(xp, sample_profile, air_profile)
    checks["waxs_pro_airremove_k"] = (
        abs(float(removed["k"]) - 1.5) < 1e-6
        and len(removed["subtracted"]) == xp.size
    )

    def gauss_area(xx: np.ndarray, area: float, center: float, width: float) -> np.ndarray:
        return (area / (width * np.sqrt(np.pi / 2))) * np.exp(-2 * ((xx - center) / width) ** 2)

    truth_peaks = [(500.0, 11.6, 0.5), (2000.0, 19.5, 0.7), (600.0, 22.9, 0.8)]
    truth_halo = (2600.0, 20.3, 3.5)
    y_fit = np.zeros_like(xp)
    for area, center, width in truth_peaks:
        y_fit += gauss_area(xp, area, center, width)
    y_fit += gauss_area(xp, *truth_halo) + 30.0
    fitted = peak_fit_pro(
        xp,
        y_fit + rng.normal(0, 2.0, xp.size),
        [
            {"center": 11.6, "width": 0.5, "role": "crystalline"},
            {"center": 19.5, "width": 0.7, "role": "crystalline"},
            {"center": 22.9, "width": 0.8, "role": "crystalline"},
            {"center": 20.3, "width": 3.5, "role": "amorphous"},
        ],
        fit_range=(9.0, 28.0),
    )
    truth_xc = sum(p[0] for p in truth_peaks) / (sum(p[0] for p in truth_peaks) + truth_halo[0])
    fitted_centers = [float(p["centerDeg"]) for p in fitted["peaks"]]
    checks["waxs_pro_peakfit_truth"] = (
        fitted["status"] == "CONVERGED"
        and abs(float(fitted["crystallinityIndex"]) - truth_xc) < 0.01
        and float(fitted["fit"]["r2"]) > 0.99
        and any(abs(center - 19.5) < 0.05 for center in fitted_centers)
        and all(p["scherrerNm"] is not None for p in fitted["peaks"])
    )

    phi_axis = np.linspace(90.0, 180.0, 181)
    lorentz = (
        (2.0 * 25.0 / np.pi)
        * (30.0 / (4.0 * (phi_axis - 120.0) ** 2 + 30.0**2))
        + 0.2
    )
    oriented = orientation_hermans(phi_axis, lorentz, two_theta_peak=7.66, fit_range=(90.0, 180.0))
    checks["waxs_pro_orientation_hermans"] = (
        oriented["status"] == "CONVERGED"
        and float(oriented["fit"]["r2"]) > 0.99
        and isinstance(oriented["hermansFactor"], float)
        and isinstance(oriented["chainAxisFactor"], float)
        and -1.0 <= float(oriented["hermansFactor"]) <= 1.0
    )

    # 1c) report: MD + self-contained HTML with an inline SVG chart.
    report_payload = {
        "title": "selftest 报告",
        "sections": [
            {
                "heading": "拟合",
                "narrative": "truth-recovery 图",
                "table": {"headers": ["峰", "面积"], "rows": [["A", 1.5]]},
                "figure": {
                    "xLabel": "2theta",
                    "yLabel": "I",
                    "series": [
                        {"name": "obs", "points": [[1, 1], [2, 3], [3, 2]]},
                        {"name": "fit", "points": [[1, 1.2], [2, 2.8], [3, 2.1]], "dash": True},
                    ],
                },
            }
        ],
        "conclusions": ["恢复成功"],
    }
    import tempfile

    with tempfile.TemporaryDirectory() as report_dir:
        rendered = render_report(report_payload, report_dir, "selftest")
        html_text = Path(rendered["htmlPath"]).read_text(encoding="utf-8")
        md_text = Path(rendered["markdownPath"]).read_text(encoding="utf-8")
        checks["report_md_html_generated"] = (
            rendered["status"] == "OK"
            and "<svg" in html_text
            and "selftest 报告" in html_text
            and "# selftest 报告" in md_text
            and "结论" in html_text
        )
    # 1d) The payload validator must reject the mistakes the in-app agent made
    # in real sessions (top-level headers/rows, ragged tables, bad chart points)
    # with a path that names the actual field.
    checks["report_payload_validation"] = (
        validate_payload(report_payload) == []
        and any("sections" in p for p in validate_payload({"title": "x"}))
        and any(
            "table.rows" in p
            for p in validate_payload({
                "title": "x",
                "sections": [{"heading": "h", "table": {"headers": ["a", "b"], "rows": [["1"]]}}],
            })
        )
        and any(
            "points" in p
            for p in validate_payload({
                "title": "x",
                "sections": [{"heading": "h", "figure": {"series": [{"name": "s", "points": [[1, 2], [3]]}]}}],
            })
        )
    )

    # 1e) QC gate: a clean DSC-shaped curve passes; shuffled order, NaN and a
    # wrong unit range are flagged with named checks (these block publication).
    qc_x = np.linspace(0.0, 250.0, 500)
    qc_y = 5.0 * np.exp(-((qc_x - 100.0) / 25.0) ** 2) + 0.02 * np.sin(qc_x / 3.0)
    clean = qc_series("dsc", qc_x, qc_y)
    checks["qc_gate_clean_pass"] = clean["status"] == "PASS"
    bad_x = qc_x.copy()
    bad_x[50], bad_x[60] = bad_x[60], bad_x[50]
    bad_y = qc_y.copy()
    bad_y[10] = np.nan
    bad = qc_series("dsc", bad_x, bad_y)
    checks["qc_gate_flags_bad_curve"] = (
        bad["status"] in ("WARN", "FAIL")
        and any(c["name"] == "monotonic" and c["status"] != "PASS" for c in bad["checks"])
        and any(c["name"] == "finite" and c["status"] != "PASS" for c in bad["checks"])
    )
    wrong_unit = qc_series("dsc", qc_x * 20.0, qc_y)
    checks["qc_gate_flags_unit_range"] = (
        wrong_unit["status"] == "FAIL"
        and any(c["name"] == "range" and c["status"] == "FAIL" for c in wrong_unit["checks"])
    )

    # 1f) Instrument importers: vendor quirks (decimal commas, multiple DSC
    # segments, Polish testXpert headers, W/g units, Å⁻¹ q) must land in a
    # tidy CSV with a provenance sidecar that a report can cite.
    from pm_science.importers import import_instrument

    with tempfile.TemporaryDirectory() as import_dir:
        src = Path(import_dir) / "src"
        out = Path(import_dir) / "out"
        src.mkdir()
        netzsch = ["##Temp./°C\t\"First heating; DSC/(mW/mg)\"\t\"Second heating; DSC/(mW/mg)\""]
        for index in range(80):
            temp = -40.0 + index * 0.5
            netzsch.append(
                f"{temp:.5f}".replace(".", ",")
                + "\t" + f"{0.01 * temp:.6g}".replace(".", ",")
                + "\t" + f"{0.02 * temp:.6g}".replace(".", ","))
        (src / "DSC_demo.txt").write_text("\n".join(netzsch) + "\n", encoding="latin-1")
        dsc_import = import_instrument(src / "DSC_demo.txt", output_dir=out)
        checks["import_netzsch_dsc"] = (
            dsc_import["format"] == "netzsch_dsc"
            and dsc_import["rows"] == 80
            and dsc_import["columns"] == [
                "temperature_C", "heat_flow_mW_per_mg_1", "heat_flow_mW_per_mg_2"]
            and dsc_import["provenance"]["suggestedArgs"]["heatFlowUnit"] == "mW/mg"
            and dsc_import["provenance"]["suggestedArgs"]["heatFlowColumn"]
                == "heat_flow_mW_per_mg_2"
            and dsc_import["provenance"]["suggestedArgs"]["allHeatFlowColumns"]
                == ["heat_flow_mW_per_mg_1", "heat_flow_mW_per_mg_2"]
            and abs(dsc_import["preview"][0][2] - (0.02 * -40.0)) < 1e-9
            and len(dsc_import["provenance"]["sourceSha256"]) == 64
        )

        zwick = [
            "$C:\\ProgramData\\Zwick\\testXpert III\\data\\PLA.zs2",
            "Odległość uchwytów przy pozycji startowej 70 mm",
            "$",
            "          Wydłużenie;    Siła standardowa",
        ]
        for index in range(40):
            zwick.append(f"  {index * 0.1:.6f}e+00;  {6.4 + index * 2.0:.6f}e+00")
        (src / "TT_demo.txt").write_bytes(("\n".join(zwick) + "\n").encode("cp1250"))
        tt_import = import_instrument(
            src / "TT_demo.txt", output_dir=out, gauge_length_mm=70.0, area_mm2=40.0)
        checks["import_zwick_tensile"] = (
            tt_import["format"] == "zwick_tensile"
            and tt_import["columns"] == ["strain", "stress_MPa"]
            and abs(tt_import["preview"][1][0] - 0.1 / 70.0) < 1e-9
            and abs(tt_import["preview"][1][1] - 8.4 / 40.0) < 1e-9
            and tt_import["provenance"]["conversion"]["strainFormula"].startswith("elongation_mm")
        )

        ta = ["Temperature (°C),Heat Flow (W/g)"]
        for index in range(60):
            ta.append(f"{25.0 + index:.3f},{0.1 + index * 0.001:.6f}")
        (src / "TA_demo.csv").write_text("\n".join(ta) + "\n", encoding="utf-8")
        ta_import = import_instrument(src / "TA_demo.csv", output_dir=out)
        checks["import_ta_dsc"] = (
            ta_import["format"] == "ta_dsc"
            and ta_import["provenance"]["suggestedArgs"]["heatFlowUnit"] == "W/g"
        )

        instron = ["Instron 5967", "Extension (mm)\tLoad (N)"]
        for index in range(40):
            instron.append(f"{index * 0.1:.4f}\t{6.4 + index * 2.0:.4f}")
        (src / "IN_demo.txt").write_text("\n".join(instron) + "\n", encoding="utf-8")
        in_import = import_instrument(
            src / "IN_demo.txt", output_dir=out, gauge_length_mm=50.0, area_mm2=20.0)
        checks["import_instron_tensile"] = (
            in_import["format"] == "instron_tensile"
            and abs(in_import["preview"][1][0] - 0.1 / 50.0) < 1e-9
            and abs(in_import["preview"][1][1] - 8.4 / 20.0) < 1e-9
        )

        saxs = ["q (A^-1),Intensity"]
        for index in range(40):
            saxs.append(f"{0.01 + index * 0.001:.5f},{100.0 + index:.3f}")
        (src / "SAXS_demo.csv").write_text("\n".join(saxs) + "\n", encoding="utf-8")
        saxs_import = import_instrument(src / "SAXS_demo.csv", output_dir=out)
        checks["import_saxs_csv"] = (
            saxs_import["format"] == "saxs_csv"
            and saxs_import["columns"] == ["q_nm^-1", "intensity"]
            and abs(saxs_import["preview"][0][0] - 0.1) < 1e-9
        )

        # DMA vendor export: Proteus-style `##` header with E', E'' and tanδ.
        dma_lines = ["##Temp./°C\tE'/MPa\tE''/MPa\ttan delta"]
        for index in range(40):
            temp = 25.0 + index * 2.0
            dma_lines.append(
                f"{temp:.2f}\t{1000.0 - 8.0 * index:.3f}\t{30.0 + index:.3f}\t{(30.0 + index) / (1000.0 - 8.0 * index):.5f}")
        (src / "DMA_demo.txt").write_text("\n".join(dma_lines) + "\n", encoding="utf-8")
        dma_import = import_instrument(src / "DMA_demo.txt", output_dir=out)
        checks["import_netzsch_dma"] = (
            dma_import["format"] == "netzsch_dma"
            and dma_import["columns"] == ["temperature_C", "storage_MPa", "loss_MPa", "tan_delta"]
            and dma_import["provenance"]["suggestedArgs"]["storageColumn"] == "storage_MPa"
            and dma_import["provenance"]["suggestedArgs"]["tanDeltaColumn"] == "tan_delta"
        )

        # Excel sniff: an .xlsx workbook must convert through the stdlib reader
        # and report which worksheet was used.
        import zipfile
        xlsx = src / "DMA_export.xlsx"
        shared = ["Temperature (°C)", "Storage Modulus (MPa)", "Loss Modulus (MPa)", "Tan Delta"]
        sheet_rows = []
        for index in range(30):
            temp = 25.0 + index * 2.0
            storage = 900.0 - 5.0 * index
            loss = 20.0 + index
            sheet_rows.append(
                f'<row r="{index + 2}">'
                f'<c r="A{index + 2}"><v>{temp}</v></c>'
                f'<c r="B{index + 2}"><v>{storage}</v></c>'
                f'<c r="C{index + 2}"><v>{loss}</v></c>'
                f'<c r="D{index + 2}"><v>{loss / storage}</v></c></row>')
        sheet_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            '<sheetData><row r="1">'
            + "".join(f'<c r="{chr(65 + i)}1" t="s"><v>{i}</v></c>' for i in range(4))
            + "</row>" + "".join(sheet_rows) + "</sheetData></worksheet>")
        shared_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            + "".join(f"<si><t>{value}</t></si>" for value in shared) + "</sst>")
        with zipfile.ZipFile(xlsx, "w") as archive:
            archive.writestr("xl/workbook.xml",
                             '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                             '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                             'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                             '<sheets><sheet name="DMA" sheetId="1" r:id="rId1"/></sheets></workbook>')
            archive.writestr("xl/_rels/workbook.xml.rels",
                             '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                             '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                             '<Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/>'
                             '</Relationships>')
            archive.writestr("xl/sharedStrings.xml", shared_xml)
            archive.writestr("xl/worksheets/sheet1.xml", sheet_xml)
        xlsx_import = import_instrument(xlsx, output_dir=out)
        checks["import_xlsx_worksheet"] = (
            xlsx_import["format"] == "ta_dma"
            and xlsx_import["provenance"]["encoding"] == "xlsx"
            and xlsx_import["provenance"]["excel"]["sheet"] == "DMA"
            and xlsx_import["columns"][1] == "storage_MPa"
        )

        # Quoted `##` re-exports: Zenodo/Mendeley wrap every cell in quotes, so
        # the structural `##` marker hides behind a leading quote. A quoted
        # TGA header must route to the TGA importer (not DSC, which picked the
        # Time column as heat flow), and a quoted DSC header must still route
        # to the Netzsch DSC importer.
        tga_lines = ['"Temp./°C";"Time/min";"Mass/%";"DTG/(%/min)"']
        for index in range(30):
            temp = 30.0 + index * 10.0
            tga_lines.append(f'"{temp:.2f}";"{index * 0.5:.2f}";"{100.0 - 0.4 * index:.3f}";"-{0.1 + 0.02 * index:.3f}"')
        (src / "TGA_quoted.txt").write_text("\n".join(tga_lines) + "\n", encoding="utf-8")
        tga_import = import_instrument(src / "TGA_quoted.txt", output_dir=out)
        dsc_quoted_lines = ['"##Temp./°C";"DSC/(mW/mg)";"Sensitivity/(mW/mg)";"Segment"']
        for index in range(120):
            temp = -50.0 + index * 2.0
            dsc_quoted_lines.append(f'"{temp:.2f}";"{-0.1 + 0.01 * index:.4f}";"0.0120";"2"')
        (src / "DSC_quoted.txt").write_text("\n".join(dsc_quoted_lines) + "\n", encoding="utf-8")
        dsc_quoted_import = import_instrument(src / "DSC_quoted.txt", output_dir=out)
        checks["import_quoted_hash_headers"] = (
            tga_import["format"] == "tga_csv"
            and tga_import["columns"] == [
                "temperature_C", "mass_percent", "time_min", "dtg_percent_per_min"]
            and tga_import["provenance"]["mapping"]["massColumn"] == "Mass/%"
            and tga_import["provenance"]["suggestedArgs"]["timeUnit"] == "min"
            and tga_import["provenance"]["suggestedArgs"]["dtgColumn"] == "dtg_percent_per_min"
            and dsc_quoted_import["format"] == "netzsch_dsc"
            and dsc_quoted_import["columns"] == ["temperature_C", "heat_flow_mW_per_mg"]
            and dsc_quoted_import["provenance"]["suggestedArgs"]["heatFlowColumn"]
                == "heat_flow_mW_per_mg"
        )

        # Generic imports have no plausibility range; QC must skip the range
        # check instead of unpacking None (crash on any generic import).
        generic_qc = qc_series("generic", np.arange(0.0, 12.0, 0.1), np.sin(np.arange(0.0, 12.0, 0.1)))
        checks["qc_generic_range_safe"] = (
            isinstance(generic_qc, dict) and generic_qc.get("status") in ("PASS", "WARN")
            and all(c["name"] != "range" for c in generic_qc.get("checks", []))
        )

        # mechanism_screen coefficient_signs: accept {"b1": ">0"}, ["b1>0"]
        # and object lists; an unnamed bare entry (">0"/"+") is a caller error
        # raised as INVALID_HYPOTHESES instead of being silently ignored.
        screen_cols = ["phi_wt", "xc"]
        screen_rows = [[0.0, 29.0], [0.5, 31.0], [1.0, 33.5], [2.0, 36.0], [5.0, 40.0]]
        sign_list = mechanism_screen({
            "columns": screen_cols, "rows": screen_rows,
            "hypotheses": [{"id": "H1", "name": "nucleation", "rationale": "heterogeneous sites raise Xc",
                            "terms": [{"response": "xc", "form": "linear", "factors": ["phi_wt"],
                                       "coefficient_signs": ["b1>0"]}]}],
        })
        sign_violation = mechanism_screen({
            "columns": screen_cols, "rows": screen_rows,
            "hypotheses": [{"id": "H1", "name": "nucleation", "rationale": "heterogeneous sites raise Xc",
                            "terms": [{"response": "xc", "form": "linear", "factors": ["phi_wt"],
                                       "coefficient_signs": {"a": "<0"}}]}],
        })
        try:
            mechanism_screen({
                "columns": screen_cols, "rows": screen_rows,
                "hypotheses": [{"id": "H1", "name": "nucleation", "rationale": "heterogeneous sites raise Xc",
                                "terms": [{"response": "xc", "form": "linear", "factors": ["phi_wt"],
                                           "coefficient_signs": [">0"]}]}],
            })
            bare_rejected = False
        except ValueError as cause:
            bare_rejected = ("INVALID_HYPOTHESES" in str(cause)
                             and "lacks a coefficient name" in str(cause))
        checks["screen_coefficient_signs_tolerant"] = (
            sign_list["hypotheses"][0]["terms"][0]["signViolations"] == []
            and sign_violation["hypotheses"][0]["terms"][0]["signViolations"] != []
            and sign_violation["survivors"] == []
            and bare_rejected
        )

    # 2) FTIR: synth peaks incl. O-H band; expect hbondIndex > carbonylIndex=0.
    w = np.linspace(800.0, 3800.0, 900)
    spec = (
        0.8 * np.exp(-((w - 3330.0) ** 2) / (4.0 * 120.0**2))
        + 0.5 * np.exp(-((w - 2940.0) ** 2) / (4.0 * 60.0**2))
        + 0.3 * np.exp(-((w - 1090.0) ** 2) / (4.0 * 80.0**2))
        + 0.05 * w / 3800.0
        + rng.normal(0, 0.005, w.size)
    )
    ftir = ftir_peak_fit(w, spec, peak_centers_guess=(3330.0, 2940.0, 1090.0))
    checks["ftir_hbond_detected_carbonyl_absent"] = (
        ftir["status"] == "CONVERGED"
        and float(ftir["hbondIndex"]) > 0.0
        and float(ftir["carbonylIndex"]) < 0.2 * float(ftir["hbondIndex"])
        and float(ftir["fit"]["r2"]) > 0.9
    )

    # 3) Hermans: strongly aligned Lorentzian around 0°.
    phi = np.linspace(0.0, 180.0, 181)
    inten = 1.0 / ((phi - 0.0) ** 2 + 25.0) + 1.0 / ((phi - 180.0) ** 2 + 25.0)
    orient = hermans_factor(phi, inten)
    factor = orient["hermansFactor"]
    checks["hermans_factor_positive_and_bounded"] = (
        orient["status"] == "CONVERGED"
        and isinstance(factor, float)
        and 0.0 < factor <= 1.0
    )

    # 4) SAXS: power law I(q)=A·q^-3 + Guinier shoulder → slope ≈ -3.
    q = np.logspace(np.log10(0.01), np.log10(0.5), 60)
    i = 1e-2 * q ** (-3.0) + 1e-6
    saxs = saxs_reduce(q, i)
    slope = saxs["porod"]["slope"]
    checks["saxs_porod_slope_near_minus3"] = (
        saxs["status"] == "CONVERGED"
        and isinstance(slope, float)
        and -4.0 < slope < -2.0
    )

    # 4b) Guinier regression must use q² (not ln q) and recover a known Rg.
    qg = np.linspace(0.002, 0.05, 120)
    rg_true = 120.0  # Å
    ig = 50.0 * np.exp(-(qg**2) * (rg_true**2) / 3.0) + 1e-9
    guinier = saxs_reduce(qg, ig)["guinier"]
    checks["saxs_guinier_rg_recovered"] = (
        guinier.get("status") == "CONVERGED"
        and isinstance(guinier.get("rg"), float)
        and abs(float(guinier["rg"]) - rg_true) / rg_true < 0.1
    )

    # 5) KWW recovery: τ=40s, β=0.6 → recovered within tolerance.
    t = np.linspace(1.0, 200.0, 120)
    sig = 100.0 * np.exp(-np.power(t / 40.0, 0.6))
    relax = fit_relaxation(t, sig, model="kww")
    params = relax["params"]
    checks["kww_params_recovered"] = (
        relax["status"] == "CONVERGED"
        and abs(float(params["tau"]) - 40.0) / 40.0 < 0.15
        and abs(float(params["beta"]) - 0.6) < 0.1
        and float(relax["fit"]["r2"]) > 0.99
    )

    # 6) FJC exact extension: f = kBT/b → y=1 → x/Nb = coth(1) − 1 = 0.313036.
    kbt = kbt_pn_nm(300.0)
    fjc = chain_mechanics("fjc", 100.0, 300.0, segment_nm=1.0, probe_force_pn=kbt)
    checks["fjc_extension_exact_at_unit_force"] = (
        fjc["status"] == "OK"
        and abs(float(fjc["probe"]["extensionNm"]) / 100.0 - (1.0 / math.tanh(1.0) - 1.0)) < 1e-3
    )

    # 7) WLC Marko–Siggia truth: x/L=0.5, p=1 nm, T=300 K → f = 1.25·kBT/p.
    wlc = chain_mechanics("wlc", 100.0, 300.0, persistence_nm=1.0, probe_extension_nm=50.0)
    checks["wlc_force_exact_half_extension"] = (
        wlc["status"] == "OK"
        and abs(float(wlc["probe"]["forcePn"]) - 1.25 * kbt) / (1.25 * kbt) < 1e-6
    )

    # 8) 8-chain neo-Hookean limit: N=10⁶ → P(λ=2) ≈ μ(λ−λ⁻²) = 1.75μ; W ≈ 1.0μ.
    p_8chain = nominal_stress_uniaxial(1.0, 1_000_000, 2.0)
    w_8chain = work_density_uniaxial(1.0, 1_000_000, 2.0)
    checks["rubber_neo_hookean_limit"] = (
        abs(p_8chain - 1.75) / 1.75 < 0.005
        and abs(w_8chain - neo_hookean_work(1.0, 2.0)) / neo_hookean_work(1.0, 2.0) < 0.01
    )

    # 9) Rubber tool report: path is monotonic and energy grows with stretch.
    report = rubber_elasticity("uniaxial", 1.0, 200, stretch_x=2.0, max_stretch=2.0)
    stresses = report["path"]["sigmaXMPa"]
    checks["rubber_report_monotonic_stress"] = (
        report["status"] == "OK"
        and all(b >= a for a, b in zip(stresses, stresses[1:]))
        and float(report["workPerVolMPa"]) > float(report["path"]["sigmaXMPa"][0])
    )

    # 10) Rouse: G(0)=νkBT exactly; τp = τ₁/p² exactly.
    chain_density = 1.0e24  # chains per m³ (CG scale)
    rouse = rouse_spectrum(100, 1.5, 3.0e-3, chain_density, 400.0)
    thermal_pa = 1.380649e-23 * 400.0 * chain_density
    tau1 = rouse["tau1S"]
    checks["rouse_front_factor_and_spectrum"] = (
        rouse["status"] == "OK"
        and abs(float(rouse["G0Pa"]) - thermal_pa) / thermal_pa < 1e-9
        and abs(float(rouse["tauModesS"][3]) - tau1 / 16.0) / tau1 < 1e-9
    )

    # 11) WLF universal constants at T = Tg+10 K → a_T = 10^(−17.44·10/61.6).
    shift = shift_factors("wlf", 350.0, [360.0])
    expected_log = -17.44 * 10.0 / (51.6 + 10.0)
    checks["wlf_universal_shift_value"] = (
        shift["status"] == "OK"
        and abs(float(shift["shift"]["log10aT"][0]) - expected_log) < 1e-9
    )

    # 12) Affine orientation truth: uniaxial λ=2 → f = 0.7 exactly.
    stats = chain_stats(100, 1.0, stretch_x=2.0)
    checks["affine_orientation_uniaxial_lambda2"] = (
        stats["status"] == "OK"
        and abs(float(stats["orientation"]["orientationF"]) - 0.7) < 1e-9
        and abs(float(stats["size"]["radiusOfGyrationNm"]) - math.sqrt(100.0 / 6.0)) < 1e-9
    )

    # 13) Avrami recovery: n=3, K=1e−3 → exact on noise-free data.
    t_avr = np.linspace(5.0, 100.0, 80)
    x_avr = 1.0 - np.exp(-1e-3 * t_avr**3)
    avr = avrami_fit(t_avr, x_avr)
    pred = avrami_predict(3.0, 1e-3, [10.0, 50.0])
    checks["avrami_params_recovered"] = (
        avr["status"] == "OK"
        and abs(float(avr["n"]) - 3.0) < 0.02
        and abs(float(avr["K"]) - 1e-3) / 1e-3 < 0.05
        and abs(float(pred["crystallinity"][1]) - (1.0 - math.exp(-1e-3 * 50.0**3))) < 1e-12
    )

    # 14) Flory–Huggins symmetric critical point: N=100 → φc=0.5, χc=0.02.
    crit = critical_point(100, 100)
    blend = flory_huggins(100, 100, chi=0.01, phi=0.5)
    checks["flory_critical_and_stable"] = (
        abs(crit["phiCritical"] - 0.5) < 1e-12
        and abs(crit["chiCritical"] - 0.02) < 1e-12
        and blend["verdict"] == "STABLE_SINGLE_PHASE"
        and abs(float(blend["spinodalChi"]) - 0.02) < 1e-12
    )

    # 15) Gordon–Taylor truth: w=0.5/0.5, Tg 350/450, k=1 → 400 K; Fox–Flory recovery.
    gt = gordon_taylor(0.5, 350.0, 0.5, 450.0)
    masses = [10_000.0, 30_000.0, 100_000.0, 300_000.0]
    tgs = [float(460.0 - 250_000.0 / m) for m in masses]
    ff = fox_flory_fit(masses, tgs)
    checks["tg_models_recovered"] = (
        gt["status"] == "OK"
        and abs(float(gt["TgBlendK"]) - 400.0) < 1e-9
        and ff["status"] == "OK"
        and abs(float(ff["TgInfinityK"]) - 460.0) < 0.5
        and abs(float(ff["K"]) - 250_000.0) / 250_000.0 < 0.02
    )

    # 16) Diffusion: Arrhenius recovery (Ea = 40 kJ/mol); Vrentas–Duda hand value.
    temps_d = np.linspace(280.0, 360.0, 8)
    d_truth = 2.0e-9 * np.exp(-40_000.0 / (8.314462618 * temps_d))
    arr = arrhenius_fit(temps_d, d_truth)
    vd = vrentas_duda(
        d0=1.0e-8,
        activation_j_per_mol=20_000.0,
        omega1=0.1,
        v1_star=1.0,
        k11=0.0084,
        k21_k=-144.0,
        tg1_k=130.0,
        k12=0.00093,
        k22_k=43.4,
        tg2_k=350.0,
        temperature_k=298.15,
    )
    fh_expected = (
        0.0084 * 0.1 * (-144.0 + 298.15 - 130.0)
        + 0.00093 * 0.9 * (43.4 + 298.15 - 350.0)
    )
    d_expected = 1.0e-8 * math.exp(-20_000.0 / (8.314462618 * 298.15)) * math.exp(-0.1 * 1.0 / fh_expected)
    checks["diffusion_arrhenius_and_vrentas_duda"] = (
        arr["status"] == "OK"
        and abs(float(arr["EaJPerMol"]) - 40_000.0) / 40_000.0 < 0.001
        and vd["status"] == "OK"
        and abs(float(vd["D1"]) - d_expected) / d_expected < 1e-9
        and abs(float(vd["freeVolumeOverGamma"]) - fh_expected) < 1e-12
    )

    md_checks(checks)

    # 15) Mechanism screening: recover the true mechanism, eliminate decoys and
    # direction contradictions, and require coverage of every measured response.
    lam = np.array([1.0, 1.5, 2.0, 2.5, 3.0, 3.5])
    crystallinity = 6.5 * lam ** 1.8
    birefringence = 0.5 + 2.2 * (lam - 1.0)
    modulus = 900.0 + 120.0 * (lam - 1.0)
    penalty_data = {
        "columns": ["stretch_ratio", "crystallinity", "birefringence", "modulus"],
        "rows": [[float(a), float(b), float(c), float(d)]
                 for a, b, c, d in zip(lam, crystallinity, birefringence, modulus)],
        "options": {"requiredResponses": ["crystallinity", "birefringence"]},
        "hypotheses": [
            {
                "id": "H1",
                "name": "strain-induced crystallization",
                "rationale": "affine stretch raises orientation and nucleation density",
                "terms": [
                    {"response": "crystallinity", "form": "power", "factors": ["stretch_ratio"]},
                    {"response": "birefringence", "form": "linear", "factors": ["stretch_ratio"]},
                ],
                "predictions": [{"response": "modulus", "direction": "+", "factor": "stretch_ratio"}],
            },
            {
                "id": "H2",
                "name": "linear additivity",
                "rationale": "purely additive contribution",
                "terms": [{"response": "crystallinity", "form": "linear", "factors": ["stretch_ratio"]}],
            },
            {
                "id": "H3",
                "name": "extensibility saturation",
                "rationale": "finite chain extensibility bounds the response",
                "terms": [{"response": "crystallinity", "form": "exp_saturation", "factors": ["stretch_ratio"]}],
            },
        ],
    }
    result = mechanism_screen(penalty_data)
    checks["mechanism_screen_recovers_true_model"] = (
        result["best"] == "H1"
        and result["survivors"] == ["H1"]
        and any("required response not modeled: birefringence" in reason
                for item in result["eliminated"] if item["id"] == "H2" for reason in item["reasons"])
    )
    h1 = next(item for item in result["hypotheses"] if item["id"] == "H1")
    power_term = next(term for term in h1["terms"] if term.get("form") == "power")
    checks["mechanism_screen_quantifies_fit"] = (
        power_term["r2"] > 0.999
        and abs(float(power_term["params"]["p"]) - 1.8) < 0.05
        and isinstance(power_term.get("looRmse"), float)
        and result["nextExperiments"] != []
    )
    contradiction = {
        "columns": ["stretch_ratio", "modulus"],
        "rows": [[float(a), float(b)] for a, b in zip(lam, 900.0 - 120.0 * (lam - 1.0))],
        "hypotheses": [{
            "id": "HC",
            "name": "orientation stiffening",
            "rationale": "higher orientation should raise modulus",
            "terms": [{"response": "modulus", "form": "linear", "factors": ["stretch_ratio"]}],
            "predictions": [{"response": "modulus", "direction": "+", "factor": "stretch_ratio"}],
        }],
    }
    contradiction_result = mechanism_screen(contradiction)
    checks["mechanism_screen_eliminates_direction_violation"] = (
        contradiction_result["survivors"] == []
        and contradiction_result["hypotheses"][0]["explainsAll"] is False
        and any("prediction modulus" in reason
                for reason in contradiction_result["eliminated"][0]["reasons"])
    )
    # LOO must predict the held-out row from a model refitted without it. A
    # misspecified (linear) fit to a curved response exposes the difference:
    # in-sample residual RMSE stays low, true out-of-sample LOO does not.
    curvature = {
        "columns": ["x", "y"],
        "rows": [[float(x), float(x + 0.5 * x * x)] for x in range(1, 9)],
        "hypotheses": [{
            "id": "HL",
            "name": "linear misspecification probe",
            "rationale": "checks that LOO is computed out of sample",
            "terms": [{"response": "y", "form": "linear", "factors": ["x"]}],
        }],
    }
    curvature_term = mechanism_screen(curvature)["hypotheses"][0]["terms"][0]
    checks["mechanism_screen_loo_is_out_of_sample"] = (
        isinstance(curvature_term.get("looRmse"), float)
        and curvature_term["looRmse"] > 1.3 * curvature_term["rmse"]
    )

    # 22) DSC: synthetic step (Tg) plus Gaussian endotherm with a known area;
    # the chain must recover Tg, Tm, ΔHm and crystallinity from the area.
    dsc_x = np.linspace(20.0, 220.0, 400)
    step = 0.3 / (1.0 + np.exp(-(dsc_x - 80.0) / 6.0))
    peak_sigma, peak_height = 3.5, 8.0
    dsc_rng = np.random.default_rng(7)
    dsc_y = -1.0 * (
        -0.01 * (dsc_x - 120.0)
        + step
        + peak_height * np.exp(-((dsc_x - 165.0) ** 2) / (2.0 * peak_sigma ** 2))
    )
    dsc_y = dsc_y + dsc_rng.normal(0.0, 0.01, dsc_x.size)
    dsc = dsc_analyze(dsc_x, dsc_y, polymer="pla", heating_rate_c_per_min=10.0, sample_mass_mg=5.0)
    expected_delta_h = peak_height * peak_sigma * math.sqrt(2.0 * math.pi) / (10.0 / 60.0) / 5.0
    checks["dsc_recovers_tg"] = (
        dsc["glassTransition"] is not None
        and abs(dsc["glassTransition"]["midpoint_c"] - 80.0) < 5.0
    )
    checks["dsc_recovers_tm"] = (
        dsc["melting"] is not None and abs(dsc["melting"]["peak_c"] - 165.0) < 3.0
    )
    checks["dsc_recovers_enthalpy"] = (
        dsc["deltaHmJg"] is not None
        and abs(dsc["deltaHmJg"] - expected_delta_h) / expected_delta_h < 0.10
    )
    checks["dsc_recovers_crystallinity"] = (
        dsc["crystallinityPercent"] is not None
        and abs(dsc["crystallinityPercent"] - 100.0 * expected_delta_h / 93.6) < 10.0
    )
    # 22b) Cold crystallization must be detected and subtracted from Xc: the
    # same scan plus a Tcc exotherm leaves ΔHm unchanged but lowers Xc by ΔHcc.
    # Under endothermSign=-1 an exotherm is a POSITIVE raw bump (raw signal up).
    cc_temperature = 105.0
    cc_sigma, cc_height = 2.5, 6.0
    dsc_cc_y = dsc_y + cc_height * np.exp(-((dsc_x - cc_temperature) ** 2) / (2.0 * cc_sigma ** 2))
    dsc_cc = dsc_analyze(
        dsc_x, dsc_cc_y, polymer="pla",
        heating_rate_c_per_min=10.0, sample_mass_mg=5.0,
        tg_range_c=(40.0, 90.0),
    )
    expected_cc = cc_height * cc_sigma * math.sqrt(2.0 * math.pi) / (10.0 / 60.0) / 5.0
    checks["dsc_subtracts_cold_crystallization"] = (
        dsc_cc["coldCrystallization"] is not None
        and abs(dsc_cc["coldCrystallization"]["peak_c"] - cc_temperature) < 4.0
        and dsc_cc["deltaHccJg"] is not None
        and abs(dsc_cc["deltaHccJg"] - expected_cc) / expected_cc < 0.1
        and dsc_cc["crystallinityPercent"] is not None
        and abs(dsc_cc["crystallinityPercent"]
                - 100.0 * (dsc_cc["deltaHmJg"] - dsc_cc["deltaHccJg"]) / 93.6) < 1e-9
    )

    # 22c) Broad cold-crystallisation hump (sigma 6 C): the integration window
    # must cover the wide tail and still recover ΔHcc within 10%. This is the
    # synthetic companion to the 22-sample paper regression (Xc median
    # 2.93 -> 1.86 pp after lowering the edge fraction to 0.8 % of height).
    broad_temperature, broad_sigma, broad_height = 112.0, 6.0, 4.0
    broad_y = dsc_y + broad_height * np.exp(
        -((dsc_x - broad_temperature) ** 2) / (2.0 * broad_sigma ** 2))
    dsc_broad = dsc_analyze(
        dsc_x, broad_y, polymer="pla",
        heating_rate_c_per_min=10.0, sample_mass_mg=5.0,
        tg_range_c=(40.0, 90.0),
    )
    expected_broad = (broad_height * broad_sigma * math.sqrt(2.0 * math.pi)
                      / (10.0 / 60.0) / 5.0)
    checks["dsc_broad_cold_peak"] = (
        dsc_broad["coldCrystallization"] is not None
        and dsc_broad["deltaHccJg"] is not None
        and abs(dsc_broad["deltaHccJg"] - expected_broad) / expected_broad < 0.10
        and (dsc_broad["coldCrystallization"]["endset_c"]
             - dsc_broad["coldCrystallization"]["onset_c"]) > 30.0
    )

    # 22d) Vendor heat-flow units: mW/mg and W/g must normalise to the same
    # mW scan and give the same enthalpy when the mass is supplied.
    per_mg = dsc_analyze(
        dsc_x, dsc_y / 5.0, polymer="pla", heating_rate_c_per_min=10.0,
        sample_mass_mg=5.0, tg_range_c=(40.0, 90.0), heat_flow_unit="mW/mg",
    )
    w_per_g = dsc_analyze(
        dsc_x, dsc_y / 5.0, polymer="pla", heating_rate_c_per_min=10.0,
        sample_mass_mg=5.0, tg_range_c=(40.0, 90.0), heat_flow_unit="W/g",
    )
    checks["dsc_heat_flow_unit"] = (
        per_mg["deltaHmJg"] is not None
        and abs(per_mg["deltaHmJg"] - dsc["deltaHmJg"]) / dsc["deltaHmJg"] < 1e-9
        and abs(w_per_g["deltaHmJg"] - dsc["deltaHmJg"]) / dsc["deltaHmJg"] < 1e-9
        and per_mg["conversion"]["normalizedToMW"] is True
    )

    # 22e) A shallow baseline valley followed by a recovery is not a Tg: the
    # drift-corrected sigmoid still has amplitude, but the local baseline is
    # convex (positive curvature), which the gate rejects. PLA/phSQ 0-5phSQ
    # and 2phSQ reported 80.9-85.3 C "Tg" from exactly this shape.
    valley = -0.12 * np.exp(-((dsc_x - 80.0) ** 2) / (2.0 * 18.0 ** 2))
    dsc_valley_y = -1.0 * (
        -0.01 * (dsc_x - 120.0)
        + valley
        + peak_height * np.exp(-((dsc_x - 165.0) ** 2) / (2.0 * peak_sigma ** 2))
    ) + dsc_rng.normal(0.0, 0.01, dsc_x.size)
    dsc_valley = dsc_analyze(
        dsc_x, dsc_valley_y, polymer="pla",
        heating_rate_c_per_min=10.0, sample_mass_mg=5.0,
        tg_range_c=(20.0, 120.0),
    )
    checks["dsc_baseline_valley_is_not_tg"] = (
        dsc_valley["glassTransition"] is None
        and all(row["type"] != "glass_transition" for row in dsc_valley["transitions"])
    )

    # 22f) A cold-crystallisation shoulder that merges into the melting peak is
    # not a separate Tcc: its integrated endset overlaps melting onset.
    shoulder_temperature = 150.0
    dsc_shoulder_y = dsc_y + 3.0 * np.exp(
        -((dsc_x - shoulder_temperature) ** 2) / (2.0 * 2.5 ** 2))
    dsc_shoulder = dsc_analyze(
        dsc_x, dsc_shoulder_y, polymer="pla",
        heating_rate_c_per_min=10.0, sample_mass_mg=5.0,
        tg_range_c=(40.0, 90.0),
    )
    checks["dsc_melting_shoulder_is_not_tcc"] = (
        dsc_shoulder["coldCrystallization"] is None
        and all(row["type"] != "cold_crystallization" for row in dsc_shoulder["transitions"])
    )

    # 22g) Nucleation vs growth: the same t-resolved radius table with real
    # nucleus counts must separate heterogeneous nucleation (N up, G flat) from
    # growth acceleration (G up, N flat); a table without N must refuse to pick.
    from pm_science.nucleation import nucleation_analyze

    nu_times = [0.0, 2.0, 4.0, 6.0, 8.0]
    nu_samples: list[str] = []
    nu_time: list[float] = []
    nu_radius: list[float] = []
    nu_density: list[float] = []
    series = {"PLA": (4.0, 100.0), "PLA+phSQ": (4.0, 200.0), "PLA+plasticizer": (8.0, 100.0)}
    for label, (growth, density) in series.items():
        for t in nu_times:
            nu_samples.append(label)
            nu_time.append(t)
            nu_radius.append(growth * t + 2.0)
            nu_density.append(density)
    nucleated = nucleation_analyze(nu_samples, nu_time, nu_radius,
                                   density_per_mm2=nu_density, reference="PLA")
    verdicts = {item["sample"]: item["verdict"] for item in nucleated["comparisons"]}
    checks["nucleation_separates_heterogeneous_from_growth"] = (
        verdicts.get("PLA+phSQ") == "heterogeneous-nucleation"
        and verdicts.get("PLA+plasticizer") == "growth-dominated"
        and nucleated["summary"]["verdict"] == "mixed"
        and abs(nucleated["samples"][0]["growthRateUmPerMin"] - 4.0) < 1e-6
        and abs(nucleated["samples"][2]["growthRateUmPerMin"] - 8.0) < 1e-6
    )
    missing = nucleation_analyze(nu_samples, nu_time, nu_radius, reference="PLA")
    checks["nucleation_refuses_without_density"] = (
        missing["summary"]["verdict"] == "insufficient-nucleation-density"
        and all(item["verdict"] == "insufficient-nucleation-density" for item in missing["comparisons"])
    )

    # 23) Tensile: E=3000 MPa elastic branch, yield near 60 MPa, hardening to
    # UTS near 70 MPa at 0.4 strain, break at 0.5. Recover modulus/UTS/break.
    t_strain = np.linspace(0.0, 0.5, 500)
    t_elastic = 3000.0 * t_strain
    t_plastic = 60.0 + 10.0 * np.clip((t_strain - 0.02) / 0.38, 0.0, 1.0)
    t_stress = np.where(t_strain <= 0.02, t_elastic, t_plastic)
    t_stress = np.where(t_strain > 0.4, 70.0 - 20.0 * (t_strain - 0.4) / 0.1, t_stress)
    tensile = tensile_analyze(t_strain, t_stress)
    checks["tensile_recovers_modulus_and_strength"] = (
        abs(tensile["modulusMpa"] - 3000.0) / 3000.0 < 0.05
        and abs(tensile["utsMpa"] - 70.0) < 2.0
        and abs(tensile["yieldStrengthMpa"] - 60.0) < 3.0
        and abs(tensile["elongationPercent"] - 50.0) < 5.0
        and tensile["toughnessMJm3"] > 0
    )

    # 24) Rheology: Maxwell-like G′,G″ with η0 = G0·τ through the Cross fit plus
    # a strain sweep with a known 1 % LVE limit.
    r_omega = np.logspace(-2, 2, 60)
    g0, tau = 1000.0, 1.0
    wt = r_omega * tau
    r_storage = g0 * wt ** 2 / (1.0 + wt ** 2)
    r_loss = g0 * wt / (1.0 + wt ** 2)
    freq = rheology_analyze(omega=r_omega, storage=r_storage, loss=r_loss)
    r_strain = np.array([0.1, 0.3, 1.0, 3.0, 10.0, 30.0])
    s_storage = np.array([1e6, 1e6, 1e6, 0.8e6, 0.4e6, 0.1e6])
    sweep = rheology_analyze(storage=s_storage, loss=None, strain=r_strain)
    checks["rheology_recovers_crossover_eta0_and_lve"] = (
        freq["crossover"] is not None
        and abs(freq["crossover"]["omegaRadS"] - 1.0) / 1.0 < 0.05
        and abs(freq["crossModel"]["eta0PaS"] - g0 * tau) / (g0 * tau) < 0.08
        and 0.8 < freq["crossModel"]["m"] < 1.5
        and freq["terminal"]["storageSlope"] > 1.2
        and sweep["strainSweep"]["lveLimitPercent"] is not None
        and abs(sweep["strainSweep"]["lveLimitPercent"] - 3.0) < 1e-9
    )
    # TTS: WLF-consistent shifts reconstructed from a synthetic master curve.
    temps = np.array([155.0, 160.0, 165.0, 170.0])
    tref = 160.0
    c1_true, c2_true = 8.0, 60.0
    log_shifts = {
        t: -c1_true * (t - tref) / (c2_true + (t - tref))
        for t in temps
    }
    w_all, g_all, t_all = [], [], []
    for t in temps:
        shift = 10.0 ** log_shifts[t]
        # Measured sweep stays on the instrument's ω axis; the temperature
        # moves the response along it (master curve evaluated at ω·aT).
        w_shifted = r_omega * shift
        wt_s = w_shifted * 0.5
        g_curve = 900.0 * wt_s ** 2 / (1.0 + wt_s ** 2)
        w_all.append(r_omega)
        g_all.append(g_curve)
        t_all.append(np.full(r_omega.size, t))
    tts = rheology_analyze(
        omega=np.concatenate(w_all),
        storage=np.concatenate(g_all),
        loss=np.concatenate([g / 1.2 for g in g_all]),
        temperature=np.concatenate(t_all),
        reference_temperature_c=tref,
    )
    recovered = {row["temperatureC"]: row["log10aT"] for row in tts["tts"]["shiftFactors"]}
    shift_ok = all(abs(recovered[t] - log_shifts[t]) < 0.12 for t in temps if not np.isclose(t, tref))
    checks["rheology_recovers_wlf_shifts"] = (
        tts["tts"]["wlf"] is not None
        and shift_ok
        and tts["tts"]["wlf"]["r2"] > 0.99
    )

    # 25) SAXS pro: lamellar peak at q*=0.5 nm⁻¹ with known width, Porod tail
    # with Kp=2e-4, and a Kratky peak at q=0.2 nm⁻¹.
    s_q = np.linspace(0.02, 2.0, 800)
    s_peak = 50.0 * np.exp(-((s_q - 0.5) ** 2) / (2.0 * 0.01 ** 2))
    kp_true = 2e-4
    peaks = saxs_peaks(s_q, s_peak + 5.0)
    porod = saxs_porod(s_q, kp_true / s_q ** 4 + 1.0)
    kratky = saxs_kratky(s_q, np.exp(-((s_q - 0.2) ** 2) / (2.0 * 0.02 ** 2)) + 0.001)
    first = peaks["peaks"][0] if peaks["peaks"] else {}
    checks["saxs_pro_recovers_lamellar_and_porod"] = (
        peaks["peakCount"] >= 1
        and abs(first.get("qPeakNmInv", 0.0) - 0.5) / 0.5 < 0.05
        and abs(first.get("dNm", 0.0) - 2.0 * math.pi / 0.5) / (2.0 * math.pi / 0.5) < 0.05
        and abs(porod["porodConstantKp"] - kp_true) / kp_true < 0.05
        and porod["surfaceToVolumeNmInv"] is not None
        and abs(kratky["qPeakNmInv"] - 0.2) < 0.03
    )

    # 26) Fast path: a three-curve manifest runs in one call, writes a
    # compact summary plus an HTML/MD report, and isolates a bad curve.
    from pm_science.fastpath import run_fastpath

    with tempfile.TemporaryDirectory() as fp_dir:
        root = Path(fp_dir)
        dsc_lines = ["temperature_C,heat_flow_mW"]
        dsc_lines += [f"{a:.6f},{b:.8g}" for a, b in zip(dsc_x, dsc_y)]
        (root / "dsc.csv").write_text("\n".join(dsc_lines) + "\n", encoding="utf-8")
        tt_lines = ["strain,stress_MPa"]
        tt_lines += [f"{a:.6f},{b:.6f}" for a, b in zip(t_strain, t_stress)]
        (root / "tt.csv").write_text("\n".join(tt_lines) + "\n", encoding="utf-8")
        waxs_x = np.linspace(10.0, 35.0, 300)
        waxs_y = 100.0 * np.exp(-((waxs_x - 20.0) ** 2) / 80.0) + 60.0 * np.exp(
            -((waxs_x - 22.5) ** 2) / 2.0) + 0.5
        waxs_lines = ["twoTheta_deg,intensity"]
        waxs_lines += [f"{a:.4f},{b:.6f}" for a, b in zip(waxs_x, waxs_y)]
        (root / "waxs.csv").write_text("\n".join(waxs_lines) + "\n", encoding="utf-8")
        manifest = {
            "title": "fastpath selftest",
            "curves": [
                {"id": "dsc", "kind": "dsc", "path": "dsc.csv",
                 "x": "temperature_C", "y": "heat_flow_mW",
                 "args": {"polymer": "pla", "heatingRateCPerMin": 10.0,
                          "sampleMassMg": 5.0, "heatFlowUnit": "mW"}},
                {"id": "tt", "kind": "tensile", "path": "tt.csv",
                 "x": "strain", "y": "stress_MPa"},
                {"id": "waxs", "kind": "waxs", "path": "waxs.csv",
                 "x": "twoTheta_deg", "y": "intensity"},
            ],
            "report": {"generate": True, "name": "fp"},
        }
        (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        summary = run_fastpath(manifest, manifest_path=root / "manifest.json",
                               output_dir=root / "out", workspace_root=root)
        checks["fastpath_three_curve_batch"] = (
            summary["status"] == "OK"
            and summary["okCount"] == 3
            and summary["qc"]["FAIL"] == 0
            and Path(summary["report"]["htmlPath"]).exists()
            and Path(summary["report"]["markdownPath"]).exists()
            and Path(summary["summaryPath"]).stat().st_size < 50_000
        )
        bad_manifest = {
            "curves": [{"id": "bad", "kind": "dsc", "path": "missing.csv"}],
            "report": {"generate": False},
        }
        bad = run_fastpath(bad_manifest, manifest_path=root / "manifest.json", output_dir=root / "out2")
        checks["fastpath_isolates_failures"] = (
            bad["status"] == "PARTIAL"
            and bad["failedCount"] == 1
            and "error" in bad["curves"][0]
        )
        escape_manifest = {
            "curves": [{"id": "escape", "kind": "dsc", "path": "../outside.csv"}],
            "report": {"generate": False},
        }
        escaped = run_fastpath(escape_manifest, manifest_path=root / "manifest.json",
                               output_dir=root / "out3", workspace_root=root)
        checks["fastpath_rejects_escape"] = (
            escaped["status"] == "PARTIAL"
            and "escapes" in str(escaped["curves"][0].get("error"))
        )

    # 27) WAXS q beyond the SAXS 20 nm⁻¹ ceiling must not be a false FAIL.
    waxs_q = np.linspace(10.0, 22.7, 300)
    waxs_i = 100.0 * np.exp(-((waxs_q - 15.2) ** 2) / 0.8) + 1.0
    waxs_pro = saxs_peaks(waxs_q, waxs_i, q_unit="nm^-1", max_peaks=2)
    checks["waxs_qc_avoids_saxs_false_fail"] = (
        waxs_pro["qc"]["status"] != "FAIL"
        and all(check["name"] != "range" or check["status"] != "FAIL" for check in waxs_pro["qc"]["checks"])
    )

    # 28) Avrami fit window: plateau/early noise must not bias t½.
    av_t = np.logspace(2.0, 5.5, 40)
    av_x = 1.0 - np.exp(-0.5 * (av_t / 5000.0) ** 2.0)
    av = avrami_fit(av_t, av_x, fit_min=0.05, fit_max=0.85)
    checks["avrami_fit_window_recovers_half_time"] = (
        av["fitWindow"] == {"min": 0.05, "max": 0.85}
        and abs(av["halfTimeS"] - 5000.0 * math.sqrt(math.log(2.0) / 0.5)) / 5000.0 < 0.05
    )

    # 29) TGA: onset/DTG/residue on a synthetic single-step loss.
    from pm_science.tga import tga_analyze

    tga_t = np.linspace(30.0, 800.0, 800)
    tga_m = 100.0 / (1.0 + np.exp((tga_t - 400.0) / 12.0)) + 40.0
    tga = tga_analyze(tga_t, tga_m, heating_rate_c_per_min=10.0)
    checks["tga_recovers_onset_td_residue"] = (
        tga["qc"]["status"] == "PASS"
        and abs(tga["tdC"] - 400.0) < 2.0
        and abs(tga["residuePercent"] - 40.0) < 0.5
        and tga["onsetC"] is not None and 330.0 < tga["onsetC"] < 390.0
    )

    # 29b) TGA time-unit honesty: a minute-unit column must give the same %/min
    # as the equivalent seconds column (2.6.4 fixed a silent 60x scaling).
    tga_min_time = (tga_t - tga_t[0]) / 10.0
    tga_by_minutes = tga_analyze(tga_t, tga_m, heating_rate_c_per_min=10.0,
                                 time_s=tga_min_time, time_unit="min")
    tga_by_seconds = tga_analyze(tga_t, tga_m, heating_rate_c_per_min=10.0,
                                 time_s=tga_min_time * 60.0)
    checks["tga_time_unit_minutes_matches_seconds"] = (
        tga_by_minutes["dtgPercentPerMin"] is not None
        and tga_by_seconds["dtgPercentPerMin"] is not None
        and abs(tga_by_minutes["dtgPercentPerMin"] - tga_by_seconds["dtgPercentPerMin"])
        / tga_by_seconds["dtgPercentPerMin"] < 0.05
        and tga_by_minutes["quality"]["timeUnit"] == "min"
    )

    # 29c) Integer-quantised signals have a zero noise floor; the QC stats must
    # report snr null, not Infinity (the host JSON parser rejects Infinity).
    qc_zero = qc_series("dma", np.linspace(20.0, 120.0, 50),
                        np.round(np.linspace(1000.0, 1100.0, 50)))
    checks["qc_zero_noise_snr_is_none"] = (
        qc_zero["stats"].get("snr") is None
        and "Infinity" not in json.dumps(qc_zero)
    )

    # 29d) minAdjR2 is configurable: the same fixture with relaxed thresholds
    # must yield survivors instead of an all-eliminated ranking (n=5 panels).
    relaxed = dict(penalty_data)
    relaxed["options"] = {"requiredResponses": ["crystallinity", "birefringence"],
                          "minAdjR2": 0.0, "minR2": 0.3}
    relaxed_result = mechanism_screen(relaxed)
    checks["mechanism_screen_min_adj_r2_configurable"] = (
        len(relaxed_result["survivors"]) >= 1
        and float(relaxed_result["options"]["minAdjR2"]) == 0.0
    )

    # 30) DMA: tanδ peak Tg and rubbery plateau on a synthetic sweep.
    from pm_science.dma import dma_analyze

    dma_t = np.linspace(20.0, 180.0, 400)
    dma_e1 = 2000.0 / (1.0 + np.exp((dma_t - 120.0) / 8.0)) + 20.0
    dma_e2 = 200.0 * np.exp(-((dma_t - 115.0) ** 2) / (2.0 * 10.0 ** 2))
    dma = dma_analyze(dma_t, dma_e1, loss_modulus_mpa=dma_e2, plateau_range_c=(140.0, 170.0))
    checks["dma_recovers_tan_delta_tg_and_plateau"] = (
        dma["tanDeltaPeakC"] is not None and abs(dma["tanDeltaPeakC"] - 115.0) < 8.0
        and dma["rubberyPlateauMPa"] is not None and 30.0 < dma["rubberyPlateauMPa"] < 60.0
    )

    # 30b) tanδ flow-point artifact: E′ collapses above ~150 °C so tanδ = E″/E′
    # diverges into a numeric peak that is not a transition (PLA: 7.4 @ 114 °C
    # while Tm = 178 °C). The peak window must select the real Tg and still
    # report the global artifact peak alongside for audit.
    dma_art_t = np.linspace(20.0, 180.0, 400)
    dma_art_e1 = 2500.0 / (1.0 + np.exp((dma_art_t - 140.0) / 3.0)) + 2.0  # collapse at ~140 °C
    dma_art_tan = (
        0.3 * np.exp(-((dma_art_t - 65.0) ** 2) / (2.0 * 12.0 ** 2))
        + 0.001
        + 0.05 * np.exp((dma_art_t - 140.0) / 8.0)  # divergence tail above the flow point
    )
    dma_art = dma_analyze(dma_art_t, dma_art_e1, tan_delta=dma_art_tan)
    dma_win = dma_analyze(
        dma_art_t, dma_art_e1, tan_delta=dma_art_tan, tan_delta_peak_range_c=(20.0, 110.0))
    checks["dma_peak_window_excludes_flow_artifact"] = (
        dma_art["tanDeltaPeakC"] is not None and dma_art["tanDeltaPeakC"] > 140.0
        and dma_win["tanDeltaPeakC"] is not None and abs(dma_win["tanDeltaPeakC"] - 65.0) < 6.0
        and dma_win["tanDeltaGlobalPeakC"] is not None and dma_win["tanDeltaGlobalPeakC"] > 140.0
        and dma_win["tanDeltaPeakRangeC"] == [20.0, 110.0]
    )

    # 31) Arrhenius: recover a known 80 kJ/mol activation energy.
    from pm_science.arrhenius import arrhenius_fit as arrhenius_kinetics

    arr_t = np.array([300.0, 320.0, 340.0, 360.0, 380.0, 400.0])
    arr_y = np.exp(80_000.0 / (8.314462618 * arr_t))
    arr = arrhenius_kinetics(arr_t, arr_y, temperature_unit="K")
    checks["arrhenius_recovers_activation_energy"] = (
        abs(arr["activationEnergyKJmol"] - 80.0) < 0.1 and arr["r2"] > 0.999
    )

    # 32) WAXS index: PE orthorhombic (110)/(200) candidate from two q peaks.
    from pm_science.waxs_index import index_waxs_peaks

    idx = index_waxs_peaks([15.29, 16.98], polymer="pe")
    checks["waxs_index_matches_pe_orthorhombic"] = (
        len(idx["candidates"]) >= 1
        and idx["candidates"][0]["lattice"] == "PE_orthorhombic"
        and [row["hkl"] for row in idx["candidates"][0]["matched"]] == ["110", "200"]
    )

    # 33) P0-2: direction vocabulary up/down/flat, coefficient_signs shapes and
    # bare-sign rejection. The old engine compared direction == "+" so every
    # up/down prediction using the documented words was inverted.
    cols_dir = ["x", "y_up", "y_down", "y_flat"]
    rows_dir = [[float(i), float(i), float(10 - i), 5.0 + (0.4 if i % 2 else -0.4)]
                for i in range(1, 9)]
    dir_result = mechanism_screen({
        "columns": cols_dir,
        "rows": rows_dir,
        "hypotheses": [
            {"id": "UP", "rationale": "r",
             "terms": [{"response": "y_up", "form": "linear", "factors": ["x"],
                        "coefficient_signs": {"b1": ">0"}}],
             "predictions": [{"response": "y_up", "direction": "up", "factor": "x"}]},
            {"id": "DOWN", "rationale": "r",
             "terms": [{"response": "y_down", "form": "linear", "factors": ["x"],
                        "coefficient_signs": ["b1<0"]}],
             "predictions": [{"response": "y_down", "direction": "down", "factor": "x"}]},
            {"id": "FLAT", "rationale": "r",
             "terms": [{"response": "y_flat", "form": "linear", "factors": ["x"]}],
             "predictions": [{"response": "y_flat", "direction": "flat", "factor": "x"}]},
        ],
        "options": {"requiredResponses": [], "minR2": 0.0, "minAdjR2": -1.0},
    })
    dir_by_id = {item["id"]: item for item in dir_result["hypotheses"]}
    checks["mechanism_screen_direction_up_down_flat"] = (
        dir_by_id["UP"]["predictions"][0]["status"] == "ok"
        and dir_by_id["UP"]["terms"][0]["signViolations"] == []
        and dir_by_id["DOWN"]["predictions"][0]["status"] == "ok"
        and dir_by_id["DOWN"]["terms"][0]["signViolations"] == []
        and dir_by_id["FLAT"]["predictions"][0]["status"] == "ok"
        and dir_result["directionChecks"]["usedInRanking"] is True
        and len(dir_result["directionChecks"]["items"]) == 3
    )
    contradicted = mechanism_screen({
        "columns": cols_dir, "rows": rows_dir,
        "hypotheses": [{"id": "BAD", "rationale": "r",
                        "terms": [{"response": "y_up", "form": "linear", "factors": ["x"]}],
                        "predictions": [{"response": "y_up", "direction": "down", "factor": "x"}]}],
        "options": {"requiredResponses": [], "minR2": 0.0, "minAdjR2": -1.0},
    })
    checks["mechanism_screen_direction_contradiction"] = (
        contradicted["hypotheses"][0]["predictions"][0]["status"] == "violated"
        and contradicted["survivors"] == []
    )
    try:
        mechanism_screen({
            "columns": cols_dir, "rows": rows_dir,
            "hypotheses": [{"id": "BARE", "rationale": "r",
                            "terms": [{"response": "y_up", "form": "linear", "factors": ["x"],
                                       "coefficient_signs": ["+"]}]}],
        })
        checks["mechanism_screen_bare_sign_rejected"] = False
    except ValueError as cause:
        checks["mechanism_screen_bare_sign_rejected"] = (
            "INVALID_HYPOTHESES" in str(cause) and "lacks a coefficient name" in str(cause))

    # 34) P0-1: isothermal Integral(%) -> onset, t1/2, Avrami n/K.
    from pm_science.iso_crystallization import isothermal_crystallization_analyze

    iso_t = np.linspace(30.0, 120.0, 181)
    iso_rel_s = (iso_t - iso_t[0]) * 60.0 + 1.0
    true_n = 2.2
    true_half_min = 15.0
    true_k = math.log(2.0) / (true_half_min * 60.0) ** true_n
    iso_x_pct = 100.0 * (1.0 - np.exp(-true_k * iso_rel_s ** true_n))
    iso = isothermal_crystallization_analyze(iso_t, iso_x_pct, time_unit="min")
    iso_fraction = isothermal_crystallization_analyze(iso_t, iso_x_pct / 100.0, time_unit="min")
    checks["iso_crystallization_recovers_avrami"] = (
        iso["conversionUnit"] == "percent"
        and abs(iso["halfTimeMin"] - true_half_min) / true_half_min < 0.03
        and abs(iso["n"] - true_n) < 0.03
        and iso["r2"] is not None and iso["r2"] > 0.999
        and iso["monotonic"] is True
        and iso_fraction["conversionUnit"] == "fraction"
        and abs(iso_fraction["halfTimeMin"] - iso["halfTimeMin"]) < 1e-6
    )
    incomplete_cut = int(np.searchsorted(iso_t, iso_t[0] + 20.0))
    incomplete = isothermal_crystallization_analyze(iso_t[:incomplete_cut], iso_x_pct[:incomplete_cut], time_unit="min")
    checks["iso_crystallization_warns_incomplete"] = (
        incomplete["completeFraction"] < 0.9
        and any("incomplete" in warning for warning in incomplete["warnings"])
    )

    # 35) P0-3: vendor DTG cross-check catches the 60x minute/second mistake.
    tga_dtg_obs = np.gradient(tga_m, (tga_t - tga_t[0]) / 10.0)
    tga_ok = tga_analyze(
        tga_t, tga_m, heating_rate_c_per_min=10.0, time_s=tga_min_time, time_unit="min",
        dtg_percent_per_min=tga_dtg_obs)
    tga_wrong = tga_analyze(
        tga_t, tga_m, heating_rate_c_per_min=10.0, time_s=tga_min_time, time_unit="s",
        dtg_percent_per_min=tga_dtg_obs)
    checks["tga_dtg_crosscheck_detects_60x"] = (
        tga_ok["dtgUnitCrossCheck"] is not None
        and tga_ok["dtgUnitCrossCheck"]["status"] == "consistent"
        and tga_wrong["dtgUnitCrossCheck"] is not None
        and tga_wrong["dtgUnitCrossCheck"]["status"] == "suspected_time_unit_60x"
        and abs(tga_wrong["dtgPercentPerMin"] / tga_ok["dtgPercentPerMin"] - 60.0) < 1e-3
        and any("wrong" in warning for warning in tga_wrong["warnings"])
    )

    # 36) P1-1: explicit DSC windows + baseline sensitivity metadata.
    dsc_windowed = dsc_analyze(
        dsc_x, dsc_y, polymer="pla", heating_rate_c_per_min=10.0, sample_mass_mg=5.0,
        melting_window_c=(150.0, 180.0), baseline_mode="robust_quadratic")
    dsc_linear = dsc_analyze(
        dsc_x, dsc_y, polymer="pla", heating_rate_c_per_min=10.0, sample_mass_mg=5.0,
        melting_window_c=(150.0, 180.0), baseline_mode="linear")
    checks["dsc_explicit_window_and_baseline_sensitivity"] = (
        dsc_windowed["windowsUsed"]["meltingWindowC"] == [150.0, 180.0]
        and dsc_windowed["melting"] is not None
        and abs(dsc_windowed["melting"]["peak_c"] - 165.0) < 3.0
        and dsc_windowed["baselineUsed"]["degree"] == 2
        and dsc_linear["baselineUsed"]["degree"] == 1
        and dsc_windowed["baselineSensitivity"] is not None
        and isinstance(dsc_linear["baselineSensitivity"]["deltaHmJgLinearBaseline"], float)
    )

    # 36b) Cooling scan: the exothermic peak is melt crystallization (Tc), not
    # cold crystallization; the scan direction is reported and ΔHc is computed.
    cool_x = np.linspace(220.0, 20.0, 400)
    cool_sigma, cool_height = 2.5, 8.0
    cool_y = 0.01 * (cool_x - 120.0) + cool_height * np.exp(-((cool_x - 110.0) ** 2) / (2.0 * cool_sigma ** 2))
    cool_y = cool_y + dsc_rng.normal(0.0, 0.01, cool_x.size)
    cool = dsc_analyze(cool_x, cool_y, polymer="pla", heating_rate_c_per_min=10.0, sample_mass_mg=5.0)
    expected_cool = cool_height * cool_sigma * math.sqrt(2.0 * math.pi) / (10.0 / 60.0) / 5.0
    checks["dsc_cooling_scan_reports_melt_crystallization"] = (
        cool["scanDirection"] == "cooling"
        and cool["melting"] is None
        and cool["coldCrystallization"] is None
        and cool["deltaHccJg"] is None
        and cool["meltCrystallization"] is not None
        and abs(cool["meltCrystallization"]["peak_c"] - 110.0) < 3.0
        and cool["deltaHcJg"] is not None
        and abs(cool["deltaHcJg"] - expected_cool) / expected_cool < 0.15
        and any(row["type"] == "melt_crystallization" for row in cool["transitions"])
        and not any(row["type"] == "cold_crystallization" for row in cool["transitions"])
    )

    # 37) P1-5: repeated-temperature DMA rows no longer fail QC; reference
    # moduli and flow-filtered plateau are reported.
    dma_dup_t = np.concatenate([dma_t, dma_t[:20]])
    dma_dup_e1 = np.concatenate([dma_e1, dma_e1[:20]])
    dma_dup_e2 = np.concatenate([dma_e2, dma_e2[:20]])
    dma_dup = dma_analyze(
        dma_dup_t, dma_dup_e1, loss_modulus_mpa=dma_dup_e2, plateau_range_c=(140.0, 170.0))
    dma_dup_max = dma_analyze(
        dma_dup_t, dma_dup_e1, loss_modulus_mpa=dma_dup_e2, plateau_range_c=(140.0, 170.0),
        duplicate_policy="max")
    checks["dma_duplicate_axis_qc_and_reference_moduli"] = (
        dma_dup["qc"]["status"] == "PASS"
        and dma_dup["quality"]["duplicateTemperatureRows"] == 20
        and dma_dup["quality"]["uniqueTemperaturePoints"] == len(dma_t)
        and "100" in dma_dup["storageModulusAtReferenceC"]
        and dma_dup["plateauPointsUsed"] >= 3
        and abs(dma_dup_max["tanDeltaPeakC"] - dma_dup["tanDeltaPeakC"]) < 1e-9
    )

    # 38) P2-4: readable tiny p-values and threshold transparency.
    from pm_science.nucleation import nucleation_analyze

    nuc_times = [1.0, 2.0, 3.0, 4.0, 5.0]
    nuc = nucleation_analyze(
        ["ref"] * 5 + ["fast"] * 5,
        nuc_times + nuc_times,
        [1.0, 2.001, 3.0, 4.001, 5.0] + [2.0, 4.001, 6.0, 8.001, 10.0],
    )
    nuc_comp = nuc["comparisons"][0]
    checks["nucleation_pvalue_formatted_and_thresholds"] = (
        nuc_comp["growthDiffPValueFormatted"] is not None
        and nuc_comp["growthDiffPValue"] is not None and nuc_comp["growthDiffPValue"] < 1e-6
        and nuc_comp["growthDiffPValueFormatted"] == "<1e-6"
        and nuc["summary"]["thresholds"]["growthChangeFraction"] == 0.1
        and isinstance(nuc["summary"]["significantButWithinThreshold"], list)
    )

    # 39) P2-5: report lint flags un-evidenced gaps and uncited narrative numbers.
    from pm_science.report import lint_payload

    lint_warnings = lint_payload({
        "title": "T",
        "sections": [{"heading": "H", "narrative": "Tg = 66.1 °C without a citation"}],
        "gaps": ["no t1/2"],
    })
    checks["report_lint_flags_gap_and_uncited_numbers"] = (
        len(lint_warnings) >= 2
        and any("checkedColumns" in warning for warning in lint_warnings)
        and any("EV-" in warning for warning in lint_warnings)
        and any("no verdict" in warning for warning in lint_warnings)
    )

    # 39b) Report verdict: Markdown ends with VERDICT: … and HTML carries the card.
    verdict_payload = {
        "title": "T",
        "verdict": "PARTIAL",
        "sections": [{"heading": "H", "narrative": "Tg = 66.1 °C (EV-1-aaaa)."}],
    }
    with tempfile.TemporaryDirectory() as verdict_dir:
        verdict_render = render_report(verdict_payload, verdict_dir, "verdict")
        verdict_md = Path(verdict_render["markdownPath"]).read_text(encoding="utf-8")
        verdict_html = Path(verdict_render["htmlPath"]).read_text(encoding="utf-8")
    verdict_lines = [line for line in verdict_md.splitlines() if line.strip() != ""]
    checks["report_verdict_last_line_and_lint"] = (
        verdict_lines[-1] == "VERDICT: PARTIAL"
        and "VERDICT: PARTIAL" in verdict_html
    )

    exit_code = check(checks)
    print(json.dumps({"summary": {k: bool(v) for k, v in checks.items()}}, ensure_ascii=False))
    return exit_code


def md_checks(checks: dict[str, bool]) -> None:
    """Deck-generation and parser truth checks (no LAMMPS binary needed)."""
    deck = build_deck("equilibrate", 20, 64)
    deck_deform = build_deck("deform", 20, 64, stretch=1.8)
    deck_cool = build_deck("cool", 20, 64, final_temperature=0.1)
    checks["md_deck_structure"] = (
        "fene/standard" in deck
        and "lj/cut 1.1224620483" in deck
        and "read_data" in deck
        and "fix deflect" not in deck
        and "fix deflect" in deck_deform
        and deck.count("fix integr all nvt temp") == 1
        and deck_cool.count("fix integr all nvt temp") == 1
        and deck_cool.splitlines()[-1] == 'print "PM_RESULT job=cool"'
    )
    from pm_science.md import build_data_file

    data_file = build_data_file(20, 64, 0.85)
    atom_rows = [line for line in data_file.split("Atoms # molecular", 1)[1].split("Bonds", 1)[0].strip().splitlines() if line.strip()]
    bond_rows = [line for line in data_file.split("Bonds", 1)[1].strip().splitlines() if line.strip()]
    checks["md_data_file_counts"] = (
        len(atom_rows) == 64 * 20
        and len(bond_rows) == 64 * 19
        and "1216 bonds" in data_file
    )
    stdout = (
        "Step Temp Press PotEng TotEng\n"
        "0 1.0 -10.0 -2000.0 -2000.0\n"
        "1000 1.0 -5.0 -1500.0 -1500.0\n"
        "Loop time of 1.0 on 1 procs\n"
        'print "PM_RESULT job=equilibrate rg=1.23"\n'
        "PM_RESULT job=equilibrate rg=1.23\n"
    )
    parsed = parse_pm_results(stdout)
    thermo = parse_thermo(stdout)
    checks["md_parsers_extract_truth"] = (
        parsed == {"job": "equilibrate", "rg": "1.23"}
        and len(thermo) == 2
        and thermo[-1]["Step"] == 1000.0
        and thermo[-1]["Temp"] == 1.0
    )
    rg = parse_rg_file("# Time-averaged data for fix rgfile\n# TimeStep nchunks c_rgt\n1000 64 1.20 1.25\n2000 64 1.30 1.35\n")
    checks["md_rg_file_mean"] = abs(rg - (1.20 + 1.25 + 1.30 + 1.35) / 4.0) < 1e-12


if __name__ == "__main__":
    raise SystemExit(main())
