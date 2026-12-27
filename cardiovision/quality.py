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
    n, best = len(a), None
    for s in range(-MAX_SHIFT, MAX_SHIFT + 1, 3):
        d = a[max(0, s):n + min(0, s)] - b[max(0, -s):n + min(0, -s)]
        d = d - np.median(d)
        if best is None or np.abs(d).mean() < best[0]:
            best = (np.abs(d).mean(), d, max(0, s))
    _, d, offset = best
    local = np.abs(uniform_filter1d(d, int(WINDOW_S * FS)))
    at = int(local.argmax())
    return Check(name, float(local[at]), (at + offset) / FS)


def consistency(leads: Mapping[str, np.ndarray], rhythm: np.ndarray) -> list[Check]:
    strip = np.asarray(rhythm, np.float64)[:QUARTER]
    lead = {k: np.asarray(leads[k], np.float64) for k in ("I", "II", "III")}
    return [_compare("Lead II and the rhythm strip", lead["II"], strip),
            _compare("I + III and the rhythm strip", lead["I"] + lead["III"], strip)]
