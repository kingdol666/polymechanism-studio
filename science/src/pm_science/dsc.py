"""DSC analysis: glass transition, melting, cold crystallization and
crystallinity from one heat-flow scan.

Input is the raw instrument export reduced to two columns: temperature (°C)
and heat flow (mW). Instruments disagree on the sign of an endotherm, so the
caller states it (`endotherm_sign=-1` for the common "endotherm points down"
convention, `+1` for "endotherm points up"); the analysis works on an
endotherm-positive copy and never mutates the caller's arrays.

Baseline handling matters more than peak picking on real scans: a quadratic is
fitted iteratively to the points outside the transition peaks (a robust
"peaks are outliers" loop), so a sloping or gently curved baseline does not
bias ΔHm. ΔHm is the peak area above that baseline converted with the scan
rate and sample mass; crystallinity is ΔHm/ΔHm0 with a per-polymer table of
100 %-crystalline enthalpies (overridable).
"""

from __future__ import annotations

import numpy as np
from scipy.optimize import curve_fit
from scipy.signal import find_peaks, savgol_filter

from .qc import qc_series

#: Enthalpy of fusion of a 100 % crystalline phase, J/g (literature values).
DELTA_HM0_J_G: dict[str, float] = {
    "pe": 293.0,
    "hdpe": 293.0,
    "pp": 207.0,
    "pet": 140.0,
    "pla": 93.6,
    "plla": 93.6,
    "pva": 138.0,
    "pa6": 190.0,
    "pcl": 139.5,
    "pvdf": 104.7,
    "ptfe": 82.0,
    "pbs": 110.0,
}


