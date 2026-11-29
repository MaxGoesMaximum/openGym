# Setline

Setline is a personal fork of [openGym](https://github.com/DuarteSantos8/openGym) (AGPL-3.0),
aimed at upper-body hypertrophy. It is built as an unsigned iPhone app and signed on the phone
with [Feather](https://github.com/claration/feather).

openGym's code stays as close to upstream as possible. The Setline changes live in:

- `scripts/setline/rebrand.sh`: sets the bundle IDs, App Group and app name at build time.
- `.github/workflows/setline-ipa.yml`: builds `Setline-unsigned.ipa` on a macOS runner.
- `frontend/src/setline.css`: the Setline skin (dark, minimal, spring animations), loaded after
  `index.css` in `frontend/src/main.jsx`. It only overrides styles; reduced motion turns it off.
- `frontend/src/lib/session-fit.js`: fits a session into 25 or 40 minutes (priorities stay whole).
- `frontend/src/lib/equipment-busy.js`: "Equipment busy" → do it later.
- `frontend/src/lib/setline-last.js`, `setline-next.js`: the "Last time" line in Focus and the
  "Next time" card on the finish screen.
- `frontend/src/components/SessionFit.jsx`: the 25 min · 40 min · Full sheet.
- Small hooks in `views/Home.jsx` (the Today card), `views/FocusView.jsx` (the set log and rest
  slot), `views/Workout.jsx` (busy, time left, one vibration per action) and `sheets.jsx` (the
  Next time card). New profiles start on mint and the Focus layout (`store/useStore.js` freshState).
- `frontend/src/lib/setline-mode.js`, `setline-planner.js`, `setline-client.js`, `setline-rest.js`:
  Upper Body mode, the deterministic planner, its client, and the next-set suggestion during rest.
- `frontend/src/components/SetlineSetup.jsx`, `SetlineProgress.jsx`: setup and Progress → Upper Body.
- `api/planner/`: the planner on the server (routes `/api/setline/*`, weekly review tick).
- `frontend/src/components/SetlineDebrief.jsx`: Coach advice (for example ChatGPT) on the finish
  screen after every workout.
- `docker-compose.yml`: the optional `cloudflared` service (profile `tunnel`) for a free public
  https address.
- `api/Dockerfile` builds from the repository root (`docker-compose.yml`, CI) to carry `frontend/src`.
- `SETLINE.md`: this file.

## What Setline changes during a workout

- **Today**: one Start or Resume, the next session of your rotation, the week at a glance, and
  25 min · 40 min · Full. Challenges, streaks and other cards follow Settings → Modules.
- **Focus** (the default for new profiles): weight and reps largest, "Last time: 75 kg × 8" under
  them, Video, History, Settings and Busy one tap away. Log set turns into the rest panel in the
  same place: the clock, "Next: 77.5 kg × 8" and Skip rest.
- **Shorter session**: priorities keep every set, warm-up and rest; other exercises lose extra
  sets first, then whole exercises, then sets down to one. A preview comes first. Only the session
  changes; dropped sets lower that session's target so progression does not read them as a miss.
- **Equipment busy**: Do it later (to the end of the session) or Swap (your planned alternative
  first, then the picker on the same muscle and your gym's equipment).
- **Finish**: one "Next time" card for a priority lift, from the normal progression, with the
  reason.

## Upper Body mode

Today → **Set up Upper Body** (or Progress → Upper Body → Edit):

- **Mode:** Upper Body (a Push → Pull rotation) or Other training (openGym as usual; your Upper
  Body choices are kept).
- **Two priority groups:** shoulders (side and rear delts), lats, chest, arms, upper back.
- **Strength lift (optional):** for example the bench press. Its progress is shown on its own,
  apart from muscle-group volume.
- **Push and Pull:** pick your routines, or let Setline create both.
- **Pins per routine:** pinned exercises keep every set, planned warm-up and rest when you
  shorten a session.

Session length: **25 min · 40 min · Custom · Full**, before or during a session. You always see a
preview first. Logged sets and pinned exercises are never removed. Sets skipped for time are
saved on the workout (`w.fit`) and lower that session's target, so progression and the weekly
review never read them as missed reps. The routine itself does not change.

## The planner (server)

`frontend/src/lib/setline-planner.js` runs on the server (`api/planner/`) and, for a guest or
offline, in the app. It is deterministic: no AI, no API keys.

- **Next session:** after every save, correction or deletion of a workout, it builds targets for
  the next Push or Pull. It uses openGym's own progression rules, comparable logged sets, your
  gym's equipment and RIR (when at least two sets were rated). Each change states why and cites
  the session and sets behind it.
- **Weekly review:** on your review day (Sunday by default) after 18:00 in the profile's
  timezone, or with **Review now**. At most two changes, for example "move an often-skipped
  exercise earlier" or "add one set for a priority group under its range". "Keep the plan" is a
  valid answer.
- **Approval:** Progress → Upper Body shows what would change. **Use** writes a one-session
  `sessionTargets` entry (or the routine change). Every proposal carries a fingerprint of its
  data. An approval with an old fingerprint is refused and the fresh proposal shown instead, and
  approving twice does nothing extra. Targets you or a coach set yourself, and newer edits, are
  kept.
- Proposals are stored per profile in `./data/setline/<profile id>.json`, never in your synced
  profile. Workouts in progress and completed logs are never changed. The optional AI Coach is
  untouched: the planner's numbers are the ones that get applied.

## Run it on your Proxmox Docker VM

```bash
git clone https://github.com/MaxGoesMaximum/openGym setline && cd setline
cp .env.example .env
docker compose build          # builds api (repo root as context, carries frontend/src) and web
docker compose up -d
docker compose ps             # both healthy after ~30 s
```

- **Update:** `git pull && docker compose build && docker compose up -d`.
- **Data:** everything is in `./data` next to `docker-compose.yml`. That includes profiles,
  passkeys and uploads, plus `./data/setline/` with the planner's proposals. Back it up with
  `tar czf setline-data-$(date +%F).tgz data/`.
- **No AI needed:** the planner needs no AI credentials. Leave `API_TARGET` unset. The optional
  ChatGPT advice is below.

### Private HTTPS with Tailscale Serve

Passkeys need HTTPS on a real hostname. On the VM (with Tailscale installed and logged in):

```bash
tailscale serve --bg 8080      # https://<vm-name>.<tailnet>.ts.net → localhost:8080
tailscale serve status
```

Then set these in `.env` and run `docker compose up -d` again. Use `up -d`, not `restart`, so
the new environment is read.

```bash
RP_ID=<vm-name>.<tailnet>.ts.net
ORIGIN=https://<vm-name>.<tailnet>.ts.net
FIRST_USER_ADMIN=1     # optional, before creating the first profile
```

Only devices on your tailnet can reach it. Open the URL on your iPhone (with Tailscale on),
create your profile, and pair the Setline app under Settings → Account.

### Free public HTTPS with a Cloudflare Tunnel

The server keeps running on your VM; Cloudflare gives it a public `https://` address for free.
No ports are opened on your router, and your phone reaches it from anywhere without Tailscale.

You need a free Cloudflare account and a domain whose DNS is on Cloudflare (any cheap domain
works; Cloudflare sells them at cost). The temporary `trycloudflare.com` addresses change on every
restart, and passkeys are tied to one exact hostname, so they are not usable for this.

1. Cloudflare dashboard → **Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared**.
   Name it `setline`. Copy the **token** from the install command (the long `eyJ…` string).
2. **Public hostname**: subdomain `setline`, your domain, service type **HTTP**, URL `web:80`.
3. On the VM, add to `.env` (the token is a secret: `.env` is never committed):

   ```bash
   COMPOSE_PROFILES=tunnel
   TUNNEL_TOKEN=eyJh...
   RP_ID=setline.yourdomain.com
   ORIGIN=https://setline.yourdomain.com
   CF_CONNECTING_IP='$http_cf_connecting_ip'
   FIRST_USER_ADMIN=1     # before creating the first profile
   ```

4. `docker compose up -d`, then `docker compose logs cloudflared` should show
   `Registered tunnel connection`. Open `https://setline.yourdomain.com`, create your profile.

Optional but sensible: Zero Trust → Access → put an Access policy on the hostname with only your
email. Leave `/api/*` out of it (bypass), or the iPhone app cannot sync through it.

## ChatGPT advice after every workout

After every finished workout, Setline sends that session to the AI Coach on your server and shows
its advice on the finish screen: a score out of ten, a short summary and what to do next time.
**Read the full debrief** opens it in the Coach, where you can ask follow-up questions. It is
switched on in Upper Body setup → **After every workout** (on by default), and it never replaces a
plan or suggestions the Coach is still waiting on you for.

ChatGPT has no way for another app to post into one of your existing ChatGPT chats, so the
conversation lives in Setline's Coach instead. Two ways to connect it:

- **Your ChatGPT plan (no API key, no extra cost):** put `COACH_CHATGPT_PLAN=on` in `.env`, run
  `docker compose up -d`, then as the admin: Settings → AI Coach → **ChatGPT plan (preview)** →
  **Continue with ChatGPT**. Sign in, and paste the `http://127.0.0.1:1455/…` address it lands on
  back into the card (that error page is expected). Requests count against your Plus or Pro
  limits. Details in `docs/AI_COACH.md`, "Your ChatGPT plan".
- **An OpenAI API key:** Settings → AI Coach → **OpenAI** → paste a key from
  platform.openai.com. Pay as you go; one debrief is a fraction of a cent on a small model.

Then open the Coach once on your phone and agree to sharing your training with it. The first
finished workout after that gets its debrief automatically.

## Connect the iPhone app to your server

1. Open your server in Safari (the Cloudflare or Tailscale address) and sign in.
2. Settings → Account → **Pair the mobile app**: confirm it is you, and a one-time code appears
   (valid 5 minutes).
3. In the Setline app: on first launch choose your own server, or later Settings → Account →
   **Connect to my server**. Enter `https://setline.yourdomain.com` and the code.

The app keeps working offline and syncs when the server is reachable again.

## 1. Check your certificate first

Feather can only grant what your provisioning profile (`.mobileprovision`) allows.

1. Open the `.mobileprovision` in a text editor and find the `<key>Entitlements</key>` block.
2. Look for these entries:

| Entitlement in the profile | What it unlocks in Setline |
|---|---|
| `application-identifier` = `TEAMID.nl.x.setline` (explicit) or `TEAMID.*` (wildcard) | A wildcard gives **no** HealthKit and **no** App Groups |
| `com.apple.developer.healthkit` | Apple Health: workouts out, weight and heart rate in, the watch workout |
| `com.apple.security.application-groups` (with a `group.…` id) | Widgets, lock-screen Done button, watch widget |
| `get-task-allow` / `aps-environment` | Not needed (reminders and rest timers are local notifications) |

3. Use the part after `TEAMID.` as the **Bundle ID** when you run the workflow, and the
   `group.…` value as the **App Group**.

**Never share your `.p12` or its password with anyone.**

## 2. Build the IPA

1. On GitHub: **Actions** → enable workflows on this fork (once) → **Setline IPA** →
   **Run workflow**.
2. Fill in:
   - **Bundle ID**: from step 1.
   - **App Group**: from step 1, or leave it empty.
   - Tick widgets and watch as needed.
3. After about 20–40 minutes, the run summary shows a **download URL**. The IPA is also
   attached to a release.

## 3. Sign and install with Feather

1. In Feather: **Library → Import → From URL**, and paste the download URL. Or download the IPA
   in Safari and share it to Feather.
2. Sign with your certificate. **Keep "Change bundle identifier" OFF.** The watch app and
   widgets are tied to the IDs from step 2.
3. Install, then open Setline. Enable Health under Settings → Health.
4. Apple Watch: open the Watch app on your iPhone → Setline → Install. It only shows up if
   the watch app survived signing.

### If something is missing after signing

- **No Health permission prompt:** the profile has no HealthKit entitlement.
- **Widgets show nothing / lock-screen Done does nothing:** the profile has no (matching)
  App Group.
- **No watch app:** Feather removes watch apps it cannot sign. Rebuild with *watch* off, or
  sign the watch app with a profile that covers `<bundle id>.watchkitapp`.

## 4. Licence

- Code: AGPL-3.0 (see `LICENSE`, `NOTICE.md`). Keep the source of anything you distribute
  public.
- The exercise media (180 px, © Gym visual) are only allowed **unmodified, non-commercial**,
  with `NOTICE.md`. Never add larger media, and never feed the media to an AI tool.
