/* CueBloom for OBS Studio. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#include "rundown.hpp"

#include <algorithm>
#include <set>
#include <utility>

namespace cuebloom {

bool validCue(const Cue &cue)
{
  const bool titleControl = std::any_of(cue.title.begin(), cue.title.end(), [](unsigned char c) { return c < 32 || c == 127; });
  return !titleControl && cue.id != 0 && !cue.title.empty() && cue.title.size() <= kMaxTitleBytes &&
         cue.title.find_first_not_of(" \t\r\n") != std::string::npos &&
         cue.title.find('\0') == std::string::npos && cue.notes.find('\0') == std::string::npos &&
         cue.notes.size() <= kMaxNotesBytes && cue.durationSeconds >= 0 &&
         cue.durationSeconds <= kMaxDurationSeconds;
}

std::size_t Rundown::indexOf(std::uint64_t id) const
{
  for (std::size_t i = 0; i < cues_.size(); ++i)
    if (id != 0 && cues_[i].id == id)
      return i;
  return cues_.size();
}

const Cue *Rundown::selected() const
{
  const auto index = indexOf(selected_);
  return index == cues_.size() ? nullptr : &cues_[index];
}

const Cue *Rundown::active() const
{
  const auto index = indexOf(active_);
  return index == cues_.size() ? nullptr : &cues_[index];
}

std::uint64_t Rundown::freshId() const
{
  // The number of cues is bounded, so a free small positive ID always exists.
  for (std::uint64_t id = 1; id <= kMaxCues + 1; ++id)
    if (indexOf(id) == cues_.size())
      return id;
  return 0;
}

bool Rundown::replace(std::vector<Cue> cues)
{
  if (cues.size() > kMaxCues)
    return false;
  std::set<std::uint64_t> ids;
  for (const Cue &cue : cues)
    if (!validCue(cue) || !ids.insert(cue.id).second)
      return false;
  cues_ = std::move(cues);
  selected_ = cues_.empty() ? 0 : cues_.front().id;
  active_ = selected_;
  reset();
  return true;
}

bool Rundown::add(const std::string &title, const std::string &notes, int durationSeconds)
{
  if (cues_.size() >= kMaxCues)
    return false;
  Cue cue{freshId(), title, notes, durationSeconds};
  if (!validCue(cue))
    return false;
  cues_.push_back(std::move(cue));
  selected_ = cues_.back().id;
  if (cues_.size() == 1) {
    active_ = selected_;
    reset();
  }
  return true;
}

bool Rundown::editSelected(const std::string &title, const std::string &notes, int durationSeconds)
{
  const auto index = indexOf(selected_);
  if (index == cues_.size())
    return false;
  Cue next{selected_, title, notes, durationSeconds};
  if (!validCue(next))
    return false;
  // A live cue may be edited, but its elapsed time is never silently reset.
  cues_[index] = std::move(next);
  return true;
}

bool Rundown::removeSelected()
{
  const auto index = indexOf(selected_);
  if (index == cues_.size())
    return false;
  if (selected_ == active_) {
    active_ = 0;
    reset();
  }
  cues_.erase(cues_.begin() + static_cast<std::ptrdiff_t>(index));
  selected_ = cues_.empty() ? 0 : cues_[std::min(index, cues_.size() - 1)].id;
  return true;
}

bool Rundown::select(std::uint64_t id)
{
  if (indexOf(id) == cues_.size())
    return false;
  selected_ = id;
  return true;
}

bool Rundown::moveSelected(int direction)
{
  const auto index = indexOf(selected_);
  if (index == cues_.size() || (direction != -1 && direction != 1))
    return false;
  if ((direction == -1 && index == 0) || (direction == 1 && index + 1 >= cues_.size()))
    return false;
  const auto other = direction == -1 ? index - 1 : index + 1;
  std::swap(cues_[index], cues_[other]);
  return true;
}

bool Rundown::loadAt(std::size_t index)
{
  if (index >= cues_.size())
    return false;
  selected_ = active_ = cues_[index].id;
  reset();
  return true;
}

bool Rundown::loadSelected() { return loadAt(indexOf(selected_)); }

bool Rundown::loadNext()
{
  const auto index = indexOf(active_);
  return index < cues_.size() && index + 1 < cues_.size() && loadAt(index + 1);
}

bool Rundown::loadPrevious()
{
  const auto index = indexOf(active_);
  return index > 0 && index < cues_.size() && loadAt(index - 1);
}

std::int64_t Rundown::elapsedMs(std::int64_t now) const
{
  if (!running_ || now <= started_)
    return elapsed_;
  // Clamp before adding to prevent overflow, including very long sessions.
  const auto available = kMaxElapsedMs - elapsed_;
  if (started_ < 0 && now > kMaxElapsedMs + started_)
    return kMaxElapsedMs;
  const auto delta = now - started_;
  return elapsed_ + std::min(delta, available);
}

bool Rundown::toggle(std::int64_t now)
{
  if (!active())
    return false;
  if (running_) {
    elapsed_ = elapsedMs(now);
    running_ = false;
  } else {
    started_ = now;
    running_ = true;
  }
  return true;
}

void Rundown::reset()
{
  running_ = false;
  elapsed_ = 0;
  started_ = 0;
}

int Rundown::plannedSeconds() const
{
  int total = 0; // at most 100 x 4 hours
  for (const Cue &cue : cues_)
    total += cue.durationSeconds;
  return total;
}

bool Rundown::hasUntimed() const
{
  for (const Cue &cue : cues_)
    if (cue.durationSeconds == 0)
      return true;
  return false;
}

} // namespace cuebloom