def _smooth(y: np.ndarray) -> np.ndarray:
    n = y.size
    window = max(5, (n // 40) | 1)
    window = min(window, (n // 2) * 2 - 1)
    if window < 5 or window >= n:
        return y.copy()
    return savgol_filter(y, window, 2)


def _robust_baseline(x: np.ndarray, y: np.ndarray, degree: int = 2) -> np.ndarray:
    """Iteratively refit a polynomial on non-peak points (peaks as outliers)."""
    keep = np.ones(y.size, dtype=bool)
    coef = np.polyfit(x, y, degree)
    for _ in range(4):
        baseline = np.polyval(coef, x)
        residual = y - baseline
        scale = np.median(np.abs(residual - np.median(residual))) * 1.4826
        if scale <= 0:
            break
        threshold = max(2.5 * scale, 0.02 * float(np.ptp(residual)))
        keep = np.abs(residual) <= threshold
        if keep.sum() < max(8, y.size // 10):
            keep = np.ones(y.size, dtype=bool)
            break
        coef = np.polyfit(x[keep], y[keep], degree)
    return np.polyval(coef, x)


def _gaussian_peak(
    x: np.ndarray,
    y: np.ndarray,
    index: int,
    *,
    min_fraction: float = 0.03,
    noise: float = 0.0,
    max_span_c: float | None = None,
) -> dict[str, float] | None:
    """Integrate one peak above the local chord baseline.

    The integration edges are where the signal falls below
    ``max(min_fraction * height, noise)``. Sharp melting peaks are fine with
    the standard 3 % of peak height; broad cold-crystallisation humps have
    long tails that only drop below 3 % well after the physically meaningful
    event, so the caller lowers ``min_fraction`` there. The noise floor (MAD
    of the residual derivative) stops a low fraction from walking into the
    baseline, and ``max_span_c`` caps pathological scans.
    """
    n = y.size
    height = float(y[index])
    if height <= 0:
        return None
    threshold = max(min_fraction * height, noise)
    left = index
    while left > 0 and y[left] > threshold:
        left -= 1
        if max_span_c is not None and x[index] - x[left] > max_span_c:
            break
    right = index
    while right < n - 1 and y[right] > threshold:
        right += 1
        if max_span_c is not None and x[right] - x[index] > max_span_c:
            break
    if right - left < 4:
        return None
    chord = np.linspace(y[left], y[right], right - left + 1)
    corrected = np.clip(y[left:right + 1] - chord, 0.0, None)
    area = float(np.trapezoid(corrected, x[left:right + 1]))
    return {
        "left_index": float(left),
        "right_index": float(right),
        "area_mw_deg": area,
        "peak_index": float(index),
        "peak_height_mw": height,
    }


#: Transition-acceptance gates. Exposed as `transitionGate` so a future dataset
#: can relax them without editing the engine: keys map 1:1 onto the arguments of
#: `dsc_analyze(transition_gate=...)`.
TRANSITION_GATES = {
    # Tg: a step must clear both the noise floor and a fraction of the scan span.
    "tgMinAmplitudeNoiseFactor": 3.5,
    "tgMinAmplitudeSpanFraction": 0.008,
    # A glass transition is a bounded sigmoid; wider fits are peak onsets/drift.
    "tgMaxWidthC": 20.0,
    # The fitted midpoint must stay near the two-window contrast maximum.
    "tgMaxMidShiftC": 2.0,
    # A narrow, convex "step" is a baseline valley recovering, not a
    # transition (PLA/phSQ 84-85 C artifact). A broad sigmoid may keep mild
    # positive curvature from the global baseline fit.
    "tgMaxBaselineCurvature": 3.0e-5,
    "tgMaxNarrowConvexWidthC": 3.0,
    # Cold crystallisation must finish before melting starts (a shoulder that
    # merges into the melting peak is not a separate transition).
    "coldMeltingSeparationC": 5.0,
}


def _sigmoid_baseline(x: np.ndarray, offset: float, slope: float, curve: float,
                      amp: float, mid: float, width: float) -> np.ndarray:
    """Quadratic drift plus one logistic step (Tg shape)."""
    dx = x - mid
    return offset + slope * dx + curve * dx * dx + amp / (1.0 + np.exp(-dx / width))


def _fit_step(x: np.ndarray, y: np.ndarray, guess_index: int, half_window: int) -> dict[str, float] | None:
    """Fit a drift-corrected glass-transition step around one candidate index.

    A baseline drift/valley imitates a step in the two-window contrast (the
    means differ by slope x window distance), which is how an 80.9-85 C "Tg"
    appeared on PLA/phSQ scans whose true Tg has the same raw step size as the
    drift. The fit separates ``amp`` (the sigmoid) from the quadratic baseline;
    ``amp``, the midpoint shift and the curvature gate acceptance.
    """
    lo = max(0, guess_index - 4 * half_window)
    hi = min(y.size, guess_index + 4 * half_window)
    if hi - lo < 12:
        return None
    xs = x[lo:hi]
    ys = y[lo:hi]
    span = float(np.ptp(ys))
    if span <= 0:
        return None
    linear = np.polyfit(xs, ys, 1)
    quadratic = np.polyfit(xs, ys, 2)
    p0 = [
        float(np.mean(ys)),
        float(linear[0]),
        float(quadratic[0]),
        max(span * 0.5, 1e-9),
        float(x[guess_index]),
        2.5,
    ]
    bounds = (
        [-np.inf, -1.0, -1.0, 0.0, float(xs[0]), 0.5],
        [np.inf, 1.0, 1.0, span * 2.0 + 1e-9, float(xs[-1]), 20.0],
    )
    try:
        popt, _ = curve_fit(_sigmoid_baseline, xs, ys, p0=p0, bounds=bounds, maxfev=6000)
    except Exception:
        return None
    offset, slope, curve, amp, mid, width = (float(value) for value in popt)
    predicted = _sigmoid_baseline(xs, offset, slope, curve, amp, mid, width)
    sse_fit = float(np.sum((ys - predicted) ** 2))
    sse_linear = float(np.sum((ys - np.polyval(linear, xs)) ** 2))
    gain = 1.0 - sse_fit / sse_linear if sse_linear > 1e-18 else 0.0
    return {
        "amp": amp,
        "mid": mid,
        "width": width,
        "slope": slope,
        "curve": curve,
        "r2Gain": gain,
    }


def dsc_analyze(
    temperature_c: np.ndarray,
    heat_flow_mw: np.ndarray,
    *,
    polymer: str = "generic",
    delta_h0_j_g: float | None = None,
    endotherm_sign: int = -1,
    heating_rate_c_per_min: float | None = None,
    sample_mass_mg: float | None = None,
    tg_range_c: tuple[float, float] | None = None,
    heat_flow_unit: str = "mW",
    transition_gate: dict[str, float] | None = None,
) -> dict[str, object]:
    """Analyse one DSC heating scan.

    @param temperature_c - ascending temperature vector (°C).
    @param heat_flow_mw - heat flow in the same order (unit per heat_flow_unit).
    @param polymer - key into DELTA_HM0_J_G for crystallinity (default generic).
    @param delta_h0_j_g - override for the 100 %-crystalline enthalpy (J/g).
    @param endotherm_sign - -1 when endothermic peaks point down, +1 up.
    @param heating_rate_c_per_min - scan rate; required for J/g conversion.
    @param sample_mass_mg - sample mass; required for J/g conversion and for
    normalising mW/mg or W/g exports to mW.
    @param tg_range_c - optional explicit search window for Tg (°C).
    @param heat_flow_unit - mW (default), mW/mg or W/g; the latter two are
    multiplied by sample_mass_mg so the enthalpy conversion is unchanged.
    @param transition_gate - optional overrides for TRANSITION_GATES (dataset
    rollback knob: relax Tg amplitude/width or cold-melting separation).
    @returns transitions, melting enthalpy, crystallinity and quality flags.
    """
    gates = dict(TRANSITION_GATES)
    if transition_gate is not None:
        for key, value in transition_gate.items():
            if key in gates and isinstance(value, (int, float)) and np.isfinite(value):
                gates[key] = float(value)
    x = np.asarray(temperature_c, dtype=float)
    raw = np.asarray(heat_flow_mw, dtype=float)
    if x.size != raw.size or x.size < 20:
        raise ValueError("dsc needs matching temperature and heat-flow arrays with >=20 points")
    unit = str(heat_flow_unit).replace(" ", "").lower()
    if unit in ("mw/mg", "w/g"):
        if sample_mass_mg is None or float(sample_mass_mg) <= 0:
            raise ValueError("heat_flow_unit mW/mg or W/g requires sample_mass_mg")
        raw = raw * float(sample_mass_mg)
    elif unit != "mw":
        raise ValueError("heat_flow_unit must be mW, mW/mg or W/g")
    order = np.argsort(x)
    x = x[order]
    raw = raw[order]
    if not np.all(np.isfinite(x)) or not np.all(np.isfinite(raw)):
        raise ValueError("dsc input contains non-finite values")
    sign = -1.0 if endotherm_sign < 0 else 1.0
    endo = sign * raw
    smooth = _smooth(endo)
    baseline = _robust_baseline(x, smooth)
    residual = smooth - baseline
    span = float(np.ptp(residual))
    noise = float(np.median(np.abs(np.diff(residual)))) / 0.6745 if residual.size > 2 else 0.0

    transitions: list[dict[str, float | str]] = []
    peaks, props = find_peaks(
        residual,
        prominence=max(0.08 * span, 4.0 * noise),
        width=(2.0, max(3.0, residual.size / 3.0)),
    )
    melting: dict[str, float] | None = None
    melting_index = -1
    if peaks.size > 0:
        # Main melting peak: the largest integrated area among positive peaks.
        integrals = []
        for index in peaks:
            info = _gaussian_peak(x, residual, int(index))
            if info is not None:
                integrals.append((info["area_mw_deg"], int(index), info))
        if integrals:
            area, index, info = max(integrals, key=lambda row: row[0])
            melting_index = index
            melting = {
                "peak_c": float(x[index]),
                "onset_c": float(x[int(info["left_index"])]),
                "endset_c": float(x[int(info["right_index"])]),
                "area_mw_deg": float(area),
                "height_mw": float(residual[index]),
            }
            transitions.append({
                "type": "melting",
                "peak_c": melting["peak_c"],
                "onset_c": melting["onset_c"],
                "endset_c": melting["endset_c"],
            })
    # Cold crystallization: positive exotherm (negative endothermic residual)
    # below the melting peak, with its own integrated enthalpy so amorphous
    # scans can subtract it from the melting enthalpy (Xc = ΔHm − ΔHcc).
    cold_peaks, _ = find_peaks(
        -residual,
        prominence=max(0.03 * span, 4.0 * noise),
        width=(2.0, max(3.0, residual.size / 3.0)),
    )
    cold_crystallization: dict[str, float] | None = None
    for index in cold_peaks:
        temp = float(x[int(index)])
        if melting is not None and temp >= melting["peak_c"] - 5.0:
            continue
        # Cold-crystallisation humps are broad and their tails carry a
        # material fraction of ΔHcc. A 3 %-of-height edge truncates that tail
        # (22-sample paper regression: Xc median 2.93 pp too high), while a
        # wide shoulder baseline over-subtracts on drifting scans. The edge
        # threshold is therefore lowered with the noise floor as the guard,
        # and the span is capped so a low threshold cannot run away.
        info = _gaussian_peak(
            x, -residual, int(index),
            min_fraction=0.008,
            noise=noise,
            max_span_c=60.0,
        )
        if info is None:
            continue
        # A shoulder that merges into the melting peak (PLA/phSQ 164.9 °C,
        # Cellulose 159-162 °C) is not a separate cold-crystallisation event:
        # its integrated endset overlaps the melting onset.
        if melting is not None and info["right_index"] >= 0:
            endset = float(x[int(info["right_index"])])
            if endset > melting["onset_c"] - gates["coldMeltingSeparationC"]:
                continue
        transitions.append({"type": "cold_crystallization", "peak_c": temp})
        if cold_crystallization is None or info["area_mw_deg"] > cold_crystallization["area_mw_deg"]:
            cold_crystallization = {
                "peak_c": temp,
                "area_mw_deg": float(info["area_mw_deg"]),
                "onset_c": float(x[int(info["left_index"])]),
                "endset_c": float(x[int(info["right_index"])]),
            }

    # Glass transition: strongest broad step in the heat-capacity signal below
    # the first cold-crystallization or melting feature. A step shows up as a
    # contrast between two window means; the midpoint is the half-step crossing.
    upper = float(x[-1]) if melting is None else melting["peak_c"] - 20.0
    if melting is not None and "onset_c" in melting:
        # A melting shoulder can imitate a step; stop well before the melting onset.
        upper = min(upper, float(melting["onset_c"]) - 20.0)
    if cold_peaks.size > 0:
        earliest_cold = float(np.min(x[cold_peaks]))
        upper = min(upper, earliest_cold - 10.0)
    lower = float(x[0])
    search = (lower, upper) if tg_range_c is None else (
        max(lower, tg_range_c[0]), min(upper, tg_range_c[1]),
    )
    # Instrument equilibration can mimic a step within ~15 °C of a scan end;
    # clamp the physical scan edges, not a user-supplied search window.
    search = (max(search[0], float(x[0]) + 15.0), min(search[1], float(x[-1]) - 15.0))
    tg: dict[str, float] | None = None
    if search[1] - search[0] > 10.0:
        mask = (x >= search[0]) & (x <= search[1])
        if mask.sum() >= 12:
            indices = np.flatnonzero(mask)
            first, last = int(indices[0]), int(indices[-1]) + 1
            x_win = x[first:last]
            residual_win = residual[first:last]
            spacing = float(np.median(np.diff(x_win))) if x_win.size > 1 else 0.5
            half_window = max(3, int(round(4.0 / max(spacing, 1e-6))))
            edge = 2 * half_window
            steps: list[tuple[float, int]] = []
            for index in range(edge, x_win.size - edge):
                before = float(np.mean(residual_win[index - half_window:index]))
                after = float(np.mean(residual_win[index:index + half_window]))
                step = after - before
                # A glass transition raises Cp, so only a positive step can be
                # Tg; downward steps are scan transients or peak onsets.
                if step > 0:
                    steps.append((step, index))
            steps.sort(reverse=True)
            # A glass transition settles onto a new plateau; an exothermic
            # onset keeps climbing into its peak. Reject non-plateau steps.
            threshold = max(
                gates["tgMinAmplitudeNoiseFactor"] * noise,
                gates["tgMinAmplitudeSpanFraction"] * float(np.ptp(residual)),
            )
            for step, index in steps[:6]:
                if step <= 0:
                    break
                if index + 4 * half_window > x_win.size:
                    continue
                level_a = float(np.mean(residual_win[index + 2 * half_window:index + 3 * half_window]))
                level_b = float(np.mean(residual_win[index + 3 * half_window:index + 4 * half_window]))
                if abs(level_b - level_a) >= 0.3 * step:
                    continue
                # Drift-corrected amplitude: a linear baseline can produce the
                # same two-window contrast as a real (weak) Tg. Raw contrast is
                # only the candidate rank; the sigmoid amplitude is the gate.
                fit = _fit_step(x_win, residual_win, index, half_window)
                if fit is None:
                    continue
                # The fitted midpoint must sit near the contrast maximum; a wide
                # dip-recovery fit drifts several degrees away (PLA/phSQ 84-85 C).
                if abs(fit["mid"] - float(x_win[index])) > gates["tgMaxMidShiftC"]:
                    continue
                if fit["curve"] > gates["tgMaxBaselineCurvature"] \
                        and fit["width"] < gates["tgMaxNarrowConvexWidthC"]:
                    continue
                if fit["amp"] < threshold:
                    continue
                if fit["width"] > gates["tgMaxWidthC"]:
                    continue
                if fit["r2Gain"] < 0.05:
                    continue
                mid = float(fit["mid"])
                half_width = 2.0 * float(fit["width"])
                tg = {
                    "midpoint_c": mid,
                    "onset_c": max(float(x_win[0]), mid - half_width),
                    "end_c": min(float(x_win[-1]), mid + half_width),
                    "step_mw": float(fit["amp"]),
                }
                transitions.append({
                    "type": "glass_transition",
                    "midpoint_c": tg["midpoint_c"],
                    "onset_c": tg["onset_c"],
                    "end_c": tg["end_c"],
                })
                break
    transitions.sort(key=lambda row: float(row.get("peak_c", row.get("midpoint_c", 0.0))))

    delta_h = None
    delta_h_cc = None
    net_delta_h = None
    delta_h0 = delta_h0_j_g if delta_h0_j_g is not None else DELTA_HM0_J_G.get(polymer.lower())
    conversion = None
    crystallinity = None
    if heating_rate_c_per_min and sample_mass_mg:
        rate = heating_rate_c_per_min / 60.0
        if melting is not None:
            delta_h = melting["area_mw_deg"] / rate / sample_mass_mg
        if cold_crystallization is not None:
            delta_h_cc = cold_crystallization["area_mw_deg"] / rate / sample_mass_mg
        if delta_h is not None:
            net_delta_h = delta_h - (delta_h_cc or 0.0)
            if delta_h0 is not None and delta_h0 > 0:
                crystallinity = 100.0 * net_delta_h / delta_h0
    drift = abs(float(np.polyval(np.polyfit(x, baseline, 1)[:2], 1.0) - baseline[0])) if baseline.size else 0.0
    quality = {
        "points": int(x.size),
        "span_c": float(x[-1] - x[0]),
        "snr": float(span / noise) if noise > 0 else None,
        "baseline_drift_mw": drift,
        "baseline_degree": 2,
    }
    return {
        "transitions": transitions,
        "melting": melting,
        "glassTransition": tg,
        "coldCrystallization": cold_crystallization,
        "qc": qc_series("dsc", x, raw),
        "deltaHmJg": delta_h,
        "deltaHccJg": delta_h_cc,
        "netDeltaHmJg": net_delta_h,
        "deltaHm0Jg": delta_h0,
        "crystallinityPercent": crystallinity,
        "conversion": {
            "endothermSign": endotherm_sign,
            "heatingRateCPerMin": heating_rate_c_per_min,
            "sampleMassMg": sample_mass_mg,
            "heatFlowUnit": heat_flow_unit,
            "normalizedToMW": unit in ("mw/mg", "w/g"),
            "deltaHFromArea": delta_h is not None,
            "crystallinitySubtractsColdCrystallization": delta_h_cc is not None,
        },
        "quality": quality,
    }
