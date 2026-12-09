"""Candidate WAXS reflection indexing for common semicrystalline polymers.

This is deliberately a *candidate* tool: it matches observed q peaks to a small
built-in d-spacing table and reports the best lattice candidates. It never
claims a unique phase or hkl assignment; a full index needs the complete peak
set, the unit cell and the polymer's thermal/processing history.
"""

from __future__ import annotations

import math

import numpy as np

__all__ = ["index_waxs_peaks", "LATTICES"]

#: d-spacings in Å, approximate literature values for the common polymorphs.
LATTICES: dict[str, list[tuple[str, float]]] = {
    "PE_orthorhombic": [("110", 4.11), ("200", 3.70), ("020", 2.47), ("011", 2.95), ("210", 2.30)],
    "PE_hexagonal": [("100", 4.15), ("110", 2.40), ("200", 2.08)],
    "PP_alpha": [("110", 6.30), ("040", 5.30), ("130", 4.80), ("111", 4.20), ("041", 4.05), ("220", 3.15)],
    "PLA_alpha": [("110/200", 5.25), ("203", 4.65), ("015", 4.00), ("207", 3.60)],
    "PET": [("010", 4.56), ("100", 3.95), ("110", 4.05), ("102", 3.38)],
    "PA6_alpha": [("200", 4.40), ("002/202", 3.70)],
}

_ALIASES = {
    "pe": "PE_orthorhombic",
    "polyethylene": "PE_orthorhombic",
    "pp": "PP_alpha",
    "polypropylene": "PP_alpha",
    "pla": "PLA_alpha",
    "polylacticacid": "PLA_alpha",
    "pet": "PET",
    "pa6": "PA6_alpha",
    "nylon6": "PA6_alpha",
}


def _normalize_polymer(value: str | None) -> str | None:
    if value is None:
        return None
    key = "".join(ch for ch in value.lower() if ch.isalnum())
    return _ALIASES.get(key, value if value in LATTICES else None)


def index_waxs_peaks(
    q_nm_inv: list[float] | np.ndarray,
    *,
    polymer: str | None = None,
    tolerance_nm_inv: float = 0.75,
    min_matches: int = 2,
) -> dict[str, object]:
    """Match observed q peaks to candidate lattices.

    @param q_nm_inv - observed WAXS peak positions in nm⁻¹.
    @param polymer - optional hint (pe/pp/pla/pet/pa6 or a lattice name).
    @param tolerance_nm_inv - absolute q matching tolerance; default 0.75 nm⁻¹.
    @param min_matches - minimum matched peaks for a candidate.
    @returns candidates with matched (hkl, q_obs, q_ref, Δq) rows, plus
        unmatched peaks. Status is always CANDIDATE, never a phase call.
    """
    observed = np.asarray(q_nm_inv, dtype=float)
    observed = observed[np.isfinite(observed) & (observed > 0)]
    if observed.size == 0:
        raise ValueError("waxs_index needs at least one positive q peak")
    observed = np.sort(observed)
    hint = _normalize_polymer(polymer)
    names = [hint] if hint in LATTICES else list(LATTICES)

    candidates: list[dict[str, object]] = []
    for name in names:
        lattice = LATTICES[name]
        refs = [(hkl, float(2.0 * math.pi / (d_ang / 10.0))) for hkl, d_ang in lattice]
        used: set[int] = set()
        matches: list[dict[str, object]] = []
        for q in observed:
            index = int(np.argmin([abs(q - ref_q) for _, ref_q in refs]))
            if index in used:
                continue
            hkl, ref_q = refs[index]
            delta = float(q - ref_q)
            if abs(delta) <= float(tolerance_nm_inv):
                used.add(index)
                matches.append({
                    "hkl": hkl, "qObservedNmInv": round(float(q), 4),
                    "qReferenceNmInv": round(ref_q, 4), "deltaNmInv": round(delta, 4),
                })
        if len(matches) < min_matches and not (observed.size == 1 and len(matches) == 1):
            continue
        unmatched = [round(float(q), 4) for q in observed if all(abs(q - row["qObservedNmInv"]) > 1e-9 for row in matches)]
        coverage = len(matches) / observed.size
        lattice_coverage = len(matches) / len(refs)
        candidates.append({
            "lattice": name,
            "score": round(0.8 * coverage + 0.2 * lattice_coverage, 4),
            "matchedPeakFraction": round(coverage, 4),
            "referencePeakCount": len(refs),
            "confidence": "medium" if len(matches) >= 3 else "low/ambiguous",
            "matched": matches,
            "unmatchedQNmInv": unmatched,
        })
    # With only two observed peaks several lattices can fit; prefer the lattice
    # with the more complete reference set, then the higher coverage. Confidence
    # stays low until at least three peaks are matched.
    candidates.sort(key=lambda row: (-len(row["matched"]), -int(row["referencePeakCount"]), -float(row["score"])))
    q_ratios = [round(float(observed[i] / observed[i - 1]), 5) for i in range(1, observed.size)]
    return {
        "status": "CANDIDATE",
        "observedQNmInv": [round(float(q), 4) for q in observed],
        "adjacentQRatios": q_ratios,
        "polymerHint": polymer,
        "toleranceNmInv": float(tolerance_nm_inv),
        "candidates": candidates[:3],
        "note": "Candidate lattice matching only; confirm with the complete peak set, unit cell and processing history. Not a unique phase assignment.",
    }
