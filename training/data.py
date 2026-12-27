"""PTB-XL download and loading.

Records are streamed from PhysioNet's public S3 bucket straight into one int16 array, so no
credentials and no 43,000 small files are needed.

    python -m training.data --root data/ptbxl
"""
from __future__ import annotations

import argparse
import ast
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd
import requests
from requests.adapters import HTTPAdapter
from urllib3.util import Retry

from cardiovision.signals import CLASSES, SIGNAL_LENGTH

BASE_URL = "https://physionet-open.s3.amazonaws.com/ptb-xl/1.0.3/"
RECORD_BYTES = SIGNAL_LENGTH * 12 * 2
UNITS_PER_MV = 1000
HEADER_SAMPLE = 200
_local = threading.local()


@dataclass(frozen=True)
class PTBXL:
    signals: np.ndarray   # (N, 12, 5000) int16, microvolts
    labels: np.ndarray    # (N, 5) float32
    folds: np.ndarray     # official patient-disjoint folds, 1..10
    patients: np.ndarray


def _get(path: str) -> bytes:
    if not hasattr(_local, "session"):
        _local.session = requests.Session()
        retry = Retry(total=6, backoff_factor=0.5, status_forcelist=(429, 500, 502, 503, 504))
        _local.session.mount("https://", HTTPAdapter(max_retries=retry))
    response = _local.session.get(BASE_URL + path, timeout=30)
    response.raise_for_status()
    return response.content


def load_metadata(root: Path) -> tuple[pd.DataFrame, np.ndarray]:
    """Records with at least one diagnostic superclass, and their multi-hot labels."""
    for name in ("ptbxl_database.csv", "scp_statements.csv"):
        if not (root / name).exists():
            (root / name).write_bytes(_get(name))
    df = pd.read_csv(root / "ptbxl_database.csv", index_col="ecg_id").sort_index()
    statements = pd.read_csv(root / "scp_statements.csv", index_col=0)
    to_class = statements[statements.diagnostic == 1.0].diagnostic_class.to_dict()
    labels = np.zeros((len(df), len(CLASSES)), np.float32)
    for row, codes in enumerate(df.scp_codes.map(ast.literal_eval)):
        for code in codes:
            if to_class.get(code) in CLASSES:
                labels[row, CLASSES.index(to_class[code])] = 1
    keep = labels.any(1)
    return df[keep], labels[keep]


def _check_headers(paths: list[str], pool: ThreadPoolExecutor) -> None:
    """The raw files are only valid as microvolts if every channel has gain 1000/mV, offset 0."""
    for text in pool.map(lambda p: _get(p + ".hea").decode(), paths):
        first, *channels = [line for line in text.splitlines() if line and line[0] != "#"]
        if first.split()[1:4] != ["12", "500", str(SIGNAL_LENGTH)]:
            raise ValueError(f"unexpected header: {first}")
        for line in channels:
            fields = line.split()
            if fields[1] != "16" or not fields[2].startswith(f"{UNITS_PER_MV}.0(0)/mV"):
                raise ValueError(f"unexpected channel format: {line}")


def download(root: Path, limit: int | None = None, workers: int = 96) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    target = root / (f"signals_{limit}.npy" if limit else "signals.npy")
    if target.exists():
        return target
    df, _ = load_metadata(root)
    paths = df.filename_hr.tolist()[:limit]
    signals = np.zeros((len(paths), 12, SIGNAL_LENGTH), np.int16)
    done, start = 0, time.time()

    def fetch(i: int) -> None:
        raw = _get(paths[i] + ".dat")
        if len(raw) != RECORD_BYTES:
            raise ValueError(f"{paths[i]}: {len(raw)} bytes, expected {RECORD_BYTES}")
        record = np.frombuffer(raw, "<i2").reshape(SIGNAL_LENGTH, 12).T
        signals[i] = np.where(record == -32768, 0, record)  # -32768 marks a missing sample

    with ThreadPoolExecutor(workers) as pool:
        rng = np.random.default_rng(0)
        chosen = rng.choice(len(paths), min(HEADER_SAMPLE, len(paths)), replace=False)
        _check_headers([paths[i] for i in chosen], pool)
        for _ in pool.map(fetch, range(len(paths))):
            done += 1
            if done % 4000 == 0:
                print(f"downloaded {done}/{len(paths)} in {time.time() - start:.0f}s", flush=True)
    partial = target.with_suffix(".tmp.npy")
    np.save(partial, signals)
    partial.replace(target)
    return target


def load(root: Path, limit: int | None = None) -> PTBXL:
    path = download(root, limit)
    df, labels = load_metadata(root)
    df, labels = df.iloc[:limit], labels[:limit]
    signals = np.load(path)
    if len(signals) != len(df):
        raise ValueError(f"{path} has {len(signals)} records, metadata has {len(df)}; delete it and retry")
    return PTBXL(signals, labels, df.strat_fold.to_numpy(), df.patient_id.to_numpy())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path("data/ptbxl"))
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()
    print(download(args.root, args.limit))
