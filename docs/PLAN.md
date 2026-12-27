# CardioVision-FM: plan to the Infomatrix final

## 1. Audit results

| # | Finding | Severity | Fix |
|---|---|---|---|
| 1 | All of Module A is public Kaggle code: 29 of 31 files are identical to Takashi Someya's 2nd-place repo, and every substantive line of the other two (`stage0.py`, `stage1.py`) is in hengck23's code. The weights in the inference notebook are theirs too. The paper credits neither. | **Can disqualify** | Done in CREDITS.md; the paper still needs it. Credit both, and move the novelty claim to your own work |
| 2 | 23.37 / 23.27 dB are Someya's public / private Kaggle scores, not results you measured on PTB-XL validation | **Can disqualify** | Attribute them, and report your own measurements |
| 3 | A real Gemini API key is written in the inference notebook | High | Removed locally; still has to be revoked, and removed on Kaggle |
| 4 | Module B's EMA never updated batch norm | High | Fixed in `training/train.py`; needs retraining |
| 5 | Module B's split goes by row, not by patient | High | Fixed: folds 1-8 / 9 / 10 |
| 6 | Module B trains on 10 s leads, but inference feeds it 2.5 s leads tiled to 10 s | High | Fixed: trains on and reports both layouts |
| 7 | Reports show a made-up patient by default (age 56, male) | High | Fixed in `cardiovision/report.py` |
| 8 | The paper says weighted-mean decoding; the notebook uses integer Viterbi, which loses sub-pixel precision | Medium | Measure both, keep the winner, update the paper |
| 9 | The paper says Gemini 1.5 Pro; the code calls `gemini-3.5-flash` | Medium | Match the paper to the code |
| 10 | The "attention map" is token similarity, not attention; "CWT" is a spectrogram | Medium | Rename |
| 11 | The paper claims arrhythmia detection, but the 5 classes contain no rhythm class | Medium | Remove the claim |
| 12 | "< 10 s" and "> 0.85 AUROC" have no saved log | Medium | Re-measure and save |

**Licences:** Someya's code is Apache 2.0, so you may reuse it if you keep the licence and credit him. Kaggle lists the licence of both weight sets as "unknown": ask both authors for written permission before the public site uses them, or train your own Stage 2.

## 2. What you can honestly claim as yours

"We made competition-grade ECG digitization usable from a phone, and measured whether the diagnosis survives it."

1. A classifier trained for the paper layout (2.5 s per lead), compared with a standard 10 s one.
2. An end-to-end test: AUROC on original signals vs. signals recovered from photos.
3. A real phone-photo test set, with failure rates by glare, folds and angle.
4. Quality control that refuses bad photos instead of guessing.
5. The working product for clinics.

## 3. Website

Flow: **camera -> live framing guide -> quality check -> digitize -> review -> export**

| Must have | Then add | Leave out |
|---|---|---|
| Phone camera and upload, corner adjustment | Kazakh / Russian / English | User accounts |
| Recovered trace overlaid on the photo | Offline capture queue | Automatic diagnosis wording |
| Zoomable 12-lead viewer with calipers (ms, mV) | Side-by-side ECG comparison | Storing patient photos by default |
| Per-lead confidence, "retake" prompts | FHIR export | |
| Export to CSV, WFDB and PDF | Optional AI summary, off by default | |

Every result is labelled "research prototype, not a diagnosis". Mask patient names before anything reaches Gemini.

## 4. Deployment

| Part | Choice | Why |
|---|---|---|
| Frontend | Next.js PWA on Vercel | Camera needs HTTPS; installs like an app |
| Inference | FastAPI on Modal, T4 GPU, scale to zero | About $0.59/h only while running; $30/month free credit on the Starter plan |
| Files | Processed in memory, deleted after the response | Privacy |
| Final-day backup | Same Docker image on a laptop or a Vast GPU | The rules need it to run on your local or remote server |

- Load models once at container start. The notebook reloads all of them for every image.
- Serve one or two Stage 2 models, not the six-model ensemble with flips; measure the SNR lost.
- Keep one container warm only during judging.

## 5. Schedule

2027 dates are not published in anything I found. The 2026 final was in March, so confirm the registration deadline first.

| Week | Work | Done when |
|---|---|---|
| 1 | Revoke key, credit sources, retrain Module B | Metrics saved with confidence intervals |
| 2 | End-to-end evaluation, decoder and ensemble-size tests | One results table replaces the old claims |
| 3-4 | Inference API on Modal | A phone photo returns 12 leads |
| 5-6 | Website | Works on a real iPhone and Android |
| 7 | 50+ phone photos, feedback from 2-3 doctors | Failure table and quotes |
| 8 | English paper, video, public GitHub | Registration submitted |
| 9+ | Stand, brochure, code-defence practice | Both of you can explain every file |

## 6. Infomatrix checklist (2026 rules, AI Programming section)

- [ ] Documentation in **English**, 5-10 pages
- [ ] YouTube video
- [ ] **Public GitHub repository** (judges can find the original of Module A, so credit it)
- [ ] Runs on your local or remote server; you can explain the code
- [ ] Stand up to 165x125 cm, brochure, a 5-minute and a 10-minute talk
- [ ] Changed since any earlier competition; unchanged projects are not accepted
- [ ] One mentor per project (the paper lists two)

## Sources

- Someya's training code: https://github.com/someya-takashi/physionet-image-digitization
- Stage 0-1: https://www.kaggle.com/datasets/hengck23/hengck23-demo-submit-physionet
- 2026 rules: https://docs.google.com/document/d/e/2PACX-1vQwZP6VLBPoFx0ZhbQh228mtYbLgeSKd4bBW0g3ctcWehVFachK00Fu5EhGX4x2CRohNX1AP-XVwOIK/pub
- Modal pricing: https://modal.com/pricing
