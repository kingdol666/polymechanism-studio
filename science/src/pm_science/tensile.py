"""Tensile stress–strain analysis: modulus, yield, strength, ductility,
toughness and Hollomon hardening from one engineering curve.

The curve is expected as engineering strain (mm/mm) and engineering stress
(MPa), sorted or not. The modulus is the slope of the steepest well-fitted
linear window inside the small-strain region; yield is the 0.2 %-offset
crossing; toughness is the area under the curve up to the break point. The
Hollomon exponent is fitted on the true-stress conversion of the plastic
segment between yield and the ultimate point, where `σ_true = σ(1+ε)` and
`ε_true = ln(1+ε)` (constant-volume assumption).
"""

from __future__ import annotations

import numpy as np

from .qc import qc_series


def _interp_cross(x: np.ndarray, y: np.ndarray, level: float) -> float | None:
    """First x where y crosses `level` from below, linearly interpolated."""
    for i in range(1, x.size):
        if y[i - 1] < level <= y[i]:
            return float(x[i - 1] + (level - y[i - 1]) * (x[i] - x[i - 1]) / (y[i] - y[i - 1]))
    return None


def _modulus(x: np.ndarray, y: np.ndarray, window: tuple[float, float] | None) -> dict[str, float] | None:
    """Steepest high-R² linear window (or the user-specified one)."""
    candidates: list[tuple[float, float, float]] = []
    if window is not None:
        mask = (x >= window[0]) & (x <= window[1])
        if mask.sum() >= 3:
            slope, intercept = np.polyfit(x[mask], y[mask], 1)
            predicted = slope * x[mask] + intercept
            ss_res = float(np.sum((y[mask] - predicted) ** 2))
            ss_tot = float(np.sum((y[mask] - y[mask].mean()) ** 2))
            r2 = 1.0 - ss_res / ss_tot if ss_tot > 0 else 0.0
            return {"modulus_mpa": float(slope), "r2": float(r2), "from_strain": float(window[0]), "to_strain": float(window[1])}
        return None
    max_strain = float(np.max(x))
    # ISO 527 modulus windows are ~0.2-0.5 % strain wide; a 1 %-of-range span
    # on a brittle curve is only a few hundredths of a percent and fits the
    # toe, not the elastic branch.
    span = max(0.002, 0.01 * max_strain) if max_strain > 0 else 0.01
    limit = min(0.08, max_strain)
    start = 0.0
    while start + span <= limit and start < limit:
        mask = (x >= start) & (x <= start + span) & (y > 0)
        if mask.sum() >= 4:
            slope, intercept = np.polyfit(x[mask], y[mask], 1)
            if slope > 0:
                predicted = slope * x[mask] + intercept
                ss_res = float(np.sum((y[mask] - predicted) ** 2))
                ss_tot = float(np.sum((y[mask] - y[mask].mean()) ** 2))
                r2 = 1.0 - ss_res / ss_tot if ss_tot > 0 else 0.0
                candidates.append((slope, r2, start))
        start += span / 2.0
    if not candidates:
        return None
    # Prefer the stiffest window, but never one that fits poorly.
    good = [row for row in candidates if row[1] >= 0.98] or candidates
    slope, r2, start = max(good, key=lambda row: row[0])
    return {"modulus_mpa": float(slope), "r2": float(r2), "from_strain": float(start), "to_strain": float(start + span)}


