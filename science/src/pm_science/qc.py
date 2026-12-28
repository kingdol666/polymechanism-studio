"""Data-quality gates for instrument curves.

Every analysis tool embeds this block, and ``pm_data_qc`` exposes it as a
standalone pre-flight check. The checks are deliberately conservative and
explain themselves: sampling regularity, monotonicity, missing/duplicate
points, signal-to-noise, baseline drift, clipping and unit plausibility. A
FAIL means the curve should not be trusted for a published number; WARN means
the analysis may proceed but the caveat belongs in the report.
"""

from __future__ import annotations

import math

import numpy as np

__all__ = ["qc_series", "KIND_RULES"]

#: Plausible x-range and expected direction per technique.
KIND_RULES: dict[str, dict[str, object]] = {
    "dsc": {"range": (-150.0, 600.0), "direction": "up", "min_points": 100,
            "x_name": "temperature (°C)"},
    # Isothermal DSC exports hold temperature near a setpoint and sweep TIME;
    # QC must judge the time axis (monotonic, uniform) rather than a jittering
    # near-constant temperature column.
    "dsc_iso": {"range": (0.0, 100000.0), "direction": "up", "min_points": 20,
                "x_name": "time (min)"},
    # POM spherulite-radius tables hold only a handful of time points (a few
    # may be dropped as corrupted Excel times) with a non-uniform time grid.
    "sgr_table": {"range": (0.0, 100000.0), "direction": "up", "min_points": 3,
                  "x_name": "time (min)", "irregular_sampling": True},
    "tensile": {"range": (0.0, 10.0), "direction": "up", "min_points": 20,
                "x_name": "strain (mm/mm)"},
    "rheology": {"range": (1e-8, 1e9), "direction": "both", "min_points": 8,
                 "x_name": "frequency or strain"},
    "waxs": {"range": (0.0, 80.0), "direction": "both", "min_points": 50,
             "x_name": "2θ (°)", "strict_direction": True},
    "ftir": {"range": (400.0, 4000.0), "direction": "both", "min_points": 50,
             "x_name": "wavenumber (cm⁻¹)", "strict_direction": True},
    "saxs": {"range": (1e-4, 20.0), "direction": "both", "min_points": 30,
             "x_name": "q (nm⁻¹)", "strict_direction": True},
    # WAXS q can reach 40-50 nm⁻¹ at high angles; reusing the SAXS 20 nm⁻¹
    # ceiling produced 8/8 false FAILs on the ethylene-vitrimer WAXS export.
    "waxs_q": {"range": (0.05, 60.0), "direction": "both", "min_points": 30,
               "x_name": "q (nm⁻¹)", "strict_direction": True},
    "tga": {"range": (-150.0, 1200.0), "direction": "up", "min_points": 20,
            "x_name": "temperature (°C)", "allow_duplicates": True},
    # DMA temperature ramps use variable dwell steps (e.g. 0.1/0.5/1 °C near
    # transitions); irregular spacing is acquisition behaviour, not bad data.
    "dma": {"range": (-150.0, 500.0), "direction": "up", "min_points": 20,
            "x_name": "temperature (°C)", "allow_duplicates": True,
            "irregular_sampling": True},
    "generic": {"range": None, "direction": "both", "min_points": 8,
                "x_name": "x"},
}

#: Techniques whose y-signal should be roughly flat outside the peaks.
_DRIFT_KINDS = {"dsc", "ftir", "waxs", "waxs_q", "saxs"}

_PASS, _WARN, _FAIL = "PASS", "WARN", "FAIL"


def _finite(array: np.ndarray) -> np.ndarray:
    return np.asarray(array, dtype=float)


