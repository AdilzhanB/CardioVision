"""Module D: optional plain-language summary by Gemini. Off unless explicitly enabled.

Only numbers leave the machine: no photo, name, ID, age or sex.
"""
from __future__ import annotations

import json
import os
from collections.abc import Mapping, Sequence

from .rhythm import RhythmSummary

DEFAULT_MODEL = "gemini-3.5-flash"
PROMPT = """You are describing the output of a research ECG prototype to a clinician.
Use only the JSON below. Do not add findings, diagnoses or treatment advice that it does not contain.
State that the scores are not a diagnosis. If quality_warnings is not empty, mention them first.
Write at most 120 words.

{payload}"""


def build_payload(scores: Mapping[str, float], thresholds: Mapping[str, float],
                  rhythm: RhythmSummary, quality_warnings: Sequence[str]) -> dict:
    return {
        "scores": {k: round(v, 2) for k, v in scores.items()},
        "decision_thresholds": {k: round(v, 2) for k, v in thresholds.items()},
        "beats_in_10_s": len(rhythm.peaks),
        "mean_heart_rate_bpm": None if rhythm.heart_rate_bpm is None else round(rhythm.heart_rate_bpm),
        "rr_intervals_ms": [round(float(v)) for v in rhythm.rr_ms],
        "quality_warnings": list(quality_warnings),
    }


def summarise(payload: dict, model: str = DEFAULT_MODEL) -> str:
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise RuntimeError("Set GEMINI_API_KEY to enable the optional summary")
    from google import genai
    response = genai.Client(api_key=key).models.generate_content(
        model=model, contents=PROMPT.format(payload=json.dumps(payload, indent=2)))
    return response.text
