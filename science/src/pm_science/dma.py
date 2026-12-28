"""Dynamic mechanical analysis: tanδ Tg, rubbery plateau and crosslink density."""

from __future__ import annotations

import numpy as np

from .qc import qc_series

__all__ = ["dma_analyze"]

_R = 8.314462618  # J mol^-1 K^-1


def dma_analyze(
    temperature_c: np.ndarray,
    storage_modulus_mpa: np.ndarray,
    *,
    loss_modulus_mpa: np.ndarray | None = None,
    tan_delta: np.ndarray | None = None,
    plateau_range_c: tuple[float, float] | None = None,
    tan_delta_peak_range_c: tuple[float, float] | None = None,
    density_kg_m3: float | None = None,
    duplicate_policy: str = "none",
    plateau_min_fraction_of_max: float = 0.01,
    reference_temperatures_c: tuple[float, ...] = (25.0, 40.0, 60.0, 80.0, 100.0),
) -> dict[str, object]:
    """Analyse one DMA temperature sweep.

    @param temperature_c - ascending temperature vector (°C).
    @param storage_modulus_mpa - storage modulus E′ (MPa).
    @param loss_modulus_mpa - optional loss modulus E″ (MPa).
    @param tan_delta - optional tanδ; when omitted it is derived from E″/E′.
    @param plateau_range_c - explicit rubbery-plateau window; default is
        [Tg+20, min(Tg+60, scan end)].
    @param tan_delta_peak_range_c - optional window for the tanδ peak search.
        Above the flow point E′ collapses and tanδ = E″/E′ diverges, producing
        a numeric artifact peak that is not a transition (PLA: 7.4 at 114 °C
        while Tm = 178 °C). Windowing the search to the solid-state range keeps
        Tg physical; the global peak is still reported alongside for audit.
    @param density_kg_m3 - optional density for the molar mass between
        crosslinks (Mc); crosslink density itself does not need it.
    @param duplicate_policy - none (default; keep vendor sampling), mean, max
        or first for repeated temperatures (multi-cycle instrument exports).
    @param plateau_min_fraction_of_max - plateau statistics ignore points where
        E′ collapsed below this fraction of max(E′); default 1 %.
    @param reference_temperatures_c - temperatures for interpolated E′ values.
    @returns Tg, plateau modulus, crosslink density, reference moduli and QC.
    """
    x = np.asarray(temperature_c, dtype=float)
    e1 = np.asarray(storage_modulus_mpa, dtype=float)
    if x.size != e1.size or x.size < 20:
        raise ValueError("dma needs matching temperature/E' arrays with >=20 points")
    order = np.argsort(x)
    x, e1 = x[order], e1[order]
    valid = np.isfinite(x) & np.isfinite(e1) & (e1 > 0)
    x, e1 = x[valid], e1[valid]
    if x.size < 20:
        raise ValueError("dma curve has too few finite positive E' points")

    e2 = None
    if loss_modulus_mpa is not None:
        candidate = np.asarray(loss_modulus_mpa, dtype=float)[order][valid]
        if candidate.size == x.size:
            e2 = candidate
    tan = None
    if tan_delta is not None:
        candidate = np.asarray(tan_delta, dtype=float)[order][valid]
        if candidate.size == x.size:
            tan = candidate
    if tan is None and e2 is not None:
        tan = np.divide(e2, e1, out=np.zeros_like(e1), where=e1 > 0)

    policy = str(duplicate_policy).strip().lower()
    if policy in ("", "none", "raw", "keep"):
        policy = "none"
    elif policy not in ("mean", "max", "first"):
        raise ValueError("duplicate_policy must be none, mean, max or first")
    raw_points = int(x.size)
    unique_axis, inverse = np.unique(x, return_inverse=True)
    duplicate_rows = raw_points - int(unique_axis.size)

    # QC is always computed on the de-duplicated temperature axis: multi-cycle
    # exports repeat the same temperature by design and must not read as a
    # sampling failure (the old sampling FAIL ×5 false alarm).
    counts = np.bincount(inverse, minlength=unique_axis.size).astype(float)
    e1_by_temp = np.bincount(inverse, weights=e1, minlength=unique_axis.size) / counts
    qc = qc_series("dma", unique_axis, e1_by_temp)

    if policy != "none" and duplicate_rows > 0:
        grouped_e1 = np.empty(unique_axis.size)
        grouped_e2 = None if e2 is None else np.empty(unique_axis.size)
        grouped_tan = None if tan is None else np.empty(unique_axis.size)
        for index in range(unique_axis.size):
            member = inverse == index
            values = e1[member]
            grouped_e1[index] = values.max() if policy == "max" else (values.mean() if policy == "mean" else values[0])
            if e2 is not None and grouped_e2 is not None:
                part = e2[member]
                grouped_e2[index] = part.max() if policy == "max" else (part.mean() if policy == "mean" else part[0])
            if tan is not None and grouped_tan is not None:
                part = tan[member]
                grouped_tan[index] = part.max() if policy == "max" else (part.mean() if policy == "mean" else part[0])
        x = unique_axis
        e1 = grouped_e1
        if e2 is not None:
            e2 = grouped_e2
        if tan is not None:
            tan = grouped_tan

    tan_peak_c = None
    tan_peak = None
    tg = None
    global_peak_c = None
    global_peak = None
    peak_window = None
    if tan is not None and np.any(np.isfinite(tan)):
        finite = np.isfinite(tan)
        global_index = int(np.nanargmax(tan))
        global_peak_c = float(x[global_index])
        global_peak = float(tan[global_index])
        search = np.ones_like(tan, dtype=bool)
        if tan_delta_peak_range_c is not None:
            low_peak, high_peak = float(tan_delta_peak_range_c[0]), float(tan_delta_peak_range_c[1])
            if not np.isfinite(low_peak) or not np.isfinite(high_peak) or low_peak >= high_peak:
                raise ValueError("tanDeltaPeakRangeC needs a finite [low, high] pair with low < high")
            candidate = (x >= low_peak) & (x <= high_peak) & finite
            if int(candidate.sum()) < 3:
                raise ValueError(
                    f"tanDeltaPeakRangeC [{low_peak}, {high_peak}] holds fewer than 3 finite points")
            search = candidate
            peak_window = [low_peak, high_peak]
        peak_index = int(np.nanargmax(np.where(search, tan, -np.inf)))
        tan_peak_c = float(x[peak_index])
        tan_peak = float(tan[peak_index])
        tg = tan_peak_c
    elif e2 is not None and np.any(np.isfinite(e2)):
        index = int(np.nanargmax(e2))
        tg = float(x[index])
    elif e1.size >= 5:
        # Fallback: steepest drop of E′ (inflection) when only E′ is available.
        slope = np.gradient(np.log(e1), x)
        tg = float(x[int(np.argmin(slope))])

    if plateau_range_c is None:
        if tg is None:
            low = float(x[-1] - 0.25 * (x[-1] - x[0]))
            high = float(x[-1])
        else:
            low = tg + 20.0
            high = min(tg + 60.0, float(x[-1]))
    else:
        low, high = float(plateau_range_c[0]), float(plateau_range_c[1])
    max_e1 = float(np.max(e1)) if e1.size else 0.0
    plateau_mask = (x >= low) & (x <= high) & (e1 > float(plateau_min_fraction_of_max) * max_e1)
    plateau_points = int(plateau_mask.sum())
    plateau = float(np.median(e1[plateau_mask])) if plateau_points >= 3 else None
    midpoint_c = 0.5 * (low + high)
    crosslink = None
    mc = None
    if plateau is not None and plateau > 0:
        temperature_k = midpoint_c + 273.15
        crosslink = float(plateau * 1e6 / (3.0 * _R * temperature_k))
        if density_kg_m3 is not None and float(density_kg_m3) > 0:
            mc = float(3.0 * float(density_kg_m3) * _R * temperature_k / (plateau * 1e6))

    # Interpolated E′ at fixed reference temperatures; duplicates collapsed to
    # a mean on the unique axis so np.interp sees a strictly increasing x.
    e1_unique_mean = np.bincount(inverse, weights=e1, minlength=unique_axis.size) / counts if e1.size == raw_points else e1
    reference_x = unique_axis if e1.size == raw_points else x
    reference_moduli: dict[str, float] = {}
    for temp in reference_temperatures_c:
        value = float(temp)
        if reference_x.size < 2 or value < float(reference_x[0]) or value > float(reference_x[-1]):
            continue
        mod = float(np.interp(value, reference_x, e1_unique_mean))
        key = str(int(value)) if float(value).is_integer() else str(value)
        reference_moduli[key] = round(mod, 5)
    e25 = reference_moduli.get("25")

    notes: list[str] = []
    if policy == "none" and duplicate_rows > 0:
        notes.append(
            "%d repeated-temperature rows kept (vendor multi-cycle sampling); QC evaluated on the unique axis. "
            "Pass duplicatePolicy to aggregate them." % duplicate_rows)
    notes.append(
        "crosslinkDensity/molarMassBetweenCrosslinks assume a crosslinked network (rubber elasticity); "
        "they are not physically meaningful for thermoplastics such as PLA.")

    return {
        "status": "OK",
        "glassTransitionC": None if tg is None else round(tg, 3),
        "tanDeltaPeakC": None if tan_peak_c is None else round(tan_peak_c, 3),
        "tanDeltaPeak": None if tan_peak is None else round(tan_peak, 5),
        "tanDeltaGlobalPeakC": None if global_peak_c is None else round(global_peak_c, 3),
        "tanDeltaGlobalPeak": None if global_peak is None else round(global_peak, 5),
        "tanDeltaPeakRangeC": peak_window,
        "storageModulus25CMPa": None if e25 is None else round(float(e25), 5),
        "storageModulusAtReferenceC": reference_moduli,
        "storageModulusReferenceTempsC": [float(t) for t in reference_temperatures_c],
        "rubberyPlateauMPa": None if plateau is None else round(plateau, 5),
        "plateauRangeC": [round(low, 3), round(high, 3)],
        "plateauMethod": "median of E' inside plateauRangeC excluding points below %.1f%% of max E'"
                         % (100.0 * float(plateau_min_fraction_of_max)),
        "plateauPointsUsed": plateau_points,
        "crosslinkDensityMolM3": None if crosslink is None else round(crosslink, 6),
        "molarMassBetweenCrosslinksKgMol": None if mc is None else round(mc, 6),
        "duplicatePolicy": policy,
        "notes": notes,
        "qc": qc,
        "quality": {
            "points": int(x.size),
            "rawPoints": raw_points,
            "uniqueTemperaturePoints": int(unique_axis.size),
            "duplicateTemperatureRows": int(duplicate_rows),
            "duplicatePolicy": policy,
            "temperatureRangeC": [float(x[0]), float(x[-1])],
            "qcAxis": "unique temperatures (de-duplicated)",
        },
    }
