"""The flat-sheet reader, on sheets drawn from known signals. Needs no model weights."""
from pathlib import Path

import cv2
import numpy as np
import pytest

from cardiovision.flat import read_flat

ROWS = np.load(Path(__file__).parent / "fixtures" / "test_photo_rows.npy")
MM = 6  # pixels per millimetre


def beats():
    """Four rows of a 75 bpm rhythm with tall R waves."""
    t = np.arange(5000) / 500 % 0.8
    wave = lambda at, width, height: height * np.exp(-((t - at) / width) ** 2)
    beat = wave(0.2, 0.025, 0.12) + wave(0.36, 0.016, 1.4) + wave(0.40, 0.016, -0.3) + wave(0.6, 0.05, 0.25)
    return np.stack([beat * k for k in (0.6, 1.0, 0.5, 1.0)]).astype(np.float32)


def draw(rows, grid=(240, 170, 185), dividers=False, tilt=0.0, letters=True):
    image = np.full((190 * MM, 280 * MM, 3), (253, 240, 244), np.uint8)
    for k in range(0, 280 * MM, 5 * MM):
        cv2.line(image, (k, 0), (k, 190 * MM), grid, 1)
        cv2.line(image, (0, k), (280 * MM, k), grid, 1)
    for i, row in enumerate(rows):
        y = (30 + 38 * i) * MM
        pulse = np.array([(5, 0), (6.5, 0), (6.5, -10), (11.5, -10), (11.5, 0), (13, 0)]) * MM + (0, y)
        cv2.polylines(image, [pulse.astype(np.int32)], False, (0, 0, 0), 2, cv2.LINE_AA)
        line = np.stack([14 * MM + np.arange(5000) / 20 * MM, y - row * 10 * MM], 1)[::4]  # denser points thicken the pen
        cv2.polylines(image, [(line * 16).round().astype(np.int32)], False, (0, 0, 0), 2, cv2.LINE_AA, 4)
        for c in range(4 if i < 3 else 1):
            x = round((14 + 62.5 * c) * MM)
            if letters:
                cv2.putText(image, "aVR", (x + 8, y - 11 * MM), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (0, 0, 0), 2, cv2.LINE_AA)
            if dividers and c:
                cv2.line(image, (x, y - 14 * MM), (x, y + 12 * MM), (0, 0, 0), 1)
    if tilt:
        h, w = image.shape[:2]
        image = cv2.warpAffine(image, cv2.getRotationMatrix2D((w / 2, h / 2), tilt, 1), (w, h), borderValue=(253, 240, 244))
    return image


@pytest.mark.parametrize("options", [{}, {"dividers": True}, {"tilt": 1.5}, {"grid": (165, 185, 225)}])
def test_reads_voltage_and_timing(options):
    truth = beats()
    found = read_flat(draw(truth, **options))
    for row, true in zip(found["rows"], truth):
        row, true = row - np.median(row), true - np.median(true)
        match = max(np.corrcoef(row[100:-100], np.roll(true, k)[100:-100])[0, 1] for k in range(-5, 6))  # within 10 ms
        assert match > 0.9  # one pixel column is 7 ms, a quarter of these spikes
        assert np.ptp(row) == pytest.approx(np.ptp(true), rel=0.08)  # tall R waves are not cut short


def test_reads_a_real_recording():
    found = read_flat(draw(ROWS))
    assert min(found["coverage"]) > 0.95
    assert found["page"].shape == (1700, 2200, 3)


@pytest.mark.parametrize("name", ["paper", "noise", "three rows", "white"])
def test_refuses_what_is_not_a_sheet(name):
    images = {"paper": draw([]), "three rows": draw(beats()[:3]), "white": np.full((900, 1400, 3), 255, np.uint8),
              "noise": np.random.default_rng(0).integers(0, 255, (900, 1400, 3), np.uint8)}
    assert read_flat(images[name]) is None
