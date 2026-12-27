"""Evaluation helpers."""
from __future__ import annotations

import numpy as np
from sklearn.metrics import average_precision_score, f1_score, roc_auc_score

from cardiovision.signals import CLASSES


def macro_auroc(y: np.ndarray, p: np.ndarray) -> float:
    return float(roc_auc_score(y, p, average="macro"))


def best_f1_thresholds(y: np.ndarray, p: np.ndarray) -> dict[str, float]:
    """Per-class thresholds maximising F1. Fit on validation data only."""
    grid = np.linspace(0.05, 0.95, 91)
    return {c: float(grid[np.argmax([f1_score(y[:, i], p[:, i] >= t, zero_division=0) for t in grid])])
            for i, c in enumerate(CLASSES)}


def _patient_resamples(patients: np.ndarray, n: int, seed: int):
    rng = np.random.default_rng(seed)
    _, inverse = np.unique(patients, return_inverse=True)
    order = np.argsort(inverse, kind="stable")
    groups = np.split(order, np.cumsum(np.bincount(inverse))[:-1])
    for _ in range(n):
        yield np.concatenate([groups[g] for g in rng.integers(0, len(groups), len(groups))])


def bootstrap_auroc(y, p, patients, n: int = 1000, seed: int = 0) -> list[float]:
    """95% CI of macro AUROC, resampling patients because their records are correlated."""
    scores = [macro_auroc(y[j], p[j]) for j in _patient_resamples(patients, n, seed)
              if (np.ptp(y[j], axis=0) == 1).all()]
    return [float(v) for v in np.percentile(scores, [2.5, 97.5])]


def evaluate(y, p, patients, thresholds: dict[str, float]) -> dict:
    cut = np.array([thresholds[c] for c in CLASSES])
    predicted = p >= cut
    per_class = {}
    for i, c in enumerate(CLASSES):
        positive = y[:, i] == 1
        per_class[c] = {
            "auroc": float(roc_auc_score(y[:, i], p[:, i])),
            "average_precision": float(average_precision_score(y[:, i], p[:, i])),
            "sensitivity": float(predicted[positive, i].mean()),
            "specificity": float(1 - predicted[~positive, i].mean()),
            "positives": int(positive.sum()),
        }
    return {"macro_auroc": macro_auroc(y, p), "macro_auroc_ci95": bootstrap_auroc(y, p, patients),
            "macro_f1": float(f1_score(y, predicted, average="macro", zero_division=0)),
            "brier": float(np.mean((p - y) ** 2)), "per_class": per_class}
