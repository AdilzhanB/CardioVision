"""Module A inference: phone photo -> four traced rows -> 12 leads in millivolts.

Extracted from notebooks/full_inference_original.ipynb. The networks and their weights are
third-party work (see CREDITS.md): Stage 0-1 by hengck23, Stage 2 by Takashi Someya.
The paper-contour front end, Viterbi tracer and lead splitting are this project's code.

Weights are read from weights/digitizer/ unless CARDIOVISION_STAGE01_DIR and
CARDIOVISION_STAGE2_DIR point elsewhere.
"""
import os
import sys
from contextlib import nullcontext
from functools import lru_cache
from pathlib import Path

import cv2
import matplotlib.pyplot as plt
import numpy as np
import torch
from scipy.ndimage import median_filter
from scipy.signal import resample

from .flat import read_flat
from .signals import clean_segment as _clean_segment

_WEIGHTS = Path(__file__).resolve().parent.parent / "weights" / "digitizer"
STAGE01_DIR = os.environ.get("CARDIOVISION_STAGE01_DIR", str(_WEIGHTS / "stage01"))
STAGE2_DIR = os.environ.get("CARDIOVISION_STAGE2_DIR", str(_WEIGHTS / "stage2"))
sys.path += [STAGE01_DIR, STAGE2_DIR]

from stage0_model import Net as Stage0Net  # noqa: E402
from stage0_common import image_to_batch, output_to_predict, normalise_by_homography, draw_results_stage0  # noqa: E402
from stage1_model import Net as Stage1Net  # noqa: E402
from stage1_common import rectify_image, draw_mapping, draw_results_stage1  # noqa: E402
from stage1_common import output_to_predict as output_to_predict_stage1  # noqa: E402
from stage2_smp_model import Net as WholeModel  # noqa: E402
from stage2_lead_model import Net as LeadModel  # noqa: E402
from stage2_common import draw_lead_pixel  # noqa: E402

WEIGHT_DIR = f"{STAGE01_DIR}/weight"
PHYS_MODELS_DIR = STAGE2_DIR
FLOAT_TYPE = torch.float16
WINDOW_SIZE = 240
OFFSET = 416
IGNORE_EDGE = 8
X_SCALE = 5000 / (2080 - 118)
ADD_X = 1
IMG_H = 1700
IMG_W = int(2200 * X_SCALE) + ADD_X
X0, X1 = 0, 5600
Y0, Y1 = 0, 1696
ZERO_MV = np.array([703.5, 987.5, 1271.5, 1531.5], np.float32)
ZERO_MV_TRIM = ZERO_MV - OFFSET
MV_TO_PIXEL = 79.0
T0 = int(118 * X_SCALE) + ADD_X
T1 = int(2080 * X_SCALE) + ADD_X
HEIGHT_AFTER_TRIM = Y1 - OFFSET
ENS_REGIONS = []
for z in ZERO_MV_TRIM:
    tu, tl = int(z) - WINDOW_SIZE, int(z) + WINDOW_SIZE
    lu, ll = IGNORE_EDGE, -IGNORE_EDGE
    if tl > HEIGHT_AFTER_TRIM:
        ll = -(tl - HEIGHT_AFTER_TRIM + IGNORE_EDGE)
        tl = HEIGHT_AFTER_TRIM
    ENS_REGIONS.append([tu + IGNORE_EDGE, tl - IGNORE_EDGE, lu, ll])
MIN_CONFIDENCE = 0.4   # of the network, median along the weakest row
MIN_COVERAGE = 0.8     # share of the weakest row where it saw a line at all
LEAD_LAYOUT = [
    ("I", 0, 0), ("II", 1, 0), ("III", 2, 0),
    ("aVR", 0, 1), ("aVL", 1, 1), ("aVF", 2, 1),
    ("V1", 0, 2), ("V2", 1, 2), ("V3", 2, 2),
    ("V4", 0, 3), ("V5", 1, 3), ("V6", 2, 3),
]


