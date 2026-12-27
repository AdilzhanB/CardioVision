"""Module B v2: PTB-XL 5-superclass classifier.

Fixes vs train.py:
  1. EMA now copies BatchNorm buffers (v1 left them at mean=0, var=1).
  2. Patient-safe split: strat_fold 1-8 train / 9 val / 10 test (v1 split by row order).
  3. Trains on printed-ECG-style input too (2.5 s per lead, tiled), which is what inference feeds it.
  4. Test fold is scored once, with the checkpoint chosen on val.

  python train_v2.py --data /path/to/ptb-xl            # full run
  python train_v2.py --smoke                           # synthetic data, CPU, seconds
"""
import argparse, ast, json, os
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from sklearn.metrics import roc_auc_score

CLASSES = ["NORM", "MI", "STTC", "CD", "HYP"]
SIG_LEN = 5000
# Column (2.5 s quarter) in which each lead is printed on a 3x4 sheet.
LEAD_QUARTER = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3]
RHYTHM_LEAD = 1  # lead II has the full 10 s strip


class ResBlock1D(nn.Module):
    def __init__(self, c_in, c_out, stride=1):
        super().__init__()
        self.conv1 = nn.Conv1d(c_in, c_out, 7, stride=stride, padding=3, bias=False)
        self.bn1 = nn.BatchNorm1d(c_out)
        self.relu = nn.ReLU(inplace=True)
        self.conv2 = nn.Conv1d(c_out, c_out, 7, padding=3, bias=False)
        self.bn2 = nn.BatchNorm1d(c_out)
        self.downsample = nn.Sequential()
        if stride != 1 or c_in != c_out:
            self.downsample = nn.Sequential(
                nn.Conv1d(c_in, c_out, 1, stride=stride, bias=False), nn.BatchNorm1d(c_out))

    def forward(self, x):
        out = self.relu(self.bn1(self.conv1(x)))
        out = self.bn2(self.conv2(out))
        return self.relu(out + self.downsample(x))


class CardioVisionNet(nn.Module):
    """Same architecture and state_dict keys as v1, so inference code needs no change."""

    def __init__(self, num_classes=5):
        super().__init__()
        self.stem = nn.Sequential(
            nn.Conv1d(12, 64, 15, stride=2, padding=7, bias=False),
            nn.BatchNorm1d(64), nn.ReLU(inplace=True), nn.MaxPool1d(3, stride=2, padding=1))
        self.layer1 = ResBlock1D(64, 128, 2)
        self.layer2 = ResBlock1D(128, 256, 2)
        self.layer3 = ResBlock1D(256, 512, 2)
        self.pos_encoder = nn.Parameter(torch.randn(1, 512, 157))
        layer = nn.TransformerEncoderLayer(512, 8, 1024, dropout=0.2, batch_first=True)
        self.transformer = nn.TransformerEncoder(layer, num_layers=2)
        self.dropout = nn.Dropout(0.2)
        self.fc = nn.Linear(512, num_classes)

    def forward(self, x):
        f = self.layer3(self.layer2(self.layer1(self.stem(x))))
        t = self.transformer((f + self.pos_encoder).transpose(1, 2))
        return self.fc(self.dropout(t.mean(1)))


class ModelEMA:
    def __init__(self, model, decay=0.999):
        self.ema, self.decay, self.n = deepcopy(model).eval().requires_grad_(False), decay, 0

    @torch.no_grad()
    def update(self, model):
        self.n += 1
        d = min(self.decay, (1 + self.n) / (10 + self.n))
        for e, m in zip(self.ema.parameters(), model.parameters()):
            e.lerp_(m.detach(), 1 - d)
        for e, m in zip(self.ema.buffers(), model.buffers()):
            e.copy_(m)


def load_labels(root):
    df = pd.read_csv(os.path.join(root, "ptbxl_database.csv"), index_col="ecg_id").sort_index()
    scp = pd.read_csv(os.path.join(root, "scp_statements.csv"), index_col=0)
    to_class = scp[scp.diagnostic == 1.0].diagnostic_class.to_dict()
    Y = np.zeros((len(df), 5), np.float32)
    for i, codes in enumerate(df.scp_codes.map(ast.literal_eval)):
        for c in codes:
            if to_class.get(c) in CLASSES:
                Y[i, CLASSES.index(to_class[c])] = 1
    keep = Y.sum(1) > 0  # records with no diagnostic superclass are not "all negative"
    return df[keep], Y[keep]


def load_signals(root, df, cache):
    if os.path.exists(cache):
        X = np.load(cache)
        if len(X) == len(df):
            return X
    import wfdb
    X = np.zeros((len(df), 12, SIG_LEN), np.int16)

    def read(i):
        X[i] = np.clip(np.nan_to_num(wfdb.rdsamp(os.path.join(root, df.filename_hr.iloc[i]))[0].T) * 1000,
                       -32767, 32767)
    with ThreadPoolExecutor(16) as ex:
        list(ex.map(read, range(len(df))))
    np.save(cache, X)
    return X


def print_layout(x):
    """10 s x 12 leads -> what a 3x4 paper sheet keeps: 2.5 s per lead tiled, full lead II."""
    q = SIG_LEN // 4
    out = torch.stack([x[:, i, k * q:(k + 1) * q].repeat(1, 4) for i, k in enumerate(LEAD_QUARTER)], 1)
    out[:, RHYTHM_LEAD] = x[:, RHYTHM_LEAD]
    return out


def normalise(x):
    return (x - x.mean(2, keepdim=True)) / (x.std(2, keepdim=True) + 1e-8)


