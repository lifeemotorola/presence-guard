/*
 * CueBloom: an operator-only show rundown for OBS Studio.
 * Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later; no warranty.
 */
#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace cuebloom {

constexpr std::size_t kMaxCues = 100;
constexpr std::size_t kMaxTitleBytes = 480;
constexpr std::size_t kMaxNotesBytes = 8000;
constexpr int kMaxDurationSeconds = 4 * 60 * 60;
constexpr std::int64_t kMaxElapsedMs = 7LL * 24 * 60 * 60 * 1000;

struct Cue {
	std::uint64_t id = 0;
	std::string title;
	std::string notes;
	int durationSeconds = 0; // zero is untimed; display counts up
};

bool validCue(const Cue &cue);

// The model never calls OBS. Timing is driven by an injected monotonic clock.
// Selecting a row and loading a cue are deliberately separate operations.
class Rundown {
public:
	const std::vector<Cue> &cues() const { return cues_; }
	std::uint64_t selectedId() const { return selected_; }
	std::uint64_t activeId() const { return active_; }
	const Cue *selected() const;
	const Cue *active() const;
	bool running() const { return running_; }
	std::int64_t elapsedMs(std::int64_t now) const;
	int plannedSeconds() const;
	bool hasUntimed() const;

	bool replace(std::vector<Cue> cues); // validates all; on success starts paused
	bool add(const std::string &title, const std::string &notes, int durationSeconds);
	bool editSelected(const std::string &title, const std::string &notes, int durationSeconds);
	bool removeSelected(); // removing active stops and unloads its timer
	bool select(std::uint64_t id);
	bool moveSelected(int direction); // -1 or +1
	bool loadSelected();              // resets and pauses
	bool loadNext();                  // loads next active cue, resets and pauses; never auto-advances
	bool loadPrevious();
	bool toggle(std::int64_t now); // start / pause
	void reset();                  // pause and zero, retaining the loaded cue

private:
	std::size_t indexOf(std::uint64_t id) const;
	bool loadAt(std::size_t index);
	std::uint64_t freshId() const;

	std::vector<Cue> cues_;
	std::uint64_t selected_ = 0;
	std::uint64_t active_ = 0;
	std::int64_t elapsed_ = 0;
	std::int64_t started_ = 0;
	bool running_ = false;
};

} // namespace cuebloom
