/* CueBloom for OBS Studio. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#include <obs-module.h>
#include <obs-frontend-api.h>
#include <obs-hotkey.h>
#include <plugin-support.h>
#include <util/bmem.h>
#include <util/config-file.h>
#include <QMetaObject>
#include <QThread>
#include <mutex>

#include "cue-dock.hpp"

OBS_DECLARE_MODULE()
OBS_MODULE_USE_DEFAULT_LOCALE(PLUGIN_NAME, "en-US")
OBS_MODULE_AUTHOR("Emmanuel Suah")

MODULE_EXPORT const char *obs_module_description(void)
{
	return "CueBloom: an operator-only rundown and cue timer for OBS Studio.";
}

namespace {
constexpr const char *kDockId = "cuebloom-dock";
std::mutex dockMutex;
cuebloom::CueDock *dock = nullptr;
obs_hotkey_id toggleId = OBS_INVALID_HOTKEY_ID;
obs_hotkey_id nextId = OBS_INVALID_HOTKEY_ID;
obs_hotkey_id resetId = OBS_INVALID_HOTKEY_ID;

// Hotkeys may arrive off the GUI thread. Hold the mutex until the queued call
// has a receiver; Qt drops it if the receiver is destroyed before delivery.
void queueAction(void (cuebloom::CueDock::*method)())
{
	std::lock_guard<std::mutex> lock(dockMutex);
	auto *target = dock;
	if (target)
		QMetaObject::invokeMethod(target, [target, method] { (target->*method)(); }, Qt::QueuedConnection);
}
void toggleHotkey(void *, obs_hotkey_id, obs_hotkey_t *, bool pressed)
{
	if (pressed)
		queueAction(&cuebloom::CueDock::toggleTimer);
}
void nextHotkey(void *, obs_hotkey_id, obs_hotkey_t *, bool pressed)
{
	if (pressed)
		queueAction(&cuebloom::CueDock::nextCue);
}
void resetHotkey(void *, obs_hotkey_id, obs_hotkey_t *, bool pressed)
{
	if (pressed)
		queueAction(&cuebloom::CueDock::resetTimer);
}
// OBS Settings stores frontend hotkey bindings in each profile, but modules
// are responsible for loading their own bindings at startup and profile change.
void loadProfileHotkeys()
{
	config_t *profile = obs_frontend_get_profile_config();
	if (!profile)
		return;
	const struct {
		obs_hotkey_id id;
		const char *name;
	} keys[] = {{toggleId, "cuebloom_toggle"}, {nextId, "cuebloom_next"}, {resetId, "cuebloom_reset"}};
	for (const auto &key : keys) {
		if (key.id == OBS_INVALID_HOTKEY_ID)
			continue;
		const char *json = config_get_string(profile, "Hotkeys", key.name);
		obs_data_t *data = json ? obs_data_create_from_json(json) : nullptr;
		obs_data_array_t *bindings = data ? obs_data_get_array(data, "bindings") : nullptr;
		if (bindings) {
			obs_hotkey_load(key.id, bindings);
			obs_data_array_release(bindings);
		} else {
			// Do not carry the previous profile's shortcut into a profile with none.
			obs_hotkey_load_bindings(key.id, nullptr, 0);
		}
		obs_data_release(data);
	}
}
void removeDock()
{
	bool hadDock = false;
	{
		std::lock_guard<std::mutex> lock(dockMutex);
		hadDock = dock != nullptr;
		dock = nullptr;
	}
	if (hadDock)
		obs_frontend_remove_dock(kDockId);
}
void frontendEvent(enum obs_frontend_event event, void *)
{
	if (event == OBS_FRONTEND_EVENT_PROFILE_CHANGED) {
		loadProfileHotkeys();
		return;
	}
	if (event != OBS_FRONTEND_EVENT_EXIT)
		return;
	{
		std::lock_guard<std::mutex> lock(dockMutex);
		if (!dock)
			return;
		if (QThread::currentThread() != dock->thread()) {
			// The receiver is protected until Qt queues the call; if it is destroyed,
			// Qt drops the call. OBS 33 normally sends EXIT on the GUI thread.
			QMetaObject::invokeMethod(dock, [] { removeDock(); }, Qt::QueuedConnection);
			return;
		}
	}
	removeDock();
}
} // namespace

bool obs_module_load(void)
{
	char *path = obs_module_config_path("rundown.json");
	if (!path)
		return false;
	const QString config = QString::fromUtf8(path);
	bfree(path);
	auto *created = new cuebloom::CueDock(config);
	if (!obs_frontend_add_dock_by_id(kDockId, obs_module_text("CueBloom.DockTitle"), created)) {
		delete created;
		obs_log(LOG_WARNING, "could not register the CueBloom dock");
		return false;
	}
	{
		std::lock_guard<std::mutex> lock(dockMutex);
		dock = created;
	}
	QObject::connect(created, &QObject::destroyed, [created] {
		std::lock_guard<std::mutex> lock(dockMutex);
		if (dock == created)
			dock = nullptr;
	});
	toggleId = obs_hotkey_register_frontend("cuebloom_toggle", obs_module_text("CueBloom.Hotkey.Toggle"),
						toggleHotkey, nullptr);
	nextId = obs_hotkey_register_frontend("cuebloom_next", obs_module_text("CueBloom.Hotkey.Next"), nextHotkey,
					      nullptr);
	resetId = obs_hotkey_register_frontend("cuebloom_reset", obs_module_text("CueBloom.Hotkey.Reset"), resetHotkey,
					       nullptr);
	loadProfileHotkeys();
	obs_frontend_add_event_callback(frontendEvent, nullptr);
	obs_log(LOG_INFO, "loaded (version %s; operator-only rundown)", PLUGIN_VERSION);
	return true;
}

void obs_module_unload(void)
{
	obs_frontend_remove_event_callback(frontendEvent, nullptr);
	if (toggleId != OBS_INVALID_HOTKEY_ID)
		obs_hotkey_unregister(toggleId);
	if (nextId != OBS_INVALID_HOTKEY_ID)
		obs_hotkey_unregister(nextId);
	if (resetId != OBS_INVALID_HOTKEY_ID)
		obs_hotkey_unregister(resetId);
	removeDock();
	obs_log(LOG_INFO, "unloaded");
}
