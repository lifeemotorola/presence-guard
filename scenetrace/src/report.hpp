/* SceneTrace for OBS Studio. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#pragma once

#include "trace-core.hpp"
#include <QString>

namespace scenetrace {

enum class ReportFormat { Text, Json };
struct Totals {
	std::uint64_t observedMs = 0;
	Metric render;
	Metric encode;
	Metric network;
};
Totals totals(const Trace &trace);
QString durationText(std::uint64_t ms);
QString metricText(const Metric &metric, std::uint64_t observedMs);
QString eventText(const Event &event);
// Atomic replacement; never writes unless the operator explicitly exports.
bool exportReport(const QString &path, const Trace &trace, ReportFormat format, QString &error);

} // namespace scenetrace
