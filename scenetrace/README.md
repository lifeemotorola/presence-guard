# SceneTrace for OBS Studio

**Find the moment things changed.** SceneTrace is a read-only OBS dock that keeps a local, scene-aware diary of frame counters. Start an observation, rehearse or stream as usual, then see which program scenes were active when OBS reported rendering misses, encoding skips, or main-stream drops. Export a report if you want to compare tests or ask for help.

OBS already has a useful **View → Stats** panel. SceneTrace adds an opt-in, bounded timeline and a per-program-scene breakdown of the same kinds of OBS counters; it does not promise that a scene caused a problem. It does not change scenes, sources, audio, OBS settings, or streaming/recording state, and it does not capture pictures or sound.

## Get and install

- Windows 10/11 x64, built against OBS Studio **33.0.1**. Other OBS versions and operating systems have not been verified. Test offline before a real production.
- After a successful main-branch build and publication, download `scenetrace-windows-x64.zip` from the [Creator Toolkit downloads](https://github.com/lifeemotorola/presence-guard/releases/tag/creator-downloads). Alternatively, open **Actions → SceneTrace → a successful run → Artifacts → `obs-scenetrace-windows-x64`**. A pull-request artifact contains that PR's build, not a published main release; Actions artifacts can expire or require GitHub sign-in. GitHub's **Code → Download ZIP** is source code, not the installable plugin.
- The package is unsigned. A matching SHA-256 confirms consistency with a build, not the publisher's identity or the plugin's safety. Review the source and package before installing.

1. Close OBS completely. Extract the ZIP and open the folder containing `Install.bat`, `bin`, and `data`.
2. Right-click **Install.bat → Run as administrator**. It installs to `%ProgramData%\obs-studio\plugins\obs-scenetrace` and refuses to overwrite an existing folder. Back up and remove an older copy before updating.
3. Restart OBS 33.0.1 and open **Docks → SceneTrace**. If the dock is missing, check **Help → Log Files → View Current Log** for `[obs-scenetrace] loaded`.

For a portable OBS 33 installation, close OBS and run the extracted `Install.ps1 -PluginRoot <path-to-portable-OBS-plugins>` in PowerShell. The manual OBS 33 layout places `obs-scenetrace.dll` directly inside the `obs-scenetrace` plugin folder, with `data` next to it. The optional `-LegacyLayout` switch creates a `bin\64bit` layout, but compatibility with older OBS versions has not been tested. To uninstall, close OBS and run `Uninstall.bat` as administrator; exported reports are left where you saved them.

## Use it

1. In **Docks → SceneTrace**, click **Start observing**. The clock starts here, **not** when streaming or recording starts. The plugin begins off at every OBS launch.
2. Move through the scenes in a rehearsal or a permitted private/unlisted stream test. A stream is not required to watch rendering; encoding and network counters may be unavailable offline. In Studio Mode the breakdown follows **Program**, not Preview. SceneTrace never switches scenes for you.
3. In **By scene**, compare the time observed and lost/total frame counts. The three session totals summarize all recorded scenes. **Timeline** shows recent scene changes, intervals with new losses, and data gaps, newest first.
4. Click **Stop observing**. This stops only the diary, not the stream or recording. Use **Export report…** for a readable text file or JSON snapshot; you can also export while observation is running. Pick a destination you control and review the report before sharing it.
5. **Clear** removes the stopped report from memory. Starting a new observation also replaces it; both ask for confirmation. Closing OBS loses the in-memory report, so export first if you need it later. Exported files are not automatically deleted.

### Reading the numbers

| Reading | What SceneTrace measures | What it does **not** establish |
|---|---|---|
| **Rendering missed** | Changes in OBS-wide rendering missed/total counters. | That the scene alone caused the GPU/rendering problem. Other sources, previews, transitions and workloads can contribute. |
| **Encoding skipped** | Changes in OBS-wide video-output skipped/total counters while OBS video output is active. | A separate encoder or output's performance. Streaming, recording, virtual cameras and other outputs can share or affect these counters. |
| **Main stream dropped** | Changes in dropped/total frames reported by OBS's **main streaming output** when available and not reconnecting. | The quality viewers receive, the cause of a drop, or the status of third-party/multistream outputs. Some output types may not report meaningful dropped-frame counts, even when the value is zero. |

The values are **lost frames / total frames (percentage)** for intervals the plugin could measure. **—** means there were no measured frames, not that the stream was healthy. **\*** means partial counter coverage for that row; hover over a value to see its measured time and counter gaps. OBS counters can reset, become unavailable, or be read between updates; SceneTrace discards inconsistent intervals instead of inventing data. Network counts are unavailable offline or during reconnects, and the final interval around a stop can be missed.

Samples are normally taken once per second and on frontend scene/output events. An interval is associated with the previous known program scene; event delivery, transitions, rapid switching, and OBS-wide workloads make attribution approximate. A sampling pause longer than five seconds is shown as **unobserved** and is not assigned to any scene. No losses recorded does **not** prove a clean stream or recording. Compare equivalent tests, use OBS Stats and logs, and check an actual recording or viewer-side playback too.

The report holds up to **199 individual scene identities plus one Other scenes bucket** (an unknown scene also occupies a slot). Additional scenes are combined in that bucket. The timeline retains the most recent **300 events**; omitted older events are counted, while scene totals remain. JSON version 1 uses decimal strings for counts and milliseconds so large integers stay exact; it contains scene UUIDs as well as names. All times are relative to observation start and should not be used as exact video-edit timestamps.

## Privacy and safety

Observation is opt-in and exists only in OBS memory until you explicitly export. SceneTrace does not make network requests, read stream keys or service URLs, record audio/video, or save a background history. Reports are ordinary **unencrypted local files** containing scene names, timing and counters; JSON also contains scene UUIDs. Names or the visible dock may reveal private information, especially in a screen capture. Store reports securely, review them before sharing, and delete them yourself when no longer needed.

This is an early diagnostic aid, not an alarm, failover system, optimizer, network test or viewer-quality guarantee. It makes no automatic fixes. Never start a public stream solely to test this plugin; use a local rehearsal or a privacy setting your streaming service actually supports.

## Troubleshooting

- **No dock:** ensure you installed the built DLL package rather than the source ZIP, used the correct plugin directory for the OBS copy you run, closed OBS during installation, and restarted it. Check the OBS log and that you are running 64-bit OBS 33.0.1.
- **Encoding/stream shows —:** there may be no active video output or main stream, a reconnect, a counter reset, or no frames measured yet. Start a local recording for an encoding rehearsal, or use a permitted private stream for the main-stream counter. Wait a few seconds and compare **View → Stats**. Some outputs do not expose useful drops.
- **An asterisk or a gap appears:** some intervals could not be measured reliably, or OBS was paused/busy for more than five seconds. Totals exclude those intervals. Repeat the test and keep OBS responsive.
- **A scene appears associated with losses:** this is correlation, not proof. Transitions and other active sources/outputs can affect global counters. Repeat controlled tests, change one thing at a time, and compare OBS Stats and actual playback.
- **Cannot export:** choose a writable local folder and a new file name. The plugin writes via an atomic replacement and reports an error rather than intentionally truncating an existing file on failure.

## Build and tests

This is an independent GPL-2.0-or-later plugin using the repository's OBS 33.0.1 plugin-template setup. In a Visual Studio 2022 prompt with the dependencies from `buildspec.json`:

```powershell
cmake --preset windows-x64 -DBUILD_SCENETRACE_TESTS=ON
cmake --build --preset windows-x64 --config RelWithDebInfo
cmake --install build_x64 --config RelWithDebInfo --prefix build_x64\install
```

`./tests/run-tests.sh` runs the portable C++ model without OBS or Qt. The SceneTrace Actions workflow also builds and tests the Qt dock and report export and, on Windows, runs the packaged plugin in a disposable OBS 33.0.1 installation without going live. It exercises program vs. preview and restart behavior; it is not a real viewer/network-quality test. The test-only driver is not included in the user package.
