"""Heartbeat detection and simple rate measurements from one lead."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.ndimage import uniform_filter1d
from scipy.signal import butter, find_peaks, sosfiltfilt

QRS_BAND_HZ = (5.0, 25.0)  # passes the QRS complex, suppresses T waves and baseline wander
INTEGRATION_S = 0.10
REFRACTORY_S = 0.25
T_WAVE_WINDOW_S = 0.40
RELATIVE_THRESHOLD = 0.35
T_WAVE_RATIO = 0.50


@dataclass(frozen=True)
class RhythmSummary:
    peaks: np.ndarray           # sample indices of detected beats
    rr_ms: np.ndarray           # intervals between consecutive beats
    heart_rate_bpm: float | None  # None when there are too few beats to measure


def detect_beats(x: np.ndarray, fs: int = 500) -> np.ndarray:
    """Return sample indices of QRS complexes (Pan-Tompkins style energy envelope)."""
    x = np.asarray(x, np.float64)
    if len(x) < fs or np.ptp(x) < 1e-6:
        return np.empty(0, int)
    filtered = sosfiltfilt(butter(2, QRS_BAND_HZ, "bandpass", fs=fs, output="sos"), x)
    slope = np.gradient(filtered) * fs
    envelope = np.sqrt(uniform_filter1d(slope ** 2, max(1, int(INTEGRATION_S * fs))))

    candidates, _ = find_peaks(envelope, distance=int(REFRACTORY_S * fs))
    if len(candidates) == 0:
        return candidates
    # One strong peak per ~1 s window: the median resists both ectopic beats and noise.
    windows = np.array_split(envelope, max(1, round(len(x) / fs)))
    threshold = RELATIVE_THRESHOLD * np.median([w.max() for w in windows])

    beats: list[int] = []
    for c in candidates[envelope[candidates] > threshold]:
        if beats and c - beats[-1] < T_WAVE_WINDOW_S * fs:
            if envelope[c] < T_WAVE_RATIO * envelope[beats[-1]]:
                continue  # T wave of the previous beat
        beats.append(int(c))

    half = int(0.06 * fs)
    refined = [max(0, b - half) + int(np.argmax(np.abs(filtered[max(0, b - half):b + half + 1])))
               for b in beats]
    return np.unique(refined)


def summarise_rhythm(x: np.ndarray, fs: int = 500) -> RhythmSummary:
    peaks = detect_beats(x, fs)
    rr = np.diff(peaks) / fs * 1000
    return RhythmSummary(peaks, rr, float(60_000 / rr.mean()) if len(rr) >= 2 else None)
