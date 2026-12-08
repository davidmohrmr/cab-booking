# One Transportation — cab booking app

A small, self-owned booking app for independent cab drivers/owners (1–20 cabs).
Customers pre-book rides from their phone; the server refuses any booking that would
leave a driver double-booked. No Google Calendar, no third-party booking service. It runs on **Postgres** (e.g. Neon's free tier, when
`DATABASE_URL` is set) or on a local **SQLite** file (when it isn't).

* Customer page: `/`  (pick trip type → date → an available time → details → confirmation with a reference like `K7P-3QX`)
* Driver dashboard: `/driver`  (password protected)
* Owner settings: `/driver/settings`  (everything below is editable here and saved in the database)

## Run it

Requires Node.js 20+ (built and tested on Node 24).

```bash
cd cab-booking
npm install
cp .env.example .env      # then edit .env: set DASHBOARD_PASSWORD and SESSION_SECRET
npm start                 # http://localhost:3000
npm test                  # double-booking / duration / settings tests
```

`.env` (never commit or share it):

| Variable | Meaning |
|---|---|
| `DRIVER_PASSWORD` | Password for `/driver` (the old name `DASHBOARD_PASSWORD` still works) |
| `SESSION_SECRET` | Long random string used to sign the login cookie |
| `PORT` | Default 3000 |
| `COOKIE_SECURE` | Set to `1` to force the Secure flag on the login cookie. Behind Render's HTTPS proxy it is added automatically |
| `DB_FILE` | Optional path of the SQLite file (default `data/bookings.db`) |
| `DATABASE_URL` | Optional Postgres URL (e.g. from Neon). If set, Postgres is used (SSL on, except for localhost) instead of SQLite |

To change the dashboard password: edit `.env` and restart.

## Settings (Driver dashboard → Settings)

All saved in the database and applied immediately to new bookings:

* Business name, phone, service area, time zone
* **Drivers** – one name per line. The *number* of names is how many rides may overlap
  (1 driver = never double-booked; 2 = up to 2 at once).
* **Business hours per weekday** (or closed). A ride may *start* from open up to close.
* **Trip types and their lengths** (defaults: Short 20 min, Standard 30, Long 60, Airport 90), plus an
  optional "Other – I'll enter the length" option with an owner-set maximum.
* **Buffer** added after every ride (default 15 → a standard trip holds a driver 45 min)
* Minimum advance notice (default 60 min), booking window, start-time interval, max passengers

`settings.js` only holds the factory defaults used the first time the app runs.

## How double-booking is prevented

* Each booking stores its own start and end (`start + trip length + buffer`).
* On every booking the server checks, inside a database transaction, the busiest moment across the
  new ride's whole span: existing rides (pending/confirmed) + blocked-off time must be fewer than the
  number of drivers. Otherwise the request is refused (HTTP 409). The UI hiding times is only a convenience.
* A customer only sees start times where a ride *of the length they chose* fits.
* Blocking time: "all drivers" or one named driver (e.g. one of two drivers off). Cancelled rides free up the slot.
* Changing settings never rewrites existing bookings; they keep the length they were booked with.

## Driver dashboard

Today and upcoming rides in time order (each shows trip type, held-until time, phone, notes); Confirm / Done / Cancel / Restore;
block off time; add a phone-in ride (uses the same overlap check); recent past rides.
New online bookings start as **pending** and hold the slot until you confirm or cancel.

## Other hosting options (paid)

The app is one Node process + one SQLite file (`data/`). Back up that folder and `.env`.

1. **Cheap VPS** (Hetzner, DigitalOcean, Linode, Vultr ≈ $4–6/month) — the simplest "you own it" option.
   Install Node, copy the folder, run with `pm2` or a systemd service, put **Caddy** (automatic free HTTPS)
   in front, and point your own domain at the server. Set `COOKIE_SECURE=1`.
2. **Fly.io / Railway / Render with your own domain** — easy deploys from a Git repo. SQLite needs a
   **persistent disk/volume** (Fly volumes, Railway volumes, Render disks), mounted and pointed to with `DB_FILE=/data/bookings.db`. Free tiers usually sleep or lose files, so use a paid
   tier with a disk.
3. A spare computer/Raspberry Pi at home behind Cloudflare Tunnel (free) also works.

Buy the domain from any registrar (Namecheap, Cloudflare, Porkbun) so it stays yours.

## Known limitations (first version)

* No SMS/email notifications yet (the driver checks the dashboard, which refreshes every 90 s).
* Bookings are not assigned to a specific named driver; drivers are used for capacity and blocks.
* One shared dashboard password (no separate logins per driver). Customers can't self-cancel — they call and quote their reference.
* Addresses are free text (no maps / travel-time lookup); trip length is chosen by trip type or estimated by the customer.
* Ride-start must be inside business hours, but a long ride may run past closing time.
* DST changeover nights are not specially handled.

## Deploy for free: GitHub → Neon → Render

Everything below uses free tiers in accounts **you** own. Nothing needs a credit card
(check each site's current terms — free tiers change).

### 1. GitHub (holds the code)
1. Create a free account at https://github.com and sign in.
2. Click **+ → New repository**. Name it e.g. `cab-booking`, choose **Private**, leave "Add a README" unchecked, click **Create repository**.
3. Upload this folder. Easiest: on the empty repo page click **uploading an existing file** and drag in the project files
   (everything except `node_modules`, `.env`, `data/`). Or with git on a computer:
   ```bash
   git remote add origin https://github.com/<you>/cab-booking.git
   git branch -M main
   git push -u origin main
   ```
   The included `.gitignore` keeps `.env` (passwords) and local database files out of the repo.

### 2. Neon (the database)
1. Sign up at https://neon.tech (you can use "Continue with GitHub").
2. Create a project, e.g. `cab-booking`. Pick a region close to you (US East).
3. On the project dashboard click **Connect** and copy the **connection string**
   (looks like `postgresql://user:password@ep-xxx.neon.tech/neondb?sslmode=require`). Keep it private.
4. You don't need to create tables: the app creates them on startup.
   (Neon free tier scales to zero when idle and wakes on the next query — fine for this app.)

### 3. Render (runs the app)
1. Sign up at https://render.com (use "GitHub" to sign in) and authorise Render to access your `cab-booking` repo.
2. Click **New + → Web Service**, pick the `cab-booking` repo, click **Connect**.
3. Settings:
   * **Language/Runtime:** Node
   * **Build Command:** `npm ci`
   * **Start Command:** `npm start`
   * **Instance Type:** **Free**
4. Under **Environment Variables** add:
   | Key | Value |
   |---|---|
   | `DATABASE_URL` | the Neon connection string from step 2 |
   | `DRIVER_PASSWORD` | a long password you choose (for `/driver`) |
   | `SESSION_SECRET` | a long random string (e.g. output of `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
5. Click **Create Web Service** (or **Deploy**). When it says **Live**, open the `https://one-transportation-booking.onrender.com`-style URL.
   Customers use `/`, you use `/driver`. Then open `/driver/settings` and set your business name, phone, hours, drivers, trip lengths.

   Alternative: Render can read the included `render.yaml` (**New + → Blueprint**) and will ask you for the three secret values.

To update the site later: push/commit changes to GitHub; Render redeploys automatically.

### The sleep caveat (free tier)
Render's free web service **goes to sleep after about 15 minutes with no visitors**. The next visit
wakes it, which takes roughly 30–60 seconds (the visitor sees a loading delay). Data is safe because it lives
in Neon, not on Render (the free tier has no persistent disk, which is why we use Neon).
Tips: drivers can bookmark `/driver` and open it a minute before they need it; some people use a free uptime
pinger, but check Render's terms first. If the delay ever becomes a problem, Render's cheapest paid instance removes sleeping.