def tensile_analyze(
    strain: np.ndarray,
    stress: np.ndarray,
    *,
    elastic_window: tuple[float, float] | None = None,
    yield_offset: float = 0.002,
) -> dict[str, object]:
    """Analyse one engineering stress–strain curve.

    @param strain - engineering strain (mm/mm).
    @param stress - engineering stress (MPa).
    @param elastic_window - optional [lo, hi] fitting window for the modulus.
    @param yield_offset - offset strain for the yield construction (default 0.2 %).
    @returns modulus, yield, ultimate, break, toughness, hardening and quality.
    """
    x = np.asarray(strain, dtype=float)
    y = np.asarray(stress, dtype=float)
    if x.size != y.size or x.size < 10:
        raise ValueError("tensile needs matching strain and stress arrays with >=10 points")
    order = np.argsort(x)
    x = x[order]
    y = y[order]
    finite = np.isfinite(x) & np.isfinite(y)
    x = x[finite]
    y = y[finite]
    if x.size < 10:
        raise ValueError("tensile curve has too few finite points")
    if np.any(np.diff(x) <= 0):
        # Collapse duplicate strain samples by keeping the maximum stress.
        unique_x, inverse = np.unique(x, return_inverse=True)
        binned = np.full(unique_x.size, -np.inf)
        for index, position in enumerate(inverse):
            binned[position] = max(binned[position], y[index])
        x, y = unique_x, binned

    elastic = _modulus(x, y, elastic_window)
    result: dict[str, object] = {
        "modulusMpa": elastic["modulus_mpa"] if elastic else None,
        "modulusFit": elastic,
    }
    modulus = elastic["modulus_mpa"] if elastic else None
    yield_strength = None
    yield_strain = None
    if modulus is not None and modulus > 0:
        offset_line = modulus * (x - yield_offset)
        difference = y - offset_line
        start_index = 1
        if elastic is not None:
            start_index = max(1, int(np.searchsorted(x, elastic["to_strain"])))
        # Offset construction: difference is positive in the elastic branch and
        # turns negative where the curve departs from the elastic line, so the
        # yield point is a downward crossing after the fitted modulus window.
        for i in range(start_index, x.size):
            if difference[i - 1] > 0 >= difference[i]:
                fraction = difference[i - 1] / (difference[i - 1] - difference[i])
                yield_strain = float(x[i - 1] + fraction * (x[i] - x[i - 1]))
                yield_strength = float(np.interp(yield_strain, x, y))
                break
    index_uts = int(np.argmax(y))
    uts = float(y[index_uts])
    strain_uts = float(x[index_uts])
    # Break: last point, or the point before a >30 % sudden drop at the end.
    index_break = x.size - 1
    for i in range(x.size - 1, 2, -1):
        if y[i - 1] > 0 and y[i] < 0.7 * y[i - 1]:
            index_break = i - 1
            break
    break_stress = float(y[index_break])
    break_strain = float(x[index_break])
    toughness = float(np.trapezoid(np.clip(y[: index_break + 1], 0.0, None), x[: index_break + 1]))
    hardening = None
    start_strain = max(yield_strain if yield_strain is not None else 0.02, 0.005)
    mask = (x > start_strain) & (x < strain_uts) & (y > 0)
    if mask.sum() >= 4:
        true_stress = y[mask] * (1.0 + x[mask])
        true_strain = np.log(1.0 + x[mask])
        if np.all(true_strain > 0) and np.ptp(true_strain) > 0:
            slope, intercept = np.polyfit(np.log(true_strain), np.log(true_stress), 1)
            predicted = slope * np.log(true_strain) + intercept
            ss_res = float(np.sum((np.log(true_stress) - predicted) ** 2))
            ss_tot = float(np.sum((np.log(true_stress) - np.log(true_stress).mean()) ** 2))
            hardening = {
                "hollomonExponent": float(slope),
                "logK": float(intercept),
                "r2": float(1.0 - ss_res / ss_tot) if ss_tot > 0 else 0.0,
                "fromStrain": float(start_strain),
                "toStrain": float(strain_uts),
            }
    drops = int(np.sum(np.diff(y) < 0))
    return {
        **result,
        "qc": qc_series("tensile", x, y),
        "yieldStrengthMpa": yield_strength,
        "yieldStrain": yield_strain,
        "utsMpa": uts,
        "strainAtUts": strain_uts,
        "breakStressMpa": break_stress,
        "breakStrain": break_strain,
        "elongationPercent": 100.0 * break_strain,
        "toughnessMJm3": toughness,
        "hardening": hardening,
        "quality": {
            "points": int(x.size),
            "maxStressMpa": uts,
            "maxStrain": float(x[-1]),
            "negativeSteps": drops,
            "monotonicSmallStrain": bool(np.all(np.diff(y[: max(3, index_uts)]) >= 0)) if index_uts > 2 else None,
        },
    }
