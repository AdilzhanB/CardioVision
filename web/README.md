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

| Folder | Contents |
|---|---|
| `lib/` | Signal maths, beat detection, checks, model worker, window state |
| `apps/` | One file per window |
| `components/` | Desktop, windows, 3D heart |
| `public/model/` | Classifier exported by `training/export_web.py` |
| `public/cases/` | Example ECGs from the PTB-XL test fold, plus one phone photo |

`training/export_web.py` rebuilds the model, examples, case map and test reference values. It
stops if the browser model's scores differ from the trained model's by more than 0.01.

3D heart: Visible Human female heart, Human Reference Atlas, HuBMAP, CC BY 4.0, compressed.
ECG data: PTB-XL 1.0.3, CC BY 4.0.
