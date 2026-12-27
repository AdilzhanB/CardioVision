# Credits

| Part | Author | Status |
|---|---|---|
| `module_a/` training code, Stage 2 architecture and weights | Takashi Someya, 2nd place, PhysioNet ECG Image Digitization (Kaggle) | Code is Apache 2.0; weights used with permission |
| `module_a/stage0.py`, `module_a/stage1.py`, Stage 0-1 weights | hengck23 | Used with permission |
| 23.37 dB (public) and 23.27 dB (private) SNR | Takashi Someya's competition scores | **Not measured by this project** |
| PTB-XL dataset | Wagner et al., 2020, PhysioNet | CC BY 4.0 |

Permission from both weight authors was obtained by the CardioVision-FM team, who keep the correspondence.

## Our own work

- Paper-contour front end, Viterbi signal tracer and lead splitting (`cardiovision/digitize.py`)
- Module B classifier trained for the printed 3x4 layout (`training/`)
- Trace self-consistency checks, beat detection and the report (`cardiovision/`)

## Website

| Part | Source | Licence |
|---|---|---|
| 3D heart | Visible Human female heart, Human Reference Atlas, HuBMAP | CC BY 4.0, compressed and recoloured |
| Example ECGs and case map | PTB-XL 1.0.3 | CC BY 4.0 |
| Fonts and icons | Golos Text, Phosphor Icons | OFL 1.1, MIT |
| Libraries | Next.js, React Three Fiber, drei, Motion, cmdk, Zustand, ONNX Runtime Web | MIT |
