/* SceneTrace for OBS Studio. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#include "report.hpp"

#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSaveFile>
#include <QStringList>

#include <limits>

namespace scenetrace {
namespace {
std::uint64_t add(std::uint64_t a, std::uint64_t b)
{
	return b > std::numeric_limits<std::uint64_t>::max() - a ? std::numeric_limits<std::uint64_t>::max() : a + b;
}
void addMetric(Metric &out, const Metric &item)
{
	out.frames = add(out.frames, item.frames);
	out.lost = add(out.lost, item.lost);
	out.coverageMs = add(out.coverageMs, item.coverageMs);
	out.gaps = add(out.gaps, item.gaps);
}
QString number(std::uint64_t n)
{
	return QString::number(static_cast<qulonglong>(n));
}
QString text(const std::string &value)
{
	return QString::fromUtf8(value.data(), static_cast<qsizetype>(value.size()));
}
QJsonObject metricJson(const Metric &metric)
{
	// Decimal strings preserve full 64-bit precision in JavaScript and Excel.
	return {{"frames", number(metric.frames)},
		{"lost", number(metric.lost)},
		{"coverage_ms", number(metric.coverageMs)},
		{"counter_gaps", number(metric.gaps)}};
}
QByteArray jsonReport(const Trace &trace)
{
	QJsonArray scenes;
	for (const auto &row : trace.scenes()) {
		scenes.append(QJsonObject{{"scene_id", text(row.scene.id)},
					  {"scene_name", text(row.scene.name)},
					  {"overflow", row.overflow},
					  {"observed_ms", number(row.observedMs)},
					  {"render", metricJson(row.render)},
					  {"encode", metricJson(row.encode)},
					  {"main_stream", metricJson(row.network)}});
	}
	QJsonArray events;
	for (const auto &event : trace.events()) {
		events.append(QJsonObject{{"type", QString::fromLatin1(eventName(event.type))},
					  {"from_ms", number(event.fromMs)},
					  {"to_ms", number(event.toMs)},
					  {"scene_name", text(event.scene)},
					  {"render_lost", number(event.renderLost)},
					  {"encode_lost", number(event.encodeLost)},
					  {"main_stream_lost", number(event.networkLost)},
					  {"counter_gap_mask", static_cast<int>(event.gapMask)}});
	}
	const QJsonObject root{{"format", "SceneTrace"},
			       {"version", 1},
			       {"running_at_export", trace.running()},
			       {"elapsed_ms", number(trace.elapsedMs())},
			       {"unobserved_ms", number(trace.unobservedMs())},
			       {"events_omitted", number(trace.omittedEvents())},
			       {"scene_limit_reached", trace.sceneLimitReached()},
			       {"scenes", scenes},
			       {"events", events}};
	return QJsonDocument(root).toJson(QJsonDocument::Indented);
}
QByteArray textReport(const Trace &trace)
{
	const auto sum = totals(trace);
	QString output = QStringLiteral("SceneTrace report\n=================\n");
	output += QStringLiteral("Time is relative to Start observing, not to the start of a recording or stream.\n");
	output += QStringLiteral("Observation: %1%2\n")
			  .arg(durationText(trace.elapsedMs()), trace.running()
									? QStringLiteral(" (still running at export)")
									: QStringLiteral(" (stopped)"));
	output += QStringLiteral("Unobserved due to long sampling gaps: %1\n").arg(durationText(trace.unobservedMs()));
	output += QStringLiteral("Recent events omitted: %1\n").arg(number(trace.omittedEvents()));
	if (trace.sceneLimitReached())
		output += QStringLiteral("Scene limit reached; additional scenes are combined in Other scenes.\n");
	output += QStringLiteral("\nTotal missed / total frames (* = partial coverage)\n");
	output += QStringLiteral("Render: %1\nEncoding: %2\nMain stream: %3\n")
			  .arg(metricText(sum.render, sum.observedMs), metricText(sum.encode, sum.observedMs),
			       metricText(sum.network, sum.observedMs));
	output += QStringLiteral("\nScenes\n------\n");
	for (const auto &row : trace.scenes()) {
		output += QStringLiteral("%1 — observed %2\n  Render %3 | Encode %4 | Main stream %5\n")
				  .arg(text(row.scene.name), durationText(row.observedMs),
				       metricText(row.render, row.observedMs), metricText(row.encode, row.observedMs),
				       metricText(row.network, row.observedMs));
	}
	output += QStringLiteral("\nRecent events (oldest first)\n----------------------------\n");
	for (const auto &event : trace.events()) {
		const QString range = event.fromMs == event.toMs ? durationText(event.toMs)
								 : durationText(event.fromMs) + QStringLiteral("–") +
									   durationText(event.toMs);
		output += QStringLiteral("%1 | %2 | %3\n").arg(range, text(event.scene), eventText(event));
	}
	output += QStringLiteral(
		"\nCounters are OBS-wide except for main-stream drops. Scene association is approximate; ");
	output += QStringLiteral(
		"transitions and other active outputs can affect results. A zero is not proof of good viewer quality.\n");
	output += QStringLiteral("Scene names may be sensitive. Review this report before sharing.\n");
	return output.toUtf8();
}
} // namespace

Totals totals(const Trace &trace)
{
	Totals result;
	for (const auto &row : trace.scenes()) {
		result.observedMs = add(result.observedMs, row.observedMs);
		addMetric(result.render, row.render);
		addMetric(result.encode, row.encode);
		addMetric(result.network, row.network);
	}
	return result;
}

QString durationText(std::uint64_t ms)
{
	const std::uint64_t seconds = ms / 1000;
	return QStringLiteral("%1:%2:%3")
		.arg(static_cast<qulonglong>(seconds / 3600), 2, 10, QLatin1Char('0'))
		.arg(static_cast<qulonglong>((seconds / 60) % 60), 2, 10, QLatin1Char('0'))
		.arg(static_cast<qulonglong>(seconds % 60), 2, 10, QLatin1Char('0'));
}

QString metricText(const Metric &metric, std::uint64_t observedMs)
{
	if (!metric.frames)
		return QStringLiteral("—");
	const double percent = 100.0 * static_cast<double>(metric.lost) / static_cast<double>(metric.frames);
	const bool partial = metric.coverageMs < observedMs || metric.gaps > 0;
	return QStringLiteral("%1 / %2 (%3%)%4")
		.arg(number(metric.lost), number(metric.frames), QString::number(percent, 'f', 1),
		     partial ? QStringLiteral(" *") : QString());
}

QString eventText(const Event &event)
{
	switch (event.type) {
	case EventType::Started:
		return QStringLiteral("Observation started");
	case EventType::SceneChanged:
		return QStringLiteral("Program scene changed");
	case EventType::Loss:
		return QStringLiteral("Render +%1 · Encode +%2 · Stream +%3")
			.arg(number(event.renderLost), number(event.encodeLost), number(event.networkLost));
	case EventType::CounterGap: {
		QStringList items;
		if (event.gapMask & 1u)
			items << QStringLiteral("render");
		if (event.gapMask & 2u)
			items << QStringLiteral("encode");
		if (event.gapMask & 4u)
			items << QStringLiteral("stream");
		return QStringLiteral("Counter gap: %1").arg(items.join(QStringLiteral(", ")));
	}
	case EventType::SampleGap:
		return QStringLiteral("Sampling gap; interval not attributed");
	case EventType::Stopped:
		return QStringLiteral("Observation stopped");
	}
	return QStringLiteral("Unknown event");
}

bool exportReport(const QString &path, const Trace &trace, ReportFormat format, QString &error)
{
	if (!trace.hasReport()) {
		error = QStringLiteral("There is no observation to export.");
		return false;
	}
	QSaveFile file(path);
	if (!file.open(QIODevice::WriteOnly)) {
		error = file.errorString();
		return false;
	}
	const QByteArray bytes = format == ReportFormat::Json ? jsonReport(trace) : textReport(trace);
	if (file.write(bytes) != bytes.size()) {
		error = file.errorString();
		file.cancelWriting();
		return false;
	}
	if (!file.commit()) {
		error = file.errorString();
		return false;
	}
	error.clear();
	return true;
}

} // namespace scenetrace
