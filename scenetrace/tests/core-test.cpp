/* SceneTrace model tests. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#include "trace-core.hpp"

#include <cstdlib>
#include <iostream>
#include <limits>

using namespace scenetrace;
static int checks = 0;
#define CHECK(value) do { ++checks; if (!(value)) { std::cerr << __FILE__ << ':' << __LINE__ << ": " #value " failed\n"; std::exit(1); } } while (0)

static Counter counter(std::uint64_t total, std::uint64_t lost, std::uint64_t generation = 1)
{
	return {true, total, lost, generation};
}
static Reading reading(std::uint64_t time, const char *id, const char *name, Counter render, Counter encode = {},
		       Counter network = {})
{
	return {time, {id, name}, render, encode, network};
}
static const SceneSummary &find(const Trace &trace, const std::string &id)
{
	for (const auto &scene : trace.scenes())
		if (!scene.overflow && scene.scene.id == id)
			return scene;
	std::cerr << "missing scene " << id << '\n';
	std::exit(1);
}

int main()
{
	Trace trace;
	CHECK(!trace.running() && !trace.hasReport());
	CHECK(!trace.sample(reading(0, "a", "A", counter(0, 0))));
	CHECK(!trace.stop(reading(0, "a", "A", counter(0, 0))));
	CHECK(trace.begin(reading(10000, "a", "Intro", counter(100, 4))));
	CHECK(trace.running() && trace.hasReport() && trace.events().size() == 1);
	CHECK(!trace.begin(reading(11000, "b", "B", counter(160, 4)))); // no accidental clear while active
	CHECK(trace.scenes().size() == 1);
	CHECK(trace.sample(reading(11000, "a", "Intro", counter(160, 6))));
	CHECK(find(trace, "a").observedMs == 1000);
	CHECK(find(trace, "a").render.frames == 60 && find(trace, "a").render.lost == 2);
	CHECK(find(trace, "a").render.coverageMs == 1000);
	CHECK(find(trace, "a").encode.coverageMs == 0 && find(trace, "a").network.coverageMs == 0);
	CHECK(trace.events().back().type == EventType::Loss && trace.events().back().renderLost == 2);
	// Scene change reads are boundary samples: the previous interval belongs to A.
	CHECK(trace.sample(reading(12000, "b", "Gameplay", counter(220, 7), counter(12, 0), counter(20, 0))));
	CHECK(find(trace, "a").observedMs == 2000 && find(trace, "a").render.lost == 3);
	CHECK(find(trace, "b").observedMs == 0 && trace.events().back().type == EventType::SceneChanged);
	CHECK(trace.sample(reading(13000, "b", "Gameplay", counter(280, 7), counter(72, 2), counter(80, 3))));
	CHECK(find(trace, "b").render.frames == 60 && find(trace, "b").render.lost == 0);
	CHECK(find(trace, "b").encode.frames == 60 && find(trace, "b").encode.lost == 2);
	CHECK(find(trace, "b").network.frames == 60 && find(trace, "b").network.lost == 3);
	CHECK(trace.events().back().type == EventType::Loss && trace.events().back().fromMs == 2000 &&
	      trace.events().back().toMs == 3000);
	// Renaming is not a new scene. Two IDs may share the same name.
	CHECK(trace.sample(reading(14000, "b", "New name", counter(340, 7), counter(132, 2), counter(140, 3))));
	CHECK(find(trace, "b").scene.name == "New name" && trace.scenes().size() == 2);
	CHECK(trace.sample(reading(15000, "c", "New name", counter(400, 7), counter(192, 2), counter(200, 3))));
	CHECK(trace.scenes().size() == 3 && find(trace, "c").scene.name == "New name");
	// Decreasing counters, new output generations and unavailable outputs are
	// gaps, never huge unsigned deltas or healthy zeroes.
	CHECK(trace.sample(reading(16000, "c", "New name", counter(1, 0), counter(252, 2), counter(4, 0, 2))));
	CHECK(find(trace, "c").render.frames == 0 && find(trace, "c").render.gaps == 1);
	CHECK(find(trace, "c").network.frames == 0 && find(trace, "c").network.gaps == 1);
	CHECK(trace.events().back().type == EventType::CounterGap && trace.events().back().gapMask == 5);
	CHECK(trace.sample(reading(17000, "c", "New name", counter(61, 1), counter(312, 2), {})));
	CHECK(find(trace, "c").render.frames == 60 && find(trace, "c").render.lost == 1);
	CHECK(find(trace, "c").network.coverageMs == 0 && find(trace, "c").network.gaps == 2);
	CHECK(trace.sample(reading(18000, "c", "New name", counter(121, 2), counter(372, 2), counter(100, 1, 3))));
	CHECK(find(trace, "c").network.frames == 0 && find(trace, "c").network.gaps == 3);
	CHECK(trace.sample(reading(19000, "c", "New name", counter(181, 2), counter(432, 2), counter(160, 3, 3))));
	CHECK(find(trace, "c").network.frames == 60 && find(trace, "c").network.lost == 2);
	// Separate OBS counter updates can yield an impossible instant; exclude it.
	CHECK(trace.sample(reading(20000, "c", "New name", counter(182, 7), counter(492, 2), counter(220, 3, 3))));
	CHECK(find(trace, "c").render.gaps == 2 && find(trace, "c").render.lost == 2);
	CHECK(trace.events().back().type == EventType::CounterGap && trace.events().back().gapMask == 1);
	const auto eventCount = trace.events().size();
	CHECK(!trace.sample(reading(19000, "a", "old", counter(0, 0))));
	CHECK(trace.elapsedMs() == 10000 && trace.events().size() == eventCount);
	// Exactly 5 seconds is valid; anything longer is a visible unobserved gap.
	CHECK(trace.sample(reading(25000, "c", "New name", counter(482, 7), counter(792, 2), counter(520, 3, 3))));
	const auto beforeGap = find(trace, "c").render.frames;
	CHECK(trace.sample(reading(30001, "a", "Intro", counter(782, 9), counter(1092, 2), counter(820, 3, 3))));
	CHECK(trace.unobservedMs() == 5001 && find(trace, "c").render.frames == beforeGap);
	CHECK(trace.events()[trace.events().size() - 2].type == EventType::SampleGap);
	CHECK(trace.stop(reading(31001, "a", "Intro", counter(842, 9), counter(1152, 2), counter(880, 3, 3))));
	CHECK(!trace.running() && trace.hasReport() && trace.elapsedMs() == 21001);
	CHECK(trace.events().back().type == EventType::Stopped);
	CHECK(!trace.stop(reading(32000, "a", "Intro", counter(900, 9))));
	trace.clear();
	CHECK(!trace.hasReport() && trace.scenes().empty() && trace.events().empty());

	// Unknown identities stay unknown, and bounded names remain valid UTF-8.
	Reading unknown = reading(0, "", "ignore", counter(0, 0));
	CHECK(trace.begin(unknown));
	CHECK(trace.scenes()[0].scene.name == "Unknown program scene");
	std::string name(511, 'x');
	name += "\xE2\x9C\xA8"; // three-byte sparkle crosses the 512-byte boundary
	name += "\nprivate";
	Reading unicode = {1, {"id", name}, counter(1, 0), {}, {}};
	CHECK(trace.sample(unicode));
	CHECK(find(trace, "id").scene.name.size() == 511);
	Reading linebreak = {2, {"id", "Hello\nworld\t!"}, counter(2, 0), {}, {}};
	CHECK(trace.sample(linebreak));
	CHECK(find(trace, "id").scene.name == "Hello world !");
	CHECK(trace.stop(linebreak));

	// The timeline is bounded, but totals continue and extra scene IDs are
	// combined in a clearly labeled overflow row.
	CHECK(trace.begin(reading(0, "s0", "S0", counter(0, 0))));
	for (int i = 1; i <= 400; ++i) {
		const std::string id = "s" + std::to_string(i);
		Reading item = {static_cast<std::uint64_t>(i * 1000),
				{id, id},
				counter(static_cast<std::uint64_t>(i * 60), static_cast<std::uint64_t>(i)),
				{},
				{}};
		CHECK(trace.sample(item));
	}
	CHECK(trace.sceneLimitReached() && trace.scenes().size() == kMaxScenes);
	CHECK(trace.scenes().back().overflow && trace.scenes().back().render.lost > 0);
	CHECK(trace.events().size() == kMaxEvents && trace.omittedEvents() > 0);
	std::uint64_t sum = 0;
	for (const auto &scene : trace.scenes())
		sum += scene.render.lost;
	CHECK(sum == 400);
	CHECK(trace.stop(reading(401000, "s400", "s400", counter(24060, 400))));
	CHECK(trace.events().size() == kMaxEvents);
	CHECK(std::string(eventName(EventType::SampleGap)) == "sample_gap");

	std::cout << "SceneTrace core: " << checks << " checks passed\n";
}
