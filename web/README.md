# CardioVision workspace

A desktop-style website for reading a paper ECG. The classifier runs inside the browser.
Only photo tracing needs a server.

```
npm install --legacy-peer-deps
npm run dev          # http://localhost:3000
npm test             # TypeScript signal code against the Python reference values
```

Photo tracing, from the repository root, with the weights in `weights/digitizer/`:

```
python -m uvicorn server.app:app --port 8600
```

A deployed site reads the service address from `DIGITIZER_URL`. Without it, everything except
photo tracing works.

## Windows

| Window | Question it answers |
|---|---|
| ECG, Findings, Rhythm, Trace check | What does the page say, and does it agree with itself? |
| Measure | PR, QRS, QTc and axis, with markers you can drag |
| Compare | What changed since an earlier ECG? |
| Evidence, Heart, Case map, Inside | Why did the model give this score? |
| What if | Which damage changes the answer: noise, wander, wrong scale or speed, a lost lead, exchanged arm electrodes |
| Screening | What does a threshold mean for 1,000 people? |
| Practice | 60 test ECGs, you against the model |
| Track record, Report | How well was it tested? Print and export |

ECGs saved from the Open window stay in this browser (IndexedDB). The tour starts from the desktop or Ctrl+K.

The interval, axis and arm-swap code is scored against PTB-XL labels on the test fold by
`node tests/measure.eval.ts <folder> ../results/measurements.json`. Copy the result to `public/data/`.
Its QT is the least certain value: only 11 test ECGs are labelled long QT.

| Folder | Contents |
|---|---|
| `lib/` | Signal maths, beat detection, checks, model worker, window state |
| `apps/` | One file per window |
| `components/` | Desktop, windows, 3D heart |
| `public/model/` | Classifier exported by `training/export_web.py` |
| `public/practice/` | 60 test ECGs, 12 per class, drawn with a fixed random seed |
| `public/cases/` | Example ECGs from the PTB-XL test fold, plus one phone photo |

`training/export_web.py` rebuilds the model, examples, case map and test reference values.
Then `training/export_lab.py` rebuilds the practice, screening and paired data. The first
stops if the browser model's scores differ from the trained model's by more than 0.01.

3D heart: Visible Human female heart, Human Reference Atlas, HuBMAP, CC BY 4.0, compressed.
ECG data: PTB-XL 1.0.3, CC BY 4.0.
