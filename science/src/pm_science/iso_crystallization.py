"""Isothermal crystallization from an instrument conversion/integral trace.

Netzsch DSC isothermal exports carry an instrument-computed ``Integral(...)/%``
column alongside heat flow. That column is the relative crystallinity X(t) and
is the correct input for t1/2 and Avrami analysis; inspecting only the heat-flow
column (whose early segment may be clipped) and declaring the half-time
"unavailable" is a false gap. This module normalizes the conversion column,
validates monotonicity/completeness, reports the onset and crossing half-time,
and fits the Avrami model X(t) = 1 - exp(-K t^n) on a configurable window
(default 0.05-0.80).
"""

from __future__ import annotations

import numpy as np

from .avrami import avrami_fit

__all__ = ["isothermal_crystallization_analyze"]

_MIN_FIT_POINTS = 6


def _normalize_unit(value: str | None, allowed: tuple[str, ...]) -> str | None:
    if value is None:
        return None
    text = str(value).strip().lower()
    aliases = {
        "min": ("min", "minute", "minutes", "分钟"),
        "s": ("s", "sec", "second", "seconds", "秒"),
        "percent": ("percent", "%", "pct", "percentage"),
        "fraction": ("fraction", "1", "unity"),
    }
    for canonical in allowed:
        if text == canonical or text in aliases.get(canonical, ()):
            return canonical
    raise ValueError("unsupported unit %r; allowed: %s" % (value, ", ".join(allowed)))


