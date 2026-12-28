"""Nucleation-density vs growth-rate discrimination from POM / SGR tables.

The mechanistically decisive comparison for a polymer additive is:

* t1/2 falls, Xc rises, and the spherulite growth rate G is unchanged
  -> heterogeneous nucleation (more sites, same growth kinetics);
* G itself rises -> plasticisation / chain mobility dominates;
* G falls while nuclei rise -> interface retardation (or diffusion control).

POM image sequences are usually reduced to a radius-vs-time table (SGR) by the
instrument software; nucleus counts are sometimes not measured at all. This
module consumes the table and says plainly when the nucleation density is
missing instead of inventing a mechanism from G alone.
"""

from __future__ import annotations

import math

import numpy as np
from scipy import stats

__all__ = ["nucleation_analyze"]

#: Growth-rate relative change that counts as "changed" (10 %), and the
#: nucleation-density threshold (25 %) — generous enough for counting noise.
_GROWTH_CHANGE_FRACTION = 0.10
_NUCLEATION_CHANGE_FRACTION = 0.25


def _ols(x: np.ndarray, y: np.ndarray) -> dict[str, float]:
    """Ordinary least squares slope with standard error, R² and two-sided p."""
    n = int(x.size)
    design = np.column_stack([x, np.ones(n)])
    solution, *_ = np.linalg.lstsq(design, y, rcond=None)
    slope, intercept = float(solution[0]), float(solution[1])
    fitted = slope * x + intercept
    residual = y - fitted
    sse = float(np.sum(residual ** 2))
    sst = float(np.sum((y - float(np.mean(y))) ** 2))
    r2 = 1.0 - sse / sst if sst > 1e-18 else 1.0
    if n > 2:
        sigma2 = sse / (n - 2)
        sxx = float(np.sum((x - float(np.mean(x))) ** 2))
        stderr = math.sqrt(sigma2 / sxx) if sxx > 0 and sigma2 >= 0 else float("nan")
        if stderr > 0 and math.isfinite(stderr):
            t_stat = abs(slope) / stderr
            p_value = float(2.0 * stats.t.sf(t_stat, n - 2))
        else:
            p_value = 1.0
    else:
        stderr = float("nan")
        p_value = float("nan")
    return {"slope": slope, "intercept": intercept, "stderr": stderr,
            "r2": r2, "p": p_value, "n": float(n)}


def _format_p(p: float) -> str | None:
    if not math.isfinite(p):
        return None
    if p < 1e-6:
        return "<1e-6"
    if p < 1e-4:
        return "%.2e" % p
    return "%.6g" % p


