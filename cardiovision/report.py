"""One-page research report in the layout of a printed ECG."""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.collections import LineCollection
from matplotlib.ticker import MultipleLocator

from .explain import printed_saliency
from .rhythm import RhythmSummary
from .signals import CLASSES, FS, LEADS, LEAD_QUARTER, QUARTER, RHYTHM_LEAD

DISCLAIMER = "Research prototype. Not a diagnosis. A clinician must read the original ECG."
CLASS_NAMES = {"NORM": "Normal", "MI": "Myocardial infarction", "STTC": "ST/T change",
               "CD": "Conduction disturbance", "HYP": "Hypertrophy"}
ROW_STEP_MV = 3.0
INK, ACCENT, GRID = "#1b1f24", "#b3261e", "#f0b8b4"


@dataclass(frozen=True)
class Patient:
    """Only what the user entered. Nothing is ever filled in by default."""
    identifier: str | None = None
    age: int | None = None
    sex: str | None = None

    def describe(self) -> str:
        missing = "not provided"
        return (f"ID: {self.identifier or missing}   Age: {missing if self.age is None else self.age}"
                f"   Sex: {self.sex or missing}")


def _trace(ax, t, y, saliency):
    points = np.column_stack([t, y])
    segments = np.stack([points[:-1], points[1:]], axis=1)
    ax.plot(t, y, color=INK, lw=0.9, zorder=3)
    highlight = LineCollection(segments, colors=ACCENT, linewidths=5, zorder=2,
                               alpha=np.clip(saliency[:-1], 0, 1) ** 2 * 0.45)
    ax.add_collection(highlight)


def _plot_ecg(ax, leads, rhythm, cam):
    for i, name in enumerate(LEADS):
        q, row = LEAD_QUARTER[i], i % 3
        y0 = -row * ROW_STEP_MV
        t = np.arange(QUARTER) / FS + q * 2.5
        # Lead II's printed copy shares its time span with the first quarter of the strip.
        saliency = cam[:QUARTER] if i == RHYTHM_LEAD else printed_saliency(cam, i)
        _trace(ax, t, np.asarray(leads[name]) + y0, saliency)
        ax.text(q * 2.5 + 0.05, y0 + 1.4, name, fontsize=11, fontweight="bold", color=INK)
        if q:
            ax.plot([q * 2.5] * 2, [y0 - 0.4, y0 + 0.4], color=INK, lw=0.8)
    y0 = -3 * ROW_STEP_MV
    _trace(ax, np.arange(len(rhythm)) / FS, np.asarray(rhythm) + y0, cam)
    ax.text(0.05, y0 + 1.4, "II (rhythm strip)", fontsize=11, fontweight="bold", color=INK)
    ax.set(xlim=(0, 10), ylim=(y0 - 1.6, 2.0), xlabel="Time (s). Large square: 0.2 s x 0.5 mV")
    ax.xaxis.set_major_locator(MultipleLocator(1)); ax.xaxis.set_minor_locator(MultipleLocator(0.2))
    ax.yaxis.set_major_locator(MultipleLocator(0.5))
    ax.grid(which="both", color=GRID, lw=0.7); ax.set_axisbelow(True)
    ax.tick_params(which="both", left=False, labelleft=False, bottom=False)
    ax.set_title("Digitized 12-lead ECG. Red shading: signal the model relied on (Grad-CAM)",
                 loc="left", fontsize=12)


def _plot_scores(ax, scores, thresholds):
    order = list(reversed(CLASSES))
    values = [scores[c] for c in order]
    ax.barh([CLASS_NAMES[c] for c in order], values, color="#7a8794", height=0.55)
    for y, (c, v) in enumerate(zip(order, values)):
        ax.text(v + 0.02, y, f"{v:.2f}", va="center", fontsize=10)
        if c in thresholds:
            ax.plot([thresholds[c]] * 2, [y - 0.38, y + 0.38], color=ACCENT, lw=2)
    ax.set(xlim=(0, 1.12), xticks=[0, 0.5, 1])
    title = "Model scores" + (" (red line: decision threshold)" if thresholds else "")
    ax.set_title(title, loc="left", fontsize=12)
    ax.spines[["top", "right"]].set_visible(False)


def _plot_rhythm(ax, rhythm: RhythmSummary):
    ax.spines[["top", "right"]].set_visible(False)
    if rhythm.heart_rate_bpm is None:
        ax.set_title("Beat intervals", loc="left", fontsize=12)
        ax.text(0.5, 0.5, "Too few beats detected", ha="center", va="center", transform=ax.transAxes)
        ax.set_axis_off()
        return
    ax.plot(np.arange(1, len(rhythm.rr_ms) + 1), rhythm.rr_ms, "o-", color=INK, lw=1, ms=5)
    ax.set(ylim=(0, max(1500, rhythm.rr_ms.max() * 1.15)), xlabel="Interval number", ylabel="RR (ms)")
    ax.xaxis.set_major_locator(MultipleLocator(2))
    ax.set_title(f"{len(rhythm.peaks)} beats, mean rate {rhythm.heart_rate_bpm:.0f}/min, "
                 f"RR {rhythm.rr_ms.min():.0f}-{rhythm.rr_ms.max():.0f} ms", loc="left", fontsize=12)


def render_report(path: str | Path, *, leads: Mapping[str, np.ndarray], rhythm_strip: np.ndarray,
                  scores: Mapping[str, float], explained_class: str, saliency: np.ndarray,
                  rhythm: RhythmSummary, patient: Patient = Patient(),
                  thresholds: Mapping[str, float] | None = None,
                  quality_warnings: Sequence[str] = ()) -> Path:
    fig = plt.figure(figsize=(16, 13), facecolor="white")
    grid = fig.add_gridspec(2, 2, height_ratios=[3.4, 1], hspace=0.22, wspace=0.28,
                            left=0.05, right=0.97, top=0.88, bottom=0.10)
    fig.text(0.05, 0.955, "CardioVision-FM research report", fontsize=20, fontweight="bold", color=INK)
    fig.text(0.05, 0.93, patient.describe(), fontsize=12, color=INK)
    fig.text(0.05, 0.907, f"Shading explains the score for: {CLASS_NAMES[explained_class]}",
             fontsize=12, color=INK)
    _plot_ecg(fig.add_subplot(grid[0, :]), leads, rhythm_strip, saliency)
    scores_ax = fig.add_subplot(grid[1, 0])
    box = scores_ax.get_position()
    scores_ax.set_position([box.x0 + 0.09, box.y0, box.width - 0.09, box.height])
    _plot_scores(scores_ax, scores, thresholds or {})
    _plot_rhythm(fig.add_subplot(grid[1, 1]), rhythm)
    notes = [f"CHECK: {w}" for w in quality_warnings] + [DISCLAIMER]
    fig.text(0.05, 0.015, "\n".join(notes), fontsize=11, va="bottom",
             color=ACCENT if quality_warnings else INK)
    path = Path(path)
    fig.savefig(path, dpi=130)
    plt.close(fig)
    return path
