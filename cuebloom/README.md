# CueBloom for OBS Studio

**A little backstage for your next big show.** CueBloom adds an operator-only show rundown to OBS: your current cue, a friendly timer, private talking points, and a peek at what's next. It is made for hosts, producers, teachers, and anyone who wants a calmer way to keep a live show moving.

CueBloom does **not** switch scenes, change sources or audio, start or stop streaming or recording, or create an on-stream overlay. You stay in control.

**[Read the complete user guide](USER-GUIDE.md)** for a walkthrough, hotkeys, backups, troubleshooting, and an example rundown.

## Get it

- Windows x64; built and smoke-tested against **OBS Studio 33.0.1**. Other versions and platforms are not verified. This is an unsigned community plugin; review the source and package if you wish. Test it offline before a live show.
- Download `cuebloom-windows-x64.zip` from the [Creator Toolkit downloads release](https://github.com/lifeemotorola/presence-guard/releases/tag/creator-downloads). Alternatively, get the `obs-cuebloom-windows-x64` artifact from a **successful CueBloom run** for `main` in this repository's Actions tab. Actions artifacts expire and GitHub may require you to sign in. The repository's **Code → Download ZIP** is source code, not the plugin.
- The package includes the DLL, locale data, install/uninstall scripts, license, source reference and a SHA-256 checksum. Packages built from this documentation revision also include the user guide and example rundown. The test-only driver is not part of the package.

## Install

1. Close OBS completely. Extract the package ZIP and open the folder containing `Install.bat`, `bin`, and `data`.
2. Right-click **Install.bat** → **Run as administrator**. It installs to `%ProgramData%\obs-studio\plugins\obs-cuebloom` and refuses to overwrite an existing folder. Inspect and approve the Windows permission prompt only if you trust the package.
3. Start OBS and open **Docks → CueBloom**. Move or resize the dock just like any other OBS dock. If it is missing, confirm that OBS is 64-bit version 33.0.1 and restart after installation.

Manual installation: create `%ProgramData%\obs-studio\plugins\obs-cuebloom`, copy `bin\64bit\obs-cuebloom.dll` **directly into that folder**, and copy the `data` folder alongside it. For portable OBS, use its `plugins` folder instead: `Install.ps1 -PluginRoot <path-to-portable-OBS-plugins>`. The script also accepts `-LegacyLayout` to place the DLL under `bin\64bit` if needed by a different OBS layout.

## Make a rundown

1. Open **Docks → CueBloom** and click **Add a sample rundown**, or **Add cue** to make your own. Set a title, a target duration, and notes. A duration of zero makes an untimed cue that counts up instead.
2. A highlighted list row is only **selected**; it is not necessarily loaded. Use **Load selected** (or double-click) to put it on the clock. The first cue is loaded automatically in a new or reopened rundown. **Previous cue** and **Next cue** load the neighboring cue relative to the loaded cue.
3. Press **Start timer**. Timed cues count down, then show overtime; they **never advance automatically**. You can pause, resume, or reset. Loading, previous, and next reset and pause the clock. Loading a selected cue while a timer is running asks for confirmation. Editing a loaded cue does not reset its elapsed time.
4. Reorder, edit, or remove selected cues with the buttons below the list. Removing the loaded cue stops and unloads it. Use **Export…** for a JSON backup; **Import…** validates the entire file before replacing the rundown and asks for confirmation if you already have cues.

Long current and upcoming titles are shortened to keep the timer and controls visible. Hover over a title to see the full text, or select and edit the cue to inspect it.

Optionally assign **CueBloom: start or pause timer**, **load next cue**, and **reset and pause timer** in **OBS Settings → Hotkeys**. No shortcuts are assigned by default; OBS stores these bindings per profile. They also work while the dock is hidden, but are ignored while a CueBloom dialog is open. Check for conflicting shortcuts before a show.

## Privacy and limits

- Titles and notes are stored **unencrypted plain text** in `%APPDATA%\obs-studio\plugin_config\obs-cuebloom\rundown.json`; portable OBS uses `config\obs-studio\plugin_config\obs-cuebloom\rundown.json` under its portable folder. This single rundown is shared across profiles and scene collections. CueBloom has no networking feature, but notes can be seen by anyone with access to the file or in a display capture of the OBS window. Do not put secrets in notes or exports.
- Changes save locally as you edit; timers are not saved. On restart, the first cue is loaded and paused at zero elapsed. At most 100 cues, with titles up to 480 UTF-8 bytes, notes up to 8,000 UTF-8 bytes, and a duration up to four hours each. A timer's elapsed time is capped at seven days. Planned totals exclude untimed cues.
- A read, validation, or version error leaves the existing file untouched and makes the rundown read-only. Close OBS, back up or move the file named in the error, then restart. If a later save fails, the dock warns that changes are only in memory; use **Export…** to a writable location before closing OBS. Export backups are your responsibility.

## Update or uninstall

Close OBS. To update, back up the old `%ProgramData%\obs-studio\plugins\obs-cuebloom` folder, remove it, and install the new package. To uninstall, run **Uninstall.bat** as administrator; it removes only the CueBloom plugin folder. Your rundown stays in `plugin_config\obs-cuebloom` until you remove it manually. Back it up first if you may want it later.

## Development

CueBloom is GPL-2.0-or-later; see [LICENSE](LICENSE). The portable model test runs with `./tests/run-tests.sh` and needs a C++17 compiler, but no OBS or Qt. Run `python3 tests/docs-test.py` to check the user guide's offline links and example JSON. For the Qt dock/storage tests, install Qt 6 Core and Widgets and run `cmake -S tests -B build_qt_tests`, `cmake --build build_qt_tests`, then `QT_QPA_PLATFORM=offscreen ./build_qt_tests/cuebloom-ui-tests`. Set `CUEBLOOM_GUIDE_EXAMPLE` to the absolute path of `examples/podcast-rundown.json` to also test its import through the dock. The Windows CI builds the plugin against OBS 33.0.1, tests the real Qt UI, and drives the packaged DLL in a disposable portable OBS over two launches. These automated tests cannot guarantee every OBS configuration or live-production scenario.
