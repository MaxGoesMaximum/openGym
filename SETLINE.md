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
