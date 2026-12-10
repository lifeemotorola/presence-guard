/* SceneTrace for OBS Studio. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#include "trace-core.hpp"

#include <algorithm>
#include <limits>
#include <utility>

namespace scenetrace {
namespace {

std::uint64_t saturatingAdd(std::uint64_t a, std::uint64_t b)
{
	return b > std::numeric_limits<std::uint64_t>::max() - a ? std::numeric_limits<std::uint64_t>::max() : a + b;
}

// Bound externally supplied strings without cutting a UTF-8 continuation byte.
std::string bounded(std::string text, std::size_t limit)
{
	if (text.size() > limit) {
		std::size_t end = limit;
		while (end > 0 && (static_cast<unsigned char>(text[end]) & 0xc0) == 0x80)
			--end;
		text.resize(end);
	}
	for (char &ch : text) {
		if (static_cast<unsigned char>(ch) < 0x20 || ch == '\x7f')
			ch = ' ';
	}
	return text;
}

Reading normalize(Reading reading)
{
	reading.scene.id = bounded(std::move(reading.scene.id), 128);
	reading.scene.name = bounded(std::move(reading.scene.name), 512);
	if (reading.scene.id.empty())
		reading.scene.name = "Unknown program scene";
	else if (reading.scene.name.empty())
		reading.scene.name = "Unnamed scene";
	return reading;
}

struct Delta {
	bool valid = false;
	bool gap = false;
	std::uint64_t frames = 0;
	std::uint64_t lost = 0;
};

Delta difference(const Counter &before, const Counter &after)
{
	if (!before.available || !after.available)
		return {false, before.available != after.available, 0, 0};
	if (before.generation != after.generation || after.total < before.total || after.lost < before.lost)
		return {false, true, 0, 0};
	const auto frames = after.total - before.total;
	const auto lost = after.lost - before.lost;
	// OBS exposes separate counters that can be reset or sampled between
	// updates. Do not turn an inconsistent interval into an invented rate.
	if (lost > frames)
		return {false, true, 0, 0};
	return {true, false, frames, lost};
}

void accumulate(Metric &metric, const Delta &delta, std::uint64_t duration)
{
	if (delta.valid) {
		metric.frames = saturatingAdd(metric.frames, delta.frames);
		metric.lost = saturatingAdd(metric.lost, delta.lost);
		metric.coverageMs = saturatingAdd(metric.coverageMs, duration);
	}
	if (delta.gap)
		metric.gaps = saturatingAdd(metric.gaps, 1);
}
} // namespace

void Trace::clear()
{
	running_ = false;
	hasReport_ = false;
	sceneLimitReached_ = false;
	startMs_ = unobservedMs_ = omittedEvents_ = 0;
	last_ = {};
	scenes_.clear();
	events_.clear();
}

bool Trace::begin(Reading first)
{
	if (running_)
		return false;
	clear();
	last_ = normalize(std::move(first));
	startMs_ = last_.timeMs;
	running_ = hasReport_ = true;
	summaryFor(last_.scene);
	addEvent({EventType::Started, 0, 0, last_.scene.name});
	return true;
}

SceneSummary &Trace::summaryFor(const Scene &scene)
{
	for (auto &item : scenes_) {
		if (!item.overflow && item.scene.id == scene.id) {
			item.scene.name = scene.name;
			return item;
		}
	}
	// Reserve one row for an explicit overflow bucket instead of silently
	// growing without bound or dropping all the extra scenes' measurements.
	if (scenes_.size() >= kMaxScenes - 1) {
		sceneLimitReached_ = true;
		for (auto &item : scenes_)
			if (item.overflow)
				return item;
		scenes_.push_back({{"", "Other scenes (limit reached)"}, true, 0, {}, {}, {}});
		return scenes_.back();
	}
	scenes_.push_back({scene, false, 0, {}, {}, {}});
	return scenes_.back();
}

void Trace::addEvent(Event event)
{
	if (events_.size() == kMaxEvents) {
		events_.pop_front();
		omittedEvents_ = saturatingAdd(omittedEvents_, 1);
	}
	events_.push_back(std::move(event));
}

bool Trace::sample(Reading next)
{
	if (!running_ || next.timeMs < last_.timeMs)
		return false;
	next = normalize(std::move(next));
	const auto from = last_.timeMs - startMs_;
	const auto to = next.timeMs - startMs_;
	const auto duration = next.timeMs - last_.timeMs;

	if (duration > kMaxSampleGapMs) {
		// Sleep, a blocked GUI thread or suspend can hide scene changes. Skip
		// the whole interval rather than attribute it to the wrong scene.
		unobservedMs_ = saturatingAdd(unobservedMs_, duration);
		addEvent({EventType::SampleGap, from, to, last_.scene.name});
	} else {
		auto &row = summaryFor(last_.scene);
		row.observedMs = saturatingAdd(row.observedMs, duration);
		const auto render = difference(last_.render, next.render);
		const auto encode = difference(last_.encode, next.encode);
		const auto network = difference(last_.network, next.network);
		accumulate(row.render, render, duration);
		accumulate(row.encode, encode, duration);
		accumulate(row.network, network, duration);
		if (render.lost || encode.lost || network.lost)
			addEvent({EventType::Loss, from, to, last_.scene.name, render.lost, encode.lost, network.lost});
		const unsigned mask = (render.gap ? 1u : 0u) | (encode.gap ? 2u : 0u) | (network.gap ? 4u : 0u);
		if (mask)
			addEvent({EventType::CounterGap, from, to, last_.scene.name, 0, 0, 0, mask});
	}
	if (last_.scene.id != next.scene.id) {
		summaryFor(next.scene);
		addEvent({EventType::SceneChanged, to, to, next.scene.name});
	} else {
		// Refresh a renamed scene's label without changing its identity.
		summaryFor(next.scene);
	}
	last_ = std::move(next);
	return true;
}

bool Trace::stop(Reading last)
{
	if (!running_)
		return false;
	sample(std::move(last));
	addEvent({EventType::Stopped, elapsedMs(), elapsedMs(), last_.scene.name});
	running_ = false;
	return true;
}

const char *eventName(EventType type)
{
	switch (type) {
	case EventType::Started:
		return "started";
	case EventType::SceneChanged:
		return "scene_changed";
	case EventType::Loss:
		return "loss";
	case EventType::CounterGap:
		return "counter_gap";
	case EventType::SampleGap:
		return "sample_gap";
	case EventType::Stopped:
		return "stopped";
	}
	return "unknown";
}

} // namespace scenetrace
