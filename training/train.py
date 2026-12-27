"""Train Module B on PTB-XL and report honest test metrics.

Protocol
  * Official patient-disjoint folds: 1-8 train, 9 validation, 10 test.
  * Half of every batch is reduced to the printed 3x4 layout, using the same code as inference.
  * Compare two input scalings (per-lead z-score vs millivolts) on validation only.
  * Retrain the winner with further seeds, ship the seed that is best on validation.
  * The test fold is scored once, at the end, for the retrained winner.

    python -m training.train --root data/ptbxl --out runs/module_b --max-minutes 45
"""
from __future__ import annotations

import argparse
import json
import math
import time
from copy import deepcopy
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import torch
from torch import nn

from cardiovision.model import CardioVisionNet
from cardiovision.signals import CLASSES, NORMALISATIONS, SIGNAL_LENGTH, normalise, paper_layout

from .data import PTBXL, UNITS_PER_MV, load
from .metrics import best_f1_thresholds, evaluate, macro_auroc

LAYOUTS = ("full_10s", "paper_3x4")


@dataclass(frozen=True)
class Config:
    normalisation: str
    seed: int
    epochs: int = 20
    batch_size: int = 256
    learning_rate: float = 1e-3
    weight_decay: float = 1e-2
    warmup_fraction: float = 0.2
    ema_decay: float = 0.998
    paper_probability: float = 0.5
    grad_clip: float = 1.0


class ModelEMA:
    """Weight average whose batch-norm buffers follow the live model (v1 never updated them)."""

    def __init__(self, model: nn.Module, decay: float):
        self.model = deepcopy(model).eval().requires_grad_(False)
        self.decay, self.steps = decay, 0

    @torch.no_grad()
    def update(self, model: nn.Module) -> None:
        self.steps += 1
        decay = min(self.decay, (1 + self.steps) / (10 + self.steps))
        torch._foreach_lerp_(list(self.model.parameters()), list(model.parameters()), 1 - decay)
        for average, live in zip(self.model.buffers(), model.buffers()):
            average.copy_(live)


def augment(x: torch.Tensor, paper_probability: float) -> torch.Tensor:
    """Augment (B, 12, 5000) millivolt signals on the GPU, before normalisation."""
    b, device = len(x), x.device

    def some(p: float, leads: int = 1) -> torch.Tensor:
        return (torch.rand(b, leads, 1, device=device) < p).float()

    def uniform(low: float, high: float, leads: int = 1) -> torch.Tensor:
        return torch.empty(b, leads, 1, device=device).uniform_(low, high)

    paper = torch.rand(b, device=device) < paper_probability
    x = torch.where(paper[:, None, None], paper_layout(x), x)
    x = x * uniform(0.9, 1.1)                                             # calibration error
    x = x + some(0.3) * uniform(0.005, 0.03) * torch.randn_like(x)        # tracing noise
    t = torch.arange(SIGNAL_LENGTH, device=device) / SIGNAL_LENGTH
    wander = torch.sin(2 * math.pi * (t * uniform(0.5, 4) + uniform(0, 1, 12)))
    x = x + some(0.3) * uniform(0.02, 0.1) * wander                       # residual baseline wander
    position = torch.arange(SIGNAL_LENGTH, device=device)
    start = uniform(0, SIGNAL_LENGTH - 500)
    hidden = (position >= start) & (position < start + uniform(100, 500))
    x = x * (1 - some(0.3) * hidden)                                      # occlusion
    return x * (1 - some(0.2) * some(1 / 12, 12))                         # unreadable lead


def to_mv(raw: torch.Tensor, index: torch.Tensor, device: torch.device) -> torch.Tensor:
    return raw[index.to(raw.device)].to(device, non_blocking=True).float() / UNITS_PER_MV


def autocast(device: torch.device):
    return torch.autocast(device.type, dtype=torch.bfloat16, enabled=device.type == "cuda")


