"""Build the website's static assets: browser model, example ECGs and the case map.

    python -m training.export_web --root data/ptbxl --out web/public

The case map and every example come from the held-out test fold, except the phone photo.
"""
from __future__ import annotations

import argparse
import ast
import json
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch
from onnx import TensorProto, helper, numpy_helper
from torch import nn

from cardiovision.model import load_classifier
from cardiovision.signals import CLASSES, LEAD_QUARTER, QUARTER, normalise, paper_layout

from .data import UNITS_PER_MV


class BrowserModel(nn.Module):
    """Takes millivolts, so the browser cannot get the scaling wrong."""

    def __init__(self, clf):
        super().__init__()
        self.net, self.mode = clf.net, clf.normalisation

    def forward(self, millivolts):
        features = self.net.features(normalise(millivolts, self.mode))
        tokens = (features + self.net.pos_encoder).transpose(1, 2)
        for layer in self.net.transformer.layers:
            tokens = tokens + layer.self_attn(tokens, tokens, tokens, need_weights=False)[0]
            tokens = layer.norm1(tokens)
            tokens = layer.norm2(tokens + layer.linear2(torch.relu(layer.linear1(tokens))))
        embedding = tokens.mean(1)
        return torch.sigmoid(self.net.fc(embedding)), embedding, features


