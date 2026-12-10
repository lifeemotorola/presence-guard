/*
 * Test-only companion for disposable OBS 33.0.1. It is not shipped to users.
 * It creates a scene and changes preview/program only in the isolated test OBS;
 * it never starts streaming or recording. GPL-2.0-or-later.
 */
#include <obs-module.h>
#include <obs-frontend-api.h>

#include <QApplication>
#include <QEventLoop>
#include <QFile>
#include <QFileDialog>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QMainWindow>
#include <QMessageBox>
#include <QPointer>
#include <QPushButton>
#include <QTableWidget>
#include <QTimer>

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
	blog(condition ? LOG_INFO : LOG_ERROR, "[scenetrace-test] %s", line.toUtf8().constData());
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
	blog(failures ? LOG_ERROR : LOG_INFO, "[scenetrace-test] DONE phase=%d failures=%d", phase, failures);
	if (mainWindow)
		QTimer::singleShot(250, mainWindow.data(), [] {
			if (mainWindow)
				mainWindow->close();
		});
}
QString currentSceneName()
{
	obs_source_t *scene = obs_frontend_get_current_scene();
	const char *name = scene ? obs_source_get_name(scene) : nullptr;
	const QString result = name ? QString::fromUtf8(name) : QString();
	obs_source_release(scene);
	return result;
}
bool tableContains(QTableWidget *table, int column, const QString &needle)
{
	if (!table)
		return false;
	for (int row = 0; row < table->rowCount(); ++row)
		if (table->item(row, column) && table->item(row, column)->text().contains(needle))
			return true;
	return false;
}
void exerciseExport(QPushButton *button, const QString &path)
{
	QTimer::singleShot(0, [path] {
		auto *dialog = qobject_cast<QFileDialog *>(QApplication::activeModalWidget());
		record(dialog != nullptr, "export opens a save dialog");
		if (!dialog)
			return;
		dialog->selectFile(path);
		record(QMetaObject::invokeMethod(dialog, "accept", Qt::DirectConnection), "save dialog accepted");
		QTimer::singleShot(0, [] {
			auto *box = qobject_cast<QMessageBox *>(QApplication::activeModalWidget());
			record(box && box->button(QMessageBox::Ok), "export confirmation is shown");
			if (box && box->button(QMessageBox::Ok))
				box->button(QMessageBox::Ok)->click();
		});
	});
	button->click();
}
void run()
{
	mainWindow = static_cast<QMainWindow *>(obs_frontend_get_main_window());
	auto *panel = mainWindow ? mainWindow->findChild<QWidget *>(QStringLiteral("sceneTraceDock")) : nullptr;
	record(panel != nullptr, "packaged SceneTrace dock registered in OBS");
	if (!panel) {
		finish();
		return;
	}
	auto *toggle = panel->findChild<QPushButton *>(QStringLiteral("toggleObservation"));
	auto *exportButton = panel->findChild<QPushButton *>(QStringLiteral("exportReport"));
	auto *scenes = panel->findChild<QTableWidget *>(QStringLiteral("sceneTable"));
	auto *events = panel->findChild<QTableWidget *>(QStringLiteral("eventTable"));
	auto *program = panel->findChild<QLabel *>(QStringLiteral("programScene"));
	auto *render = panel->findChild<QLabel *>(QStringLiteral("renderMetric"));
	auto *network = panel->findChild<QLabel *>(QStringLiteral("networkMetric"));
	record(toggle && exportButton && scenes && events && program && render && network, "dock controls exist");
	if (!toggle || !exportButton || !scenes || !events || !program || !render || !network) {
		finish();
		return;
	}
	record(toggle->text() == QStringLiteral("Start observing") && !exportButton->isEnabled() &&
		       scenes->rowCount() == 0 && events->rowCount() == 0,
	       phase == 2 ? "a restart begins with no saved observation" : "observation starts off and empty");
	record(!obs_frontend_streaming_active() && !obs_frontend_recording_active(), "OBS outputs are offline");
	if (phase == 2) {
		finish();
		return;
	}
	obs_source_t *original = obs_frontend_get_current_scene();
	const QString initial = currentSceneName();
	record(original && !initial.isEmpty(), "OBS has an initial program scene");
	if (!original) {
		finish();
		return;
	}
	const auto before = obs_get_total_frames();
	toggle->click();
	waitMs(1600);
	const auto after = obs_get_total_frames();
	record(toggle->text() == QStringLiteral("Stop observing") && scenes->rowCount() >= 1,
	       "starting observation populates the scene breakdown");
	record(currentSceneName() == initial && program->text().contains(initial),
	       "observing does not switch the program scene");
	record(network->text() == QStringLiteral("—"), "offline main-stream counter is unavailable, not zero");
	if (after > before)
		record(render->text() != QStringLiteral("—"), "real OBS rendering counters reach the dock");
	else
		blog(LOG_INFO,
		     "[scenetrace-test] OBS did not render frames on this runner; render counter assertion skipped");

	obs_scene_t *beta = obs_scene_create("SceneTrace test beta");
	record(beta != nullptr, "created a test scene in disposable OBS");
	if (beta) {
		waitMs(500);
		obs_frontend_set_current_scene(original);
		waitMs(500);
		obs_frontend_set_preview_program_mode(true);
		waitMs(350);
		obs_frontend_set_current_preview_scene(obs_scene_get_source(beta));
		waitMs(1300);
		record(currentSceneName() == initial && program->text().contains(initial),
		       "Studio Mode preview changes do not become program observations");
		obs_frontend_preview_program_trigger_transition();
		waitMs(1600);
		record(currentSceneName() == QStringLiteral("SceneTrace test beta"), "test transition reaches program");
		record(program->text().contains(QStringLiteral("SceneTrace test beta")) &&
			       tableContains(scenes, 0, QStringLiteral("SceneTrace test beta")),
		       "new program scene appears in the breakdown");
		record(tableContains(events, 2, QStringLiteral("Program scene changed")),
		       "program change appears in timeline");
	}
	const QString screenshot = qEnvironmentVariable("SCENETRACE_REAL_SCREENSHOT");
	if (!screenshot.isEmpty())
		record(panel->grab().save(screenshot), "real OBS dock screenshot saved");
	record(!obs_frontend_streaming_active() && !obs_frontend_recording_active(),
	       "observation never starts streaming or recording");
	toggle->click();
	record(toggle->text() == QStringLiteral("Start observing") && exportButton->isEnabled(),
	       "stopped report remains exportable");
	const QString reportPath = qEnvironmentVariable("SCENETRACE_TEST_EXPORT");
	QApplication::setAttribute(Qt::AA_DontUseNativeDialogs);
	exerciseExport(exportButton, reportPath);
	QFile file(reportPath);
	const bool opened = file.open(QIODevice::ReadOnly);
	record(opened, "operator-selected JSON report exists");
	if (opened) {
		const auto root = QJsonDocument::fromJson(file.readAll()).object();
		record(root.value("format").toString() == QStringLiteral("SceneTrace") &&
			       !root.value("running_at_export").toBool() && root.value("scenes").toArray().size() >= 2,
		       "report contains the stopped observation and both program scenes");
	}
	if (beta)
		obs_scene_release(beta);
	obs_source_release(original);
	finish();
}

void frontendEvent(enum obs_frontend_event event, void *)
{
	if (event == OBS_FRONTEND_EVENT_FINISHED_LOADING)
		QTimer::singleShot(1500, [] { run(); });
}
} // namespace

bool obs_module_load(void)
{
	resultPath = qEnvironmentVariable("SCENETRACE_TEST_RESULT");
	phase = qEnvironmentVariableIntValue("SCENETRACE_TEST_PHASE");
	if (resultPath.isEmpty() || (phase != 1 && phase != 2))
		return false;
	obs_frontend_add_event_callback(frontendEvent, nullptr);
	return true;
}

void obs_module_unload(void)
{
	obs_frontend_remove_event_callback(frontendEvent, nullptr);
}
