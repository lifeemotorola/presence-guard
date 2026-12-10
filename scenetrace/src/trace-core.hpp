/* SceneTrace for OBS Studio. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#pragma once

#include <cstddef>
#include <cstdint>
#include <deque>
#include <string>
#include <vector>

namespace scenetrace {

constexpr std::size_t kMaxScenes = 200;
constexpr std::size_t kMaxEvents = 300;
constexpr std::uint64_t kMaxSampleGapMs = 5000;

// A counter pair is meaningful only within one generation of the same OBS
// video/output object. An unavailable pair is not a zero-loss measurement.
struct Counter {
	bool available = false;
	std::uint64_t total = 0;
	std::uint64_t lost = 0;
	std::uint64_t generation = 0;
};
struct Scene {
	std::string id; // OBS source UUID; empty means the program scene is unknown
	std::string name;
};
struct Reading {
	std::uint64_t timeMs = 0; // monotonic, not wall-clock time
	Scene scene;
	Counter render;
	Counter encode;
	Counter network;
};
struct Metric {
	std::uint64_t frames = 0;
	std::uint64_t lost = 0;
	std::uint64_t coverageMs = 0;
	std::uint64_t gaps = 0;
};
struct SceneSummary {
	Scene scene;
	bool overflow = false;
	std::uint64_t observedMs = 0;
	Metric render;
	Metric encode;
	Metric network;
};
enum class EventType { Started, SceneChanged, Loss, CounterGap, SampleGap, Stopped };
struct Event {
	EventType type = EventType::Started;
	std::uint64_t fromMs = 0;
	std::uint64_t toMs = 0;
	std::string scene;
	std::uint64_t renderLost = 0;
	std::uint64_t encodeLost = 0;
	std::uint64_t networkLost = 0;
	unsigned gapMask = 0; // bit 0 render, bit 1 encode, bit 2 main stream
};

// No OBS, Qt, I/O or wall clock: the real dock and tests feed the same model.
class Trace {
public:
	bool begin(Reading first);
	bool sample(Reading next);
	bool stop(Reading last);
	void clear();

	bool running() const { return running_; }
	bool hasReport() const { return hasReport_; }
	std::uint64_t elapsedMs() const { return hasReport_ ? last_.timeMs - startMs_ : 0; }
	std::uint64_t unobservedMs() const { return unobservedMs_; }
	std::uint64_t omittedEvents() const { return omittedEvents_; }
	bool sceneLimitReached() const { return sceneLimitReached_; }
	const std::vector<SceneSummary> &scenes() const { return scenes_; }
	const std::deque<Event> &events() const { return events_; }
	const Reading &lastReading() const { return last_; }

private:
	SceneSummary &summaryFor(const Scene &scene);
	void addEvent(Event event);

	bool running_ = false;
	bool hasReport_ = false;
	bool sceneLimitReached_ = false;
	std::uint64_t startMs_ = 0;
	std::uint64_t unobservedMs_ = 0;
	std::uint64_t omittedEvents_ = 0;
	Reading last_;
	std::vector<SceneSummary> scenes_;
	std::deque<Event> events_;
};

const char *eventName(EventType type);

} // namespace scenetrace
