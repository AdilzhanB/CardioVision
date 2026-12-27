"""Signal conventions shared by training and inference.

Both sides call the functions below, so the classifier is trained on exactly the
input it receives in production. All signals are in millivolts at 500 Hz.
"""
from __future__ import annotations

from collections.abc import Mapping

import numpy as np
import torch

FS = 500
SIGNAL_LENGTH = 5000
QUARTER = SIGNAL_LENGTH // 4
CLASSES = ("NORM", "MI", "STTC", "CD", "HYP")
LEADS = ("I", "II", "III", "aVR", "aVL", "aVF", "V1", "V2", "V3", "V4", "V5", "V6")
# Column of a standard 3x4 printout (2.5 s each) in which each lead appears.
LEAD_QUARTER = (0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3)
RHYTHM_LEAD = LEADS.index("II")

NORMALISATIONS = ("zscore", "millivolt")
MILLIVOLT_SCALE = 0.25  # typical per-lead standard deviation; brings mV input to unit scale
CLIP = 20.0


def clean_segment(x: torch.Tensor) -> torch.Tensor:
    """Remove offset and linear tilt along the last axis, leaving ST/T shape intact."""
    n = x.shape[-1]
    edge = max(8, min(80, n // 8))
    left = x[..., :edge].median(-1, keepdim=True).values
    right = x[..., -edge:].median(-1, keepdim=True).values
    # The medians describe the centres of the two edge windows, not the end points.
    centre = (edge - 1) / 2
    ramp = (torch.arange(n, device=x.device, dtype=x.dtype) - centre) / (n - 1 - 2 * centre)
    x = x - (left + (right - left) * ramp)
    return x - x.median(-1, keepdim=True).values


def paper_layout(x: torch.Tensor) -> torch.Tensor:
    """(B, 12, 5000) full recording -> what a 3x4 sheet with a lead II strip preserves.

    Each lead keeps only its printed 2.5 s, tiled to 10 s so the time scale is unchanged.
    """
    segments = torch.stack(
        [x[:, i, q * QUARTER:(q + 1) * QUARTER] for i, q in enumerate(LEAD_QUARTER)], dim=1)
    out = clean_segment(segments).repeat(1, 1, 4)
    out[:, RHYTHM_LEAD] = clean_segment(x[:, RHYTHM_LEAD])
    return out


def from_digitized(leads: Mapping[str, np.ndarray], rhythm: np.ndarray) -> torch.Tensor:
    """Digitized 2.5 s leads + 10 s lead II -> (1, 12, 5000), identical to `paper_layout`."""
    rows = []
    for name in LEADS:
        source, length = (rhythm, SIGNAL_LENGTH) if name == "II" else (leads[name], QUARTER)
        source = np.asarray(source, np.float32)
        if len(source) != length:
            raise ValueError(f"lead {name}: expected {length} samples at {FS} Hz, got {len(source)}")
        cleaned = clean_segment(torch.from_numpy(source.copy()))
        rows.append(cleaned if length == SIGNAL_LENGTH else cleaned.repeat(4))
    return torch.stack(rows).unsqueeze(0)


def normalise(x: torch.Tensor, mode: str) -> torch.Tensor:
    """`zscore` discards voltage; `millivolt` keeps it, which hypertrophy criteria rely on."""
    x = x - x.mean(-1, keepdim=True)
    if mode == "zscore":
        return x / (x.std(-1, keepdim=True) + 1e-8)
    if mode == "millivolt":
        return (x / MILLIVOLT_SCALE).clamp(-CLIP, CLIP)
    raise ValueError(f"unknown normalisation {mode!r}")
