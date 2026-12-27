"""Digitized leads -> scores, rhythm, quality checks and report."""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .explain import explain
from .model import Classifier
from .quality import Check, consistency, unreadable
from .report import Patient, render_report
from .rhythm import RhythmSummary, detect_beats, summarise_rhythm
from .signals import from_digitized


@dataclass(frozen=True)
class Analysis:
    scores: dict[str, float]
    rhythm: RhythmSummary
    quality: list[Check]
    quality_warnings: list[str]
    report_path: Path


def analyse(clf: Classifier, leads: Mapping[str, np.ndarray], rhythm_strip: np.ndarray,
            report_path: str | Path, patient: Patient = Patient()) -> Analysis:
    rhythm = summarise_rhythm(rhythm_strip)
    problem = unreadable(leads, len(detect_beats(rhythm_strip)))
    if problem:
        raise ValueError(f"Not scored. {problem}")
    scores, target, saliency = explain(clf, from_digitized(leads, rhythm_strip))
    checks = consistency(leads, rhythm_strip)
    warnings = [str(c) for c in checks if not c.passed]
    path = render_report(report_path, leads=leads, rhythm_strip=rhythm_strip, scores=scores,
                         explained_class=target, saliency=saliency, rhythm=rhythm, patient=patient,
                         thresholds=clf.thresholds, quality_warnings=warnings)
    return Analysis(scores, rhythm, checks, warnings, path)