def nucleation_analyze(
    sample: list[str],
    time: list[float],
    radius_um: list[float],
    *,
    density_per_mm2: list[float] | None = None,
    time_unit: str = "min",
    reference: str | None = None,
    growth_change_fraction: float = _GROWTH_CHANGE_FRACTION,
    nucleation_change_fraction: float = _NUCLEATION_CHANGE_FRACTION,
) -> dict[str, object]:
    """Compare spherulite growth and nucleus density across samples.

    @param sample - sample/condition label per row (same label = one series).
    @param time - crystallisation time per row.
    @param radius_um - spherulite radius (µm) at that time.
    @param density_per_mm2 - optional nucleus density (mm⁻²); omit when POM
    counts were not measured.
    @param time_unit - min (default) or s; converted to minutes for output.
    @param reference - reference sample label (default: first label seen).
    @param growth_change_fraction - relative |G/ref − 1| threshold (default 0.10).
    @param nucleation_change_fraction - relative N increase threshold (default 0.25).
    @returns per-sample growth fits plus pairwise mechanism verdicts.
    """
    growth_threshold = float(growth_change_fraction)
    nucleation_threshold = float(nucleation_change_fraction)
    if not (0.0 < growth_threshold < 1.0):
        raise ValueError("growth_change_fraction must be in (0, 1)")
    if not (0.0 < nucleation_threshold < 10.0):
        raise ValueError("nucleation_change_fraction must be in (0, 10)")
    if not (len(sample) == len(time) == len(radius_um)):
        raise ValueError("sample/time/radius arrays must have equal length")
    if density_per_mm2 is not None and len(density_per_mm2) != len(time):
        raise ValueError("density_per_mm2 must match the row count (use NaN for missing)")
    unit = str(time_unit).lower()
    if unit not in ("min", "s"):
        raise ValueError("time_unit must be 'min' or 's'")
    scale = 60.0 if unit == "s" else 1.0  # seconds -> minutes
    if len(time) < 4:
        raise ValueError("nucleation analysis needs at least 4 rows")

    labels: list[str] = []
    grouped: dict[str, list[tuple[float, float, float | None]]] = {}
    for index in range(len(time)):
        label = str(sample[index]).strip() or "sample"
        t = float(time[index])
        r = float(radius_um[index])
        if not math.isfinite(t) or not math.isfinite(r) or t < 0 or r < 0:
            continue
        density = None
        if density_per_mm2 is not None:
            candidate = float(density_per_mm2[index])
            density = candidate if math.isfinite(candidate) and candidate >= 0 else None
        if label not in grouped:
            grouped[label] = []
            labels.append(label)
        grouped[label].append((t / scale, r, density))
    if len(grouped) == 0:
        raise ValueError("no finite time/radius rows")
    ref_label = reference if reference is not None and reference in grouped else labels[0]

    rows: list[dict[str, object]] = []
    for label in labels:
        entries = grouped[label]
        # Average repeated radius readings at the same time (multiple spherulites).
        per_time: dict[float, list[float]] = {}
        for t, r, _density in entries:
            per_time.setdefault(round(t, 6), []).append(r)
        times = np.array(sorted(per_time), dtype=float)
        radii = np.array([float(np.mean(per_time[t])) for t in times], dtype=float)
        warning_list: list[str] = []
        if times.size >= 2:
            fit = _ols(times, radii)
            growth = fit["slope"]
            growth_se = fit["stderr"]
            growth_r2 = fit["r2"]
            growth_p = fit["p"]
            if fit["r2"] < 0.90:
                warning_list.append("R(t) 非线性（R²<0.9），G 视为不可靠；检查是否已进入碰撞/饱和阶段")
        else:
            growth = growth_se = growth_r2 = growth_p = float("nan")
            warning_list.append("少于两个时间点，无法估计 G")

        densities = [density for _t, _r, density in entries if density is not None]
        density_mean = float(np.mean(densities)) if densities else None
        density_rate = None
        if len(set(round(t, 6) for t, _r, d in entries if d is not None)) >= 3 and len(densities) >= 3:
            by_time: dict[float, list[float]] = {}
            for t, _r, d in entries:
                if d is not None:
                    by_time.setdefault(round(t, 6), []).append(d)
            dt = np.array(sorted(by_time), dtype=float)
            dn = np.array([float(np.mean(by_time[t])) for t in dt], dtype=float)
            rate_fit = _ols(dt, dn)
            density_rate = rate_fit["slope"]
        if density_mean is None:
            warning_list.append("未提供成核密度 N：无法区分异相成核与生长加速，只能报告 G")

        rows.append({
            "sample": label,
            "points": int(len(entries)),
            "timePoints": int(times.size),
            "growthRateUmPerMin": None if not math.isfinite(growth) else round(growth, 6),
            "growthRateStdErr": None if not math.isfinite(growth_se) else round(growth_se, 6),
            "growthR2": None if not math.isfinite(growth_r2) else round(growth_r2, 5),
            "growthPValue": None if not math.isfinite(growth_p) else round(growth_p, 6),
            "growthPValueFormatted": _format_p(growth_p),
            "nucleationDensityPerMm2": None if density_mean is None else round(density_mean, 6),
            "nucleationRatePerMm2Min": None if density_rate is None else round(density_rate, 6),
            "warnings": warning_list,
        })

    by_sample = {str(row["sample"]): row for row in rows}
    reference_row = by_sample[ref_label]
    ref_growth = reference_row["growthRateUmPerMin"]
    ref_density = reference_row["nucleationDensityPerMm2"]
    comparisons: list[dict[str, object]] = []
    for row in rows:
        label = str(row["sample"])
        if label == ref_label:
            continue
        growth = row["growthRateUmPerMin"]
        density = row["nucleationDensityPerMm2"]
        growth_ratio = None if growth is None or ref_growth in (None, 0) else float(growth) / float(ref_growth)
        density_ratio = None if density is None or ref_density in (None, 0) else float(density) / float(ref_density)
        # Slope difference test (Welch-style pooled standard errors).
        diff_p = float("nan")
        ref_se = reference_row["growthRateStdErr"]
        row_se = row["growthRateStdErr"]
        if (growth is not None and ref_growth is not None
                and isinstance(ref_se, (int, float)) and isinstance(row_se, (int, float))
                and ref_se > 0 and row_se > 0):
            t_stat = abs(float(growth) - float(ref_growth)) / math.sqrt(
                float(ref_se) ** 2 + float(row_se) ** 2)
            degrees = max(1.0, float(reference_row["points"]) + float(row["points"]) - 4.0)
            diff_p = float(2.0 * stats.t.sf(t_stat, degrees))
        growth_changed = (
            growth_ratio is not None
            and abs(growth_ratio - 1.0) >= growth_threshold
            and (not math.isfinite(diff_p) or diff_p < 0.05)
        )
        nucleation_changed = (
            density_ratio is not None
            and density_ratio - 1.0 >= nucleation_threshold
        )
        if density is None or ref_density is None:
            verdict = "insufficient-nucleation-density"
            rationale = "缺少 N 直测：G 的变化无法单独判定成核/生长机理"
        elif growth_changed and nucleation_changed:
            verdict = "mixed"
            rationale = "G 与 N 同时显著变化：成核与生长共同作用"
        elif nucleation_changed:
            verdict = "heterogeneous-nucleation"
            rationale = "N 上升 ≥%.0f%% 而 G 未变：异相成核主导" % (100.0 * nucleation_threshold)
        elif growth_changed:
            verdict = "growth-dominated"
            rationale = "G 变化 ≥%.0f%% 而 N 未升：链活动性/塑化主导生长" % (100.0 * growth_threshold)
        else:
            verdict = "no-detectable-difference"
            rationale = "G 与 N 均在阈值内：该条件下无可检出的动力学差异"
        comparisons.append({
            "sample": label,
            "reference": ref_label,
            "growthRatio": None if growth_ratio is None else round(growth_ratio, 5),
            "growthDiffPValue": None if not math.isfinite(diff_p) else round(diff_p, 6),
            "growthDiffPValueFormatted": _format_p(diff_p),
            "densityRatio": None if density_ratio is None else round(density_ratio, 5),
            "growthChanged": growth_changed,
            "nucleationChanged": nucleation_changed,
            "verdict": verdict,
            "rationale": rationale,
        })

    if len(rows) == 1:
        summary_verdict = "single-sample"
    elif any(str(item["verdict"]) == "insufficient-nucleation-density" for item in comparisons):
        summary_verdict = "insufficient-nucleation-density"
    else:
        verdicts = {str(item["verdict"]) for item in comparisons}
        if verdicts == {"heterogeneous-nucleation"}:
            summary_verdict = "heterogeneous-nucleation"
        elif verdicts == {"growth-dominated"}:
            summary_verdict = "growth-dominated"
        elif "mixed" in verdicts or len(verdicts) > 1:
            summary_verdict = "mixed"
        else:
            summary_verdict = "no-detectable-difference"

    # Statistically significant growth differences whose effect size stays
    # below the pre-set threshold: the report should say "significant but <10%".
    significant_within = []
    for item in comparisons:
        p = item["growthDiffPValue"]
        if isinstance(p, (int, float)) and p < 0.05 and not item["growthChanged"]:
            significant_within.append({
                "sample": item["sample"],
                "growthRatio": item["growthRatio"],
                "pValue": p,
                "pValueFormatted": item["growthDiffPValueFormatted"],
                "note": "statistically significant but |ratio-1| below growthChangeFraction=%.2f"
                        % growth_threshold,
            })

    return {
        "status": "OK",
        "reference": ref_label,
        "timeUnit": "min",
        "samples": rows,
        "comparisons": comparisons,
        "summary": {
            "verdict": summary_verdict,
            "thresholds": {
                "growthChangeFraction": growth_threshold,
                "nucleationChangeFraction": nucleation_threshold,
            },
            "significantButWithinThreshold": significant_within,
            "note": "G 由 R(t) 线性回归得到；N 为表格中 N 的均值；结论需重复实验与独立表征（FTIR/WAXS 分散性）支撑。",
        },
    }