class NoSheet(RuntimeError):
    """The image holds no sheet this program can read."""


def ensure_rgb_uint8(image):
    if image is None:
        raise ValueError("Image is None")
    if image.ndim == 2:
        image = cv2.cvtColor(image, cv2.COLOR_GRAY2RGB)
    if image.shape[-1] == 4:
        image = image[..., :3]
    if image.dtype != np.uint8:
        if image.max() <= 1:
            image = image * 255
        image = np.clip(image, 0, 255).astype(np.uint8)
    return np.ascontiguousarray(image)


def order_quad(pts):
    pts = np.asarray(pts, np.float32).reshape(4, 2)
    out = np.zeros((4, 2), np.float32)
    s = pts.sum(1)
    d = np.diff(pts, axis=1).ravel()
    out[0] = pts[np.argmin(s)]
    out[2] = pts[np.argmax(s)]
    out[1] = pts[np.argmin(d)]
    out[3] = pts[np.argmax(d)]
    return out


def quad_score(image, quad):
    h, w = image.shape[:2]
    q = order_quad(quad)
    area_ratio = cv2.contourArea(q) / max(h * w, 1)
    if area_ratio < 0.07:
        return -1e9
    tl, tr, br, bl = q
    qw = (np.linalg.norm(tr - tl) + np.linalg.norm(br - bl)) / 2
    qh = (np.linalg.norm(bl - tl) + np.linalg.norm(br - tr)) / 2
    if qh < 1:
        return -1e9
    aspect = qw / qh
    aspect_score = np.exp(-((aspect - 1.45) / 0.85) ** 2)
    dst = np.array([[0, 0], [599, 0], [599, 399], [0, 399]], np.float32)
    M = cv2.getPerspectiveTransform(q, dst)
    crop = cv2.warpPerspective(image, M, (600, 400))
    gray = cv2.cvtColor(crop, cv2.COLOR_RGB2GRAY)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    texture = np.mean(np.abs(gx)) + np.mean(np.abs(gy))
    return 4.0 * area_ratio + 1.3 * aspect_score + 0.012 * texture


def detect_ecg_sheet(image):
    image = ensure_rgb_uint8(image)
    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    med = float(np.median(blur))
    edges = cv2.Canny(blur, max(15, int(0.45 * med)), min(220, int(1.35 * med)))
    edges = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7)), iterations=2)
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    contours = sorted(contours, key=cv2.contourArea, reverse=True)[:100]
    h, w = gray.shape
    candidates = []
    for cnt in contours:
        if cv2.contourArea(cnt) < h * w * 0.05:
            continue
        peri = cv2.arcLength(cnt, True)
        for eps in (0.01, 0.015, 0.02, 0.03, 0.04):
            approx = cv2.approxPolyDP(cnt, eps * peri, True)
            if len(approx) == 4:
                quad = approx.reshape(4, 2).astype(np.float32)
                candidates.append((quad_score(image, quad), quad))
    if candidates:
        candidates.sort(key=lambda x: x[0], reverse=True)
        return order_quad(candidates[0][1])

    # Only if no true quadrilateral was found, fall back to a rotated rectangle.
    for cnt in contours[:20]:
        if cv2.contourArea(cnt) < h * w * 0.08:
            continue
        quad = cv2.boxPoints(cv2.minAreaRect(cnt)).astype(np.float32)
        candidates.append((quad_score(image, quad), quad))
    if not candidates:
        raise NoSheet("ECG sheet boundary was not detected")
    candidates.sort(key=lambda x: x[0], reverse=True)
    return order_quad(candidates[0][1])


def expand_quad(quad, image_shape, scale=1.025):
    """Slightly expand the detected page so outer ECG margins are not clipped."""
    q = order_quad(quad)
    c = q.mean(axis=0, keepdims=True)
    q = c + (q - c) * scale
    h, w = image_shape[:2]
    q[:, 0] = np.clip(q[:, 0], 0, w - 1)
    q[:, 1] = np.clip(q[:, 1], 0, h - 1)
    return q.astype(np.float32)