def halve_weights(path: Path) -> None:
    """Store weights as float16 and cast them back on load: half the download, same graph."""
    model = onnx.load(path)
    graph, casts, kept = model.graph, [], []
    for tensor in graph.initializer:
        if tensor.data_type == TensorProto.FLOAT and np.prod(tensor.dims) > 1024:
            values = numpy_helper.to_array(tensor).astype(np.float16)
            kept.append(numpy_helper.from_array(values, tensor.name + "_f16"))
            casts.append(helper.make_node("Cast", [tensor.name + "_f16"], [tensor.name], to=TensorProto.FLOAT))
        else:
            kept.append(tensor)
    nodes = list(graph.node)
    del graph.initializer[:], graph.node[:], graph.value_info[:]
    graph.initializer.extend(kept)
    graph.node.extend(casts + nodes)
    onnx.checker.check_model(model)
    onnx.save(model, path)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True, help="folder with fold10.npy, fold10_y.npy, fold10.pkl")
    parser.add_argument("--weights", type=Path, default=Path("weights/module_b_v2.pth"))
    parser.add_argument("--out", type=Path, default=Path("web/public"))
    args = parser.parse_args()
    import pandas as pd
    for sub in ("model", "cases", "data"):
        (args.out / sub).mkdir(parents=True, exist_ok=True)

    clf = load_classifier(args.weights)
    module = BrowserModel(clf).eval()
    raw = np.load(args.root / "fold10.npy")
    labels = np.load(args.root / "fold10_y.npy")
    table = pd.read_pickle(args.root / "fold10.pkl")
    paper = lambda x: paper_layout(torch.from_numpy(x.astype(np.float32)) / UNITS_PER_MV)

    onnx_path = args.out / "model" / "module_b.onnx"
    batch = torch.export.Dim("batch", min=1, max=256)
    program = torch.onnx.export(module, (paper(raw[:2]),), dynamo=True, dynamic_shapes=({0: batch},),
                                input_names=["millivolts"], output_names=["scores", "embedding", "features"],
                                opset_version=18)
    program.save(str(onnx_path), external_data=False)
    halve_weights(onnx_path)

    options = ort.SessionOptions()
    options.intra_op_num_threads = 8
    session = ort.InferenceSession(str(onnx_path), options, providers=["CPUExecutionProvider"])
    scores, embeddings = [], []
    for start in range(0, len(raw), 32):
        s, e, _ = session.run(None, {"millivolts": paper(raw[start:start + 32]).numpy()})
        scores.append(s), embeddings.append(e)
    scores, embeddings = np.concatenate(scores), np.concatenate(embeddings)
    with torch.no_grad():
        reference = torch.sigmoid(clf.net(normalise(paper(raw[:64]), clf.normalisation))).numpy()
    gap = float(np.abs(reference - scores[:64]).max())
    from sklearn.metrics import roc_auc_score
    print(f"onnx {onnx_path.stat().st_size / 1e6:.1f} MB, max score gap {gap:.5f}, "
          f"test AUROC {roc_auc_score(labels, scores, average='macro'):.4f}")
    if gap > 0.01:
        raise RuntimeError("browser model does not match the trained model")

    # A linear projection, so a new ECG can be placed on the map exactly.
    centre = embeddings.mean(0)
    _, singular, axes = np.linalg.svd(embeddings - centre, full_matrices=False)
    axes = axes[:3]
    points = (embeddings - centre) @ axes.T
    scale = float(np.abs(points).max())
    print("variance shown by the 3 map axes", round(float((singular[:3] ** 2).sum() / (singular ** 2).sum()), 3))
    (args.out / "data" / "atlas.json").write_text(json.dumps({
        "mean": np.round(centre, 5).tolist(), "axes": np.round(axes, 5).tolist(), "scale": scale,
        "explained": float((singular[:3] ** 2).sum() / (singular ** 2).sum()),
        "points": np.round(points / scale, 4).tolist(),
        "labels": ["".join(str(int(v)) for v in row) for row in labels]}, separators=(",", ":")))

    thresholds = np.array([clf.thresholds[c] for c in CLASSES])
    correct = ((scores >= thresholds) == (labels == 1)).all(1)
    codes = table.scp_codes.map(ast.literal_eval)
    has = lambda code: codes.map(lambda c: code in c).to_numpy()
    only = lambda c: (labels.sum(1) == 1) & (labels[:, CLASSES.index(c)] == 1)
    clean = table[["baseline_drift", "static_noise", "burst_noise", "electrodes_problems"]].isna().all(axis=1).to_numpy()
    adult = ((table.age >= 18) & (table.age <= 89)).to_numpy()
    picks = [
        ("normal", "Normal ECG", only("NORM") & correct & has("SR")),
        ("anterior-mi", "Anteroseptal infarction", only("MI") & correct & has("ASMI")),
        ("inferior-mi", "Inferior infarction", only("MI") & correct & has("IMI")),
        ("st-change", "ST/T change", only("STTC") & correct),
        ("lbbb", "Left bundle branch block", (labels[:, 3] == 1) & correct & has("CLBBB")),
        ("hypertrophy", "Left ventricular hypertrophy", (labels[:, 4] == 1) & correct & has("LVH")),
        ("afib", "Atrial fibrillation", has("AFIB") & correct),
        ("missed", "Infarction the model missed", only("MI") & (scores[:, 1] < thresholds[1] * 0.4)),
    ]
    cases = []
    for slug, title, mask in picks:
        pool = np.flatnonzero(mask & clean & adult)
        i = int(pool[len(pool) // 2])  # the middle eligible record, not the best-looking one
        raw[i].astype("<i2").tofile(args.out / "cases" / f"{slug}.bin")
        row = table.iloc[i]
        cases.append({"id": slug, "title": title, "kind": "recording", "record": int(row.name),
                      "age": int(row.age), "sex": "Female" if row.sex == 1 else "Male",
                      "labels": [c for c, v in zip(CLASSES, labels[i]) if v],
                      "statements": list(codes.iloc[i]), "fold": 10,
                      "referenceScores": np.round(scores[i], 4).tolist()})
        print(slug, len(pool), "eligible -> record", row.name, cases[-1]["labels"], cases[-1]["statements"])

    rows = np.load("tests/fixtures/photo_rows_digitized.npy")
    np.round(rows * UNITS_PER_MV).astype("<i2").tofile(args.out / "cases" / "photo.bin")
    cases.insert(0, {"id": "photo", "title": "Phone photo of a printout", "kind": "digitized", "record": 18238,
                     "age": 66, "sex": "Female", "labels": ["MI"], "statements": ["AMI", "PVC", "SR"],
                     "fold": 6, "referenceScores": None})
    (args.out / "cases" / "index.json").write_text(json.dumps(cases, indent=1))

    metrics = json.loads(Path("results/metrics.json").read_text())
    history = [json.loads(line) for line in Path("results/history.jsonl").read_text().splitlines()]
    (args.out / "data" / "model.json").write_text(json.dumps({
        "classes": CLASSES, "thresholds": clf.thresholds, "records": metrics["records"],
        "test": metrics["test"][f"seed_{metrics['shipped_seed']}"], "seeds": metrics["test_macro_auroc_all_seeds"],
        "scaling": metrics["validation_scaling_comparison"], "v1": json.loads(Path("results/baseline_v1.json").read_text()),
        "history": history}, separators=(",", ":")))

    # Reference values for the TypeScript tests.
    from cardiovision.quality import consistency
    from cardiovision.rhythm import detect_beats
    from cardiovision.signals import LEADS
    fixture = {}
    for case in cases:
        data = np.fromfile(args.out / "cases" / f"{case['id']}.bin", "<i2").astype(np.float32) / UNITS_PER_MV
        if case["kind"] == "recording":
            full = data.reshape(12, 5000)
            leads = {n: full[i, q * QUARTER:(q + 1) * QUARTER] for i, (n, q) in enumerate(zip(LEADS, LEAD_QUARTER))}
            strip = full[1]
        else:
            r = data.reshape(4, 5000)
            leads = {n: r[i % 3, q * QUARTER:(q + 1) * QUARTER] for i, (n, q) in enumerate(zip(LEADS, LEAD_QUARTER))}
            strip = r[3]
        from cardiovision.signals import from_digitized
        x = from_digitized(leads, strip)
        s, _, _ = session.run(None, {"millivolts": x.numpy()})
        fixture[case["id"]] = {"beats": detect_beats(strip).tolist(), "scores": s[0].tolist(),
                               "input": x[0, :, ::500].tolist(),
                               "checks": [[c.mismatch_mv, c.at_seconds] for c in consistency(leads, strip)]}
    target = args.out.parent / "tests"
    target.mkdir(exist_ok=True)
    (target / "reference.json").write_text(json.dumps(fixture))


if __name__ == "__main__":
    main()
