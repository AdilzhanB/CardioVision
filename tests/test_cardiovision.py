from pathlib import Path

import numpy as np
import pytest
import torch

from cardiovision.analyse import analyse
from cardiovision.explain import printed_saliency
from cardiovision.model import CardioVisionNet, load_classifier
from cardiovision.quality import consistency
from cardiovision.report import Patient
from cardiovision.rhythm import detect_beats, summarise_rhythm
from cardiovision.signals import (LEAD_QUARTER, LEADS, QUARTER, clean_segment, from_digitized,
                                  normalise, paper_layout)
from cardiovision.summary import build_payload
from training.train import ModelEMA, augment

ROWS = np.load(Path(__file__).parent / "fixtures" / "test_photo_rows.npy")


@pytest.fixture
def photo():
    leads = {n: ROWS[i % 3, q * QUARTER:(q + 1) * QUARTER].copy()
             for i, (n, q) in enumerate(zip(LEADS, LEAD_QUARTER))}
    return leads, ROWS[3].copy()


def test_training_and_inference_build_the_same_input():
    x = torch.randn(1, 12, 5000).cumsum(-1) * 0.01
    leads = {n: x[0, i, q * QUARTER:(q + 1) * QUARTER].numpy()
             for i, (n, q) in enumerate(zip(LEADS, LEAD_QUARTER))}
    torch.testing.assert_close(from_digitized(leads, x[0, 1].numpy()), paper_layout(x))


def test_clean_segment_removes_tilt_only():
    t = torch.linspace(0, 1, 1250)
    beat = torch.exp(-((t - 0.5) / 0.01) ** 2)
    assert (clean_segment(beat + 3 * t + 5) - beat).abs().max() < 0.05


def test_only_millivolt_scaling_preserves_voltage():
    x = torch.randn(1, 12, 5000) * 0.1
    assert torch.allclose(normalise(x, "zscore"), normalise(2 * x, "zscore"), atol=1e-3)
    assert torch.allclose(2 * normalise(x, "millivolt"), normalise(2 * x, "millivolt"), atol=1e-3)


def test_beats_on_the_real_photo(photo):
    rhythm = summarise_rhythm(photo[1])
    assert len(rhythm.peaks) == 12          # counted by eye on the printout
    assert rhythm.rr_ms.min() > 600         # v1 reported intervals near 250 ms


def test_no_beats_in_flat_line():
    assert len(detect_beats(np.zeros(5000))) == 0
    assert summarise_rhythm(np.zeros(5000)).heart_rate_bpm is None


def test_quality_flags_the_pen_scribble(photo):
    strip_check, einthoven_check = consistency(*photo)
    assert not strip_check.passed and abs(strip_check.at_seconds - 2.2) < 0.15
    assert einthoven_check.passed


def test_patient_details_are_never_invented():
    assert Patient().describe().count("not provided") == 3


def test_saliency_folds_tiled_leads():
    cam = np.tile(np.linspace(0, 1, QUARTER), 4)
    assert np.allclose(printed_saliency(cam, 0), cam[:QUARTER])
    assert len(printed_saliency(cam, 1)) == 5000


def test_ema_tracks_batch_norm():
    model = CardioVisionNet().train()
    ema = ModelEMA(model, 0.99)
    model(torch.randn(4, 12, 5000) * 3)
    ema.update(model)
    assert ema.model.stem[1].num_batches_tracked == 1
    assert torch.equal(ema.model.stem[1].running_var, model.stem[1].running_var)


def test_augment_keeps_shape_and_is_finite():
    out = augment(torch.randn(8, 12, 5000), 0.5)
    assert out.shape == (8, 12, 5000) and out.isfinite().all()


def test_checkpoint_round_trip_and_report(photo, tmp_path):
    net = CardioVisionNet().eval()
    path = tmp_path / "m.pth"
    torch.save({"state_dict": net.state_dict(), "normalisation": "millivolt",
                "thresholds": {"MI": 0.4}, "metadata": {}}, path)
    result = analyse(load_classifier(path), *photo, tmp_path / "r.png")
    assert result.report_path.stat().st_size > 50_000 and len(result.quality_warnings) == 1
    payload = build_payload(result.scores, {"MI": 0.4}, result.rhythm, result.quality_warnings)
    assert payload["beats_in_10_s"] == 12


def test_v1_checkpoint_is_rejected(tmp_path):
    torch.save(CardioVisionNet().state_dict(), tmp_path / "v1.pth")
    with pytest.raises(ValueError, match="batch-norm"):
        load_classifier(tmp_path / "v1.pth")


def test_flat_line_is_refused_before_scoring(tmp_path):
    from cardiovision.analyse import analyse
    from cardiovision.signals import LEADS, QUARTER, SIGNAL_LENGTH
    with pytest.raises(ValueError, match="Not scored"):
        analyse(None, {lead: np.zeros(QUARTER) for lead in LEADS}, np.zeros(SIGNAL_LENGTH), tmp_path / "x.png")
