"""Score the original Module B checkpoint on the official test fold, as a reference point.

v1 was trained on the first 80% of rows, which includes many test-fold records, so this
number flatters v1.
"""
import argparse
import json
from pathlib import Path

import torch

from cardiovision.model import CardioVisionNet

from .data import load
from .metrics import macro_auroc
from .train import LAYOUTS, predict, split


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path("data/ptbxl"))
    parser.add_argument("--weights", type=Path, default=Path("weights/module_b_v1_broken_batchnorm.pth"))
    parser.add_argument("--out", type=Path, default=Path("runs/module_b/baseline_v1.json"))
    args = parser.parse_args()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    data = load(args.root)
    test = split(data)[2]
    net = CardioVisionNet().to(device).eval()
    net.load_state_dict(torch.load(args.weights, map_location=device, weights_only=True))
    y, raw = data.labels[test.numpy()], torch.from_numpy(data.signals)
    result = {k: macro_auroc(y, predict(net, raw, test, "zscore", k, device)) for k in LAYOUTS}
    args.out.write_text(json.dumps(result, indent=2))
    print("v1 test macro AUROC (contaminated, optimistic):", result)


if __name__ == "__main__":
    main()
