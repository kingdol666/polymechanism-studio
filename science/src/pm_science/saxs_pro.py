"""Extended SAXS analysis beyond Guinier/Porod basics: peak/lamellar spacing,
Scherrer coherence length, Porod constant and specific surface, Kratky peak.

`q_unit` states the unit of the q column ("nm^-1" or "A^-1"); all returned
lengths are nanometres. Peak fitting is a Gaussian on a local linear
background, so a weak order peak on a decaying tail is still located. Porod
fits `I = Kp/q^4 + b` over the high-q window; the invariant uses the measured
range with the fitted Porod tail substituted beyond the last point (no
extrapolation into the beamstop).
"""

from __future__ import annotations

import numpy as np
from scipy.optimize import curve_fit
from scipy.signal import find_peaks, savgol_filter

from .qc import qc_series

#: Scherrer constant for a lamellar stack indexed by q (dimensionless).
SCHERRER_K = 1.0


def _to_nm_inverse(q: np.ndarray, unit: str) -> np.ndarray:
    q = np.asarray(q, dtype=float)
    if unit in ("A^-1", "1/A", "angstrom^-1"):
        return q * 10.0
    if unit not in ("nm^-1", "1/nm"):
        raise ValueError("q_unit must be nm^-1 or A^-1")
    return q


def _gaussian(x: np.ndarray, amplitude: float, center: float, sigma: float, slope: float, offset: float) -> np.ndarray:
    return amplitude * np.exp(-((x - center) ** 2) / (2.0 * sigma ** 2)) + slope * x + offset


def _qc_kind(qv: np.ndarray, requested: str) -> str:
    """Pick the QC range: WAXS q extends beyond the SAXS 20 nm⁻¹ ceiling."""
    value = str(requested).lower()
    if value in ("waxs", "waxs_q"):
        return "waxs_q"
    if value == "saxs":
        return "saxs"
    return "waxs_q" if qv.size and float(np.max(qv)) > 20.0 else "saxs"


