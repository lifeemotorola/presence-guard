# KeyBloom

**A little better, one key at a time.** KeyBloom is an original Windows typing
studio by Emmanuel Suah. It is inspired by the idea of a friendly guided typing
course, but does not use Mavis Beacon's name, content, artwork or code and is
not affiliated with it.

## Availability and Windows setup

**Version 1.4 licensing is not live until the operator deploys the service and
publishes a configured build.** No Cloudflare account or production service
origin is included in this repository. Existing public downloads may still be
version 1.3. A 1.4 test build with no service configured cannot start a trial
or activate; it is not a usable release. See
[license-service operator guide](https://github.com/lifeemotorola/presence-guard/blob/main/keybloom/license-service/README.md) for deployment,
key issuance, and release instructions.

Once a configured build is available, choose either:

1. **Installed edition:** run `KeyBloom-Setup-<version>.exe`. It installs for
   the current Windows user and can check for updates in the background.
2. **Portable edition:** extract `keybloom-windows-x64.zip` to a local folder
   and run `KeyBloom.exe`. Keep all files together; this is not a single-file
   app. The portable edition must be updated manually.

Version 1.4 has a **30-day full-feature trial** starting with the first
successful online check on each computer. Enter a license key in **Settings →
License & trial** or on the activation screen. A key can be active on one
computer at a time. Both the trial and an activated license require an internet
connection when KeyBloom opens. If the service is unavailable, retry when
connected; there is no offline grace period at startup. A connection loss after
a successful check does not end the current session. Release the key in Settings before
moving it to another computer, or contact the seller if the old computer is no
longer available. Keys are issued manually; no sales or payment system is
included. Your saved progress is not deleted when a trial or license ends.

The installed edition checks for updates shortly after opening and every four
hours while it is open; you can turn background checks off in Settings. An
available update is shown quietly. **You choose whether to download, then
separately confirm before restarting and installing.** Closing the app does not
install an update. A check is periodic, not an instantaneous push notification.
The portable edition has no in-app updater.

If you are updating from **1.0–1.3**, close KeyBloom first. Install the new
edition or extract it into a separate folder. Progress stays in your Windows
profile; do not delete `%APPDATA%\KeyBloom` if you want to keep it. The
original 21 lessons and IDs are unchanged. From 1.0 or 1.1, completions still
present in the old recent-session history are imported; completions already
dropped from that history cannot be recovered. Version 1.0 did not collect
per-letter counts. After upgrading, do not save the shared profile in an older
version: versions before 1.3 may discard story and file summaries, and versions
before 1.2 may discard the separate course completion list. There is no cloud
backup.

Requires **64-bit Windows 10 or 11**, a physical keyboard and internet access
at startup. No Node.js, compiler or account is required for the desktop app.
The Windows x64 build is not a native ARM or 32-bit build. See `INSTALL.txt`.

**The executable, installer and updates are unsigned.** Windows may show a
publisher or reputation warning. A checksum detects corruption and identifies
build bytes; it does not authenticate the publisher or prove safety. A
compromised release account or feed could distribute a malicious update. Only
run downloads you trust; do not disable Windows security globally.

## What is included

- **500 distinct guided practices**, including the unchanged original 21. Begin
  with the home, top and bottom rows, then explore letter warm-ups, word flows,
  capitals, numbers, punctuation, everyday sentences, practical messages and
  longer paragraphs. Each is an untimed exercise you can start or repeat.
- In **Lessons**, search by title, topic, key or lesson number; filter by topic
  or practiced/not practiced; and move between pages or jump to a page. Twelve
  cards appear at a time. Long passages scroll with the current character as
  you type. Your practiced-lesson count is saved separately from the rolling
  history, so repeats will not erase earlier course completions.
- **Typing tests** with 30-second, one-, three- and five-minute choices and
  original passages.
- **Word Sprint**, a 45-second word game scored by correctly completed words.
- **Story typing** offers 80 different historical stories, each at least 700
  words, from folk tales and adventures to city life and science fiction. In
  Practice, choose **Explore a story**, then **Type this story** or **Another
  story**. Each choice is random; the immediately previous story is excluded
  when choosing another. Sources and credits are in `STORY-CREDITS.txt`. The
  texts are public domain in the United States; laws may differ elsewhere. Some
  contain dated views or violence.
- **Import a text file** turns a local `.txt` file into untimed practice. In
  Practice, choose **Choose a file**, review the preview, then **Start file
  practice**. Use UTF-8 text up to 256 KiB (262,144 bytes) and 10–80,000
  characters after formatting. Line breaks and extra spaces become spaces;
  common smart quotes, dashes and accents are simplified for US QWERTY. Other
  scripts, emoji, invalid UTF-8 and oversized files are rejected, not silently
  truncated. KeyBloom never changes the original file.
- **Focus on a key** lets you choose any letter for a short, untimed drill.
  Recent error counts can suggest letters to practice; select an insight in
  My progress to start a matching drill.
- **Practice your own text** turns a passage you type or paste into an untimed
  exercise. Passages are kept only in memory and are not saved. Use 10–500
  printable US keyboard characters; extra spaces and line breaks become single
  spaces. Emoji and accented characters are not supported in custom text yet.
- A US QWERTY **on-screen keyboard**, next-key and finger hints, plus live speed,
  accuracy and timer. Pause as needed; the app pauses if its window loses focus.
- **Progress** with recent sessions, speed trend, accuracy, a daily practice
  goal, day streak, tricky-letter insights and six milestones. Insights and
  non-lesson milestones use the most recent 500 retained sessions, not lifetime
  totals, so they can change as older sessions fall off or after reset. The
  lesson milestone uses the separately saved course completions.
- **Settings** to show/hide keyboard hints, choose a larger practice text size,
  change a daily goal or reset local data.
- Progress and settings stay local. The sandboxed renderer cannot make network
  requests. The main process sends an application-specific hash of the Windows
  machine GUID and, when activating or checking a registered app, the license
  key to the configured HTTPS licensing service. The server stores a key hash,
  device hash and trial/activation information; Cloudflare may see IP and
  network metadata. The key is stored using Windows secure storage where
  available. If secure storage is unavailable, activation lasts only for that
  session and you must re-enter the key next time. Update checks contact the
  fixed GitHub release feed, which can see network metadata. KeyBloom does not
  send practiced text, custom passages, imported filenames or files. It stores
  lesson IDs, session summaries and settings locally, plus aggregate expected-
  letter attempt/error counts from built-in exercises. Imported text stays in
  memory for **Try again** and is cleared when you leave that practice. Windows
  may keep its own file-dialog history; KeyBloom does not control it.

This is not feature parity with Mavis Beacon: there are no
separate learner profiles, dictation, cloud sync, adaptive curriculum, 3-D
racing games or languages other than the included English/US QWERTY content.
Hints may not match a different physical keyboard layout. There is no cloud
backup.

## How results work

- The timer starts on the first typed character. A completed lesson stops when
  the practice text has been entered, even if it contains uncorrected mistakes.
  Focus drills, custom text, stories and file practice also stop when their text
  has been entered. Story and file sessions can be paused or **finished early**
  after typing begins; finishing early saves a summary, not your place. A timed
  activity stops at its time limit; passages repeat if needed.
- **WPM** is the number of correctly placed characters divided by five, then
  divided by active minutes. This is a simple net speed measure, not a certified
  typing-test score. Speed is shown after one active second.
- **Accuracy** is correct inserted character attempts divided by all inserted
  character attempts. Corrections take time, and a mistake still counts after it
  is corrected. Backspace itself is not a character attempt. Pasting is disabled
  in the practice box so results reflect typing.
- A lesson counts as practiced after it is finished, without an accuracy
  threshold. Daily goals and streaks count finished sessions, including story or
  file sessions finished early after typing begins. Streaks use consecutive local
  calendar days.
- **Letter insights** count each attempt at an expected A–Z letter in completed
  built-in exercises, including corrected errors. Letters are ranked by error
  rate; small samples may not reflect your overall skill. Story sessions
  contribute; custom passages and imported files are excluded, as are records
  created by version 1.0.
- Up to 500 recent session summaries are kept in local app storage under
  `%APPDATA%\KeyBloom`. The IDs of completed course lessons are stored
  separately, so all 500 can remain practiced even if old session details roll
  off. Session totals, speed, accuracy, time, streaks, insights and non-lesson
  milestones reflect the retained history. Deleting that profile or using
  **Settings → Reset progress** permanently removes both course completions and
  history; there is no recovery or sync.

## Development and verification

```bash
cd keybloom
# Browser preview at http://localhost:8787 (no dependencies required)
npm run preview
# For tests, in another terminal:
npm ci
npm test
# With a local Chromium: CHROMIUM_PATH=/path/to/chromium npm run test:browser
cd license-service
npm ci
npm test
npm run test:runtime
```

The browser preview is separate from the Windows app: it simulates licensing
and updates locally, does not activate real keys or download installers, and
stores practice progress in the browser. Its preview-only bridge is not loaded
by the packaged app.

Tests cover the course, stories, scoring and privacy, server-side trials and
atomic device binding, license-client failure handling and encrypted key
storage, update-feed validation and approval, and the renderer's trial expiry
and update flows. The Windows workflow is configured to build both editions
and exercise the packaged app, a local Worker/D1 license fixture, checksum
rejection, a real NSIS update/restart, progress retention, and safe uninstall.
Those Windows tests must pass in Actions; browser and unit tests alone do not
prove a Windows installer works. Automated tests do not replace real-user,
accessibility or security testing. Review `npm audit` before release: the build
chain currently includes a high-severity advisory in its transitive `tar`
dependency. Do not feed untrusted archives into build tools. The packaged
production dependencies had no reported advisories in the latest local check.

The service needs a Cloudflare account, database, admin secret and endpoint;
see the [operator guide](https://github.com/lifeemotorola/presence-guard/blob/main/keybloom/license-service/README.md). Production builds embed
only the public service origin, never the admin secret. The source and build
scripts are included with the Windows package. Releases, including the Worker,
should be reviewed and tested before real customer use.

## Licence

KeyBloom's source is GPL-2.0-or-later; see `KEYBLOOM-LICENSE.txt` in the
artifact or the repository `LICENSE`. The historical story texts have their own
public-domain status in the United States; see `STORY-CREDITS.txt` for authors,
sources, adaptations and jurisdictional limits. The artifact also contains
Electron's `LICENSE` and Chromium's `LICENSES.chromium.html` notices. Copyright
© 2026 Emmanuel Suah for KeyBloom's original work. The executable's author
metadata is not a code signature.
