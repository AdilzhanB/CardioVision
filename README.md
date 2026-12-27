# CardioVision-FM

Turns a phone photo of a paper 12-lead ECG into a digital signal, scores it for five
diagnostic groups, and shows which part of the trace the score came from.

**Research prototype. Not a medical device and not a diagnosis.**

> Module A, the digitizer, is the work of Takashi Someya and hengck23. See [CREDITS.md](CREDITS.md).

| Module | What it does | Whose work |
|---|---|---|
| A | Photo -> straightened page -> 12-lead signal | Someya, hengck23; our front end and tracer |
| B | Signal -> NORM, MI, STTC, CD, HYP scores | Ours |
| C | Report: trace, Grad-CAM, beat intervals, quality warnings | Ours |
| D | Optional text summary by Gemini, off by default, numbers only | Ours |

## Layout

```
cardiovision/   inference package (signals, model, digitize, rhythm, quality, explain, report)
training/       Module B data, training, metrics and GPU run script
tests/          pytest suite, including the project's own test photo
module_a/       third-party digitizer training code, unmodified
notebooks/      original Kaggle inference notebook
legacy/         superseded v1 code, kept for comparison
weights/        checkpoints (not in git)
```

## Use

```bash
pip install -r requirements.txt
pytest
python -m training.train --root data/ptbxl --out runs/module_b   # downloads PTB-XL itself
```

## Results

Filled in from `runs/module_b/metrics.json` after training. SNR figures of the digitizer will be
reported only once measured by us.

Beat detection, MIT-BIH, 10 s strips, 22 held-out recordings: sensitivity 99.8%, precision 98.6%
(the original peak finder: 99.6% and 50.3%).
