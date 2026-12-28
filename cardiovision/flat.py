"""Reads a sheet that is already flat: a scan, a screenshot or a printout saved as an image.

The photo route needs the paper's edge against a table and lead names in the style its networks
know. A flat sheet often has neither, but its rows are straight and its ink is clean. So ink
projections locate the rows, and the pen line is followed from column to column in the image itself.
No network is involved: on such sheets the tracing network cuts tall R waves short.
"""
from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np
from scipy.ndimage import median_filter

WIDTH = 1600                 # all measurements below are made on a copy of this width
PAGE_W, PAGE_H = 2200, 1700  # the standard page: 10 s between X0 and X1, rows at BASELINES
X0, X1 = 118.0, 2080.0
BASELINES = (703.5, 987.5, 1271.5, 1531.5)
PX_PER_MV = 79.0
SECONDS_MM = 250.0           # 10 s at 25 mm/s
SAMPLES = 5000
MIN_COVERAGE = 0.9           # share of a row's columns that must hold ink


@dataclass(frozen=True)
class Layout:
    """Pixel positions on the straightened image."""
    rows: tuple[float, ...]          # baseline of each of the four rows
    start: float                     # where the 10 s begin, after the calibration pulse
    end: float
    columns: tuple[float, ...]       # the printed lines between the lead columns: three or none
    px_per_mv: float


def _ink(rgb: np.ndarray, reach: float = 0.45) -> np.ndarray:
    """Mask of the dark trace. The brightest channel hides a pink, blue or green grid by itself.

    `reach` is how far from the darkest ink towards the paper a pixel still counts.
    """
    value = rgb.max(2)
    paper = cv2.GaussianBlur(cv2.dilate(value, np.ones((25, 25), np.uint8)), (0, 0), 20).astype(np.float32)
    level = value / np.maximum(paper, 1)
    dark = float(np.percentile(level, 0.5))
    if dark > 0.75:
        return np.zeros(value.shape, np.uint8)
    return (level < dark + reach * (1 - dark)).astype(np.uint8)