def isothermal_crystallization_analyze(
    time: list[float] | np.ndarray,
    conversion: list[float] | np.ndarray,
    *,
    time_unit: str = "min",
    conversion_unit: str | None = None,
    fit_min: float = 0.05,
    fit_max: float = 0.8,
) -> dict[str, object]:
    """Analyse one isothermal conversion trace.

    @param time - time column (minutes by default; pass time_unit='s' for seconds).
    @param conversion - instrument Integral(%) / relative crystallinity X(t);
        percent is auto-detected when values exceed 1.5 unless conversion_unit
        is given explicitly.
    @param time_unit - min (default) or s.
    @param conversion_unit - percent | fraction | None (auto).
    @param fit_min / fit_max - Avrami fit window in X (default 0.05-0.80).
    @returns onset, t1/2 (fit and crossing), Avrami n/K/R², mono/completeness
        diagnostics and warnings.
    """
    t_raw = np.asarray(time, dtype=float)
    x_raw = np.asarray(conversion, dtype=float)
    if t_raw.ndim != 1 or x_raw.ndim != 1 or t_raw.size != x_raw.size:
        raise ValueError("time and conversion must be 1-D arrays of equal length")
    unit = _normalize_unit(time_unit, ("min", "s"))
    assert unit is not None
    conv_unit = _normalize_unit(conversion_unit, ("percent", "fraction"))
    warnings: list[str] = []

    valid = np.isfinite(t_raw) & np.isfinite(x_raw)
    if int(valid.sum()) < _MIN_FIT_POINTS:
        raise ValueError("need >= %d finite time/conversion rows" % _MIN_FIT_POINTS)
    time_values = t_raw[valid]
    conv_values = x_raw[valid]
    order = np.argsort(time_values, kind="stable")
    time_values = time_values[order]
    conv_values = conv_values[order]

    # Normalize conversion to 0..1 and record the unit so reports stay explicit.
    observed_max = float(np.max(conv_values))
    if conv_unit is None:
        conv_unit = "percent" if observed_max > 1.5 else "fraction"
    if conv_unit == "percent":
        conv_values = conv_values / 100.0
    if float(np.max(conv_values)) > 1.02:
        warnings.append(
            "conversion exceeds 100%% (max %.2f%%); values above 1 were kept for fitting but treated as complete"
            % (100.0 * observed_max if conv_unit == "percent" else 100.0 * float(np.max(conv_values))))
    if float(np.min(conv_values)) < -0.02:
        warnings.append("negative conversion values present (min %.3f)" % float(np.min(conv_values)))

    # Keep rows from the onset (first strictly positive conversion).
    positive = np.flatnonzero(conv_values > 0.0)
    if positive.size == 0:
        raise ValueError("conversion column is never > 0; cannot locate the crystallization onset")
    onset_index = int(positive[0])
    leading_zero_rows = int(onset_index)
    used_time = time_values[onset_index:]
    used_conv = conv_values[onset_index:]
    if used_time.size < _MIN_FIT_POINTS:
        raise ValueError("only %d rows after onset; need >= %d" % (used_time.size, _MIN_FIT_POINTS))

    scale_to_min = 1.0 if unit == "min" else 1.0 / 60.0
    time_min = used_time * scale_to_min
    onset_min = float(time_min[0])
    last_point_min = float(time_min[-1])
    relative_s = (time_min - onset_min) * 60.0 + 1.0

    if float(used_conv[0]) > 0.02:
        warnings.append(
            "first conversion at onset is %.2f%% (>2%%); the integral window may start after the true zero"
            % (100.0 * float(used_conv[0])))

    differences = np.diff(used_conv)
    negative_steps = int(np.sum(differences < -1e-4))
    monotonic = negative_steps == 0
    if monotonic:
        mono_conv = np.clip(used_conv, 0.0, 1.0)
    else:
        worst = float(np.min(differences))
        warnings.append(
            "conversion is not monotonic (%d negative steps, worst %.5f); cumulative maximum used for t1/2 and fit"
            % (negative_steps, worst))
        mono_conv = np.clip(np.maximum.accumulate(used_conv), 0.0, 1.0)

    if float(mono_conv[-1]) < 0.90:
        warnings.append(
            "conversion reaches only %.1f%% at the end of the trace; crystallization is incomplete, "
            "so t1/2 and Avrami parameters may be biased" % (100.0 * float(mono_conv[-1])))

    half_crossing_min = None
    crossing = np.flatnonzero(mono_conv >= 0.5)
    if crossing.size == 0:
        warnings.append("conversion never reaches 50%; crossing half-time is undefined")
    else:
        idx = int(crossing[0])
        if idx == 0:
            half_crossing_min = 0.0
        else:
            x0, x1 = float(mono_conv[idx - 1]), float(mono_conv[idx])
            t0, t1 = float(time_min[idx - 1]), float(time_min[idx])
            fraction = 0.0 if x1 == x0 else (0.5 - x0) / (x1 - x0)
            half_crossing_min = float(t0 + fraction * (t1 - t0) - onset_min)

    fit = None
    try:
        fit = avrami_fit(relative_s, mono_conv, fit_min=float(fit_min), fit_max=float(fit_max))
    except ValueError as cause:
        warnings.append("Avrami fit unavailable: %s" % cause)

    if fit is not None:
        half_time_s = float(fit["halfTimeS"])
        half_time_min = half_time_s / 60.0
        half_source = "avrami-fit"
        n_value = fit["n"]
        k_value = fit["K"]
        r2_value = (fit.get("fit") or {}).get("r2")
        k_per_min = float(k_value) * (60.0 ** float(n_value))
    elif half_crossing_min is not None:
        half_time_min = float(half_crossing_min)
        half_time_s = half_time_min * 60.0
        half_source = "crossing"
        n_value = None
        k_value = None
        r2_value = None
        k_per_min = None
    else:
        half_time_min = None
        half_time_s = None
        half_source = None
        n_value = None
        k_value = None
        r2_value = None
        k_per_min = None

    return {
        "status": "OK",
        "timeUnit": "min",
        "timeUnitInput": unit,
        "conversionUnit": conv_unit,
        "rows": int(t_raw.size),
        "rowsUsed": int(used_time.size),
        "leadingZeroRows": leading_zero_rows,
        "firstPointMin": round(float(time_values[0] * scale_to_min), 4),
        "onsetMin": round(onset_min, 4),
        "lastPointMin": round(last_point_min, 4),
        "halfTimeMin": None if half_time_min is None else round(half_time_min, 4),
        "halfTimeS": None if half_time_s is None else round(half_time_s, 4),
        "halfTimeCrossingMin": None if half_crossing_min is None else round(half_crossing_min, 4),
        "halfTimeSource": half_source,
        "n": n_value,
        "K": k_value,
        "KUnit": "s^-n",
        "KPerMinN": None if k_per_min is None else round(k_per_min, 8),
        "r2": r2_value,
        "avrami": fit,
        "fitWindow": {"min": float(fit_min), "max": float(fit_max)},
        "monotonic": monotonic,
        "negativeSteps": negative_steps,
        "completeFraction": round(float(mono_conv[-1]), 5),
        "warnings": warnings,
        "definitions": {
            "halfTimeMin": "t1/2 from Avrami fit (ln2/K)^(1/n) relative to the onset; falls back to the 50% crossing when the fit is unavailable",
            "halfTimeCrossingMin": "linear interpolation of the first 50% conversion crossing minus onset",
            "K": "Avrami rate constant in s^-n (KPerMinN = K * 60^n)",
        },
    }
