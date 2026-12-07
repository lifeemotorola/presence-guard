/*
 * Test-only companion module: drives the packaged CueBloom in disposable OBS
 * 33.0.1. Never included in the user package. No streaming or recording.
 * Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later; no warranty.
 */
#include <obs-module.h>
#include <obs-frontend-api.h>
#include <obs-hotkey.h>
#include <util/bmem.h>
#include <util/config-file.h>

#include <QApplication>
#include <QDialog>
#include <QDialogButtonBox>
#include <QDockWidget>
#include <QEventLoop>
#include <QFile>
#include <QLabel>
#include <QLineEdit>
#include <QListWidget>
#include <QMainWindow>
#include <QMessageBox>
#include <QPlainTextEdit>
#include <QPointer>
#include <QPushButton>
#include <QSpinBox>
#include <QTimer>

#include <cstring>
#include <thread>

OBS_DECLARE_MODULE()
OBS_MODULE_AUTHOR("Emmanuel Suah")

namespace {
QPointer<QMainWindow> mainWindow;
QString resultPath;
int phase = 0;
int failures = 0;

void record(bool condition, const QString &description)
{
	if (!condition)
		++failures;
	const QString line = QString(condition ? "PASS " : "FAIL ") + description;
	blog(condition ? LOG_INFO : LOG_ERROR, "[cuebloom-test] %s", line.toUtf8().constData());
	QFile file(resultPath);
	if (file.open(QIODevice::WriteOnly | QIODevice::Append | QIODevice::Text))
		file.write((line + '\n').toUtf8());
}
void waitMs(int milliseconds)
{
	QEventLoop loop;
	QTimer::singleShot(milliseconds, &loop, &QEventLoop::quit);
	loop.exec();
}
void finish()
{
	QFile file(resultPath);
	if (file.open(QIODevice::WriteOnly | QIODevice::Append | QIODevice::Text))
		file.write(QString("DONE phase=%1 failures=%2\n").arg(phase).arg(failures).toUtf8());
	blog(failures ? LOG_ERROR : LOG_INFO, "[cuebloom-test] DONE phase=%d failures=%d", phase, failures);
	if (mainWindow)
		QTimer::singleShot(250, mainWindow.data(), [] {
			if (mainWindow)
				mainWindow->close();
		});
}
struct SearchKey {
	const char *name;
	obs_hotkey_id id = OBS_INVALID_HOTKEY_ID;
};
bool findKey(void *data, obs_hotkey_id id, obs_hotkey_t *key)
{
	auto *search = static_cast<SearchKey *>(data);
	if (std::strcmp(obs_hotkey_get_name(key), search->name) == 0) {
		search->id = id;
		return false;
	}
	return true;
}
obs_hotkey_id key(const char *name)
{
	SearchKey search{name};
	obs_enum_hotkeys(findKey, &search);
	return search.id;
}
void press(obs_hotkey_id id, bool pressed = true)
{
	// Exercise CueBloom's GUI-thread dispatch from a worker. OBS enables routed
	// callbacks in its normal frontend, before FINISHED_LOADING.
	std::thread worker([id, pressed] { obs_hotkey_trigger_routed_callback(id, pressed); });
	worker.join();
	waitMs(120);
}
// OBS's Settings dialog saves frontend bindings in the active profile. Write
// the same format here, then exercise actual binding resolution after restart.
constexpr obs_key_combination_t toggleBinding{0, OBS_KEY_F13};
constexpr obs_key_combination_t nextBinding{0, OBS_KEY_F14};
constexpr obs_key_combination_t resetBinding{0, OBS_KEY_F15};

bool saveBinding(obs_hotkey_id id, const char *name, obs_key_combination_t combo)
{
	config_t *profile = obs_frontend_get_profile_config();
	if (!profile)
		return false;
	obs_hotkey_load_bindings(id, &combo, 1);
	obs_data_array_t *array = obs_hotkey_save(id);
	if (!array || obs_data_array_count(array) != 1) {
		obs_data_array_release(array);
		return false;
	}
	obs_data_t *object = obs_data_create();
	obs_data_set_array(object, "bindings", array);
	config_set_string(profile, "Hotkeys", name, obs_data_get_json(object));
	obs_data_release(object);
	obs_data_array_release(array);
	return config_save_safe(profile, "tmp", nullptr) == CONFIG_SUCCESS;
}
bool hasBinding(obs_hotkey_id id, obs_key_combination_t combo)
{
	struct SearchBinding {
		obs_hotkey_id id;
		obs_key_combination_t combo;
		bool found = false;
	} search{id, combo};
	obs_enum_hotkey_bindings(
		[](void *data, size_t, obs_hotkey_binding_t *binding) {
			auto &search = *static_cast<SearchBinding *>(data);
			const auto current = obs_hotkey_binding_get_key_combination(binding);
			if (obs_hotkey_binding_get_hotkey_id(binding) == search.id && current.key == search.combo.key &&
			    current.modifiers == search.combo.modifiers)
				search.found = true;
			return true;
		},
		&search);
	return search.found;
}
void inject(obs_key_combination_t combo)
{
	std::thread worker([combo] {
		obs_hotkey_inject_event(combo, true);
		obs_hotkey_inject_event(combo, false);
	});
	worker.join();
	waitMs(200);
}
QByteArray currentProfile()
{
	char *name = obs_frontend_get_current_profile();
	const QByteArray result(name ? name : "");
	bfree(name);
	return result;
}
void runTests()
{
	if (!mainWindow) {
		record(false, "OBS main window exists");
		finish();
		return;
	}
	auto *dock = mainWindow->findChild<QDockWidget *>("cuebloom-dock", Qt::FindDirectChildrenOnly);
	auto *ui = dock ? dock->findChild<QWidget *>("cueBloomRoot") : nullptr;
	auto *list = ui ? ui->findChild<QListWidget *>("cueList") : nullptr;
	auto *current = ui ? ui->findChild<QLabel *>("currentCue") : nullptr;
	auto *clock = ui ? ui->findChild<QLabel *>("timerDisplay") : nullptr;
	auto *status = ui ? ui->findChild<QLabel *>("timerStatus") : nullptr;
	auto *notes = ui ? ui->findChild<QPlainTextEdit *>("cueNotes") : nullptr;
	auto *start = ui ? ui->findChild<QPushButton *>("startButton") : nullptr;
	auto *sample = ui ? ui->findChild<QPushButton *>("exampleButton") : nullptr;
	auto *add = ui ? ui->findChild<QPushButton *>("addButton") : nullptr;
	auto *load = ui ? ui->findChild<QPushButton *>("loadButton") : nullptr;
	const obs_hotkey_id toggle = key("cuebloom_toggle"), next = key("cuebloom_next"), reset = key("cuebloom_reset");
	record(dock && ui && list && current && clock && status && notes && start && sample && add && load &&
		       toggle != OBS_INVALID_HOTKEY_ID && next != OBS_INVALID_HOTKEY_ID &&
		       reset != OBS_INVALID_HOTKEY_ID,
	       "real OBS exposes the dock, controls and three assignable hotkeys");
	if (!dock || !ui || !list || !current || !clock || !status || !notes || !start || !sample || !add || !load ||
	    toggle == OBS_INVALID_HOTKEY_ID || next == OBS_INVALID_HOTKEY_ID || reset == OBS_INVALID_HOTKEY_ID) {
		finish();
		return;
	}
	dock->show();
	QApplication::processEvents();
	obs_source_t *scene = obs_frontend_get_current_scene();
	const bool streaming = obs_frontend_streaming_active(), recording = obs_frontend_recording_active();
	record(scene && !streaming && !recording, "test OBS starts with a scene and no live output");

	if (phase == 1) {
		record(list->count() == 0 && !start->isEnabled(), "first launch starts with an empty rundown");
		sample->click();
		record(list->count() == 3 && current->text() == "Welcome" && clock->text() == "03:00",
		       "sample creates three editable cues and loads the first, paused");
		// A hotkey dispatched while the modal editor is open must not load the next cue.
		QTimer::singleShot(0, [next] {
			auto *dialog = qobject_cast<QDialog *>(QApplication::activeModalWidget());
			auto *title = dialog ? dialog->findChild<QLineEdit *>("cueTitleInput") : nullptr;
			auto *notesInput = dialog ? dialog->findChild<QPlainTextEdit *>("cueNotesInput") : nullptr;
			auto *minutes = dialog ? dialog->findChild<QSpinBox *>("cueMinutesInput") : nullptr;
			auto *seconds = dialog ? dialog->findChild<QSpinBox *>("cueSecondsInput") : nullptr;
			auto *buttons = dialog ? dialog->findChild<QDialogButtonBox *>() : nullptr;
			const bool ready = dialog && title && notesInput && minutes && seconds && buttons &&
					   buttons->button(QDialogButtonBox::Save);
			record(ready, "cue editor opens inside OBS");
			if (!ready) {
				if (dialog)
					dialog->reject();
				return;
			}
			title->setText(QString::fromUtf8("Guest & questions"));
			notesInput->setPlainText(QString::fromUtf8("Private note: café"));
			minutes->setValue(0);
			seconds->setValue(0);
			obs_hotkey_trigger_routed_callback(next, true);
			QTimer::singleShot(150, dialog,
					   [buttons] { buttons->button(QDialogButtonBox::Save)->click(); });
		});
		add->click();
		record(list->count() == 4 && current->text() == "Welcome",
		       "add cue saves locally and ignores a hotkey during editing");
		list->setCurrentRow(3);
		load->click();
		QApplication::processEvents();
		record(current->text() == "Guest & questions" && clock->text() == "00:00" &&
			       status->text().contains("UNTIMED"),
		       "selection loads the saved untimed cue without changing OBS scenes");
		press(toggle, false);
		record(start->text() == "Start timer", "hotkey release alone does not start the timer");
		press(toggle);
		record(start->text() == "Pause timer", "start hotkey runs through the GUI event queue");
		waitMs(1300);
		press(toggle);
		record(clock->text() != "00:00" && start->text() == "Resume timer",
		       "untimed cue counts up and pause retains elapsed time");
		press(reset);
		record(clock->text() == "00:00" && start->text() == "Start timer",
		       "reset hotkey pauses and resets the active timer");
		list->setCurrentRow(0);
		load->click();
		press(next);
		record(current->text() == "Main segment" && start->text() == "Start timer",
		       "next hotkey advances exactly one cue and stays paused");
		record(saveBinding(toggle, "cuebloom_toggle", toggleBinding) &&
			       saveBinding(next, "cuebloom_next", nextBinding) &&
			       saveBinding(reset, "cuebloom_reset", resetBinding),
		       "configured three hotkeys in the active OBS profile");
		inject(toggleBinding); // running at shutdown: must not resume after restart
		record(start->text() == "Pause timer", "assigned key runs the timer and is ready for restart test");
		dock->hide();
		dock->show();
		QApplication::processEvents();
		record(current->text() == "Main segment" && list->count() == 4,
		       "hiding and reopening the dock preserves the rundown");
	} else {
		record(list->count() == 4 && current->text() == "Welcome" && clock->text() == "03:00" &&
			       start->text() == "Start timer",
		       "rundown survives restart but timer reopens paused at the first cue");
		record(hasBinding(toggle, toggleBinding) && hasBinding(next, nextBinding) &&
			       hasBinding(reset, resetBinding),
		       "all three assigned shortcuts survive an OBS restart");
		inject(nextBinding);
		record(current->text() == "Main segment" && start->text() == "Start timer",
		       "restored Next binding loads the next cue");
		inject(toggleBinding);
		record(start->text() == "Pause timer", "restored Start binding runs the timer");
		inject(resetBinding);
		record(clock->text() == "15:00" && start->text() == "Start timer",
		       "restored Reset binding pauses and resets the timer");

		// Switching profiles leaves the single rundown alone, but OBS hotkeys
		// must follow each profile. Decline an optional OBS restart prompt.
		const QByteArray originalProfile = currentProfile();
		QTimer dismissRestart;
		QObject::connect(&dismissRestart, &QTimer::timeout, [] {
			auto *box = qobject_cast<QMessageBox *>(QApplication::activeModalWidget());
			if (box && box->button(QMessageBox::No))
				box->button(QMessageBox::No)->click();
		});
		dismissRestart.start(100);
		obs_frontend_create_profile("CueBloom test profile");
		waitMs(200);
		record(currentProfile() == "CueBloom test profile" && !hasBinding(toggle, toggleBinding) &&
			       !hasBinding(next, nextBinding) && !hasBinding(reset, resetBinding) &&
			       list->count() == 4 && current->text() == "Main segment",
		       "a new OBS profile has no shortcuts but keeps the shared rundown");
		inject(toggleBinding);
		record(start->text() == "Start timer", "the old profile's shortcut does not leak into the new one");
		// A malformed binding should also clear the previous profile's key.
		bool wroteMalformed = false;
		config_t *newProfile = obs_frontend_get_profile_config();
		if (newProfile && currentProfile() == "CueBloom test profile") {
			config_set_string(newProfile, "Hotkeys", "cuebloom_toggle", "{\"bindings\":\"invalid\"}");
			wroteMalformed = config_save_safe(newProfile, "tmp", nullptr) == CONFIG_SUCCESS;
		}
		record(wroteMalformed, "saved a malformed binding in the disposable profile");
		if (!originalProfile.isEmpty())
			obs_frontend_set_current_profile(originalProfile.constData());
		waitMs(200);
		record(!originalProfile.isEmpty() && currentProfile() == originalProfile &&
			       hasBinding(toggle, toggleBinding) && hasBinding(next, nextBinding) &&
			       hasBinding(reset, resetBinding),
		       "switching back restores the original profile's shortcuts");
		inject(toggleBinding);
		record(start->text() == "Pause timer", "restored original-profile shortcut works");
		inject(resetBinding);
		obs_frontend_set_current_profile("CueBloom test profile");
		waitMs(200);
		record(currentProfile() == "CueBloom test profile" && !hasBinding(toggle, toggleBinding),
		       "a malformed profile binding cannot retain the previous profile's shortcut");
		inject(toggleBinding);
		record(start->text() == "Start timer", "malformed profile shortcut remains inactive");
		if (!originalProfile.isEmpty())
			obs_frontend_set_current_profile(originalProfile.constData());
		waitMs(200);
		dismissRestart.stop();
		record(currentProfile() == originalProfile && hasBinding(toggle, toggleBinding),
		       "original shortcut can be restored again after a malformed profile");
		list->setCurrentRow(3);
		load->click();
		QApplication::processEvents();
		record(current->text() == "Guest & questions" &&
			       notes->toPlainText() == QString::fromUtf8("Private note: café") &&
			       status->text().contains("UNTIMED"),
		       "private Unicode notes and untimed cue survive restart");
		press(toggle);
		press(reset);
		record(clock->text() == "00:00" && start->text() == "Start timer", "hotkeys still work after restart");
	}
	obs_source_t *after = obs_frontend_get_current_scene();
	record(after && scene == after && obs_frontend_streaming_active() == streaming &&
		       obs_frontend_recording_active() == recording,
	       "cue operations did not switch scene, stream, or record");
	if (after)
		obs_source_release(after);
	if (scene)
		obs_source_release(scene);
	finish();
}
void frontendEvent(enum obs_frontend_event event, void *)
{
	if (event == OBS_FRONTEND_EVENT_FINISHED_LOADING && mainWindow)
		QTimer::singleShot(2000, mainWindow.data(), [] { runTests(); });
}
} // namespace

bool obs_module_load(void)
{
	resultPath = QString::fromLocal8Bit(qgetenv("CUEBLOOM_TEST_RESULT"));
	phase = qEnvironmentVariableIntValue("CUEBLOOM_TEST_PHASE");
	if (resultPath.isEmpty() || (phase != 1 && phase != 2))
		return false;
	mainWindow = qobject_cast<QMainWindow *>(static_cast<QWidget *>(obs_frontend_get_main_window()));
	if (!mainWindow) {
		record(false, "disposable OBS main window initialized");
		return false;
	}
	obs_frontend_add_event_callback(frontendEvent, nullptr);
	return true;
}
void obs_module_unload(void)
{
	obs_frontend_remove_event_callback(frontendEvent, nullptr);
}