def qc_series(
    kind: str,
    x: np.ndarray,
    y: np.ndarray | None = None,
    *,
    x_name: str | None = None,
    y_name: str = "signal",
) -> dict[str, object]:
    """Run the quality gate for one curve and return a self-describing report.

    @param kind - dsc | tensile | rheology | waxs | ftir | saxs | generic.
    @param x - independent variable (temperature, strain, 2θ, q, ω, …).
    @param y - dependent variable (heat flow, stress, intensity, modulus, …).
    @param x_name - override the axis label in messages.
    @returns {status, summary, checks:[{name,status,value,threshold,message}], stats}.
    """
    rule = KIND_RULES.get(kind, KIND_RULES["generic"])
    xs = _finite(x)
    ys = None if y is None else _finite(y)
    checks: list[dict[str, object]] = []

    def add(name: str, status: str, value: object, threshold: object, message: str) -> None:
        checks.append({"name": name, "status": status, "value": value,
                       "threshold": threshold, "message": message})

    if xs.ndim != 1 or xs.size == 0:
        return {
            "status": _FAIL,
            "summary": "empty or non-1D input",
            "checks": [{"name": "shape", "status": _FAIL, "value": list(xs.shape),
                        "threshold": "1D non-empty", "message": "曲线必须是 1D 非空数组"}],
            "stats": {"points": int(xs.size)},
        }
    axis = x_name or str(rule["x_name"])
    finite = np.isfinite(xs)
    if ys is not None:
        if ys.shape != xs.shape:
            add("shape", _FAIL, [list(xs.shape), list(ys.shape)], "matching lengths",
                "x 与 y 长度不一致")
            ys = None
        else:
            finite &= np.isfinite(ys)
    missing = int((~finite).sum())
    xv = xs[finite]
    yv = None if ys is None else ys[finite]
    add("finite", _PASS if missing == 0 else (_WARN if missing < max(3, xs.size * 0.01) else _FAIL),
        missing, 0, f"{missing} 个非有限值（NaN/Inf）")

    minimum = int(rule["min_points"])  # type: ignore[arg-type]
    add("points", _PASS if xv.size >= minimum else _FAIL, int(xv.size), minimum,
        f"有效点数 {xv.size}（{kind} 最少 {minimum}）")

    if xv.size >= 3:
        dx = np.diff(xv)
        # Rheology sweeps are logarithmically spaced by design; judging their
        # linear step would always fail (CV > 1), so measure log10 spacing.
        log_axis = kind == "rheology" and bool(np.all(xv > 0))
        spacing = np.diff(np.log10(xv)) if log_axis else dx
        step = float(np.median(np.abs(spacing))) if spacing.size else 0.0
        if step > 0:
            cv = float(np.std(spacing) / step)
            gaps = int(np.sum(np.abs(spacing) > 3.0 * step))
            duplicates = int(np.sum(spacing == 0))
            measure = "log10 步长" if log_axis else "步长"
            irregular = bool(rule.get("irregular_sampling", False))
            # Real instrument amplitude sweeps often mix decades unevenly;
            # a log sweep with CV up to ~0.8 is still a valid acquisition.
            # DMA temperature ramps also vary dwell steps by design.
            if log_axis:
                pass_cv, warn_cv = 0.8, 1.2
            elif irregular:
                pass_cv, warn_cv = 1.0, 1.5
            else:
                pass_cv, warn_cv = 0.25, 0.5
            add("sampling", _PASS if cv < pass_cv else (_WARN if cv < warn_cv else _FAIL),
                round(cv, 3), f"<{pass_cv} pass / <{warn_cv} warn",
                f"{measure}中位 {step:.6g} {axis}，变异系数 {cv:.2f}，间隙 {gaps} 个")
            add("duplicates", _PASS if duplicates == 0 else _WARN,
                duplicates, 0, f"{duplicates} 个重复 {axis} 点")
            if gaps and irregular:
                add("gaps", _PASS, gaps, "informational",
                    f"{gaps} 处步长变化 >3× 中位{measure}（DMA 变步长采集属正常）")
            elif gaps:
                add("gaps", _WARN, gaps, 0, f"{gaps} 处采样间隙 >3× 中位{measure}")
        else:
            add("sampling", _FAIL, 0.0, ">0", f"{axis} 无有效步长")
        # Direction: DSC and tensile must ascend, spectra may descend.
        direction = str(rule["direction"])
        allow_duplicates = bool(rule.get("allow_duplicates", False))
        ascending = bool(np.all(dx >= 0)) if allow_duplicates else bool(np.all(dx > 0))
        descending = bool(np.all(dx < 0))
        violations = int(np.sum(dx < 0) if allow_duplicates else np.sum(dx <= 0)) if direction == "up" else 0
        if direction == "up":
            # Real DSC exports carry sub-0.4% temperature micro-reversals
            # (PID jitter around the setpoint on slow ramps); 1% tolerates
            # them while a genuinely corrupted (partially reversed) curve
            # still fails at tens of percent.
            tolerance = 0.01 if kind == "dsc" else 0.002
            ok = ascending or violations <= max(1, int(tolerance * dx.size))
            add("monotonic", _PASS if ascending else (_WARN if ok else _FAIL),
                violations, 0, f"{axis} 应单调递增，违例 {violations} 处")
        elif direction == "down":
            ok = descending or int(np.sum(dx >= 0)) <= max(1, int(0.002 * dx.size))
            add("monotonic", _PASS if descending else (_WARN if ok else _FAIL),
                int(np.sum(dx >= 0)), 0, f"{axis} 应单调递减")
        else:
            # Rheology log-log sweeps are ascending; spectra may be stored in
            # either order. Mixed order is only a problem when the technique
            # expects one sweep (strict_direction), not for multi-temperature
            # or multi-segment acquisitions.
            strict = bool(rule.get("strict_direction", False))
            add("monotonic",
                _PASS if ascending or descending else (_FAIL if strict else _PASS),
                "ascending" if ascending else ("descending" if descending else "mixed"),
                "one direction" if strict else "any",
                f"{axis} 方向：{'升序' if ascending else ('降序' if descending else '混合（多段/多温度时正常）')}")
    else:
        add("sampling", _FAIL, int(xv.size), ">=3", "点数不足以评估采样")

    stats: dict[str, object] = {
        "points": int(xv.size),
        "xMin": float(xv.min()) if xv.size else None,
        "xMax": float(xv.max()) if xv.size else None,
    }
    rule_range = rule.get("range")
    if rule_range is not None:
        low, high = rule_range
        if low is not None and xv.size:
            inside = float(np.mean((xv >= low) & (xv <= high)))
            add("range", _PASS if inside > 0.99 else (_WARN if inside > 0.9 else _FAIL),
                round(inside, 3), f"[{low}, {high}]",
                f"{axis} 落在 {kind} 合理范围 [{low}, {high}] 内的比例 {inside:.0%}")

    if yv is not None and yv.size >= 4:
        span = float(np.ptp(yv))
        # Second differences remove a constant slope (baseline drift and the
        # elastic branch of a stress–strain curve), so a smooth trend is not
        # mistaken for noise. For white noise, MAD(d²) ≈ 0.6745·σ·√6.
        second = np.diff(yv, 2)
        noise = float(np.median(np.abs(second))) / (0.6745 * math.sqrt(6.0)) if second.size else 0.0
        snr = span / noise if noise > 0 else float("inf")
        # Integer-quantised exports produce a zero noise floor; an infinite
        # SNR would serialise as bare Infinity and break the host's JSON
        # parser (observed on DMA E' columns). Report it as null instead.
        stats.update({"yMin": float(yv.min()), "yMax": float(yv.max()),
                      "span": span, "noise": noise,
                      "snr": snr if math.isfinite(snr) else None})
        add("snr", _PASS if snr >= 20 else (_WARN if snr >= 8 else _FAIL),
            round(snr, 1) if np.isfinite(snr) else None, ">=20 pass / >=8 warn",
            f"{y_name} 动态范围/噪声 = {snr:.1f}")
        finite_span = span if span > 0 else 1.0
        if kind in _DRIFT_KINDS and xv.size >= 5:
            # A broad endotherm spanning the whole scan is physics, not a bad
            # baseline: fit the drift line on the quietest points (within 25%
            # of the signal span around the median) so a single melting peak
            # does not read as a baseline ramp.
            center = float(np.median(yv))
            quiet = np.abs(yv - center) <= 0.25 * finite_span
            fit_x = xv[quiet] if int(quiet.sum()) >= 5 else xv
            fit_y = yv[quiet] if int(quiet.sum()) >= 5 else yv
            slope = float(np.polyfit(fit_x, fit_y, 1)[0])
            drift = abs(slope) * float(xv[-1] - xv[0]) / finite_span
            stats["baselineDrift"] = drift
            add("baseline_drift", _PASS if drift < 0.3 else (_WARN if drift < 0.6 else _FAIL),
                round(drift, 3), "<0.3 pass / <0.6 warn",
                f"安静区线性漂移占信号跨度 {drift:.0%}")
        top = float(np.max(yv))
        bottom = float(np.min(yv))
        clipped = int(np.sum(yv == top)) if top != bottom else 0
        # A stress–strain plateau at UTS is physical, and a strain sweep's
        # plateau is the LVE region; only flag clipping for spectra/DSC.
        if kind not in ("tensile", "rheology", "tga", "dma") and clipped > max(3, int(0.005 * yv.size)):
            add("clipping", _WARN, clipped, "<=0.5% points", f"{clipped} 点贴顶，疑似削顶/饱和")
        if kind == "rheology":
            non_positive = int(np.sum(yv <= 0))
            limit = max(2, int(0.05 * yv.size))
            add("positive_modulus", _PASS if non_positive == 0 else (_WARN if non_positive <= limit else _FAIL),
                non_positive, f"<= {limit} points",
                "G′/G″ 必须为正（对数坐标）；少量零值会被分析器剔除，过多则判失败")
    elif y is not None:
        add("snr", _FAIL, 0, ">=4 points", "y 点数不足以评估噪声")

    failed = [c for c in checks if c["status"] == _FAIL]
    warned = [c for c in checks if c["status"] == _WARN]
    status = _FAIL if failed else (_WARN if warned else _PASS)
    summary = (
        f"{kind} QC {status}：{len(checks)} 项检查，"
        f"{len(failed)} 项失败，{len(warned)} 项警告"
    )
    return {"status": status, "summary": summary, "checks": checks, "stats": stats}
