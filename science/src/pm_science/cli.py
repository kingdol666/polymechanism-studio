"""JSON stdin/stdout bridge for the Host's pm-science tools.

The Host spawns this script with the science virtualenv interpreter and sends
one request, so no FastMCP process has to stay alive:

    {"tool": "waxs", "args": {"twoTheta": [...], "intensity": [...]}}

It answers with ``{"ok": true, "data": {...}}`` or a structured error. Input
arrays are produced by the Host from workspace CSV files.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

# ``-I`` keeps the script directory off sys.path; add the package root.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# Windows consoles default to GBK; the Host always speaks UTF-8 JSON.
if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

import numpy as np  # noqa: E402


def _array(value: object) -> np.ndarray:
    return np.asarray(value, dtype=float)


def _json_safe(value: object) -> object:
    """Replace non-finite floats (NaN/Inf) with None for strict JSON output.

    Python's json.dumps emits bare NaN/Infinity by default, which the Host's
    JSON.parse rejects ("science process exited 0" with no envelope). Preview
    tables and some QC stats legitimately contain missing cells / infinite
    ratios, so sanitize once at the CLI boundary.
    """
    if isinstance(value, float):
        return value if np.isfinite(value) else None
    if isinstance(value, (np.floating,)):
        number = float(value)
        return number if np.isfinite(number) else None
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.bool_,)):
        return bool(value)
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    if isinstance(value, np.ndarray):
        return _json_safe(value.tolist())
    return value


def _waxs(args: dict[str, object]) -> dict[str, object]:
    from pm_science.waxs import waxs_crystallinity

    centers = args.get("peakCenters") or [22.5]
    return waxs_crystallinity(
        _array(args["twoTheta"]),
        _array(args["intensity"]),
        halo_center_guess=float(args.get("haloCenter", 20.0)),
        peak_centers_guess=tuple(float(value) for value in centers),
        halo_width_guess=float(args.get("haloWidth", 5.0)),
        peak_width_guess=float(args.get("peakWidth", 1.2)),
    )


def _ftir(args: dict[str, object]) -> dict[str, object]:
    from pm_science.ftir import ftir_peak_fit

    centers = args.get("peakCenters") or [3330.0, 2940.0, 1420.0, 1090.0]
    return ftir_peak_fit(
        _array(args["wavenumber"]),
        _array(args["absorbance"]),
        peak_centers_guess=tuple(float(value) for value in centers),
    )


def _saxs(args: dict[str, object]) -> dict[str, object]:
    from pm_science.saxs import saxs_reduce

    background = args.get("background")
    return saxs_reduce(
        _array(args["q"]),
        _array(args["intensity"]),
        None if background is None else _array(background),
    )


def _hermans(args: dict[str, object]) -> dict[str, object]:
    from pm_science.orientation import hermans_factor

    return hermans_factor(
        _array(args["azimuth"]),
        _array(args["intensity"]),
        baseline=float(args.get("baseline", 0.0)),
    )


def _relax(args: dict[str, object]) -> dict[str, object]:
    from pm_science.relax import fit_relaxation

    return fit_relaxation(
        _array(args["time"]),
        _array(args["signal"]),
        model=str(args.get("model", "kww")),
    )


def _literature_read(args: dict[str, object]) -> dict[str, object]:
    from pypdf import PdfReader

    path = Path(str(args["path"]))
    max_chars = max(1, int(args.get("maxChars", 16000)))
    start = max(0, int(args.get("startChar", 0)))
    reader = PdfReader(str(path))
    passages: list[str] = []
    for page in reader.pages:
        try:
            passages.append(page.extract_text() or "")
        except Exception:  # noqa: BLE001 - a damaged page must not kill the read
            passages.append("")
    text = "\n".join(passages).strip()
    meta = reader.metadata or {}
    title = meta.get("/Title") if hasattr(meta, "get") else None
    author = meta.get("/Author") if hasattr(meta, "get") else None
    window = text[start:start + max_chars]
    next_start = start + len(window)
    return {
        "status": "OK",
        "path": str(path),
        "pages": len(reader.pages),
        "title": str(title) if title else None,
        "author": str(author) if author else None,
        "chars": len(text),
        "startChar": start,
        "truncated": next_start < len(text),
        "nextStartChar": next_start if next_start < len(text) else None,
        "text": window,
    }


def _literature_search(args: dict[str, object]) -> dict[str, object]:
    from pm_science.litsearch import search_works

    return search_works(dict(args))


def _literature_download(args: dict[str, object]) -> dict[str, object]:
    from pm_science.litsearch import download_doi

    return download_doi(dict(args))


def _literature_browser_download(args: dict[str, object]) -> dict[str, object]:
    from pm_science.litbrowser import download_via_browser

    return download_via_browser(dict(args))


def _literature_screen(args: dict[str, object]) -> dict[str, object]:
    from pm_science.litsearch import screen_candidates

    return screen_candidates(dict(args))


def _chain_mech(args: dict[str, object]) -> dict[str, object]:
    from pm_science.chain_mech import chain_mechanics

    probe_force = args.get("probeForcePn")
    probe_extension = args.get("probeExtensionNm")
    return chain_mechanics(
        str(args["model"]),
        float(args["contourNm"]),
        float(args["temperatureK"]),
        segment_nm=float(args.get("segmentNm", 1.0)),
        persistence_nm=float(args.get("persistenceNm", 1.0)),
        probe_force_pn=None if probe_force is None else float(probe_force),
        probe_extension_nm=None if probe_extension is None else float(probe_extension),
        grid_points=int(args.get("gridPoints", 60)),
    )


def _rubber(args: dict[str, object]) -> dict[str, object]:
    from pm_science.rubber import rubber_elasticity

    return rubber_elasticity(
        str(args["mode"]),
        float(args["shearModulusMPa"]),
        int(args["linksPerChain"]),
        stretch_x=float(args.get("stretchX", 1.0)),
        stretch_y=float(args.get("stretchY", 1.0)),
        grid_points=int(args.get("gridPoints", 40)),
        max_stretch=float(args.get("maxStretch", 2.0)),
    )


def _viscoelastic(args: dict[str, object]) -> dict[str, object]:
    part = str(args["part"])
    if part == "rouse":
        from pm_science.viscoelastic import rouse_spectrum

        return rouse_spectrum(
            int(args["beadsPerChain"]),
            float(args["kuhnLengthNm"]),
            float(args["frictionPerBead"]),
            float(args["chainNumberDensity"]),
            float(args["temperatureK"]),
            modes_reported=int(args.get("modesReported", 10)),
        )
    from pm_science.viscoelastic import shift_factors

    temps = args.get("temperaturesK")
    if not isinstance(temps, list):
        raise ValueError("shift needs temperaturesK list")
    shift_model = str(args.get("shiftModel", "wlf"))
    c1 = args.get("c1")
    c2 = args.get("c2K")
    return shift_factors(
        shift_model,  # type: ignore[arg-type]
        float(args["referenceTemperatureK"]),
        [float(v) for v in temps],
        **({
            "c1": float(c1),
            "c2_k": float(c2),
        } if c1 is not None and c2 is not None else {}),
        vft_t_inf_k=None if args.get("vftTinfK") is None else float(args["vftTinfK"]),  # type: ignore[arg-type]
    )


def _chain_stats(args: dict[str, object]) -> dict[str, object]:
    from pm_science.chain_stats import chain_stats

    stretch_y = args.get("stretchY")
    stretch_z = args.get("stretchZ")
    return chain_stats(
        int(args["beadsPerChain"]),
        float(args["kuhnLengthNm"]),
        stretch_x=float(args.get("stretchX", 1.0)),
        stretch_y=None if stretch_y is None else float(stretch_y),
        stretch_z=None if stretch_z is None else float(stretch_z),
    )


def _avrami(args: dict[str, object]) -> dict[str, object]:
    from pm_science.avrami import avrami_fit, avrami_predict

    times = args.get("time")
    x = args.get("crystallinity")
    if isinstance(times, list) and isinstance(x, list):
        return avrami_fit(
            [float(v) for v in times],
            [float(v) for v in x],
            fit_min=float(args.get("fitMin", 1e-4)),
            fit_max=float(args.get("fitMax", 1.0 - 1e-4)),
        )
    exponent = args.get("n")
    rate = args.get("K")
    predict_time = args.get("predictTime")
    if exponent is None or rate is None or not isinstance(predict_time, list):
        raise ValueError("avrami needs time+crystallinity lists, or n+K+predictTime")
    return avrami_predict(float(exponent), float(rate), [float(v) for v in predict_time])


def _iso_crystallization(args: dict[str, object]) -> dict[str, object]:
    from pm_science.iso_crystallization import isothermal_crystallization_analyze

    return isothermal_crystallization_analyze(
        [float(v) for v in args["time"]],
        [float(v) for v in args["conversion"]],
        time_unit=str(args.get("timeUnit", "min")),
        conversion_unit=None if args.get("conversionUnit") is None else str(args["conversionUnit"]),
        fit_min=float(args.get("fitMin", 0.05)),
        fit_max=float(args.get("fitMax", 0.8)),
    )


def _flory(args: dict[str, object]) -> dict[str, object]:
    from pm_science.flory import flory_huggins

    chi = args.get("chi")
    chi_a = args.get("chiA")
    chi_b = args.get("chiB")
    temperature = args.get("temperatureK")
    return flory_huggins(
        int(args["n1"]),
        int(args["n2"]),
        chi=None if chi is None else float(chi),
        chi_a=None if chi_a is None else float(chi_a),
        chi_b=float(chi_b if chi_b is not None else 0.0),
        temperature_k=None if temperature is None else float(temperature),
        phi=float(args.get("phi", 0.5)),
        phi_grid_points=int(args.get("gridPoints", 49)),
    )


def _tg_blend(args: dict[str, object]) -> dict[str, object]:
    from pm_science.tg_blend import tg_blend

    masses = args.get("molarMass")
    temps = args.get("tgK")
    return tg_blend(
        str(args["part"]),
        molar_mass=[float(v) for v in masses] if isinstance(masses, list) else None,
        tg_k=[float(v) for v in temps] if isinstance(temps, list) else None,
        tg_infinity_k=None if args.get("tgInfinityK") is None else float(args["tgInfinityK"]),
        constant_k=None if args.get("constantK") is None else float(args["constantK"]),
        predict_molar_mass=None if args.get("predictMolarMass") is None else float(args["predictMolarMass"]),
        weight1=None if args.get("weight1") is None else float(args["weight1"]),
        tg1_k=None if args.get("tg1K") is None else float(args["tg1K"]),
        weight2=None if args.get("weight2") is None else float(args["weight2"]),
        tg2_k=None if args.get("tg2K") is None else float(args["tg2K"]),
        k_constant=float(args.get("kConstant", 1.0)),
    )


def _diffusion(args: dict[str, object]) -> dict[str, object]:
    from pm_science.diffusion import diffusion as run_diffusion

    temps = args.get("temperatureK")
    diffs = args.get("diffusivity")
    if isinstance(temps, list) and isinstance(diffs, list):
        return run_diffusion("arrhenius", temperature_k=[float(v) for v in temps], diffusivity=[float(v) for v in diffs])
    fields = {
        key: args[key]
        for key in (
            "d0", "activationJPerMol", "omega1", "v1Star", "k11", "k21K", "tg1K",
            "k12", "k22K", "tg2K", "temperatureK", "gamma",
        )
        if key in args
    }
    snake = {
        "d0": "d0", "activationJPerMol": "activation_j_per_mol", "omega1": "omega1",
        "v1Star": "v1_star", "k11": "k11", "k21K": "k21_k", "tg1K": "tg1_k",
        "k12": "k12", "k22K": "k22_k", "tg2K": "tg2_k", "temperatureK": "temperature_k",
        "gamma": "gamma",
    }
    return run_diffusion("vrentas-duda", **{snake[key]: value for key, value in fields.items()})


def _md_run(args: dict[str, object]) -> dict[str, object]:
    from pm_science.md import run_md

    return run_md(args)


def _waxs_pro(args: dict[str, object]) -> dict[str, object]:
    from pm_science.waxs_pro import air_remove, orientation_hermans, peak_fit_pro

    op = str(args.get("op", ""))
    if op == "airremove":
        air = args.get("air")
        if air is None:
            raise ValueError("airremove requires an air intensity array")
        return air_remove(
            _array(args["twoTheta"]),
            _array(args["sample"]),
            _array(air),
            edge_points=int(args.get("edgePoints", 10)),
            window=None
            if args.get("window") is None
            else (float(args["window"][0]), float(args["window"][1])),
        )
    if op == "peakfit":
        return peak_fit_pro(
            _array(args["twoTheta"]),
            _array(args["intensity"]),
            list(args.get("peaks") or []),
            wavelength_angstrom=float(args.get("wavelengthAngstrom", 1.5418)),
            scherrer_constant=float(args.get("scherrerConstant", 0.89)),
            fit_range=None
            if args.get("fitRange") is None
            else (float(args["fitRange"][0]), float(args["fitRange"][1])),
        )
    if op == "orientation":
        air = args.get("air")
        return orientation_hermans(
            _array(args["azimuth"]),
            _array(args["intensity"]),
            float(args["twoThetaPeak"]),
            None if air is None else _array(air),
            k=float(args.get("k", 1.0)),
            gap_masks=[(float(w[0]), float(w[1])) for w in (args.get("gapMasks") or [])],
            fit_range=(
                float(args.get("fitRange", [90.0, 180.0])[0]),
                float(args.get("fitRange", [90.0, 180.0])[1]),
            ),
            wavelength_angstrom=float(args.get("wavelengthAngstrom", 1.5418)),
            legacy_baseline_square=bool(args.get("legacyBaselineSquare", False)),
        )
    raise ValueError(f"unknown waxs_pro op: {op}")


def _report(args: dict[str, object]) -> dict[str, object]:
    from pm_science.report import render_report

    payload = args.get("payload")
    if not isinstance(payload, dict):
        raise ValueError("report requires a payload object")
    return render_report(
        payload,
        str(args["outputDir"]),
        str(args.get("name", "report")),
        dry_run=bool(args.get("dryRun", False)),
    )


def _mechanism_screen(args: dict[str, object]) -> dict[str, object]:
    from pm_science.mechanism_screen import screen

    return screen(args)


def _dsc(args: dict[str, object]) -> dict[str, object]:
    from pm_science.dsc import dsc_analyze

    delta_h0 = args.get("deltaH0Jg")
    rate = args.get("heatingRateCPerMin")
    mass = args.get("sampleMassMg")
    tg_range = args.get("tgRangeC")
    gate = args.get("transitionGate")
    melting_window = args.get("meltingWindowC")
    cold_window = args.get("coldCrystallizationWindowC")
    return dsc_analyze(
        _array(args["temperature"]),
        _array(args["heatFlow"]),
        polymer=str(args.get("polymer", "generic")),
        delta_h0_j_g=None if delta_h0 is None else float(delta_h0),
        endotherm_sign=int(args.get("endothermSign", -1)),
        heating_rate_c_per_min=None if rate is None else float(rate),
        sample_mass_mg=None if mass is None else float(mass),
        tg_range_c=None if tg_range is None else (float(tg_range[0]), float(tg_range[1])),
        heat_flow_unit=str(args.get("heatFlowUnit", "mW")),
        transition_gate=gate if isinstance(gate, dict) else None,
        melting_window_c=None if melting_window is None else (float(melting_window[0]), float(melting_window[1])),
        cold_crystallization_window_c=None if cold_window is None else (float(cold_window[0]), float(cold_window[1])),
        baseline_mode=str(args.get("baselineMode", "robust_quadratic")),
    )


def _tensile(args: dict[str, object]) -> dict[str, object]:
    from pm_science.tensile import tensile_analyze

    window = args.get("elasticWindow")
    return tensile_analyze(
        _array(args["strain"]),
        _array(args["stress"]),
        elastic_window=None if window is None else (float(window[0]), float(window[1])),
        yield_offset=float(args.get("yieldOffset", 0.002)),
    )


def _rheology(args: dict[str, object]) -> dict[str, object]:
    from pm_science.rheology import rheology_analyze

    omega = args.get("omega")
    loss = args.get("loss")
    strain = args.get("strain")
    temperature = args.get("temperature")
    reference = args.get("referenceTemperatureC")
    return rheology_analyze(
        omega=None if omega is None else _array(omega),
        storage=_array(args["storage"]),
        loss=None if loss is None else _array(loss),
        strain=None if strain is None else _array(strain),
        temperature=None if temperature is None else _array(temperature),
        reference_temperature_c=None if reference is None else float(reference),
    )


def _saxs_pro(args: dict[str, object]) -> dict[str, object]:
    from pm_science.saxs_pro import saxs_kratky, saxs_peaks, saxs_porod

    op = str(args.get("op", "peaks"))
    unit = str(args.get("qUnit", "nm^-1"))
    qc_kind = str(args.get("qcKind", "auto"))
    if op == "peaks":
        centers = args.get("peakCenters")
        return saxs_peaks(
            _array(args["q"]),
            _array(args["intensity"]),
            q_unit=unit,
            peak_centers=None if not centers else tuple(float(value) for value in centers),
            max_peaks=int(args.get("maxPeaks", 4)),
            qc_kind=qc_kind,
        )
    if op == "porod":
        fit_range = args.get("fitRange")
        return saxs_porod(
            _array(args["q"]),
            _array(args["intensity"]),
            q_unit=unit,
            fit_range=None if fit_range is None else (float(fit_range[0]), float(fit_range[1])),
            qc_kind=qc_kind,
        )
    if op == "kratky":
        return saxs_kratky(_array(args["q"]), _array(args["intensity"]), q_unit=unit, qc_kind=qc_kind)
    raise ValueError(f"unknown saxs_pro op: {op}")


def _tga(args: dict[str, object]) -> dict[str, object]:
    from pm_science.tga import tga_analyze

    time = args.get("time")
    dtg = args.get("dtg")
    return tga_analyze(
        _array(args["temperature"]),
        _array(args["mass"]),
        mass_unit=str(args.get("massUnit", "percent")),
        heating_rate_c_per_min=None if args.get("heatingRateCPerMin") is None else float(args["heatingRateCPerMin"]),
        onset_fraction=float(args.get("onsetFraction", 0.05)),
        atmosphere=None if args.get("atmosphere") is None else str(args["atmosphere"]),
        time_s=None if time is None else _array(time),
        time_unit=str(args.get("timeUnit", "s")),
        time_unit_inferred=bool(args.get("timeUnitInferred", False)),
        time_unit_source=str(args.get("timeUnitSource", "explicit")),
        dtg_percent_per_min=None if dtg is None else _array(dtg),
    )


def _dma(args: dict[str, object]) -> dict[str, object]:
    from pm_science.dma import dma_analyze

    loss = args.get("loss")
    tan = args.get("tanDelta")
    plateau = args.get("plateauRangeC")
    tan_peak = args.get("tanDeltaPeakRangeC")
    references = args.get("referenceTemperaturesC")
    return dma_analyze(
        _array(args["temperature"]),
        _array(args["storage"]),
        loss_modulus_mpa=None if loss is None else _array(loss),
        tan_delta=None if tan is None else _array(tan),
        plateau_range_c=None if plateau is None else (float(plateau[0]), float(plateau[1])),
        tan_delta_peak_range_c=None if tan_peak is None else (float(tan_peak[0]), float(tan_peak[1])),
        density_kg_m3=None if args.get("densityKgM3") is None else float(args["densityKgM3"]),
        duplicate_policy=str(args.get("duplicatePolicy", "none")),
        plateau_min_fraction_of_max=float(args.get("plateauMinFractionOfMax", 0.01)),
        reference_temperatures_c=tuple(float(v) for v in references) if isinstance(references, (list, tuple)) else (25.0, 40.0, 60.0, 80.0, 100.0),
    )


def _nucleation(args: dict[str, object]) -> dict[str, object]:
    from pm_science.nucleation import nucleation_analyze

    raw_density = args.get("density")
    # JSON null keeps the row (N missing at that time) as NaN, not as an error.
    density = None if raw_density is None else [
        float("nan") if value is None else float(value) for value in raw_density
    ]
    reference = args.get("reference")
    return nucleation_analyze(
        [str(item) for item in args["sample"]],
        _array(args["time"]),
        _array(args["radiusUm"]),
        density_per_mm2=density,
        time_unit=str(args.get("timeUnit", "min")),
        reference=None if reference is None else str(reference),
        growth_change_fraction=float(args.get("growthChangeFraction", 0.10)),
        nucleation_change_fraction=float(args.get("nucleationChangeFraction", 0.25)),
    )


def _arrhenius(args: dict[str, object]) -> dict[str, object]:
    from pm_science.arrhenius import arrhenius_fit

    return arrhenius_fit(
        _array(args["temperature"]),
        _array(args["value"]),
        temperature_unit=str(args.get("temperatureUnit", "C")),
        value_name=str(args.get("valueName", "relaxation time")),
    )


def _waxs_index(args: dict[str, object]) -> dict[str, object]:
    from pm_science.waxs_index import index_waxs_peaks

    peaks = args.get("qPeaks")
    if not isinstance(peaks, list):
        raise ValueError("waxs_index requires qPeaks list")
    return index_waxs_peaks(
        [float(value) for value in peaks],
        polymer=None if args.get("polymer") is None else str(args.get("polymer")),
        tolerance_nm_inv=float(args.get("toleranceNmInv", 0.75)),
        min_matches=int(args.get("minMatches", 2)),
    )


def _fastpath(args: dict[str, object]) -> dict[str, object]:
    from pm_science.fastpath import run_fastpath

    manifest_path = Path(str(args["manifestPath"]))
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    output = args.get("outputDir")
    generate = args.get("generateReport")
    workspace = args.get("workspaceRoot")
    return run_fastpath(
        manifest,
        manifest_path=manifest_path,
        output_dir=None if output is None else str(output),
        generate_report=None if generate is None else bool(generate),
        workspace_root=None if workspace is None else str(workspace),
    )


def _import(args: dict[str, object]) -> dict[str, object]:
    from pm_science.importers import import_instrument

    gauge = args.get("gaugeLengthMm")
    area = args.get("areaMm2")
    mass = args.get("sampleMassMg")
    heating_rate = args.get("heatingRateCPerMin")
    return import_instrument(
        str(args["path"]),
        output_dir=str(args["outputDir"]),
        kind=str(args.get("kind", "auto")),
        gauge_length_mm=None if gauge is None else float(gauge),
        area_mm2=None if area is None else float(area),
        sample_mass_mg=None if mass is None else float(mass),
        heating_rate_c_per_min=None if heating_rate is None else float(heating_rate),
        x_column=None if args.get("xColumn") is None else str(args.get("xColumn")),
        y_column=None if args.get("yColumn") is None else str(args.get("yColumn")),
        sheet_name=None if args.get("sheetName") is None else str(args.get("sheetName")),
        name=None if args.get("name") is None else str(args.get("name")),
    )


def _qc(args: dict[str, object]) -> dict[str, object]:
    from pm_science.qc import qc_series

    y = args.get("y")
    return qc_series(
        str(args.get("kind", "generic")),
        _array(args["x"]),
        None if y is None else _array(y),
        x_name=None if args.get("xName") is None else str(args.get("xName")),
        y_name=str(args.get("yName", "signal")),
    )


HANDLERS = {
    "import": _import,
    "qc": _qc,
    "fastpath": _fastpath,
    "waxs": _waxs,
    "ftir": _ftir,
    "saxs": _saxs,
    "saxs_pro": _saxs_pro,
    "tga": _tga,
    "dma": _dma,
    "nucleation": _nucleation,
    "arrhenius": _arrhenius,
    "waxs_index": _waxs_index,
    "dsc": _dsc,
    "tensile": _tensile,
    "rheology": _rheology,
    "hermans": _hermans,
    "relax": _relax,
    "literature_read": _literature_read,
    "literature_search": _literature_search,
    "literature_download": _literature_download,
    "literature_browser_download": _literature_browser_download,
    "literature_screen": _literature_screen,
    "chain_mech": _chain_mech,
    "rubber": _rubber,
    "viscoelastic": _viscoelastic,
    "chain_stats": _chain_stats,
    "avrami": _avrami,
    "iso_crystallization": _iso_crystallization,
    "flory": _flory,
    "tg_blend": _tg_blend,
    "diffusion": _diffusion,
    "md_run": _md_run,
    "waxs_pro": _waxs_pro,
    "report": _report,
    "mechanism_screen": _mechanism_screen,
}


def main() -> int:
    try:
        request = json.load(sys.stdin)
        tool = str(request["tool"])
        handler = HANDLERS.get(tool)
        if handler is None:
            raise ValueError(f"unknown science tool: {tool}")
        data = handler(dict(request.get("args") or {}))
        print(json.dumps({"ok": True, "data": _json_safe(data)}, ensure_ascii=False, allow_nan=False))
        return 0
    except Exception as cause:  # noqa: BLE001 - the Host turns this into a tool error
        message = str(cause)
        code = "SCIENCE_TOOL_FAILED"
        if message.startswith("INVALID_HYPOTHESES:"):
            code = "INVALID_HYPOTHESES"
            message = message.split(":", 1)[1].strip()
        print(json.dumps({
            "ok": False,
            "error": {"code": code, "message": message},
        }, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
