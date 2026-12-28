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
results/        metrics and an example report
weights/        checkpoints (not in git)
web/            website
server/         photo tracing service
supabase/       database schema for optional accounts
```

## Use

```bash
pip install -r requirements.txt
pytest
python -m training.train --root data/ptbxl --out runs/module_b   # downloads PTB-XL itself
```

## Results

Module B, PTB-XL official test fold (2,158 records, no patient shared with training), macro AUROC.
Raw numbers are in `results/`.

| Input | v2, mean of 3 seeds | Shipped seed (95% CI) | v1 checkpoint |
|---|---|---|---|
| Simulated 3x4 printout | **0.915** | 0.915 (0.907-0.923) | 0.705 |
| Full 10 s recording | **0.929** | 0.930 (0.922-0.936) | 0.828 |

What these numbers do not show:

- **Photos.** The 3x4 input is cut from clean PTB-XL signals. Accuracy after digitizing a real photo
  is not measured yet.
- **Scans and screenshots** take a second route, `cardiovision/flat.py`, which follows the ink without a
  network. On 64 sheets drawn from PTB-XL recordings in varied styles it read all of them: the median lead
  correlates 0.98 with the true signal and waves keep 96% of their height. On 56 more, 96% of the yes/no
  calls equal those from the true signal. These sheets are simulated and clean. Rows whose waves overlap
  can still be mixed up, and a black grid as dark as the trace is refused.
- **The cause of the v1 gap.** v1 had a batch-norm bug, and its split, loss, scaling and augmentation
  also differ. v1 had also trained on part of this test fold.
- **Half-gain printouts (5 mm/mV).** The digitizer assumes 10 mm/mV.

Millivolt input beat per-lead z-scoring on validation, 0.920 against 0.900, one seed each.

The example report uses PTB-XL record 18238, which is in the training folds. It demonstrates the
report, not accuracy.

Beat detection, MIT-BIH, 10 s strips, 22 held-out recordings: sensitivity 99.8%, precision 98.6%
(the original peak finder: 99.6% and 50.3%).

## Website

[web/](web/README.md) is a TypeScript site with a page for each question about an ECG. The classifier runs in the
browser, and its scores match Python on all nine example ECGs. Photo tracing runs in
[server/](server/app.py), one to two minutes per photo on a laptop CPU or about 10 to 30 seconds on
[Modal](server/modal_app.py).

It also measures intervals and axis, compares two ECGs, simulates damage, shows what a threshold
means for 1,000 people and has a practice mode. Measurement checks: [results/measurements.json](results/measurements.json).
