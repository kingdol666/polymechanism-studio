"""SAOS rheology analysis: terminal slopes, crossover, Cross-model zero-shear
viscosity, linear viscoelastic limit and time–temperature superposition.

Three input shapes are accepted, decided by which columns the caller supplies:

- frequency sweep: `omega` (rad/s), `storage` and `loss` (Pa) — optionally a
  `temperature` column repeated for each frequency point, which switches on
  TTS: per-temperature shift factors found by overlap of log G′ versus
  log(ω·aT), then a WLF fit against the reference temperature;
- strain sweep: `strain` (%) and `storage` (Pa) — the linear viscoelastic
  limit is the strain where G′ has fallen 5 % below its low-strain plateau;
- both sweeps present: frequency analysis first, strain limit reported too.

All returned values carry units in their names; the WLF fit reports C1, C2
and the reference temperature in °C (converted internally to K).
"""

from __future__ import annotations

import numpy as np
from scipy.optimize import curve_fit

from .qc import qc_series


def _cross_model(omega: np.ndarray, eta0: float, tau: float, m: float) -> np.ndarray:
    return eta0 / (1.0 + np.power(tau * omega, m))


def _wlf(temperature_c: np.ndarray, log_a: np.ndarray, tref_c: float) -> dict[str, float] | None:
    if temperature_c.size < 3:
        return None
    delta = temperature_c - tref_c
    keep = np.abs(delta) > 1e-9
    if keep.sum() < 2:
        return None

    def model(delta_t: np.ndarray, c1: float, c2: float) -> np.ndarray:
        return -c1 * delta_t / (c2 + delta_t)

    # Exclude the reference row itself (log a = 0 by definition) from the fit.
    try:
        popt, _ = curve_fit(model, delta[keep], log_a[keep], p0=(17.44, 51.6), maxfev=20000)
    except Exception:  # noqa: BLE001 - a failed fit is a reported outcome
        return None
    predicted = model(delta[keep], *popt)
    ss_res = float(np.sum((log_a[keep] - predicted) ** 2))
    ss_tot = float(np.sum((log_a[keep] - np.mean(log_a[keep])) ** 2))
    return {
        "c1": float(popt[0]),
        "c2K": float(popt[1]),
        "referenceC": float(tref_c),
        "r2": float(1.0 - ss_res / ss_tot) if ss_tot > 0 else 0.0,
        "points": int(keep.sum()),
    }


def _shift_factor(omega: np.ndarray, storage: np.ndarray, ref_omega: np.ndarray, ref_storage: np.ndarray, guess: float = 0.0) -> float:
    """Best horizontal shift (log10) of one curve onto the reference curve."""
    log_ref_omega = np.log10(ref_omega)
    log_ref_storage = np.log10(ref_storage)

    def misfit(shift: float) -> float:
        # Convention: master curve = G_T(ω·aT); a curve whose response sits at
        # higher ω than the reference needs its axis stretched left by +log aT.
        shifted = np.log10(omega) + shift
        lo = max(float(np.min(shifted)), float(np.min(log_ref_omega)))
        hi = min(float(np.max(shifted)), float(np.max(log_ref_omega)))
        if hi <= lo:
            return np.inf
        grid = np.linspace(lo, hi, 40)
        interp_a = np.interp(grid, shifted, np.log10(storage))
        interp_b = np.interp(grid, log_ref_omega, log_ref_storage)
        return float(np.mean((interp_a - interp_b) ** 2))

    candidates = np.linspace(guess - 4.0, guess + 4.0, 81)
    costs = [misfit(value) for value in candidates]
    best = candidates[int(np.argmin(costs))]
    # Local refinement.
    fine = np.linspace(best - 0.1, best + 0.1, 41)
    fine_costs = [misfit(value) for value in fine]
    return float(fine[int(np.argmin(fine_costs))])


