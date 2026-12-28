"""Thermogravimetric analysis: onset, DTG peak, residue and step losses."""

from __future__ import annotations

import numpy as np
from scipy.signal import find_peaks, savgol_filter

from .qc import qc_series

__all__ = ["tga_analyze"]


def _smooth(y: np.ndarray) -> np.ndarray:
    if y.size < 9:
        return y
    window = min(31, ((y.size // 6) * 2 - 1) | 1)
    return savgol_filter(y, max(5, window), 3)


def tga_analyze(
    temperature_c: np.ndarray,
    mass: np.ndarray,
    *,
    mass_unit: str = "percent",
    heating_rate_c_per_min: float | None = None,
    onset_fraction: float = 0.05,
    atmosphere: str | None = None,
    time_s: np.ndarray | None = None,
    time_unit: str = "s",
    time_unit_inferred: bool = False,
    time_unit_source: str = "explicit",
    dtg_percent_per_min: np.ndarray | None = None,
) -> dict[str, object]:
    """Analyse one TGA trace.

    @param temperature_c - ascending temperature vector (°C).
    @param mass - mass signal; percent of initial (default) or mg.
    @param mass_unit - percent | mg.
    @param heating_rate_c_per_min - optional rate for %/min DTG conversion.
    @param onset_fraction - fraction of the total mass loss used for the onset.
    @param atmosphere - optional label copied to the result.
    @param time_s - optional time vector; when given, DTG uses dm/dt, which
        is the correct axis for isothermal holds with repeated temperatures.
    @param time_unit - s (default) or min; declares the time vector's unit so
        %/min DTG is scaled correctly whichever column the vendor exports.
    @param time_unit_inferred - true when the Host inferred the unit from the
        column name or the time/temperature span.
    @param time_unit_source - explicit | inferredFromColumn | inferredFromSpan | default.
    @param dtg_percent_per_min - optional vendor DTG column (%/min) used for a
        60x unit cross-check against the numeric derivative.
    @returns onset/DTG/residue/steps plus QC.
    """
    if time_unit not in ("s", "min"):
        raise ValueError("time_unit must be 's' or 'min'")
    x = np.asarray(temperature_c, dtype=float)
    y = np.asarray(mass, dtype=float)
    time = None if time_s is None else np.asarray(time_s, dtype=float)
    dtg_observed = None if dtg_percent_per_min is None else np.asarray(dtg_percent_per_min, dtype=float)
    if x.size != y.size or x.size < 20:
        raise ValueError("tga needs matching temperature/mass arrays with >=20 points")
    if time is not None and time.size != x.size:
        raise ValueError("tga time vector must match temperature/mass length")
    if dtg_observed is not None and dtg_observed.size != x.size:
        raise ValueError("tga dtg vector must match temperature/mass length")
    order = np.argsort(x)
    x, y = x[order], y[order]
    if time is not None:
        time = time[order]
    if dtg_observed is not None:
        dtg_observed = dtg_observed[order]
    valid = np.isfinite(x) & np.isfinite(y)
    if time is not None:
        valid &= np.isfinite(time)
    x, y = x[valid], y[valid]
    if time is not None:
        time = time[valid]
    if dtg_observed is not None:
        dtg_observed = dtg_observed[valid]
    if x.size < 20:
        raise ValueError("tga curve has too few finite points")
    if time is None:
        # Repeated temperatures (isothermal holds) would divide by zero in a
        # d(mass)/dT gradient. Without a time column, collapse them to their
        # mean mass per unique temperature and say so in the result.
        unique, inverse = np.unique(x, return_inverse=True)
        if unique.size < x.size:
            sums = np.zeros(unique.size)
            counts = np.zeros(unique.size)
            for index, position in enumerate(inverse):
                sums[position] += y[index]
                counts[position] += 1
            x = unique
            y = sums / counts
    unit = str(mass_unit).lower()
    if unit == "mg":
        initial_mg = float(y[0])
        if initial_mg <= 0:
            raise ValueError("tga mg input must start with a positive mass")
        percent = y / initial_mg * 100.0
    elif unit == "percent":
        percent = y.copy()
    else:
        raise ValueError("mass_unit must be percent or mg")
    smooth = _smooth(percent)
    if time is not None:
        derivative = np.gradient(smooth, time)
    else:
        derivative = np.gradient(smooth, x)
    residue = float(percent[-1])
    initial = float(percent[0])
    total_loss = max(0.0, initial - residue)

    threshold = initial - float(onset_fraction) * total_loss
    onset_c = None
    for index in range(1, x.size):
        if smooth[index] <= threshold <= smooth[index - 1]:
            span = smooth[index - 1] - smooth[index]
            fraction = (smooth[index - 1] - threshold) / span if span > 0 else 0.0
            onset_c = float(x[index - 1] + fraction * (x[index] - x[index - 1]))
            break

    negative = -derivative
    peaks, props = find_peaks(
        negative,
        prominence=max(0.02 * float(np.ptp(negative)), 0.0),
        width=(2.0, max(3.0, x.size / 2.0)),
    )
    steps: list[dict[str, object]] = []
    for position, index in enumerate(peaks):
        left = int(props["left_bases"][position])
        right = int(props["right_bases"][position])
        step_loss = float(max(0.0, smooth[left] - smooth[right]))
        step_loss = min(step_loss, total_loss)
        if step_loss < 0.5:
            continue
        peak_rate = float(negative[int(index)])
        if time is not None:
            # The derivative is per one time unit of the supplied column;
            # vendors export either seconds (Netzsch default) or minutes.
            per_min = peak_rate * 60.0 if time_unit == "s" else peak_rate
            per_c = per_min / float(heating_rate_c_per_min) if heating_rate_c_per_min else None
        else:
            per_c = peak_rate
            per_min = per_c * float(heating_rate_c_per_min) if heating_rate_c_per_min else None
        steps.append({
            "tdC": round(float(x[int(index)]), 3),
            "lossPercent": round(step_loss, 3),
            **({} if per_c is None else {"dtgPercentPerC": round(per_c, 5)}),
            **({} if per_min is None else {"dtgPercentPerMin": round(per_min, 5)}),
        })
    steps.sort(key=lambda row: -float(row["lossPercent"]))
    main = steps[0] if steps else None

    warnings: list[str] = []
    if time is not None and time_unit_source == "default":
        warnings.append(
            "timeUnit was not provided and could not be inferred; defaulted to 's'. "
            "Vendor exports in minutes would make dtgPercentPerMin 60x too large — pass timeUnit:'min'."
        )
    cross_check = None
    if main is not None and dtg_observed is not None and float(main.get("dtgPercentPerMin") or 0.0) != 0.0:
        peak_index = int(np.argmin(np.abs(x - float(main["tdC"]))))
        observed = float(dtg_observed[peak_index])
        computed = float(main.get("dtgPercentPerMin") or 0.0)
        if observed != 0.0 and np.isfinite(observed):
            ratio = abs(computed / observed)
            if 0.8 <= ratio <= 1.25:
                status = "consistent"
            elif 40.0 <= ratio <= 80.0:
                status = "suspected_time_unit_60x"
                warnings.append(
                    "DTG unit cross-check failed: computed dtgPercentPerMin is %.1fx the vendor DTG column "
                    "(%.3g vs %.3g %%/min); timeUnit is probably wrong (minutes labelled as seconds)."
                    % (ratio, computed, observed))
            else:
                status = "mismatch"
                warnings.append(
                    "DTG unit cross-check mismatch: computed dtgPercentPerMin %.3g vs vendor %.3g %%/min (ratio %.2f)."
                    % (computed, observed, ratio))
            cross_check = {
                "status": status,
                "observedPeakDtgPercentPerMin": round(observed, 5),
                "computedPeakDtgPercentPerMin": round(computed, 5),
                "ratioComputedOverObserved": round(ratio, 4),
            }

    return {
        "status": "OK",
        "initialPercent": round(initial, 4),
        "onsetC": None if onset_c is None else round(onset_c, 3),
        "tdC": None if main is None else main["tdC"],
        "dtgPercentPerC": None if main is None else main.get("dtgPercentPerC"),
        "dtgPercentPerMin": None if main is None else main.get("dtgPercentPerMin"),
        "residuePercent": round(residue, 4),
        "massLossPercent": round(total_loss, 4),
        "steps": steps[:5],
        "dtgUnitCrossCheck": cross_check,
        "warnings": warnings,
        "conditions": {
            "massUnit": unit,
            "heatingRateCPerMin": heating_rate_c_per_min,
            "atmosphere": atmosphere,
            "onsetFraction": onset_fraction,
            "timeUnit": time_unit,
            "timeUnitInferred": bool(time_unit_inferred),
            "timeUnitSource": time_unit_source,
        },
        "qc": qc_series("tga", x, percent),
        "quality": {"points": int(x.size), "temperatureRangeC": [float(x[0]), float(x[-1])],
                    "timeBased": time is not None, "timeUnit": time_unit},
    }
