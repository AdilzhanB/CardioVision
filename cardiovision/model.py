"""Module B: 1D ResNet + Transformer classifier for the five PTB-XL superclasses."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import torch
from torch import nn

from .signals import CLASSES

TOKENS = 157  # temporal length after the backbone for a 5000-sample input


class ResBlock1D(nn.Module):
    def __init__(self, c_in: int, c_out: int, stride: int = 1):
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

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out = self.relu(self.bn1(self.conv1(x)))
        return self.relu(self.bn2(self.conv2(out)) + self.downsample(x))


class CardioVisionNet(nn.Module):
    """Parameter names match the original release, so old checkpoints still load."""

    def __init__(self, num_classes: int = len(CLASSES), dropout: float = 0.2):
        super().__init__()
        self.stem = nn.Sequential(
            nn.Conv1d(12, 64, 15, stride=2, padding=7, bias=False),
            nn.BatchNorm1d(64), nn.ReLU(inplace=True), nn.MaxPool1d(3, stride=2, padding=1))
        self.layer1 = ResBlock1D(64, 128, 2)
        self.layer2 = ResBlock1D(128, 256, 2)
        self.layer3 = ResBlock1D(256, 512, 2)
        self.pos_encoder = nn.Parameter(0.02 * torch.randn(1, 512, TOKENS))
        layer = nn.TransformerEncoderLayer(512, 8, 1024, dropout=dropout, batch_first=True)
        self.transformer = nn.TransformerEncoder(layer, num_layers=2)
        self.dropout = nn.Dropout(dropout)
        self.fc = nn.Linear(512, num_classes)

    def features(self, x: torch.Tensor) -> torch.Tensor:
        return self.layer3(self.layer2(self.layer1(self.stem(x))))

    def classify(self, features: torch.Tensor) -> torch.Tensor:
        tokens = self.transformer((features + self.pos_encoder).transpose(1, 2))
        return self.fc(self.dropout(tokens.mean(1)))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.classify(self.features(x))


@dataclass
class Classifier:
    """Trained network plus everything needed to interpret its output."""
    net: CardioVisionNet
    normalisation: str
    thresholds: dict[str, float] = field(default_factory=dict)
    metadata: dict = field(default_factory=dict)


def load_classifier(path: str | Path, device: torch.device | str = "cpu") -> Classifier:
    payload = torch.load(path, map_location=device, weights_only=True)
    if "state_dict" not in payload:
        raise ValueError(f"{path} is a v1 checkpoint without batch-norm statistics; use a v2 one")
    net = CardioVisionNet().to(device).eval()
    net.load_state_dict(payload["state_dict"])
    return Classifier(net, payload["normalisation"], payload["thresholds"], payload["metadata"])