@torch.no_grad()
def predict(model, raw, index, normalisation, layout, device, batch_size=512) -> np.ndarray:
    out = []
    for batch in index.split(batch_size):
        x = to_mv(raw, batch, device)
        x = normalise(paper_layout(x) if layout == "paper_3x4" else x, normalisation)
        with autocast(device):
            logits = model(x)
        out.append(torch.sigmoid(logits.float()).cpu())
    return torch.cat(out).numpy()


def fit(cfg: Config, raw, labels, train, val, device, deadline: float, log) -> tuple[dict, float]:
    """Train one model; return its best EMA weights and validation AUROC on the paper layout."""
    torch.manual_seed(cfg.seed)
    model = CardioVisionNet().to(device)
    ema = ModelEMA(model, cfg.ema_decay)
    y = torch.from_numpy(labels).to(device)
    y_val = labels[val.numpy()]
    steps = len(train) // cfg.batch_size
    optimiser = torch.optim.AdamW(model.parameters(), cfg.learning_rate, weight_decay=cfg.weight_decay,
                                  fused=device.type == "cuda")
    schedule = torch.optim.lr_scheduler.OneCycleLR(
        optimiser, cfg.learning_rate, total_steps=steps * cfg.epochs, pct_start=cfg.warmup_fraction)
    loss_fn = nn.BCEWithLogitsLoss()  # unweighted, so sigmoid outputs stay close to probabilities
    best_state, best = {}, -1.0

    for epoch in range(cfg.epochs):
        started, total = time.time(), torch.zeros((), device=device)
        model.train()
        order = train[torch.randperm(len(train))]
        for batch in order[:steps * cfg.batch_size].split(cfg.batch_size):
            x = normalise(augment(to_mv(raw, batch, device), cfg.paper_probability), cfg.normalisation)
            with autocast(device):
                loss = loss_fn(model(x), y[batch.to(device)])
            optimiser.zero_grad(set_to_none=True)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), cfg.grad_clip)
            optimiser.step()
            schedule.step()
            ema.update(model)
            total += loss.detach()
        val_auroc = {k: macro_auroc(y_val, predict(ema.model, raw, val, cfg.normalisation, k, device))
                     for k in LAYOUTS}
        train_loss = total.item() / steps
        if not math.isfinite(train_loss):
            raise RuntimeError(f"loss diverged in epoch {epoch + 1}: {cfg}")
        log({"normalisation": cfg.normalisation, "seed": cfg.seed, "epoch": epoch + 1,
             "loss": round(train_loss, 4), "seconds": round(time.time() - started, 1),
             **{f"val_{k}": round(v, 4) for k, v in val_auroc.items()}})
        if val_auroc["paper_3x4"] > best:
            best = val_auroc["paper_3x4"]
            best_state = {k: v.detach().cpu().clone() for k, v in ema.model.state_dict().items()}
        if time.time() > deadline:
            raise TimeoutError("time budget exhausted")
    return best_state, best


def split(data: PTBXL) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    masks = data.folds <= 8, data.folds == 9, data.folds == 10
    groups = [set(data.patients[m]) for m in masks]
    if groups[0] & groups[1] or groups[0] & groups[2] or groups[1] & groups[2]:
        raise ValueError("a patient appears in more than one split")
    return tuple(torch.from_numpy(np.flatnonzero(m)) for m in masks)


