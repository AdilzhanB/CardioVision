"""Self-consistency checks that need no ground truth.

A 3x4 sheet prints lead II twice, and Einthoven's law fixes II = I + III. A trace that
followed a pen mark, a fold or a label breaks these relations at one point in time.
"""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

import numpy as np
from scipy.ndimage import uniform_filter1d

from .signals import FS, QUARTER

MAX_MISMATCH_MV = 0.25   # half a large square, sustained over the averaging window
MIN_RANGE_MV = 0.05      # half a millimetre on paper
WINDOW_S = 0.06          # longer than a QRS edge, so small timing offsets do not trigger it
MAX_SHIFT = 15           # samples (30 ms) of rectification offset to tolerate


@dataclass(frozen=True)
class Check:
    name: str
    mismatch_mv: float
    at_seconds: float

    @property
    def passed(self) -> bool:
        return self.mismatch_mv <= MAX_MISMATCH_MV

    def __str__(self) -> str:
        return (f"{self.name} differ by {self.mismatch_mv:.2f} mV near {self.at_seconds:.1f} s. "
                "Compare the trace with the photo.")


def _compare(name: str, a: np.ndarray, b: np.ndarray) -> Check:
    """Largest 60 ms mean gap between two traces, after aligning each window by up to 30 ms.

    The gap is absolute, so a spike up and a spike down cannot cancel. Aligning per window
    keeps small timing errors at a steep QRS from counting as a voltage error.
    """
    n = len(a)
    a, b = a - np.median(a), b - np.median(b)
    gaps = np.full(n, np.inf)
    for s in range(-MAX_SHIFT, MAX_SHIFT + 1, 3):
        shifted = b[np.clip(np.arange(n) - s, 0, n - 1)]
        gaps = np.minimum(gaps, uniform_filter1d(np.abs(a - shifted), int(WINDOW_S * FS)))
    at = int(gaps.argmax())
    return Check(name, float(gaps[at]), at / FS)


def consistency(leads: Mapping[str, np.ndarray], rhythm: np.ndarray) -> list[Check]:
    strip = np.asarray(rhythm, np.float64)[:QUARTER]
    lead = {k: np.asarray(leads[k], np.float64) for k in ("I", "II", "III")}
    return [_compare("Lead II and the rhythm strip", lead["II"], strip),
            _compare("I + III and the rhythm strip", lead["I"] + lead["III"], strip)]


def unreadable(leads: Mapping[str, np.ndarray], beats: int) -> str | None:
    """Why this trace must not be scored, or None. The classifier answers for any input, even a flat line."""
    flat = [name for name, x in leads.items() if np.ptp(np.asarray(x)) < MIN_RANGE_MV]
    if len(flat) > 1:  # one flat lead can be real: a limb lead at right angles to the heart's axis
        return f"No signal in leads {', '.join(flat)}."
    if beats < 3:
        return "Fewer than three heartbeats were found in the rhythm strip."
    return None
