/* SceneTrace UI and report tests. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#include "report.hpp"
#include "trace-dock.hpp"

#include <QApplication>
#include <QFile>
#include <QFileDialog>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QMessageBox>
#include <QPushButton>
#include <QTableWidget>
#include <QTemporaryDir>
#include <QTimer>

#include <cstdlib>
#include <iostream>

using namespace scenetrace;
static int checks = 0;
#define CHECK(value) do { ++checks; if (!(value)) { std::cerr << __FILE__ << ':' << __LINE__ << ": " #value " failed\n"; std::exit(1); } } while (0)

template<class T> T *get(QWidget &widget, const char *name)
{
	auto *result = widget.findChild<T *>(QString::fromLatin1(name));
	CHECK(result != nullptr);
	return result;
}
void answer(QMessageBox::StandardButton button)
{
	QTimer::singleShot(0, [button] {
		auto *box = qobject_cast<QMessageBox *>(QApplication::activeModalWidget());
		CHECK(box != nullptr && box->button(button));
		box->button(button)->click();
	});
}
QByteArray bytes(const QString &path)
{
	QFile file(path);
	CHECK(file.open(QIODevice::ReadOnly));
	return file.readAll();
}
Counter counter(std::uint64_t total, std::uint64_t lost, std::uint64_t generation = 1)
{
	return {true, total, lost, generation};
}

int main(int argc, char **argv)
{
	QApplication::setAttribute(Qt::AA_DontUseNativeDialogs);
	QApplication app(argc, argv);
	QTemporaryDir dir;
	CHECK(dir.isValid());
	Trace report;
	QString error;
	CHECK(!exportReport(dir.filePath("empty.txt"), report, ReportFormat::Text, error) && !error.isEmpty());
	CHECK(!QFile::exists(dir.filePath("empty.txt")));
	Reading sample{1000, {"uuid-1", "<b>Intro & café</b>"}, counter(100, 1), {}, {}};
	CHECK(report.begin(sample));
	sample.timeMs = 2000;
	sample.render = counter(160, 3);
	CHECK(report.sample(sample));
	const QString json = dir.filePath("report.json");
	CHECK(exportReport(json, report, ReportFormat::Json, error));
	CHECK(error.isEmpty());
	const QJsonObject root = QJsonDocument::fromJson(bytes(json)).object();
	CHECK(root.value("format").toString() == "SceneTrace" && root.value("version").toInt() == 1);
	CHECK(root.value("running_at_export").toBool() && root.value("elapsed_ms").toString() == "1000");
	CHECK(root.value("events_omitted").toString() == "0" && !root.value("scene_limit_reached").toBool());
	const QJsonObject firstScene = root.value("scenes").toArray().at(0).toObject();
	CHECK(firstScene.value("scene_id").toString() == "uuid-1");
	CHECK(firstScene.value("scene_name").toString() == QStringLiteral("<b>Intro & café</b>"));
	CHECK(firstScene.value("render").toObject().value("frames").toString() == "60");
	CHECK(firstScene.value("render").toObject().value("lost").toString() == "2");
	CHECK(firstScene.value("main_stream").toObject().value("coverage_ms").toString() == "0");
	CHECK(root.value("events").toArray().at(1).toObject().value("type").toString() == "loss");
	const QString plain = dir.filePath("report.txt");
	CHECK(exportReport(plain, report, ReportFormat::Text, error));
	const QString content = QString::fromUtf8(bytes(plain));
	CHECK(content.contains(QStringLiteral("<b>Intro & café</b>")) && content.contains("2 / 60 (3.3%)"));
	CHECK(content.contains("not to the start of a recording or stream"));
	CHECK(content.contains("Scene names may be sensitive"));
	CHECK(!exportReport(dir.filePath("missing/report.txt"), report, ReportFormat::Text, error));
	CHECK(!error.isEmpty() && QFile::exists(plain));
	CHECK(durationText(3661000) == "01:01:01");
	CHECK(metricText(Metric{}, 1000) == QStringLiteral("—"));
	Metric partial{60, 2, 500, 1};
	CHECK(metricText(partial, 1000).endsWith(" *"));

	Reading now{0, {"id-a", "Intro"}, counter(100, 0), {}, {}};
	TraceDock dock([&] { return now; });
	dock.resize(440, 800);
	dock.show();
	app.processEvents();
	auto *toggle = get<QPushButton>(dock, "toggleObservation");
	auto *clear = get<QPushButton>(dock, "clearReport");
	auto *exportButton = get<QPushButton>(dock, "exportReport");
	auto *sceneTable = get<QTableWidget>(dock, "sceneTable");
	auto *eventTable = get<QTableWidget>(dock, "eventTable");
	CHECK(toggle->text() == "Start observing" && !clear->isEnabled() && !exportButton->isEnabled());
	CHECK(sceneTable->rowCount() == 0 && eventTable->rowCount() == 0);
	toggle->click();
	CHECK(toggle->text() == "Stop observing" && !clear->isEnabled() && exportButton->isEnabled());
	CHECK(sceneTable->rowCount() == 1 && eventTable->rowCount() == 1);
	CHECK(get<QLabel>(dock, "programScene")->text() == "Program: Intro");
	now.timeMs = 1000;
	now.render = counter(160, 2);
	dock.captureBoundary();
	CHECK(get<QLabel>(dock, "elapsedTime")->text() == "00:00:01");
	CHECK(get<QLabel>(dock, "renderMetric")->text().contains("2 / 60 (3.3%)"));
	CHECK(get<QLabel>(dock, "networkMetric")->text() == QStringLiteral("—"));
	CHECK(eventTable->rowCount() == 2 && eventTable->item(0, 2)->text().contains("Render +2"));
	now.timeMs = 2000;
	now.scene = {"id-b", "Gameplay <b>literal</b>"};
	now.render = counter(220, 2);
	now.encode = counter(100, 0);
	now.network = counter(100, 0);
	dock.captureBoundary();
	CHECK(sceneTable->rowCount() == 2 && sceneTable->item(0, 1)->text() == "00:00:02");
	CHECK(sceneTable->item(1, 0)->text() == "Gameplay <b>literal</b>");
	CHECK(get<QLabel>(dock, "programScene")->textFormat() == Qt::PlainText);
	CHECK(eventTable->item(0, 2)->text() == "Program scene changed");
	now.timeMs = 3000;
	now.render = counter(280, 2);
	now.encode = counter(160, 1);
	now.network = counter(160, 3);
	dock.captureBoundary();
	CHECK(sceneTable->item(1, 3)->text().contains("1 / 60"));
	CHECK(sceneTable->item(1, 4)->text().contains("3 / 60"));
	CHECK(get<QLabel>(dock, "networkMetric")->text().contains(" *"));
	if (qEnvironmentVariableIsSet("SCENETRACE_UI_SCREENSHOT"))
		CHECK(dock.grab().save(qEnvironmentVariable("SCENETRACE_UI_SCREENSHOT")));

	// Exercise the actual export button, non-native save dialog and success notice.
	const QString uiPath = dir.filePath("through-dock.json");
	QTimer::singleShot(0, [&] {
		auto *dialog = qobject_cast<QFileDialog *>(QApplication::activeModalWidget());
		CHECK(dialog != nullptr);
		dialog->selectFile(uiPath);
		CHECK(QMetaObject::invokeMethod(dialog, "accept", Qt::DirectConnection));
		answer(QMessageBox::Ok);
	});
	exportButton->click();
	CHECK(QFile::exists(uiPath));
	CHECK(QJsonDocument::fromJson(bytes(uiPath)).object().value("scenes").toArray().size() == 2);
	now.timeMs = 4000;
	now.render = counter(340, 2);
	now.encode = counter(220, 1);
	now.network = counter(220, 3);
	toggle->click();
	CHECK(toggle->text() == "Start observing" && clear->isEnabled());
	CHECK(eventTable->item(0, 2)->text() == "Observation stopped");
	answer(QMessageBox::No);
	toggle->click();
	CHECK(toggle->text() == "Start observing" && sceneTable->rowCount() == 2);
	answer(QMessageBox::No);
	clear->click();
	CHECK(sceneTable->rowCount() == 2);
	answer(QMessageBox::Yes);
	clear->click();
	CHECK(sceneTable->rowCount() == 0 && !clear->isEnabled() && !exportButton->isEnabled());
	std::cout << "SceneTrace Qt/report: " << checks << " checks passed\n";
}
