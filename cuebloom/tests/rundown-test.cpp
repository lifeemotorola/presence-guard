/* CueBloom model tests; no OBS or Qt required. GPL-2.0-or-later. */
#include "rundown.hpp"
#include <cstdlib>
#include <iostream>
#include <limits>
#include <string>
#include <vector>

using namespace cuebloom;
static int checks = 0;
#define CHECK(value) do { ++checks; if (!(value)) { std::cerr << __LINE__ << ": " #value " failed\n"; std::exit(1); } } while (0)

int main()
{
  Rundown r;
  CHECK(r.cues().empty() && !r.selected() && !r.active());
  CHECK(!r.toggle(0) && !r.loadNext() && !r.loadPrevious() && !r.removeSelected());
  CHECK(!r.add("", "", 10));
  CHECK(!r.add("  \n\t", "", 10));
  CHECK(!r.add("bad", "", -1));
  CHECK(!r.add("bad", "", kMaxDurationSeconds + 1));
  CHECK(!r.add(std::string(kMaxTitleBytes + 1, 'a'), "", 10));
  CHECK(!r.add("bad", std::string(kMaxNotesBytes + 1, 'b'), 10));
  CHECK(!r.add(std::string("a\0b", 3), "", 10));
  CHECK(!r.add("line\nbreak", "", 10));
  CHECK(!r.add("title\tcontrol", "", 10));
  CHECK(!r.add("bad", std::string("a\0b", 3), 10));
  CHECK(r.add("Welcome", "Say hello", 10));
  const auto first = r.activeId();
  CHECK(first == r.selectedId() && r.active()->title == "Welcome");
  CHECK(r.add("Interview", "Ask a question", 20));
  const auto second = r.selectedId();
  CHECK(first != second && r.activeId() == first);
  CHECK(r.add("Open chat", "", 0));
  const auto third = r.selectedId();
  CHECK(r.plannedSeconds() == 30 && r.hasUntimed());
  CHECK(r.toggle(1000) && r.running());
  CHECK(r.elapsedMs(6000) == 5000);
  CHECK(r.select(second) && r.activeId() == first && r.elapsedMs(6000) == 5000);
  CHECK(r.editSelected("Interview!", "New question", 25));
  CHECK(r.activeId() == first && r.running() && r.elapsedMs(6000) == 5000);
  CHECK(r.plannedSeconds() == 35);
  CHECK(r.toggle(6000) && !r.running());
  CHECK(r.elapsedMs(999999) == 5000);
  CHECK(r.toggle(10000));
  CHECK(r.elapsedMs(14000) == 9000);
  CHECK(r.elapsedMs(999) == 5000); // backwards input cannot underflow
  CHECK(r.elapsedMs(25000) == 20000); // overtime does not advance automatically
  CHECK(r.activeId() == first && r.running());
  CHECK(r.loadSelected() && r.activeId() == second && r.selectedId() == second);
  CHECK(!r.running() && r.elapsedMs(99999) == 0);
  CHECK(r.toggle(20000));
  CHECK(r.loadNext() && r.activeId() == third && !r.running());
  CHECK(!r.loadNext() && r.activeId() == third);
  CHECK(r.loadPrevious() && r.activeId() == second && !r.running());
  CHECK(r.loadPrevious() && r.activeId() == first);
  CHECK(!r.loadPrevious());
  CHECK(r.select(second) && r.moveSelected(-1));
  CHECK(r.cues()[0].id == second && r.activeId() == first && r.selectedId() == second);
  CHECK(!r.moveSelected(-1) && !r.moveSelected(0) && r.moveSelected(1));
  CHECK(r.cues()[1].id == second && r.activeId() == first);
  CHECK(r.select(first) && r.toggle(100));
  CHECK(r.editSelected("Welcome revised", "", 2));
  CHECK(r.running() && r.elapsedMs(1100) == 1000);
  CHECK(r.removeSelected() && !r.active() && !r.running());
  CHECK(r.selectedId() == second && r.cues().size() == 2);
  CHECK(!r.toggle(1200) && r.loadSelected() && r.activeId() == second);
  CHECK(r.toggle(100));
  r.reset();
  CHECK(!r.running() && r.activeId() == second && r.elapsedMs(10000) == 0);
  CHECK(!r.select(999999) && r.selectedId() == second);
  const auto old = r.cues();
  CHECK(!r.replace({Cue{7,"one","",10}, Cue{7,"two","",10}}));
  CHECK(r.cues().size() == old.size() && r.activeId() == second);
  CHECK(!r.replace({Cue{0,"one","",10}}));
  CHECK(!r.replace({Cue{1,"","",10}}));
  CHECK(r.cues().size() == old.size());
  CHECK(r.replace({Cue{999,"A","",0}, Cue{123,"B","",14400}}));
  CHECK(r.activeId() == 999 && r.selectedId() == 999 && !r.running());
  CHECK(r.add("C", "", 1) && r.selectedId() == 1);
  CHECK(r.toggle(-100));
  CHECK(r.elapsedMs(std::numeric_limits<std::int64_t>::max()) == kMaxElapsedMs);
  CHECK(r.toggle(std::numeric_limits<std::int64_t>::max()));
  CHECK(r.elapsedMs(0) == kMaxElapsedMs);
  CHECK(r.replace({}) && !r.active() && !r.selected());
  for (int i = 0; i < 100; ++i)
    CHECK(r.add("Cue", "", 1));
  CHECK(r.cues().size() == 100 && r.plannedSeconds() == 100);
  CHECK(!r.add("101", "", 1));
  CHECK(r.select(r.cues()[50].id) && r.removeSelected());
  CHECK(r.add("new", "", 1) && r.cues().size() == 100);
  CHECK(!r.replace(std::vector<Cue>(101, Cue{1,"A","",1})));
  CHECK(r.cues().size() == 100);
  std::cout << "CueBloom model: " << checks << " checks passed\n";
}