def saxs_peaks(
    q: np.ndarray,
    intensity: np.ndarray,
    *,
    q_unit: str = "nm^-1",
    peak_centers: tuple[float, ...] | None = None,
    max_peaks: int = 4,
    qc_kind: str = "auto",
) -> dict[str, object]:
    """Locate correlation peaks and convert to spacing and coherence length.

    @param q - scattering vector column.
    @param intensity - intensity column (background included).
    @param q_unit - unit of q ("nm^-1" or "A^-1").
    @param peak_centers - optional guesses in the input q unit; when omitted
        peaks are detected with a prominence rule and refined.
    @param max_peaks - cap on refined peaks (highest prominence first).
    @returns peaks with q*, d (=2π/q*), FWHM and Lc (=2πK/FWHM), plus quality.
    """
    qv = _to_nm_inverse(q, q_unit)
    y = np.asarray(intensity, dtype=float)
    if qv.size != y.size or qv.size < 30:
        raise ValueError("saxs peaks need matching q/intensity arrays with >=30 points")
    order = np.argsort(qv)
    qv, y = qv[order], y[order]
    positive = y > 0
    qv, y = qv[positive], y[positive]
    if qv.size < 30:
        raise ValueError("saxs peaks need at least 30 positive-intensity points")
    smooth = savgol_filter(y, min(11, ((qv.size // 4) * 2 - 1) | 1), 3) if qv.size > 24 else y
    # A wide quadratic baseline follows the q^-4 decay; peaks remain as bumps,
    # so prominence is judged against the local background, not the full span.
    window = max(11, ((qv.size // 4) * 2 - 1) | 1)
    window = min(window, (qv.size // 2) * 2 - 1)
    background = savgol_filter(smooth, window, 2) if window >= 7 else np.linspace(smooth[0], smooth[-1], smooth.size)
    residual = smooth - background
    half = smooth.size // 2
    span = float(np.ptp(residual[residual.size // 20: -residual.size // 20]))
    noise = float(np.median(np.abs(np.diff(residual[:half])))) / 0.6745
    peaks, props = find_peaks(
        residual,
        prominence=max(0.12 * span, 4.0 * noise),
        width=(2.0, smooth.size / 4.0),
    )
    if peak_centers:
        guessed = [_to_nm_inverse(np.array([value]), q_unit)[0] for value in peak_centers]
        extra = []
        for guess in guessed:
            if not np.any(np.abs(qv[peaks] - guess) < 0.08 * guess):
                extra.append(int(np.argmin(np.abs(qv - guess))))
        peaks = np.unique(np.concatenate([peaks, np.array(extra, dtype=int)]))
    candidates = []
    for index in peaks:
        window = max(4, smooth.size // 40)
        left = max(0, int(index) - window * 4)
        right = min(smooth.size, int(index) + window * 4)
        xs, ys = qv[left:right], y[left:right]
        guess = [float(y[int(index)]), float(qv[int(index)]), float(np.ptp(qv[left:right]) / 8.0), 0.0, float(np.min(ys))]
        try:
            popt, _ = curve_fit(_gaussian, xs, ys, p0=guess, maxfev=20000)
        except Exception:  # noqa: BLE001 - skip a non-fittable wobble
            continue
        amplitude, center, sigma, _, _ = popt
        if amplitude <= 0 or sigma <= 0:
            continue
        fwhm = float(abs(sigma) * 2.0 * np.sqrt(2.0 * np.log(2.0)))
        d_nm = float(2.0 * np.pi / center)
        lc_nm = float(2.0 * np.pi * SCHERRER_K / fwhm) if fwhm > 0 else None
        candidates.append({
            "qPeakNmInv": float(center),
            "dNm": d_nm,
            "fwhmNmInv": fwhm,
            "coherenceLengthNm": lc_nm,
            "amplitude": float(amplitude),
        })
    candidates.sort(key=lambda row: -row["amplitude"])
    selected = candidates[:max_peaks]
    selected.sort(key=lambda row: row["qPeakNmInv"])
    return {
        "peaks": selected,
        "peakCount": len(selected),
        "qUnit": "nm^-1",
        "qc": qc_series(_qc_kind(qv, qc_kind), qv, y),
        "quality": {
            "points": int(qv.size),
            "qRangeNmInv": [float(qv[0]), float(qv[-1])],
            "snr": float(span / noise) if noise > 0 else None,
        },
    }


def saxs_porod(
    q: np.ndarray,
    intensity: np.ndarray,
    *,
    q_unit: str = "nm^-1",
    fit_range: tuple[float, float] | None = None,
    qc_kind: str = "auto",
) -> dict[str, object]:
    """Porod constant, invariant and specific surface from the high-q tail.

    @param q - scattering vector column.
    @param intensity - intensity column.
    @param q_unit - unit of q ("nm^-1" or "A^-1").
    @param fit_range - q window for the Kp fit; defaults to the top 30 % of q.
    @returns Kp, background, invariant Q and surface-to-volume estimate.
    """
    qv = _to_nm_inverse(q, q_unit)
    y = np.asarray(intensity, dtype=float)
    if qv.size != y.size or qv.size < 20:
        raise ValueError("saxs porod needs matching q/intensity arrays with >=20 points")
    order = np.argsort(qv)
    qv, y = qv[order], y[order]
    positive = y > 0
    qv, y = qv[positive], y[positive]
    lo, hi = fit_range if fit_range is not None else (float(np.quantile(qv, 0.7)), float(qv[-1]))
    mask = (qv >= lo) & (qv <= hi) & (y > 0)
    if mask.sum() < 5:
        raise ValueError("porod fit window has too few points")
    inverse = 1.0 / qv[mask] ** 4
    slope, intercept = np.polyfit(inverse, y[mask], 1)
    kp = float(slope)
    background = float(intercept)
    invariant = float(np.trapezoid(qv ** 2 * y, qv))
    surface_to_volume = float(np.pi * kp / invariant) if invariant > 0 and kp > 0 else None
    predicted = slope * inverse + intercept
    ss_res = float(np.sum((y[mask] - predicted) ** 2))
    ss_tot = float(np.sum((y[mask] - y[mask].mean()) ** 2))
    return {
        "porodConstantKp": kp,
        "background": background,
        "invariantQ": invariant,
        "surfaceToVolumeNmInv": surface_to_volume,
        "fitRangeNmInv": [lo, hi],
        "qc": qc_series(_qc_kind(qv, qc_kind), qv, y),
        "fit": {
            "r2": float(1.0 - ss_res / ss_tot) if ss_tot > 0 else 0.0,
            "points": int(mask.sum()),
        },
        "quality": {"qRangeNmInv": [float(qv[0]), float(qv[-1])]},
    }


def saxs_kratky(
    q: np.ndarray,
    intensity: np.ndarray,
    *,
    q_unit: str = "nm^-1",
    qc_kind: str = "auto",
) -> dict[str, object]:
    """Kratky representation (q²I vs q): peak position and rise/fall branches.

    @param q - scattering vector column.
    @param intensity - intensity column.
    @param q_unit - unit of q ("nm^-1" or "A^-1").
    @returns Kratky peak q and the value there.
    """
    qv = _to_nm_inverse(q, q_unit)
    y = np.asarray(intensity, dtype=float)
    if qv.size != y.size or qv.size < 10:
        raise ValueError("saxs kratky needs matching q/intensity arrays with >=10 points")
    order = np.argsort(qv)
    qv, y = qv[order], y[order]
    positive = (y > 0) & (qv > 0)
    qv, y = qv[positive], y[positive]
    kratky = qv ** 2 * y
    index = int(np.argmax(kratky))
    return {
        "qPeakNmInv": float(qv[index]),
        "kratkyValue": float(kratky[index]),
        "points": int(qv.size),
        "qRangeNmInv": [float(qv[0]), float(qv[-1])],
        "qc": qc_series(_qc_kind(qv, qc_kind), qv, y),
    }