def synthetic(n: int = 100) -> PTBXL:
    rng = np.random.default_rng(0)
    return PTBXL(rng.integers(-1000, 1000, (n, 12, SIGNAL_LENGTH)).astype(np.int16),
                 rng.integers(0, 2, (n, len(CLASSES))).astype(np.float32),
                 np.arange(n) % 10 + 1, np.arange(n))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, default=Path("data/ptbxl"))
    parser.add_argument("--out", type=Path, default=Path("runs/module_b"))
    parser.add_argument("--epochs", type=int, default=Config.epochs)
    parser.add_argument("--batch-size", type=int, default=Config.batch_size)
    parser.add_argument("--seeds", type=int, default=3, help="seeds for the selected scaling")
    parser.add_argument("--max-minutes", type=float, default=45)
    parser.add_argument("--limit", type=int, help="use only the first N records")
    parser.add_argument("--smoke", action="store_true", help="synthetic data, for a quick code check")
    args = parser.parse_args()

    started = time.time()
    deadline = started + args.max_minutes * 60
    args.out.mkdir(parents=True, exist_ok=True)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    torch.backends.cudnn.benchmark = True
    torch.set_float32_matmul_precision("high")

    data = synthetic() if args.smoke else load(args.root, args.limit)
    train, val, test = split(data)
    raw = torch.from_numpy(data.signals)
    if device.type == "cuda" and torch.cuda.mem_get_info()[0] > raw.nbytes + 8e9:
        raw = raw.to(device)
    print(f"train {len(train)}  val {len(val)}  test {len(test)}  data on {raw.device}", flush=True)

    history_file = (args.out / "history.jsonl").open("w")

    def log(row: dict) -> None:
        print(json.dumps(row), flush=True)
        history_file.write(json.dumps(row) + "\n")
        history_file.flush()

    runs: list[tuple[Config, dict, float]] = []

    def run(normalisation: str, seed: int) -> bool:
        cfg = Config(normalisation, seed, epochs=args.epochs, batch_size=args.batch_size)
        run_start = time.time()
        try:
            state, score = fit(cfg, raw, data.labels, train, val, device, deadline, log)
        except TimeoutError:
            print(f"stopped {normalisation} seed {seed}: time budget exhausted", flush=True)
            return False
        runs.append((cfg, state, score))
        nonlocal last_run_seconds
        last_run_seconds = time.time() - run_start
        return True

    last_run_seconds = 0.0
    for normalisation in NORMALISATIONS:
        if not run(normalisation, 0):
            raise SystemExit("the scaling comparison did not finish; raise --max-minutes or lower --epochs")
    ablation = {cfg.normalisation: score for cfg, _, score in runs}
    winner = max(ablation, key=ablation.get)
    print(f"scaling comparison on validation: {ablation} -> {winner}", flush=True)
    for seed in range(1, args.seeds):
        if time.time() + 1.1 * last_run_seconds > deadline:
            print(f"skipping seed {seed} and later: not enough time left", flush=True)
            break
        run(winner, seed)

    # Model choice is finished; only now is the test fold used.
    finalists = [r for r in runs if r[0].normalisation == winner]
    shipped = max(finalists, key=lambda r: r[2])[0].seed
    results = {"protocol": "PTB-XL 1.0.3, folds 1-8 train / 9 validation / 10 test",
               "records": {"train": len(train), "val": len(val), "test": len(test)},
               "validation_scaling_comparison": ablation, "selected_scaling": winner,
               "shipped_seed": shipped, "test": {}}
    y_val, y_test = data.labels[val.numpy()], data.labels[test.numpy()]
    net = CardioVisionNet().to(device).eval()
    for cfg, state, score in finalists:
        net.load_state_dict(state)
        if net.stem[1].num_batches_tracked == 0:
            raise RuntimeError("batch-norm statistics were never updated")
        thresholds = best_f1_thresholds(y_val, predict(net, raw, val, winner, "paper_3x4", device))
        outputs = {k: predict(net, raw, test, winner, k, device) for k in LAYOUTS}
        results["test"][f"seed_{cfg.seed}"] = {
            k: evaluate(y_test, p, data.patients[test.numpy()], thresholds) for k, p in outputs.items()}
        if cfg.seed == shipped:
            np.savez_compressed(args.out / "test_predictions.npz", y=y_test, **outputs,
                                patients=data.patients[test.numpy()])
            torch.save({"state_dict": state, "normalisation": winner, "thresholds": thresholds,
                        "metadata": {"config": asdict(cfg), "val_auroc_paper": score,
                                     "protocol": results["protocol"]}}, args.out / "module_b_v2.pth")
    results["test_macro_auroc_all_seeds"] = {
        k: [r[k]["macro_auroc"] for r in results["test"].values()] for k in LAYOUTS}
    results["minutes"] = round((time.time() - started) / 60, 1)
    (args.out / "metrics.json").write_text(json.dumps(results, indent=2))
    print("DONE", json.dumps({k: v for k, v in results.items() if k != "test"}), flush=True)


if __name__ == "__main__":
    main()
