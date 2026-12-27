"""Grad-CAM over time for the 1D classifier."""
from __future__ import annotations

import numpy as np
import torch
from torch.nn import functional as F

from .model import Classifier
from .signals import CLASSES, QUARTER, RHYTHM_LEAD, normalise


def explain(clf: Classifier, signal_mv: torch.Tensor,
            target: str | None = None) -> tuple[dict[str, float], str, np.ndarray]:
    """Return class scores, the explained class, and a (5000,) saliency curve in [0, 1]."""
    x = normalise(signal_mv.to(next(clf.net.parameters()).device), clf.normalisation)
    with torch.no_grad():
        features = clf.net.features(x)
    features.requires_grad_(True)
    logits = clf.net.classify(features)
    index = CLASSES.index(target) if target else int(logits.argmax())
    gradient, = torch.autograd.grad(logits[0, index], features)
    cam = torch.relu((gradient.mean(2, keepdim=True) * features).sum(1, keepdim=True))
    cam = F.interpolate(cam, size=x.shape[-1], mode="linear", align_corners=False)[0, 0]
    cam = (cam - cam.min()) / (cam.max() - cam.min() + 1e-8)
    scores = dict(zip(CLASSES, torch.sigmoid(logits[0]).tolist()))
    return scores, CLASSES[index], cam.detach().cpu().numpy()


def printed_saliency(cam: np.ndarray, lead: int) -> np.ndarray:
    """Saliency for the samples actually printed for a lead.

    Tiled leads show the model four copies of the same 2.5 s, so their saliency is averaged.
    """
    return cam if lead == RHYTHM_LEAD else cam.reshape(4, QUARTER).mean(0)
