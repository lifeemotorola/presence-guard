/* CueBloom. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#pragma once
#include "rundown.hpp"
#include <QString>

namespace cuebloom {

enum class LoadResult { Ok, Missing, Error };
// Parsing is all-or-nothing; an unreadable/newer file must not be overwritten.
LoadResult loadRundown(const QString &path, std::vector<Cue> &out, QString &error);
// QSaveFile commits by atomic replacement where the filesystem supports it.
bool saveRundown(const QString &path, const std::vector<Cue> &cues, QString &error);

} // namespace cuebloom
