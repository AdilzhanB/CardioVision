# CardioVision website

Live at https://cardiovision-virid.vercel.app

A website for reading a paper ECG. The classifier runs inside the browser.
Only photo tracing needs a server.

```
npm install
npm run dev          # http://localhost:3000
npm test             # signal code against Python, and the database access rules
```

Photo tracing, from the repository root, with the weights in `weights/digitizer/`:

```
python -m uvicorn server.app:app --port 8600
```

A deployed site reads the service address from `DIGITIZER_URL`. Without it, everything except
photo tracing works.

## Deploy

1. Tracing service, from the repository root: `modal deploy -m server.modal_app`. It runs on a T4 GPU that shuts
   down after a minute without photos. Set a workspace budget in Modal first.
2. Its key: `modal workspace proxy-tokens create`, then `modal workspace proxy-tokens allow <token id> main`.
   A new token opens nothing until it is allowed.
3. Site, from `web/`: `vercel deploy --prod`, with the variables in `.env.example` set in the Vercel project.
   With `DIGITIZER_KEY` set, only signed-in readers can trace.

The same photo took 119 s on a laptop CPU, about 25 s on a cold T4 and 7 s on a warm one. The traces match
to 46 dB or better. A scan or screenshot that shows no paper edge is read by `cardiovision/flat.py` instead.

## Pages

| Page | Question it answers |
|---|---|
| `/upload` | Drop, choose, paste or photograph an ECG; check the photo; trace it |
| `/library` | Your saved ECGs and 11 examples |
| `/ecg/<id>` | What does the page say, and does it agree with itself? |
| `/ecg/<id>/measure`, `rhythm` | PR, QRS, QTc and axis with markers you can drag; time between beats |
| `/ecg/<id>/why`, `similar` | Why did the model give this score, and which recordings look alike to it? |
| `/ecg/<id>/compare` | What changed since an earlier ECG? |
| `/ecg/<id>/stress` | Which damage changes the answer? |
| `/ecg/<id>/report` | Print and export |
| `/practice` | 60 test ECGs, you against the model |
| `/screening` | What does a threshold mean for 1,000 people? |
| `/accuracy` | How well was it tested, and what was not? |
| `/sign-in`, `/sign-up`, `/reset-password` | Account pages without the navbar. A chart recorder draws a beat for every key pressed |

Design rules: white page, black data, grey context. Red marks the one thing to look at.
Each page has one main action. Extra detail opens on request, and an ECG is read in four steps: Result, Measure, Explain, Report.

## Accounts (optional)

Without the two Supabase values the site has no accounts and saved ECGs stay in the browser (IndexedDB).
With them, signed-in readers keep ECGs and practice answers in their account.

1. Create a Supabase project and run `supabase/migrations/*.sql` on it.
2. Copy `.env.example` to `.env.local` and fill in the URL and the publishable key. Never use the secret key here.
3. In Authentication, URL Configuration, set the site address and allow `<site>/auth/confirm**` as a redirect
   (the `**` matters: the links end in `?next=...`). For local work the site is `http://localhost:3000`.
4. Add your own SMTP server before real sign-ups. The built-in email reaches only members of the project's organization.

Every table and the private `ecgs` bucket allow access only to the owner. `tests/access.test.ts` checks this on an
in-memory Postgres.

The interval, axis and arm-swap code is scored against PTB-XL labels on the test fold by
`node tests/measure.eval.ts <folder> ../results/measurements.json`. Copy the result to `public/data/`.
Its QT is the least certain value: only 11 test ECGs are labelled long QT.

| Folder | Contents |
|---|---|
| `lib/` | Signal maths, beat detection, checks, model worker, saved ECGs |
| `app/` | Routes |
| `views/` | One file per page |
| `components/` | Navbar, reader, player, charts, 3D heart |
| `public/model/` | Classifier exported by `training/export_web.py` |
| `public/practice/` | 60 test ECGs, 12 per class, drawn with a fixed random seed |
| `public/cases/` | Example ECGs from the PTB-XL test fold, plus one phone photo |

`training/export_web.py` rebuilds the model, examples, case map and test reference values.
Then `training/export_lab.py` rebuilds the practice, screening and paired data, and
`node scripts/previews.ts` redraws the small traces and the figures on Home. The first
stops if the browser model's scores differ from the trained model's by more than 0.01.

3D heart: Visible Human female heart, Human Reference Atlas, HuBMAP, CC BY 4.0, compressed.
ECG data: PTB-XL 1.0.3, CC BY 4.0.
