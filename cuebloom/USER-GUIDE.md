# CueBloom user guide

**Your show, in flow.** CueBloom puts a show rundown, a timer, and your talking points in an OBS dock, so you can see where you are without leaving OBS.

This guide describes CueBloom 0.1.0, built and smoke-tested on **Windows x64 with OBS Studio 33.0.1**. Other OBS versions and operating systems have not been verified. The community build is unsigned; test it offline before using it in a live show.

> **Operator-only, not secret:** CueBloom does not add an overlay or change scenes, sources, audio, streaming, or recording. However, its notes and titles are saved locally as **unencrypted text**, and they can appear in a display capture of the OBS window. Do not put passwords or other secrets in a rundown.

## Contents

- [Install CueBloom](#install-cuebloom)
- [Try your first rundown](#try-your-first-rundown)
- [Understand the dock](#understand-the-dock)
- [Create and organize cues](#create-and-organize-cues)
- [Run the timer](#run-the-timer)
- [Set optional hotkeys](#set-optional-hotkeys)
- [Save, export, and import](#save-export-and-import)
- [Storage and privacy](#storage-and-privacy)
- [Troubleshooting](#troubleshooting)
- [Update or uninstall](#update-or-uninstall)
- [Limits and JSON format](#limits-and-json-format)

## Install CueBloom

### Standard Windows installation

1. Download **`cuebloom-windows-x64.zip`** from the [Creator Toolkit downloads release](https://github.com/lifeemotorola/presence-guard/releases/tag/creator-downloads). The repository's **Code → Download ZIP** is source code, not the installable plugin.
2. **Close OBS completely**, including any other open OBS instances. Extract the ZIP and find the folder containing `Install.bat`, `bin`, and `data`.
3. Right-click **`Install.bat` → Run as administrator**. Approve the Windows permission prompt only if you trust the package. The installer refuses to overwrite an existing CueBloom folder; see [Update or uninstall](#update-or-uninstall) if you already have it installed.
4. Start OBS and choose **Docks → CueBloom**. Drag or resize the dock as you would any other OBS dock. Use its **? Help** button for a short in-app reminder.

The default installer places the plugin under `%ProgramData%\obs-studio\plugins\obs-cuebloom`. If the dock is missing, see [Troubleshooting](#troubleshooting).

**Alternative download:** In the repository's [Actions tab](https://github.com/lifeemotorola/presence-guard/actions/workflows/cuebloom-windows.yml), open a successful **CueBloom** run for `main` and download the `obs-cuebloom-windows-x64` artifact. Actions artifacts expire and GitHub may require sign-in. A public rolling release may lag behind the latest source.

**Optional integrity check:** In the extracted package folder, run these commands in PowerShell and compare the DLL hash with the value in `SHA256SUMS.txt`:

```powershell
Get-Content .\SHA256SUMS.txt
Get-FileHash .\bin\64bit\obs-cuebloom.dll -Algorithm SHA256
```

A match checks that the DLL agrees with the checksum included in the package; it does **not** establish who made the unsigned build or prove it is safe.

### Portable OBS

Close OBS and open PowerShell in the extracted package folder. Run the installer with `-PluginRoot` pointing to the `plugins` folder inside your portable OBS root. Replace the example path with your actual path:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Install.ps1 -PluginRoot 'D:\OBS-Portable\plugins'
```

Use an administrator PowerShell only if that folder requires it. Restart your portable OBS and open **Docks → CueBloom**. The installer will not overwrite an existing `obs-cuebloom` folder.

## Try your first rundown

1. Open **Docks → CueBloom**. In an empty, writable rundown, select **Add a sample rundown**.
2. The built-in sample creates **Welcome** (3 minutes), **Main segment** (15 minutes), and **Wrap up** (2 minutes). **Welcome** is loaded, and the timer starts paused at `03:00`.
3. Select **Start timer**. Choose **Pause timer** to stop it temporarily, and **Resume timer** to continue. **Reset** pauses the current cue and returns it to its starting time.
4. Choose **Next cue** to load **Main segment**. It resets and pauses the timer; select **Start timer** again when you are ready. Previous and Next act immediately, even when the timer is running.
5. Select a row in the rundown and choose **Edit** to change its title, duration, or notes. Select **Add cue** to create another one.

For another practice rundown, the source includes an [example podcast rundown](examples/podcast-rundown.json): Welcome (2 minutes), Guest conversation (15 minutes), and untimed Audience questions. A package built from this documentation revision also includes it under `examples`; older packages may not. On GitHub, open the example link, choose **Raw**, and save the file with a `.json` extension if your package does not include it. **Import replaces your current rundown**, so [export a backup](#save-export-and-import) first.

## Understand the dock

| Part of the dock | What it tells you |
| --- | --- |
| **Loaded cue** | The cue currently on the clock. Long titles are shortened; hover over the title to see it in full. |
| **Timer and status** | The remaining or elapsed time, whether it is running or paused, and whether a timed cue is over time. Timed cues also show a progress bar. |
| **Private cue notes** | Notes for the loaded cue. This area is read-only; use **Edit** on the cue to change its notes. |
| **Up next** | The cue after the loaded cue, not necessarily the selected row. At the end it says **End of rundown**; if nothing is loaded it asks you to load a cue. |
| **Rundown** | Your ordered list. A highlighted row is **selected**; the `[LOADED]` marker identifies the cue on the timer. The two can be different. |
| **Planned total** | The sum of timed cues. Untimed cues are not included; `+ untimed` appears if there are any. |

Selecting a row alone does **not** change the loaded cue. Choose **Load selected**, or double-click the row, to put it on the clock. If the timer is running, CueBloom asks for confirmation before loading a selected cue. Loading resets and pauses the timer, even if you load the same cue again.

**Previous cue** and **Next cue** move relative to the loaded cue, not the highlighted row. They immediately load the neighboring cue and reset and pause its timer, without a confirmation prompt. They do nothing if no cue is loaded or there is no neighbor in that direction.

## Create and organize cues

- **Add:** Choose **Add cue**, enter a non-empty single-line title, a target in minutes and seconds, and optional operator notes, then choose **Save**. `0 min` and `0 sec` creates an untimed cue. The first cue added to an empty rundown loads automatically, paused. Later additions are selected but do not replace the loaded cue.
- **Edit:** Select a row and choose **Edit**. Editing a loaded cue does not reset its elapsed time; changing its duration can therefore change its remaining or overtime display immediately. Notes in the clock card follow the loaded cue.
- **Reorder:** Select a row and choose **Move up** or **Move down**. The loaded cue stays loaded, while **Up next** follows the new order.
- **Remove:** Select a row and choose **Remove**, then confirm. Removing the loaded cue stops and unloads it. Select and load another cue to use the timer again.

See [Limits and JSON format](#limits-and-json-format) for title, notes, and duration limits. If a title is shortened in the dock, hover over it or open **Edit** to inspect the full title.

## Run the timer

| Cue type | Display and behavior |
| --- | --- |
| **Timed**: duration greater than zero | Counts down from the target. After the target it shows a `+` and **OVER TIME**, and the progress bar changes color. The first partial overtime second may display `+00:00`. |
| **Untimed**: `0 min`, `0 sec` | Starts at `00:00` and counts up. There is no progress bar for an untimed cue. |

CueBloom does not automatically advance, switch scenes, or sound an alarm when time runs out. You decide when to move on. **Pause** preserves elapsed time; **Resume** continues it; **Reset** pauses and resets the loaded cue. Loading another cue, including with Previous or Next, also resets and pauses the timer.

The timer can continue while the dock is hidden and OBS is open. **Timer state and the loaded selection are not saved:** after OBS restarts, the first cue in the saved rundown is loaded and paused at zero elapsed. Importing a rundown likewise loads its first cue paused. Elapsed time is capped at seven days.

## Set optional hotkeys

No CueBloom shortcuts are assigned by default. To add them:

1. In OBS, open **Settings → Hotkeys** and find the entries beginning with **CueBloom**.
2. Assign a key combination to any of these actions:
   - **CueBloom: start or pause timer**
   - **CueBloom: load next cue (pauses timer)**
   - **CueBloom: reset and pause timer**
3. Choose **Apply** or **OK**. Test each shortcut and check for conflicts before going live.

OBS stores these bindings **per profile**; switch profiles and check that profile's assignments if a shortcut is missing. The rundown itself is shared across profiles and scene collections. Shortcuts can work while the dock is hidden, but CueBloom ignores them while one of its dialogs is open. OBS hotkey focus settings and conflicts with other shortcuts can also affect whether they fire.

## Save, export, and import

Cue changes are saved locally as you add, edit, reorder, or remove them. An export is a separate backup that you choose to create; it contains cue titles, notes, and durations, **not** the running timer state.

### Export a backup

1. With at least one cue in the rundown, choose **Export…**.
2. Choose a writable location and file name, then save. The backup is a plain-text JSON file; keep it somewhere appropriate for its contents.
3. Keep another copy outside the OBS configuration folder if you need protection against disk or configuration loss.

If the dock says **“Could not save. Changes are only in memory”**, export to a writable location **before closing OBS**. Check that the export succeeds; otherwise those unsaved changes can be lost when OBS exits.

### Import a rundown

1. Export the current rundown first if you want to keep it.
2. Choose **Import…** and select a CueBloom JSON file, such as the [example podcast rundown](examples/podcast-rundown.json).
3. If there are already cues, confirm that you want to **replace** them. Import does not merge lists. The first imported cue is loaded and paused.

CueBloom validates the entire file before replacing the rundown; invalid files are rejected. If saving after an otherwise valid import fails, the dock warns that the imported changes are only in memory. Export them elsewhere before closing OBS.

## Storage and privacy

| OBS installation | Default saved rundown |
| --- | --- |
| Standard Windows OBS | `%APPDATA%\obs-studio\plugin_config\obs-cuebloom\rundown.json` |
| Portable OBS | `<portable OBS folder>\config\obs-studio\plugin_config\obs-cuebloom\rundown.json` |

The file may not exist until you make a rundown change. It is shared across OBS profiles and scene collections, while hotkey assignments are profile-specific. CueBloom has no networking feature, but anyone with access to the file or an export can read the text. A display capture of the OBS window can also expose the dock. Review your capture sources and keep sensitive information out of notes.

You can also back up the saved `rundown.json` by copying it **while OBS is closed**. To restore such a backup manually, close OBS first and replace the saved file with your known-good copy. Keep the original backup in a safe place.

## Troubleshooting

### The dock does not appear

- Confirm you downloaded the installable Windows x64 package, extracted it, closed OBS, and ran the installer. Check for `obs-cuebloom.dll` and its `data` folder under `%ProgramData%\obs-studio\plugins\obs-cuebloom`, or under your portable OBS `plugins` folder.
- Restart OBS normally rather than in Safe Mode, which disables third-party plugins. Check that you are using 64-bit OBS 33.0.1; other versions are unverified.
- In OBS, open **Help → Log Files → View Current Log** and look for `[obs-cuebloom] loaded` or a relevant load error. Review logs for private information before sharing them.

### The sample or editing buttons are unavailable

The built-in sample is offered only for an empty, writable rundown. Select a row before editing or removing it. If CueBloom reports a saved-file read or validation error, editing and import are disabled to protect that file; follow the next section.

### The saved rundown could not be read

CueBloom leaves an unreadable, invalid, or unsupported-version file untouched and opens the rundown read-only. To recover without destroying the original:

1. **Close OBS.** Find the path shown in the dock's error message.
2. Copy the problem file to a safe backup location, then move or rename the original out of the way. Do not discard your only copy.
3. Restart OBS. CueBloom can start with an empty rundown; use **Import…** to load a known-good export. Alternatively, while OBS is closed, put a known-good `rundown.json` at the saved path before restarting.

If the error is a permissions problem, also fix access to the configuration folder. Do not replace a file while OBS is running.

### The timer or hotkey behaves unexpectedly

- Selecting a row does not load it. Use **Load selected**; if you removed the loaded cue, load another one.
- A zero-duration cue counts up. A timed cue shows overtime and does not advance automatically.
- Resetting, loading, Previous, and Next pause the timer. Restarting OBS intentionally loads the first cue paused.
- Check the current OBS profile, the assigned shortcuts, conflicts, and OBS hotkey focus settings. Close any CueBloom dialog before testing the shortcut.

### Saving or importing failed

For a save warning, export your in-memory rundown to another writable location before quitting. For an import error, verify that the file is a CueBloom JSON file, that its cue fields meet the limits below, and that it is not larger than 6 MiB. The existing rundown is not replaced by an invalid import.

## Update or uninstall

**Update:** Export a rundown backup, close OBS, and back up the existing `%ProgramData%\obs-studio\plugins\obs-cuebloom` plugin folder. Remove only that old plugin folder, then install the new package. The installer refuses to overwrite it. Keep the backup until the new version works; with OBS closed you can restore the old folder if needed. For portable OBS, use the corresponding `plugins\obs-cuebloom` folder in that portable installation.

**Uninstall:** Close OBS and run the extracted **`Uninstall.bat` as administrator**. It removes the default CueBloom plugin folder, not other plugins or the saved rundown. For portable OBS, run the uninstaller from the extracted package folder, replacing the example path:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Uninstall.ps1 -PluginRoot 'D:\OBS-Portable\plugins'
```

Your saved rundown remains in `plugin_config\obs-cuebloom`. Back it up if needed; delete that data manually only if you no longer want it.

## Limits and JSON format

- Up to **100 cues** in one rundown.
- Titles: non-empty, single-line, at most **480 UTF-8 bytes**, with ASCII control characters rejected. Notes: at most **8,000 UTF-8 bytes**, may contain line breaks, and cannot contain a NUL character. Some characters use more than one byte.
- Duration: whole seconds from **0 to 14,400** (four hours); zero means untimed. The timer's elapsed time is capped at seven days.
- Imported files are limited to **6 MiB**. CueBloom validates the complete file before replacing the current rundown.

For advanced users, the [example JSON file](examples/podcast-rundown.json) shows version `1` with a `cues` array. Each cue has a unique, positive integer `id` encoded as a string, a `title`, a `notes` string, and a whole-number `seconds` value. Prefer **Export…** when making a backup, and keep a copy before manually editing or importing a file.

For source, license, and developer test instructions, see the [CueBloom README](README.md).