def contour_rectify_for_stage0(image, long_side=1800, border_ratio=0.025):
    """
    Detect the ECG paper, remove the camera background and correct only the
    global perspective. The resulting clean paper image is then fed to Stage0.
    No Stage0/Stage1 fallback is used in this experimental pipeline.
    """
    image = ensure_rgb_uint8(image)
    quad = expand_quad(detect_ecg_sheet(image), image.shape)
    q = order_quad(quad)

    tl, tr, br, bl = q
    width = (np.linalg.norm(tr - tl) + np.linalg.norm(br - bl)) / 2
    height = (np.linalg.norm(bl - tl) + np.linalg.norm(br - tr)) / 2

    # Stage0 expects a landscape ECG page. Rotate the corner mapping if needed.
    if height > width:
        q = q[[1, 2, 3, 0]]
        width, height = height, width

    aspect = float(width / max(height, 1.0))
    out_w = int(long_side)
    out_h = int(round(out_w / max(aspect, 1e-6)))
    out_h = int(np.clip(out_h, 850, 1500))

    dst = np.array([
        [0, 0], [out_w - 1, 0],
        [out_w - 1, out_h - 1], [0, out_h - 1]
    ], np.float32)
    H = cv2.getPerspectiveTransform(q, dst)
    page = cv2.warpPerspective(
        image, H, (out_w, out_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_REPLICATE,
    )

    # Give Stage0 a little clean context around the sheet edges.
    pad = max(8, int(round(min(out_w, out_h) * border_ratio)))
    page = cv2.copyMakeBorder(
        page, pad, pad, pad, pad,
        cv2.BORDER_CONSTANT, value=(255, 255, 255)
    )
    return np.ascontiguousarray(page), q, H


def valid_stage0_keypoints(keypoint, image_shape):
    try:
        pts = np.asarray([[float(k[0]), float(k[1])] for k in keypoint], np.float32)
    except Exception:
        return False
    if pts.ndim != 2 or len(pts) < 4 or not np.isfinite(pts).all():
        return False
    if len(np.unique(np.round(pts, 1), axis=0)) < 4:
        return False
    h, w = image_shape[:2]
    if np.any(pts[:, 0] < -0.1 * w) or np.any(pts[:, 0] > 1.1 * w):
        return False
    if np.any(pts[:, 1] < -0.1 * h) or np.any(pts[:, 1] > 1.1 * h):
        return False
    hull_area = cv2.contourArea(cv2.convexHull(pts))
    return hull_area / max(h * w, 1) > 0.005


@lru_cache(maxsize=None)
def _load_stage(net, filename, device):
    model = net(pretrained=False)
    state = torch.load(f"{WEIGHT_DIR}/{filename}", map_location=device)
    model.load_state_dict(state["state_dict"], strict=False)
    model.to(device).eval()
    model.output_type = ["infer"]
    return model


def try_stage0(image, device):
    model = _load_stage(Stage0Net, "stage0-last.checkpoint.pth", device)
    batch = image_to_batch(image)
    with torch.no_grad():
        output = model(batch)
    rotated, keypoint = output_to_predict(image, batch, output)
    if not valid_stage0_keypoints(keypoint, rotated.shape):
        return None, rotated, keypoint, None
    try:
        normalised, keypoint_norm, homo = normalise_by_homography(rotated, keypoint)
    except Exception:
        normalised, keypoint_norm, homo = None, None, None
    if homo is None or normalised is None:
        return None, rotated, keypoint, None
    homo = np.asarray(homo)
    if homo.shape != (3, 3) or not np.isfinite(homo).all():
        return None, rotated, keypoint, None
    return ensure_rgb_uint8(normalised), rotated, keypoint, keypoint_norm


def try_stage1(normalised, device):
    model = _load_stage(Stage1Net, "stage1-last.checkpoint.pth", device)
    image = ensure_rgb_uint8(normalised)
    batch = {"image": torch.from_numpy(np.ascontiguousarray(image.transpose(2, 0, 1))).unsqueeze(0).to(device)}
    try:
        with torch.no_grad():
            output = model(batch)
        gridpoint_xy, more = output_to_predict_stage1(image, batch, output)
        rectified = ensure_rgb_uint8(rectify_image(image, gridpoint_xy))
        overlay = draw_mapping(image, gridpoint_xy)
        gh, gv = draw_results_stage1(more)
    except Exception as e:
        return None, None, None, None, str(e)
    if rectified.shape[0] < 1000 or rectified.shape[1] < 1500:
        return None, overlay, gh, gv, "implausible output size"
    gray = cv2.cvtColor(rectified, cv2.COLOR_RGB2GRAY)
    if not np.isfinite(rectified.astype(np.float32)).all() or gray.std() < 5:
        return None, overlay, gh, gv, "degenerate rectified image"
    return rectified, overlay, gh, gv, None


def contour_stage01_frontend(image, device, debug=True):
    """Strict experiment: contour -> Stage0 -> Stage1. No geometry fallback."""
    print("Pre-stage: detect ECG contour + global perspective correction")
    page, quad, _ = contour_rectify_for_stage0(image)

    if debug:
        vis = image.copy()
        cv2.polylines(vis, [quad.astype(np.int32).reshape(-1, 1, 2)], True, (255, 0, 0), 4)
        fig, ax = plt.subplots(1, 3, figsize=(18, 6))
        ax[0].imshow(image); ax[0].set_title("Original photo")
        ax[1].imshow(vis); ax[1].set_title("Detected ECG contour")
        ax[2].imshow(page); ax[2].set_title("Contour-rectified input to Stage0")
        for a in ax: a.axis("off")
        plt.tight_layout(); plt.show()

    print("Stage 0: neural alignment")
    normalised, rotated, keypoint, _ = try_stage0(page, device)
    if normalised is None:
        pts = np.asarray([[k[0], k[1]] for k in keypoint], np.float32) if keypoint else np.empty((0, 2))
        unique = len(np.unique(np.round(pts, 1), axis=0)) if len(pts) else 0
        raise NoSheet(
            f"Stage0 failed after contour preprocessing: {unique} unique keypoints. "
            "This strict contour->Stage0->Stage1->Stage2 experiment stops here."
        )

    print("  Stage0 OK")
    if debug:
        try:
            overlay0 = draw_results_stage0(rotated, keypoint)
        except Exception:
            overlay0 = rotated
        fig, ax = plt.subplots(1, 3, figsize=(18, 5))
        ax[0].imshow(page); ax[0].set_title("Stage0 input")
        ax[1].imshow(overlay0); ax[1].set_title("Stage0 keypoints")
        ax[2].imshow(normalised); ax[2].set_title("Stage0 normalised")
        for a in ax: a.axis("off")
        plt.tight_layout(); plt.show()

    print("Stage 1: learned grid rectification")
    rectified, overlay1, gh, gv, error = try_stage1(normalised, device)
    if rectified is None:
        raise NoSheet(f"Stage1 failed after valid Stage0: {error}")

    print("  Stage1 OK")
    if debug:
        fig, ax = plt.subplots(1, 4, figsize=(20, 5))
        ax[0].imshow(overlay1); ax[0].set_title("Grid mapping")
        ax[1].imshow(gv); ax[1].set_title("V-filter")
        ax[2].imshow(gh); ax[2].set_title("H-filter")
        ax[3].imshow(rectified); ax[3].set_title("Stage1 rectified")
        for a in ax: a.axis("off")
        plt.tight_layout(); plt.show()

    return ensure_rgb_uint8(rectified), {
        "prestage": "ecg_contour_perspective",
        "stage0": "neural",
        "stage1": "neural",
    }


@lru_cache(maxsize=None)
def get_whole_model(encoder_name, weight_path, device):
    model = WholeModel(encoder_name=encoder_name, encoder_weights=None, decoder_name="unet",
                       use_coord_conv=True, pretrained=False)
    model.load_state_dict(torch.load(weight_path, map_location=device), strict=False)
    model.to(device).eval()
    model.output_type = ["infer"]
    return model


@lru_cache(maxsize=None)
def get_lead_model(encoder_name, weight_path, fusion_type, device):
    model = LeadModel(encoder_name=encoder_name, encoder_weights=None, fusion_type=fusion_type)
    model.load_state_dict(torch.load(weight_path, map_location=device), strict=False)
    model.to(device).eval()
    model.output_type = ["infer"]
    return model


def process_rectified_image(rectified):
    image = cv2.resize(ensure_rgb_uint8(rectified), (IMG_W, IMG_H), interpolation=cv2.INTER_LINEAR)
    trim = image[OFFSET:Y1, X0:X1].copy()
    image = image[Y0:Y1, X0:X1]
    h, w = image.shape[:2]
    lead_images = []
    for z in ZERO_MV:
        h0, h1 = int(z) - WINDOW_SIZE, int(z) + WINDOW_SIZE
        s0, s1 = max(0, h0), min(h, h1)
        d0, d1 = s0 - h0, s0 - h0 + s1 - s0
        lead = np.zeros((2 * WINDOW_SIZE, w, 3), dtype=image.dtype)
        lead[d0:d1] = image[s0:s1]
        lead_images.append(lead)
    return np.ascontiguousarray(trim), np.ascontiguousarray(np.stack(lead_images))


def amp_context(device):
    return torch.amp.autocast("cuda", dtype=FLOAT_TYPE) if device.type == "cuda" else nullcontext()


# (kind, encoder, file, fusion). "fast" is a single model for CPUs and small GPUs.
MODEL_SETS = {
    "fast": [("lead", "tu-tf_efficientnet_b4.ns_jft_in1k", "series_b4_shared_conv2d_lb22.93.pth", "shared_conv2d")],
    "ensemble": [
        ("whole", "tu-tf_efficientnet_b7.ns_jft_in1k", "whole_b7_lb22.93.pth", None),
        ("whole", "tu-tf_efficientnetv2_l.in21k", "whole_v2_l_lb22.60.pth", None),
        ("lead", "tu-tf_efficientnet_b6.ns_jft_in1k", "series_b6_shared_conv2d_lb23.10.pth", "shared_conv2d"),
        ("lead", "tu-tf_efficientnet_b6.ns_jft_in1k", "series_b6_shared_conv2d_lb23.00.pth", "shared_conv2d"),
        ("lead", "tu-tf_efficientnetv2_l.in21k", "series_v2_l_conv3d_lb22.92.pth", "conv3d"),
        ("lead", "tu-tf_efficientnetv2_l.in21k", "series_v2_l_conv2d_lb22.85.pth", "conv2d"),
    ],
}


def run_stage2(rectified, device, debug=True, models="fast", flips=(0,)):
    whole_models, lead_models = [], []
    for kind, encoder, filename, fusion in MODEL_SETS[models]:
        path = f"{PHYS_MODELS_DIR}/{filename}"
        if kind == "whole":
            whole_models.append(get_whole_model(encoder, path, device))
        else:
            lead_models.append(get_lead_model(encoder, path, fusion, device))

    trim, lead_images = process_rectified_image(rectified)
    pixel_ens = np.zeros((4, trim.shape[0], trim.shape[1]), np.float32)
    bw = {"image": torch.from_numpy(np.ascontiguousarray(trim.transpose(2, 0, 1))).unsqueeze(0).to(device)}
    bwf = {"image": torch.from_numpy(np.ascontiguousarray(np.fliplr(trim).copy().transpose(2, 0, 1))).unsqueeze(0).to(device)}

    with amp_context(device), torch.no_grad():
        for model in whole_models:
            for flip in flips:
                pixel = model(bwf if flip else bw)["pixel"].float().cpu().numpy()[0]
                if flip:
                    pixel = np.flip(pixel, axis=flip).copy()
                pixel_ens += pixel

    lt = torch.from_numpy(np.ascontiguousarray(lead_images.transpose(0, 3, 1, 2))).to(device)
    bl = {"image": lt.unsqueeze(0)}
    blf = {"image": torch.flip(lt, dims=[3]).unsqueeze(0)}
    with amp_context(device), torch.no_grad():
        for model in lead_models:
            for flip in flips:
                pixel = model(blf if flip else bl)["pixel"].float().cpu().numpy()[0].squeeze(1)
                if flip:
                    pixel = np.flip(pixel, axis=flip).copy()
                for i, (tu, tl, lu, ll) in enumerate(ENS_REGIONS):
                    pixel_ens[i, tu:tl] += pixel[i, lu:ll]

    weight = np.ones(trim.shape[:2], np.float32) * len(whole_models) * len(flips)
    for tu, tl, _, _ in ENS_REGIONS:
        weight[tu:tl] += len(lead_models) * len(flips)
    pixel_ens /= weight[None] + 1e-8


    if debug:
        plt.figure(figsize=(13, 5))
        plt.imshow(draw_lead_pixel(trim, pixel_ens))
        plt.title("Stage2 pixel mask")
        plt.axis("off")
        plt.show()
    return trim, pixel_ens


def _candidate_trace(prob, baseline, top_k=12):
    """Top-k Viterbi path through a row probability map. prob is [H,W]."""
    prob = np.asarray(prob, np.float32)
    prob = cv2.GaussianBlur(prob, (3, 3), 0.6)
    h, w = prob.shape
    k = min(top_k, h)
    idx = np.argpartition(prob, h - k, axis=0)[h - k:]
    vals = np.take_along_axis(prob, idx, axis=0)
    order = np.argsort(vals, axis=0)[::-1]
    idx = np.take_along_axis(idx, order, axis=0)
    vals = np.take_along_axis(vals, order, axis=0)

    base = np.full((1, w), int(np.clip(round(baseline), 0, h - 1)), np.int32)
    base_prob = np.take_along_axis(prob, base, axis=0)
    yy = np.arange(h, dtype=np.float32)[:, None]
    expected = np.rint((prob * yy).sum(0) / (prob.sum(0) + 1e-8)).astype(np.int32)[None]
    expected = np.clip(expected, 0, h - 1)
    expected_prob = np.take_along_axis(prob, expected, axis=0)
    candidates = np.concatenate([idx.astype(np.int32), expected, base], axis=0)
    cprob = np.concatenate([vals, expected_prob, base_prob], axis=0)
    k2 = candidates.shape[0]

    emission = -np.log(np.clip(cprob, 1e-6, 1.0))
    low = 1.0 - np.clip(cprob.max(axis=0), 0, 1)
    emission += 0.20 * low[None] * np.abs(candidates - baseline) / max(h, 1)

    dp = emission[:, 0].copy()
    back = np.zeros((w, k2), np.int16)
    for x in range(1, w):
        prev_y = candidates[:, x - 1][:, None]
        cur_y = candidates[:, x][None, :]
        dy = np.abs(prev_y - cur_y).astype(np.float32)
        transition = 0.020 * np.minimum(dy, 15) + 0.015 * np.maximum(dy - 15, 0)
        total = dp[:, None] + transition
        best = np.argmin(total, axis=0)
        dp = total[best, np.arange(k2)] + emission[:, x]
        back[x] = best

    state = int(np.argmin(dp))
    path = np.empty(w, np.float32)
    path[-1] = candidates[state, -1]
    for x in range(w - 1, 0, -1):
        state = int(back[x, state])
        path[x - 1] = candidates[state, x - 1]

    path = median_filter(path, size=3, mode="nearest")
    yi = np.clip(np.rint(path).astype(np.int32), 0, h - 1)
    conf = prob[yi, np.arange(w)]
    good = conf > max(0.03, np.percentile(conf, 20) * 0.5)
    if good.sum() >= 10:
        bad = ~good
        path[bad] = np.interp(np.flatnonzero(bad), np.flatnonzero(good), path[good])
    return path.astype(np.float32), conf.astype(np.float32)


def trace_rows(pixel_ens, target_length=5000):
    crop = np.asarray(pixel_ens[..., T0:T1], np.float32)
    rows, qualities = [], []
    for i in range(4):
        tu, tl, _, _ = ENS_REGIONS[i]
        lo = max(0, tu - 20)
        hi = min(crop.shape[1], tl + 20)
        local = crop[i, lo:hi]
        baseline = float(ZERO_MV_TRIM[i] - lo)
        path_local, conf = _candidate_trace(local, baseline)
        path_global = path_local + lo
        signal = (ZERO_MV_TRIM[i] - path_global) / MV_TO_PIXEL
        if len(signal) != target_length:
            signal = resample(signal, target_length).astype(np.float32)
            conf = resample(conf, target_length).astype(np.float32)
        rows.append(signal.astype(np.float32))
        qualities.append({
            "median_prob": float(np.median(conf)),
            "coverage": float(np.mean(conf > 0.05)),
            "jump95_px": float(np.percentile(np.abs(np.diff(path_global)), 95)),
        })
    return np.stack(rows), qualities


def split_12_leads(rows_4x5000):
    rows = np.asarray(rows_4x5000, np.float32)
    q = rows.shape[1] // 4
    leads = {}
    for name, row, quarter in LEAD_LAYOUT:
        start = quarter * q
        end = (quarter + 1) * q if quarter < 3 else rows.shape[1]
        leads[name] = clean_segment(rows[row, start:end])
    rhythm = clean_segment(rows[3])
    return leads, rhythm


def clean_segment(x):
    return _clean_segment(torch.from_numpy(np.array(x, np.float32))).numpy()


def _photo_page(rgb, device):
    try:
        return contour_stage01_frontend(rgb, device, debug=False)[0]
    except (NoSheet, cv2.error) as error:
        print("photo route:", error)
        return None


def legible(quality):
    """Whether the network saw a pen line along every row. A trace comes out even where there is none."""
    return (min(q["median_prob"] for q in quality) >= MIN_CONFIDENCE
            and min(q["coverage"] for q in quality) >= MIN_COVERAGE)


def digitize(rgb, device=None, models="fast", flips=(0,)):
    """RGB uint8 image -> dict with leads, rhythm strip, four traced rows, quality and the flat page.

    A photo of a sheet on a table goes through the networks. A scan or a screenshot has no paper edge
    for them to find, so what they cannot read is tried as an already flat sheet (see flat.py).
    Raises NoSheet when neither gives four legible rows.
    """
    device = device or torch.device("cuda" if torch.cuda.is_available() else "cpu")
    rgb = ensure_rgb_uint8(rgb)
    result = None
    page = _photo_page(rgb, device)
    if page is not None:
        trim, pixels = run_stage2(page, device, debug=False, models=models, flips=flips)
        rows, quality = trace_rows(pixels)
        if legible(quality):
            result = {"rows": rows, "quality": quality, "page": trim, "route": "photo"}
        else:
            print("photo route: rows are not legible")
    if result is None:
        flat = read_flat(rgb)
        if flat is None:
            raise NoSheet("no four legible rows")
        page = cv2.resize(flat["page"], (IMG_W, IMG_H), interpolation=cv2.INTER_LINEAR)[OFFSET:Y1, X0:X1]
        # No network looked at it, so the share of the line that was found stands in for a confidence.
        quality = [{"median_prob": c, "coverage": c} for c in flat["coverage"]]
        result = {"rows": flat["rows"], "quality": quality, "page": np.ascontiguousarray(page), "route": "flat"}
    print("route:", result["route"])
    leads, rhythm = split_12_leads(result["rows"])
    return {"leads": leads, "rhythm": rhythm, **result}
