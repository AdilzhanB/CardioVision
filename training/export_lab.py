"""Build the data behind the website's Screening, Practice and Compare windows.

    python -m training.export_lab --root data/ptbxl --out web/public

Run it after training.export_web. Everything comes from the held-out test fold.
"""
from __future__ import annotations

import argparse
import ast
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
import pandas as pd
import torch

from cardiovision.signals import CLASSES, LEAD_QUARTER, QUARTER, paper_layout

from .data import UNITS_PER_MV

PER_CLASS = 12
# One patient whose label went from normal to inferior infarction in 18 days. Chosen because the
# model reads both ECGs correctly. It does not do so for every such pair in the test fold.
PAIR = [(5567, "pair-before", "Same patient, first ECG"), (5628, "pair-after", "Same patient, 18 days later")]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=Path("web/public"))
    args = parser.parse_args()

    raw = np.load(args.root / "fold10.npy")
    labels = np.load(args.root / "fold10_y.npy")
    table = pd.read_pickle(args.root / "fold10.pkl")
    names = pd.read_csv(args.root / "scp_statements.csv", index_col=0).description
    codes = table.scp_codes.map(ast.literal_eval)

    options = ort.SessionOptions()
    options.intra_op_num_threads = 8
    session = ort.InferenceSession(str(args.out / "model" / "module_b.onnx"), options, providers=["CPUExecutionProvider"])
    scores = np.concatenate([
        session.run(["scores"], {"millivolts": paper_layout(torch.from_numpy(raw[s:s + 32].astype(np.float32)) / UNITS_PER_MV).numpy()})[0]
        for s in range(0, len(raw), 32)])

    thresholds = json.loads((args.out / "data" / "model.json").read_text())["thresholds"]
    pick = (scores - np.array([thresholds[c] for c in CLASSES])).argmax(1)  # the class shown first in the app
    truth, single = labels.argmax(1), labels.sum(1) == 1
    top = {"records": int(single.sum()), "right": float((pick == truth)[single].mean()),
           "balanced": float(np.mean([(pick == truth)[single & (truth == c)].mean() for c in range(5)]))}
    (args.out / "data" / "screening.json").write_text(json.dumps({
        "topPick": top,
        "scores": [np.round(scores[:, c] * 1000).astype(int).tolist() for c in range(5)],
        "labels": ["".join(str(int(v)) for v in labels[:, c]) for c in range(5)]}, separators=(",", ":")))

    index_path = args.out / "cases" / "index.json"
    index = [c for c in json.loads(index_path.read_text()) if not c["id"].startswith("pair-")]
    position = {int(r): i for i, r in enumerate(table.index)}

    def entry(i: int, slug: str, title: str) -> dict:
        row = table.iloc[i]
        return {"id": slug, "title": title, "kind": "recording", "record": int(row.name), "age": int(row.age),
                "sex": "Female" if row.sex == 1 else "Male", "labels": [c for c, v in zip(CLASSES, labels[i]) if v],
                "statements": list(codes.iloc[i]), "fold": 10, "referenceScores": np.round(scores[i], 4).tolist()}

    for record, slug, title in PAIR:
        i = position[record]
        raw[i].astype("<i2").tofile(args.out / "cases" / f"{slug}.bin")
        index.append(entry(i, slug, title))
        print(slug, record, index[-1]["labels"], np.round(scores[i], 2))
    index_path.write_text(json.dumps(index, indent=1))

    # Practice set: a seeded random draw, the same number from each class, one label per ECG.
    clean = table[["baseline_drift", "static_noise", "burst_noise", "electrodes_problems"]].isna().all(axis=1).to_numpy()
    eligible = clean & ((table.age >= 18) & (table.age <= 89)).to_numpy() & (labels.sum(1) == 1)
    eligible &= ~table.index.isin([c["record"] for c in index])
    rng = np.random.default_rng(2026)
    chosen = np.concatenate([rng.choice(np.flatnonzero(eligible & (labels[:, c] == 1)), PER_CLASS, replace=False) for c in range(5)])
    rng.shuffle(chosen)
    rows, cases = [], []
    for i in chosen:
        sheet = np.zeros((4, 5000), "<i2")
        for lead, quarter in enumerate(LEAD_QUARTER):
            part = slice(quarter * QUARTER, (quarter + 1) * QUARTER)
            sheet[lead % 3, part] = raw[i, lead, part]
        sheet[3] = raw[i, 1]
        rows.append(sheet)
        case = entry(int(i), f"practice-{int(table.index[i])}", f"Practice ECG {int(table.index[i])}")
        case["kind"] = "sheet"
        case["described"] = [str(names[s]) for s in codes.iloc[i] if s in names.index]
        cases.append(case)
    (args.out / "practice").mkdir(exist_ok=True)
    np.stack(rows).tofile(args.out / "practice" / "sheets.bin")
    (args.out / "practice" / "index.json").write_text(json.dumps(cases, indent=1))
    print("practice", len(cases), "model picks the labelled class in", int((pick == truth)[chosen].sum()), top)


if __name__ == "__main__":
    main()
