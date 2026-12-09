"""Arrhenius fit for relaxation time / viscosity vs inverse temperature."""

from __future__ import annotations

import numpy as np

__all__ = ["arrhenius_fit"]

_R = 8.314462618  # J mol^-1 K^-1


def arrhenius_fit(
    temperature: np.ndarray,
    value: np.ndarray,
    *,
    temperature_unit: str = "C",
    value_name: str = "relaxation time",
) -> dict[str, object]:
    """Fit ``value = value0 * exp(Ea / (R T))``.

    @param temperature - temperature vector (°C by default, or K).
    @param value - positive relaxation time / viscosity / rate.
    @param temperature_unit - C | K.
    @param value_name - label for the fitted quantity.
    @returns Ea (kJ/mol), pre-exponential, R² and the input range.
    """
    t = np.asarray(temperature, dtype=float)
    y = np.asarray(value, dtype=float)
    if t.size != y.size or t.size < 3:
        raise ValueError("arrhenius needs matching temperature/value arrays with >=3 points")
    unit = str(temperature_unit).upper()
    if unit in ("C", "°C", "CELSIUS"):
        kelvin = t + 273.15
    elif unit in ("K", "KELVIN"):
        kelvin = t.copy()
    else:
        raise ValueError("temperature_unit must be C or K")
    mask = np.isfinite(kelvin) & np.isfinite(y) & (kelvin > 0) & (y > 0)
    kelvin, y = kelvin[mask], y[mask]
    if kelvin.size < 3:
        raise ValueError("arrhenius needs at least 3 finite positive points")
    inverse = 1.0 / kelvin
    log_y = np.log(y)
    slope, intercept = np.polyfit(inverse, log_y, 1)
    predicted = slope * inverse + intercept
    ss_res = float(np.sum((log_y - predicted) ** 2))
    ss_tot = float(np.sum((log_y - log_y.mean()) ** 2))
    r2 = 1.0 - ss_res / max(ss_tot, 1e-12)
    ea_kj = float(slope * _R / 1000.0)
    return {
        "status": "OK",
        "activationEnergyKJmol": round(ea_kj, 5),
        "preExponential": round(float(np.exp(intercept)), 8),
        "r2": round(r2, 6),
        "points": int(kelvin.size),
        "temperatureRangeK": [round(float(kelvin.min()), 3), round(float(kelvin.max()), 3)],
        "valueName": value_name,
        "definitions": {
            "model": f"{value_name} = value0 * exp(Ea / (R T))",
            "Ea": "slope of ln(value) vs 1/T multiplied by R (kJ/mol)",
        },
    }