def augment(x):
    b, dev = len(x), x.device
    paper = torch.rand(b, device=dev) < 0.5
    if paper.any():
        x = x.clone()
        x[paper] = print_layout(x[paper])
    x = normalise(x)
    on = lambda p: (torch.rand(b, 1, 1, device=dev) < p).float()
    x = x + on(0.3) * 0.05 * torch.randn_like(x)
    t = torch.linspace(0, 10, SIG_LEN, device=dev)
    x = x + on(0.3) * 0.1 * torch.sin(t * torch.rand(b, 1, 1, device=dev) * 3)
    start = torch.randint(0, SIG_LEN - 500, (b, 1, 1), device=dev)
    pos = torch.arange(SIG_LEN, device=dev)
    masked = (pos >= start) & (pos < start + torch.randint(100, 500, (b, 1, 1), device=dev))
    return x * (1 - on(0.3) * masked.float())


@torch.no_grad()
def predict(model, X, idx, dev, paper, bs=256):
    out = []
    for j in idx.split(bs):
        x = X[j.to(X.device)].to(dev).float()
        x = normalise(print_layout(x) if paper else x)
        with torch.autocast(dev.type, enabled=dev.type == "cuda"):
            out.append(torch.sigmoid(model(x)).float().cpu())
    return torch.cat(out).numpy()


def macro(y, p):
    return float(roc_auc_score(y, p, average="macro"))


def patient_bootstrap(y, p, patients, n=500, seed=0):
    rng, ids = np.random.default_rng(seed), np.unique(patients)
    groups = {k: np.flatnonzero(patients == k) for k in ids}
    s = []
    for _ in range(n):
        j = np.concatenate([groups[k] for k in rng.choice(ids, len(ids))])
        if (y[j].min(0) == 0).all() and (y[j].max(0) == 1).all():
            s.append(macro(y[j], p[j]))
    return [float(v) for v in np.percentile(s, [2.5, 97.5])]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data")
    ap.add_argument("--out", default="out")
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--bs", type=int, default=128)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--smoke", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    torch.manual_seed(a.seed)
    np.random.seed(a.seed)
    dev = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    if a.smoke:
        n, a.epochs, a.bs = 120, 2, 16
        rng = np.random.default_rng(0)
        X = rng.integers(-1000, 1000, (n, 12, SIG_LEN)).astype(np.int16)
        Y = rng.integers(0, 2, (n, 5)).astype(np.float32)
        folds, patients = np.arange(n) % 10 + 1, np.arange(n)
    else:
        df, Y = load_labels(a.data)
        X = load_signals(a.data, df, os.path.join(a.out, "signals.npy"))
        folds, patients = df.strat_fold.values, df.patient_id.values

    tr, va, te = (torch.from_numpy(np.flatnonzero(m)) for m in (folds <= 8, folds == 9, folds == 10))
    sets = [set(patients[i.numpy()]) for i in (tr, va, te)]
    assert not (sets[0] & sets[1] or sets[0] & sets[2] or sets[1] & sets[2]), "patient overlap"
    print(f"train {len(tr)} val {len(va)} test {len(te)} | no patient overlap", flush=True)

    X = torch.from_numpy(X)
    if dev.type == "cuda" and torch.cuda.mem_get_info()[0] > 10e9:
        X = X.to(dev)
    Yt = torch.from_numpy(Y).to(dev)

    model = CardioVisionNet().to(dev)
    ema = ModelEMA(model)
    steps = len(tr) // a.bs
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=1e-2)
    sch = torch.optim.lr_scheduler.OneCycleLR(opt, a.lr, total_steps=steps * a.epochs, pct_start=0.3)
    scaler = torch.amp.GradScaler(enabled=dev.type == "cuda")
    loss_fn = nn.BCEWithLogitsLoss()  # unweighted keeps probabilities usable; AUROC ignores the threshold
    ckpt, best = os.path.join(a.out, "cardiovision_module_b_v2.pth"), -1.0

    for ep in range(a.epochs):
        model.train()
        perm, total = tr[torch.randperm(len(tr))], 0.0
        for s in range(steps):
            j = perm[s * a.bs:(s + 1) * a.bs]
            x = augment(X[j.to(X.device)].to(dev).float())
            with torch.autocast(dev.type, enabled=dev.type == "cuda"):
                loss = loss_fn(model(x), Yt[j.to(dev)])
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(opt)
            scaler.update()
            sch.step()
            ema.update(model)
            total += loss.item()
        full, paper = (macro(Y[va], predict(ema.ema, X, va, dev, p)) for p in (False, True))
        print(f"ep {ep + 1} loss {total / steps:.4f} val_auroc full {full:.4f} paper {paper:.4f}", flush=True)
        if (full + paper) / 2 > best:
            best = (full + paper) / 2
            torch.save(ema.ema.state_dict(), ckpt)

    net = CardioVisionNet().to(dev).eval()
    net.load_state_dict(torch.load(ckpt, map_location=dev, weights_only=True))
    assert net.stem[1].num_batches_tracked > 0 and net.stem[1].running_var.std() > 0, "EMA BatchNorm not updated"
    res = {"seed": a.seed, "n_test": len(te)}
    for name, p in (("full_10s", False), ("paper_layout", True)):
        P = predict(net, X, te, dev, p)
        res[name] = {"macro_auroc": macro(Y[te], P), "ci95": patient_bootstrap(Y[te], P, patients[te.numpy()]),
                     "per_class": dict(zip(CLASSES, map(float, roc_auc_score(Y[te], P, average=None))))}
    json.dump(res, open(os.path.join(a.out, "metrics.json"), "w"), indent=2)
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
