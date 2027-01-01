# EStyle Farbpass

The PWA is a Hugo site. GitHub Pages serves it at [https://eskyna.de/app](https://eskyna.de/app).

Photos stay on the device until the color pass is submitted. A Cloudflare Worker then issues short-lived upload URLs, the files go straight to a private R2 bucket, and a row in Supabase is the queue. The app keeps polling that row. When the home machine has finished, the app downloads the package once and keeps it in the browser, so it still opens after R2 deletes the copy.

## Pages

Publish this repository as a GitHub Pages **project site** named `app`, with the source set to **GitHub Actions**. The organization site keeps the custom domain `eskyna.de`, which makes this project available at `https://eskyna.de/app`. Do not add a `CNAME` file in this repository.

Repository secrets, baked into the public page at build time (the anon key is meant to be public; row level security limits it):

- `ESTYLE_SUPABASE_URL`
- `ESTYLE_SUPABASE_ANON_KEY`
- `ESTYLE_WORKER_URL` — origin of the worker, without a trailing path

The service-role key and the R2 secret never go in GitHub.

Local check:

```bash
hugo server --baseURL http://127.0.0.1:1313/app/ --bind 127.0.0.1
```

## Cloudflare

1. Create a private R2 bucket `estyle-data` with EU jurisdiction. No public listing.
2. Apply `cloudflare/r2-cors.json` so `https://eskyna.de` can `PUT` and `GET`.
3. Apply `cloudflare/r2-lifecycle.json`. Objects under `results/` are removed after 14 days. Abandoned `inputs/` are removed after 2 days; a successful job deletes its inputs immediately.
4. Create an R2 API token that can read and write this bucket.
5. For an EU-jurisdiction bucket, set `R2_JURISDICTION = "eu"` in the `[vars]` section of `cloudflare/worker/wrangler.toml` and `R2_JURISDICTION=eu` in the home worker environment. Both workers must use the same jurisdiction, account, and bucket. Leave the jurisdiction unset for a bucket without jurisdiction restrictions. A location hint such as Western Europe is not an EU jurisdiction.
6. From `cloudflare/worker`:

```bash
npm install
npx wrangler secret put R2_ACCOUNT_ID
npx wrangler secret put R2_ACCESS_KEY_ID
npx wrangler secret put R2_SECRET_ACCESS_KEY
npx wrangler deploy
```

`POST /create-upload-urls` returns a job id and PUT URLs that expire after 10 minutes. The signed header is `Content-Type`. `POST /create-download-urls` does the same for `results/<job_id>/`. Both are rate-limited and only answer `https://eskyna.de`.

Photos are uploaded unchanged as JPEG, PNG, or WebP, at most 25 MB, so the original metadata stays in the file. Short videos and the Lichtfoto zip are accepted as well, because the PWA records them.

## Supabase

Create the project in **eu-central-1** and run `supabase/color_jobs.sql`.

`anon` may insert a `pending` row and may read a single job through `color_job(uuid)`. It cannot list, update, or delete. The home worker uses the `service_role` key.

## Home worker

On the machine that builds the color pass:

```bash
cd home-worker
python3 -m pip install -r requirements.txt
set -a && source .env && set +a
python3 worker.py
```

`.env.example` lists the variables. Leave `ESTYLE_ANALYSE_CMD` empty to use `home-worker/estyle-karussell-0.2.0`. Before starting the worker, run `./estyle-karussell-0.2.0/installieren.sh` from `home-worker` (Python 3.11 or newer; `ffmpeg` for the video). The worker checks that the package is importable before polling. The queue then calls `analysiere.sh` with the input folder and an empty output folder. The input directory contains the uploaded files and a `meta.json` with the optional first name. The command exits 0 and writes `data.json` (or `pass.json`) plus the images and the video. A custom `ESTYLE_ANALYSE_CMD` is called the same way, `<command> <input-dir> <output-dir>`.

Use `python3 worker.py --help` for options, or `python3 worker.py --once` to process at most one job. A missing R2 input is logged with its bucket and key; check the account, bucket, jurisdiction, and whether the input has expired (the lifecycle rule deletes inputs after two days). A failed job is marked `error`; resubmit it through the app if its inputs are gone.

While a job is processing, the worker logs download, analysis, and upload stages and a status message every 30 seconds. The periodic message indicates that processing has not finished, not a percentage or a guarantee of progress.

If polling Supabase fails due to a connection error, timeout, or HTTP 5xx response, the worker logs the error and retries after `POLL_SECONDS` (15 seconds by default), including with `--once`. Other HTTP errors and certificate verification failures still stop the worker. This retry applies to queue polling, not to job processing or status updates.

`data.json` is what the PWA draws. `home-worker/data.example.json` is the shape: `status` is `entwurf` or `retake`, and every image path is relative to that folder (`portrait.webp`, `karussell/01_beispiel.webp`, `film.mp4`, and the paths inside `zusammenfassung`). A retake needs no gallery, only `gruende`.

The worker uploads that folder to `results/<job_id>/`, stores the file list in `result_manifest`, sets `status` to `done`, and deletes `inputs/<job_id>/`. `ESTYLE_MAIL_CMD`, when set, is called as `<command> <email> <job_id>` after that.
