/* SceneTrace for OBS Studio. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#include <obs-module.h>
#include <obs-frontend-api.h>
#include <media-io/video-io.h>
#include <plugin-support.h>

#include <QMetaObject>
#include <QThread>

#include <chrono>
#include <memory>
#include <mutex>

#include "trace-dock.hpp"

OBS_DECLARE_MODULE()
OBS_MODULE_USE_DEFAULT_LOCALE(PLUGIN_NAME, "en-US")
OBS_MODULE_AUTHOR("Emmanuel Suah")

MODULE_EXPORT const char *obs_module_description(void)
{
	return "SceneTrace: a read-only, scene-aware OBS performance diary.";
}

namespace {
constexpr const char *kDockId = "scenetrace-dock";

// Only called on the GUI thread. No capture of audio/video, settings, service
// URLs or credentials. OBS owns each object; references are released promptly.
class ObsReader {
public:
	scenetrace::Reading read()
	{
		using namespace std::chrono;
		scenetrace::Reading value;
		value.timeMs = static_cast<std::uint64_t>(
			duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count());
		if (obs_source_t *scene = obs_frontend_get_current_scene()) {
			const char *id = obs_source_get_uuid(scene);
			const char *name = obs_source_get_name(scene);
			value.scene.id = id ? id : "";
			value.scene.name = name ? name : "";
			obs_source_release(scene);
		}
		video_t *video = obs_get_video();
		if (video != video_) {
			video_ = video;
			++videoGeneration_;
		}
		if (video) {
			value.render = {true, obs_get_total_frames(), obs_get_lagged_frames(), videoGeneration_};
			// These are OBS's video-output counters, not an individual encoder.
			// No active output means the skipped-frame percentage is unavailable.
			if (obs_video_active()) {
				value.encode = {true, video_output_get_total_frames(video),
						video_output_get_skipped_frames(video), videoGeneration_};
			}
		}
		obs_output_t *output = obs_frontend_streaming_active() ? obs_frontend_get_streaming_output() : nullptr;
		if (output != stream_) {
			stream_ = output; // identity only; never dereferenced after release
			++streamGeneration_;
		}
		if (output) {
			if (obs_output_active(output) && !obs_output_reconnecting(output)) {
				const int total = obs_output_get_total_frames(output);
				const int dropped = obs_output_get_frames_dropped(output);
				if (total >= 0 && dropped >= 0)
					value.network = {true, static_cast<std::uint64_t>(total),
							 static_cast<std::uint64_t>(dropped), streamGeneration_};
			}
			obs_output_release(output);
		}
		return value;
	}
	void streamBoundary() { ++streamGeneration_; }

private:
	video_t *video_ = nullptr;
	obs_output_t *stream_ = nullptr;
	std::uint64_t videoGeneration_ = 0;
	std::uint64_t streamGeneration_ = 0;
};

std::mutex dockMutex;
scenetrace::TraceDock *dock = nullptr;
std::shared_ptr<ObsReader> reader;

void removeDock()
{
	bool hadDock = false;
	{
		std::lock_guard<std::mutex> lock(dockMutex);
		hadDock = dock != nullptr;
		dock = nullptr;
		reader.reset();
	}
	if (hadDock)
		obs_frontend_remove_dock(kDockId);
}

void handleBoundary(scenetrace::TraceDock *target, const std::shared_ptr<ObsReader> &sampler,
		    enum obs_frontend_event event)
{
	if (event == OBS_FRONTEND_EVENT_STREAMING_STARTING || event == OBS_FRONTEND_EVENT_STREAMING_STARTED)
		sampler->streamBoundary();
	target->captureBoundary();
	if (event == OBS_FRONTEND_EVENT_STREAMING_STOPPING || event == OBS_FRONTEND_EVENT_STREAMING_STOPPED)
		sampler->streamBoundary();
}

void frontendEvent(enum obs_frontend_event event, void *)
{
	const bool relevant =
		event == OBS_FRONTEND_EVENT_SCENE_CHANGED || event == OBS_FRONTEND_EVENT_SCENE_COLLECTION_CHANGING ||
		event == OBS_FRONTEND_EVENT_SCENE_COLLECTION_CHANGED ||
		event == OBS_FRONTEND_EVENT_STREAMING_STARTING || event == OBS_FRONTEND_EVENT_STREAMING_STARTED ||
		event == OBS_FRONTEND_EVENT_STREAMING_STOPPING || event == OBS_FRONTEND_EVENT_STREAMING_STOPPED ||
		event == OBS_FRONTEND_EVENT_RECORDING_STARTED || event == OBS_FRONTEND_EVENT_RECORDING_STOPPING ||
		event == OBS_FRONTEND_EVENT_RECORDING_STOPPED;
	if (!relevant && event != OBS_FRONTEND_EVENT_EXIT)
		return;

	std::unique_lock<std::mutex> lock(dockMutex);
	auto *target = dock;
	const auto sampler = reader;
	if (!target || !sampler)
		return;
	if (QThread::currentThread() != target->thread()) {
		// Qt discards a queued call if its receiver dies. Holding the mutex
		// until it is queued prevents a race with module/dock teardown.
		if (event == OBS_FRONTEND_EVENT_EXIT)
			QMetaObject::invokeMethod(target, [] { removeDock(); }, Qt::QueuedConnection);
		else
			QMetaObject::invokeMethod(
				target, [target, sampler, event] { handleBoundary(target, sampler, event); },
				Qt::QueuedConnection);
		return;
	}
	lock.unlock();
	if (event == OBS_FRONTEND_EVENT_EXIT)
		removeDock();
	else
		handleBoundary(target, sampler, event);
}
} // namespace

bool obs_module_load(void)
{
	const auto sampler = std::make_shared<ObsReader>();
	auto *created = new scenetrace::TraceDock([sampler] { return sampler->read(); });
	if (!obs_frontend_add_dock_by_id(kDockId, obs_module_text("SceneTrace.DockTitle"), created)) {
		delete created;
		obs_log(LOG_WARNING, "could not register the SceneTrace dock");
		return false;
	}
	{
		std::lock_guard<std::mutex> lock(dockMutex);
		dock = created;
		reader = sampler;
	}
	QObject::connect(created, &QObject::destroyed, [created] {
		std::lock_guard<std::mutex> lock(dockMutex);
		if (dock == created)
			dock = nullptr;
	});
	obs_frontend_add_event_callback(frontendEvent, nullptr);
	obs_log(LOG_INFO, "loaded (version %s; read-only observation)", PLUGIN_VERSION);
	return true;
}

void obs_module_unload(void)
{
	obs_frontend_remove_event_callback(frontendEvent, nullptr);
	removeDock();
	obs_log(LOG_INFO, "unloaded");
}