def rheology_analyze(
    *,
    omega: np.ndarray | None = None,
    storage: np.ndarray,
    loss: np.ndarray | None = None,
    strain: np.ndarray | None = None,
    temperature: np.ndarray | None = None,
    reference_temperature_c: float | None = None,
) -> dict[str, object]:
    """Analyse SAOS rheology data.

    @param omega - angular frequency (rad/s); None for a strain sweep.
    @param storage - storage modulus G′ (Pa).
    @param loss - loss modulus G″ (Pa); required with omega.
    @param strain - oscillatory strain amplitude (%); optional alongside omega.
    @param temperature - per-point temperature (°C); enables TTS when >1 level.
    @param reference_temperature_c - TTS reference; defaults to the median level.
    @returns frequency/strain results, Cross-model viscosity and WLF when available.
    """
    g1 = np.asarray(storage, dtype=float)
    g2 = None if loss is None else np.asarray(loss, dtype=float)
    omega_arr = None if omega is None else np.asarray(omega, dtype=float)
    result: dict[str, object] = {"mode": None}
    if omega_arr is not None:
        if g2 is None or g2.size != omega_arr.size or g1.size != omega_arr.size:
            raise ValueError("frequency sweep needs matching omega, storage and loss arrays")
        keep = (omega_arr > 0) & (g1 > 0) & (g2 > 0)
        w = omega_arr[keep]
        g1 = g1[keep]
        g2 = g2[keep]
        if w.size < 5:
            raise ValueError("frequency sweep needs at least 5 positive points")
        order = np.argsort(w)
        w, g1, g2 = w[order], g1[order], g2[order]
        log_w = np.log10(w)
        low_count = max(3, w.size // 3)
        slope_storage = float(np.polyfit(log_w[:low_count], np.log10(g1[:low_count]), 1)[0])
        slope_loss = float(np.polyfit(log_w[:low_count], np.log10(g2[:low_count]), 1)[0])
        difference = np.log10(g1) - np.log10(g2)
        crossover = None
        for index in range(1, w.size):
            if difference[index - 1] * difference[index] <= 0 and difference[index - 1] != difference[index]:
                fraction = -difference[index - 1] / (difference[index] - difference[index - 1])
                crossover = {
                    "omegaRadS": float(10.0 ** (log_w[index - 1] + fraction * (log_w[index] - log_w[index - 1]))),
                    "modulusPa": float(10.0 ** (np.log10(g1[index - 1]) + fraction * (np.log10(g1[index]) - np.log10(g1[index - 1])))),
                }
                break
        eta_star = np.sqrt(g1 ** 2 + g2 ** 2) / w
        cross = None
        try:
            popt, _ = curve_fit(
                _cross_model, w, eta_star,
                p0=(float(eta_star[0]), 1.0 / float(w[w.size // 2]), 0.8),
                sigma=np.maximum(eta_star * 0.05, 1e-9), maxfev=40000,
            )
            predicted = _cross_model(w, *popt)
            ss_res = float(np.sum((np.log(eta_star) - np.log(predicted)) ** 2))
            ss_tot = float(np.sum((np.log(eta_star) - np.log(eta_star).mean()) ** 2))
            cross = {
                "eta0PaS": float(popt[0]),
                "tauS": float(popt[1]),
                "m": float(popt[2]),
                "r2": float(1.0 - ss_res / ss_tot) if ss_tot > 0 else 0.0,
            }
        except Exception:  # noqa: BLE001 - report no fit instead of failing the tool
            cross = None
        tan_delta = g2 / g1
        terminal = {
            "storageSlope": slope_storage,
            "lossSlope": slope_loss,
            "maxStoragePa": float(g1[-1]),
            "minTanDelta": float(np.min(tan_delta)),
        }
        result.update({
            "mode": "frequency",
            "terminal": terminal,
            "crossover": crossover,
            "etaStarAtLowestRadS": float(eta_star[0]),
            "crossModel": cross,
            "points": int(w.size),
        })
        # QC one sweep only; multi-temperature data is interleaved by design,
        # so the whole column would look non-monotonic and irregular.
        qc_x, qc_y = w, g1
        if temperature is not None:
            temps_raw = np.asarray(temperature, dtype=float)
            if temps_raw.size == omega_arr.size:
                levels = np.unique(np.round(temps_raw[keep][order], 6))
                first = np.isclose(temps_raw[keep][order], levels[0])
                if first.sum() >= 5:
                    qc_x, qc_y = w[first], g1[first]
        result["qc"] = qc_series("rheology", qc_x, qc_y)
        # Time-temperature superposition when a temperature column is present.
        if temperature is not None:
            temps = np.asarray(temperature, dtype=float)
            if temps.size == omega_arr.size:
                temps = temps[keep][order]
                levels = np.unique(np.round(temps, 6))
                if levels.size > 1:
                    tref = float(reference_temperature_c) if reference_temperature_c is not None else float(levels[levels.size // 2])
                    ref_mask = np.isclose(temps, tref)
                    if ref_mask.sum() < 5:
                        # Reference must exist as a measured sweep; fall back to nearest.
                        tref = float(levels[int(np.argmin(np.abs(levels - tref)))])
                        ref_mask = np.isclose(temps, tref)
                    ref_omega = w[ref_mask]
                    ref_storage = g1[ref_mask]
                    shifts = []
                    for level in levels:
                        mask = np.isclose(temps, level)
                        if np.isclose(level, tref):
                            log_a = 0.0
                        elif mask.sum() >= 5:
                            log_a = _shift_factor(w[mask], g1[mask], ref_omega, ref_storage)
                        else:
                            continue
                        shifts.append({"temperatureC": float(level), "log10aT": float(log_a)})
                    wlf = _wlf(
                        np.array([row["temperatureC"] for row in shifts]),
                        np.array([row["log10aT"] for row in shifts]),
                        tref,
                    )
                    result["tts"] = {
                        "referenceC": tref,
                        "shiftFactors": shifts,
                        "wlf": wlf,
                    }
    if strain is not None:
        s = np.asarray(strain, dtype=float)
        if s.size != g1.size:
            raise ValueError("strain sweep needs matching strain and storage arrays")
        order = np.argsort(s)
        s, g1_s = s[order], g1[order]
        positive = s >= 0
        s, g1_s = s[positive], g1_s[positive]
        if s.size < 4:
            raise ValueError("strain sweep needs at least 4 points")
        plateau_count = max(3, s.size // 5)
        plateau = float(np.median(g1_s[:plateau_count]))
        limit_index = int(np.argmax(g1_s < 0.95 * plateau)) if np.any(g1_s < 0.95 * plateau) else None
        lve = None
        if limit_index is not None:
            lve = float(s[limit_index])
        result["strainSweep"] = {
            "plateauStoragePa": plateau,
            "lveLimitPercent": lve,
            "storageAtMaxStrainPa": float(g1_s[-1]),
            "softeningRatio": float(g1_s[-1] / plateau) if plateau > 0 else None,
            "points": int(s.size),
        }
        result["qc"] = qc_series("rheology", s, g1_s)
        if result["mode"] is None:
            result["mode"] = "strain"
    if result["mode"] is None:
        raise ValueError("rheology needs a frequency sweep (omega) or a strain sweep")
    return result