def _straighten(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Turn the image by up to 4 degrees so that the rows are level."""
    ink, (h, w) = _ink(rgb), rgb.shape[:2]
    small = cv2.resize(ink.astype(np.float32), None, fx=0.3, fy=0.3, interpolation=cv2.INTER_AREA)
    turn = lambda angle, size: cv2.getRotationMatrix2D((size[0] / 2, size[1] / 2), angle, 1.0)

    def sharpness(angle: float) -> float:
        size = small.shape[1], small.shape[0]
        return float((cv2.warpAffine(small, turn(angle, size), size).sum(1) ** 2).sum())

    best = max(np.arange(-4, 4.1, 0.5), key=sharpness)
    best = float(max(np.arange(best - 0.4, best + 0.41, 0.1), key=sharpness))
    if abs(best) < 0.15:
        return rgb, ink
    rgb = cv2.warpAffine(rgb, turn(best, (w, h)), (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    return rgb, _ink(rgb)


def _lines(ink: np.ndarray, vertical: bool, length: int) -> np.ndarray:
    kernel = np.ones((length, 1) if vertical else (1, length), np.uint8)
    # Closing first joins a line that JPEG noise has broken.
    joined = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, np.ones((5, 1) if vertical else (1, 5), np.uint8))
    return cv2.morphologyEx(joined, cv2.MORPH_OPEN, kernel)


def _rows(ink: np.ndarray) -> list[int] | None:
    """Baselines of exactly four rows that run across the sheet, or None."""
    h, w = ink.shape
    reach = round(0.009 * w)
    middle = ink[:, int(0.2 * w):int(0.8 * w)]
    band = cv2.dilate(middle, np.ones((2 * reach + 1, 1), np.uint8)).mean(1)
    # Share of the width with ink near this height, plus a little weight for the exact line.
    score = band + 0.5 * cv2.GaussianBlur(middle.mean(1).reshape(-1, 1), (1, 7), 0).ravel()
    peaks: list[int] = []
    for y in np.argsort(score)[::-1]:
        if band[y] < 0.5 or len(peaks) > 8:
            break
        if all(abs(int(y) - p) > 0.055 * w for p in peaks):
            peaks.append(int(y))
    peaks.sort()
    if len(peaks) != 4:
        return None
    gaps = np.diff(peaks)
    return peaks if gaps.max() < 1.6 * gaps.min() and gaps.max() < 0.3 * w else None


def _pulse(ink: np.ndarray, y: int, start: int, mm: float) -> tuple[int, float] | None:
    """The square 1 mV mark at the left of a row: (its right edge, its height in pixels)."""
    top = max(0, y - round(16 * mm))
    part = ink[top:y + round(6 * mm), start:start + round(16 * mm)]
    if part.size == 0:
        return None
    flat = cv2.morphologyEx(part, cv2.MORPH_OPEN, np.ones((1, max(5, round(2 * mm))), np.uint8))
    ys, xs = np.nonzero(flat)
    if not len(ys):
        return None
    plateau = ys < ys.min() + max(3, 0.7 * mm)
    right = int(xs[plateau].max())
    foot = ys[(xs > right + 1) | (xs < xs[plateau].min() - 1)]
    foot = foot[foot > ys.min() + 5 * mm]
    if not len(foot):
        return None
    height = float(np.median(foot) - np.median(ys[plateau]))
    # Its right side has to be a real vertical stroke, which a lead name does not have.
    side = part[ys.min():ys.min() + max(1, int(height)), max(0, right - 2):right + 4].any(1).mean()
    return (start + right, height) if 8.5 * mm < height < 11.5 * mm and side > 0.85 else None


def find_layout(rgb: np.ndarray, ink: np.ndarray) -> Layout | None:
    w = ink.shape[1]
    walls = _lines(ink, True, round(0.075 * w))
    clean = ink & ~cv2.dilate(_lines(ink, False, round(0.15 * w)) | walls, np.ones((3, 3), np.uint8))
    rows = _rows(clean) or _rows(ink)
    if rows is None:
        return None

    def filled(y: int, reach: float) -> np.ndarray:
        near = ink[max(0, y - round(reach * w)):y + round(reach * w)].any(0).astype(np.float32)
        return np.flatnonzero(cv2.blur(near.reshape(1, -1), (15, 1), borderType=cv2.BORDER_CONSTANT).ravel() > 0.8)

    starts, ends = [], []
    for y in rows:
        full, wide = filled(y, 0.03), filled(y, 0.05)  # by its end a row may have drifted off its baseline
        if len(full) < 0.5 * w:
            return None
        starts.append(int(full[0]) - 5)
        ends.append(int(wide[-1]) + 5)
    left, end = max(0, int(np.median(starts))), min(w - 1, float(np.median(ends)))
    mm = (end - left) / (SECONDS_MM + 8)

    pulses = [p for y in rows if (p := _pulse(ink, y, left, mm))]
    start, px_per_mv = float(left), None
    if len(pulses) >= 2:
        edge, px_per_mv = int(np.median([p[0] for p in pulses])), float(np.median([p[1] for p in pulses]))
        # The trace begins after a gap, or straight after the short foot of the pulse.
        starts = []
        for y in rows:
            near = ink[max(0, y - round(5 * mm)):y + round(5 * mm), edge + 2:edge + round(6 * mm)].any(0)
            gap = np.flatnonzero(~near)
            starts.append(edge + 2 + (int(gap[-1]) + 1 if len(gap) else round(2 * mm)))
        start = float(np.median(starts))
    if end - start < 0.5 * w:
        return None

    columns: tuple[float, ...] = ()
    quarter = (end - start) / 4
    walls = _lines(_ink(rgb, 0.65), True, round(0.075 * w))  # these lines are often thinner and paler
    marks = np.flatnonzero(walls[rows[0] - round(0.03 * w):rows[2] + round(0.03 * w)].mean(0) > 0.4)
    if len(marks):
        found = [float(np.mean(g)) for g in np.split(marks, np.flatnonzero(np.diff(marks) > 5) + 1)]
    if len(marks) and len(found) <= 6:  # more of them are the lines of a grid
        near = [min(found, key=lambda x: abs(x - (start + quarter * k))) for k in (1, 2, 3)]
        if all(abs(x - (start + quarter * k)) < 0.15 * quarter for k, x in zip((1, 2, 3), near)):
            columns = tuple(near)
            step = (near[2] - near[0]) / 2
            if abs(near[1] - near[0] - step) < 0.01 * step:  # evenly printed, so they date the ends exactly
                if abs(near[0] - step - start) < 2 * mm:
                    start = near[0] - step
                if abs(near[2] + step - end) < 2 * mm:
                    end = min(w - 1.0, near[2] + step)
    return Layout(tuple(float(y) for y in rows), start, end, columns, px_per_mv or (end - start) / 25)


def _follow(ink: np.ndarray, layout: Layout, row: int) -> tuple[np.ndarray, float]:
    """Height of the pen line of one row in every pixel column, and the share of columns that had ink.

    Each column offers a few runs of ink: the line, a letter, a neighbour's spike. The cheapest path
    keeps touching itself, so letters lose although they are just as dark.
    """
    mm, base = layout.px_per_mv / 10, layout.rows[row]
    above = layout.rows[row - 1] if row else base - 60 * mm
    below = layout.rows[row + 1] if row < 3 else base + 25 * mm
    x0, x1 = round(layout.start), round(layout.end)
    top = max(0, round(above + 2 * mm))
    part = ink[top:round(below - 2 * mm), x0:x1 + 1]
    edges = np.diff(np.pad(part, ((1, 1), (0, 0))).astype(np.int8), axis=0)

    columns, paths, costs, spans = [], [], None, None
    for x in range(part.shape[1]):
        a = np.flatnonzero(edges[:, x] == 1) + top
        if not len(a):
            continue
        b = np.flatnonzero(edges[:, x] == -1) + top - 1
        # A run cut off by the next row's line below is that row's spike reaching up into this one.
        own = np.maximum(0, np.maximum(a - base, base - b)) / mm * 0.03 + (b >= round(below - 2 * mm) - 1) * 3.0
        if costs is None:
            costs, back = own + np.maximum(0, np.maximum(a - base, base - b)) / mm, np.zeros(len(a), int)
        else:
            gap = np.maximum(0, np.maximum(a[:, None] - spans[1][None] - 1, spans[0][None] - b[:, None] - 1)) / mm
            total = costs[None] + gap * 1.5 + (gap > 0) * 1.0
            back = total.argmin(1)
            costs = total[np.arange(len(a)), back] + own
        spans = a, b
        columns.append(x)
        paths.append((a, b, back))
    if len(columns) < 0.5 * part.shape[1]:
        return np.full(part.shape[1], base), 0.0

    state, upper, lower = int(costs.argmin()), np.empty(len(columns)), np.empty(len(columns))
    for i in range(len(columns) - 1, -1, -1):
        a, b, back = paths[i]
        upper[i], lower[i] = a[state], b[state]
        state = int(back[state])

    # Where the line is steep a column holds a whole stretch of it. Its middle is right on a slope,
    # but at the tip of a wave the height is the far end of the ink.
    centre, thick = (upper + lower) / 2, float(np.median(lower - upper))
    calm = median_filter(centre, size=2 * round(5 * mm) + 1, mode="nearest")
    height = centre.copy()
    steep = np.flatnonzero(lower - upper > 1.6 * thick + 1)
    for group in np.split(steep, np.flatnonzero(np.diff(steep) > 1) + 1) if len(steep) else []:
        up, down = calm[group] - upper[group], lower[group] - calm[group]
        tips = [(up, upper + thick / 2), (down, lower - thick / 2)]
        for size, end in sorted(tips, key=lambda tip: tip[0].max()):  # the larger wave has the last word
            if size.max() > 1.5 * thick:
                tip = group[round(np.flatnonzero(size > size.max() - 1).mean())]
                height[tip] = end[tip]

    # A short piece that touches nothing is a letter or a neighbour's tip where the line itself has a gap.
    at = np.array(columns)
    apart = np.maximum(upper[1:] - lower[:-1], upper[:-1] - lower[1:]) > mm
    keep = np.ones(len(at), bool)
    for piece in np.split(np.arange(len(at)), np.flatnonzero(apart) + 1):
        keep[piece] = len(piece) > 4 * mm
    if keep.sum() < 0.5 * part.shape[1]:
        return np.full(part.shape[1], base), 0.0
    return np.interp(np.arange(part.shape[1]), at[keep], height[keep]), float(keep.sum()) / part.shape[1]


def read_flat(rgb: np.ndarray) -> dict | None:
    """RGB image of a flat 3x4 sheet with a rhythm strip -> its four rows in mV and the standard page.

    None if the image does not show four rows that can be followed from end to end.
    """
    scale = WIDTH / rgb.shape[1]
    rgb = cv2.resize(rgb, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)
    rgb, ink = _straighten(rgb)
    layout = find_layout(rgb, ink)
    if layout is None:
        return None
    if layout.columns:  # a printed line across a trace reads as a tall spike, so paint the lines over
        strip = np.zeros(rgb.shape[:2], np.uint8)
        for x in layout.columns:
            strip[:round((layout.rows[2] + layout.rows[3]) / 2), round(x) - 4:round(x) + 5] = 1
        rgb = cv2.inpaint(rgb, strip, 3, cv2.INPAINT_TELEA)
        ink = ink & ~strip

    x = np.arange(PAGE_W, dtype=np.float32)
    plain = layout.start + (x - X0) * (layout.end - layout.start) / (X1 - X0)
    split = plain.copy()
    if layout.columns:  # give each lead its own quarter, even where the columns were drawn unequal
        at = np.array([layout.start, *layout.columns, layout.end])
        inside = (x >= X0) & (x <= X1)
        split[inside] = np.interp(x[inside], np.linspace(X0, X1, 5), at)

    rows, coverage = np.empty((4, SAMPLES), np.float32), []
    for i, base in enumerate(layout.rows):
        line, seen = _follow(ink, layout, i)
        at = np.interp(np.linspace(X0, X1, SAMPLES), x, split if i < 3 else plain) - round(layout.start)
        rows[i] = (base - np.interp(at, np.arange(len(line)), line)) / layout.px_per_mv
        coverage.append(seen)
    if min(coverage) < MIN_COVERAGE:
        return None
    return {"rows": rows, "coverage": coverage, "page": _page(rgb, layout, split, plain), "layout": layout}


def _page(rgb: np.ndarray, layout: Layout, split: np.ndarray, plain: np.ndarray) -> np.ndarray:
    """The sheet redrawn with its rows and its 10 s where the standard page has them."""
    paper = np.median(rgb.reshape(-1, 3), axis=0)
    page = np.empty((PAGE_H, PAGE_W, 3), np.uint8)
    page[:] = paper.astype(np.uint8)
    cut = [0, *(round((a + b) / 2) for a, b in zip(BASELINES, BASELINES[1:])), PAGE_H]
    limit = [-np.inf, *((a + b) / 2 for a, b in zip(layout.rows, layout.rows[1:])), np.inf]
    for i, (base, y) in enumerate(zip(BASELINES, layout.rows)):
        source = y + (np.arange(cut[i], cut[i + 1], dtype=np.float32) - base) * layout.px_per_mv / PX_PER_MV
        mapx, mapy = np.meshgrid(split if i < 3 else plain, source)
        band = cv2.remap(rgb, mapx.astype(np.float32), mapy.astype(np.float32), cv2.INTER_CUBIC,
                         borderMode=cv2.BORDER_CONSTANT, borderValue=paper.tolist())
        own = (source > limit[i]) & (source < limit[i + 1])  # never show a neighbour's row here
        page[cut[i]:cut[i + 1]][own] = band[own]
    return page
