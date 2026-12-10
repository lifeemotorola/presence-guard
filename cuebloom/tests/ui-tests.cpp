/* CueBloom UI and storage regression tests. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#include "cue-dock.hpp"
#include "storage.hpp"

#include <QAccessible>
#include <QApplication>
#include <QDialog>
#include <QDialogButtonBox>
#include <QEventLoop>
#include <QFile>
#include <QFileDialog>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QLineEdit>
#include <QListWidget>
#include <QMessageBox>
#include <QPlainTextEdit>
#include <QProgressBar>
#include <QPushButton>
#include <QScrollArea>
#include <QSpinBox>
#include <QTemporaryDir>
#include <QTextCursor>
#include <QTimer>

#include <cstdlib>
#include <iostream>

using namespace cuebloom;
static int checks = 0;
#define CHECK(value) do { ++checks; if (!(value)) { std::cerr << __FILE__ << ':' << __LINE__ << ": " #value " failed\n"; std::exit(1); } } while (0)

template<class T> T *get(QWidget &widget, const char *name)
{
	T *result = widget.findChild<T *>(QString::fromLatin1(name));
	CHECK(result != nullptr);
	return result;
}
void waitMs(int ms = 240)
{
	QEventLoop loop;
	QTimer::singleShot(ms, &loop, &QEventLoop::quit);
	loop.exec();
}
void writeBytes(const QString &path, const QByteArray &bytes)
{
	QFile file(path);
	CHECK(file.open(QIODevice::WriteOnly | QIODevice::Truncate));
	CHECK(file.write(bytes) == bytes.size());
	file.close();
}
QByteArray readBytes(const QString &path)
{
	QFile file(path);
	CHECK(file.open(QIODevice::ReadOnly));
	return file.readAll();
}
void answer(QMessageBox::StandardButton button)
{
	QTimer::singleShot(0, [button] {
		auto *box = qobject_cast<QMessageBox *>(QApplication::activeModalWidget());
		CHECK(box != nullptr);
		CHECK(box->button(button) != nullptr);
		box->button(button)->click();
	});
}
void fillEditor(const QString &name, const QString &notes, int minutes, int seconds,
		std::function<void()> whileOpen = {})
{
	QTimer::singleShot(0, [=] {
		auto *dialog = qobject_cast<QDialog *>(QApplication::activeModalWidget());
		CHECK(dialog && dialog->objectName() == QStringLiteral("cueEditor"));
		get<QLineEdit>(*dialog, "cueTitleInput")->setText(name);
		get<QPlainTextEdit>(*dialog, "cueNotesInput")->setPlainText(notes);
		get<QSpinBox>(*dialog, "cueMinutesInput")->setValue(minutes);
		get<QSpinBox>(*dialog, "cueSecondsInput")->setValue(seconds);
		if (whileOpen)
			whileOpen();
		auto *buttons = dialog->findChild<QDialogButtonBox *>();
		CHECK(buttons && buttons->button(QDialogButtonBox::Save));
		buttons->button(QDialogButtonBox::Save)->click();
	});
}
void selectFile(const QString &path)
{
	QTimer::singleShot(0, [path] {
		auto *dialog = qobject_cast<QFileDialog *>(QApplication::activeModalWidget());
		CHECK(dialog != nullptr);
		dialog->selectFile(path);
		CHECK(QMetaObject::invokeMethod(dialog, "accept", Qt::DirectConnection));
	});
}

int main(int argc, char **argv)
{
	QApplication::setAttribute(Qt::AA_DontUseNativeDialogs);
	QApplication app(argc, argv);
	QTemporaryDir dir;
	CHECK(dir.isValid());
	const QString path = dir.filePath(QStringLiteral("settings/rundown.json"));
	QString error;
	std::vector<Cue> sentinel{{88, "preserved", "", 4}};
	CHECK(loadRundown(path, sentinel, error) == LoadResult::Missing && sentinel[0].id == 88);
	std::vector<Cue> original{{1, "Caf\xC3\xA9", "Guest notes \xE2\x9C\xA8", 1}, {7, "Open chat", "", 0}};
	CHECK(saveRundown(path, original, error));
	std::vector<Cue> loaded;
	CHECK(loadRundown(path, loaded, error) == LoadResult::Ok);
	CHECK(loaded.size() == 2 && loaded[0].title == original[0].title && loaded[0].notes == original[0].notes);
	CHECK(loaded[1].id == 7 && loaded[1].durationSeconds == 0);
	// CI supplies the documented example so it is exercised by the real
	// storage parser and the same import control an operator uses.
	const QString guideExample = qEnvironmentVariable("CUEBLOOM_GUIDE_EXAMPLE");
	if (!guideExample.isEmpty()) {
		std::vector<Cue> example;
		CHECK(loadRundown(guideExample, example, error) == LoadResult::Ok);
		CHECK(example.size() == 3 && example[0].title == "Welcome" && example[0].durationSeconds == 120 &&
		      example[2].title == "Audience questions" && example[2].durationSeconds == 0);
		CueDock exampleDock(dir.filePath(QStringLiteral("example/rundown.json")));
		exampleDock.resize(380, 800);
		exampleDock.show();
		app.processEvents();
		selectFile(guideExample);
		get<QPushButton>(exampleDock, "importButton")->click();
		CHECK(get<QListWidget>(exampleDock, "cueList")->count() == 3);
		CHECK(get<QLabel>(exampleDock, "currentCue")->text() == QStringLiteral("Welcome"));
		CHECK(get<QLabel>(exampleDock, "timerDisplay")->text() == QStringLiteral("02:00"));
		CHECK(get<QPushButton>(exampleDock, "startButton")->text() == QStringLiteral("Start timer"));
		CHECK(get<QLabel>(exampleDock, "plannedTotal")->text().contains(QStringLiteral("17:00")));
	}
	const QByteArray valid = readBytes(path);
	auto reject = [&](const QByteArray &bad) {
		writeBytes(path, bad);
		std::vector<Cue> output{{88, "unchanged", "", 3}};
		CHECK(loadRundown(path, output, error) == LoadResult::Error);
		CHECK(!error.isEmpty() && output.size() == 1 && output[0].id == 88);
		CHECK(readBytes(path) == bad); // no destructive recovery
	};
	reject("not JSON");
	reject("{\"version\":2,\"cues\":[]}");
	reject("{\"version\":1,\"cues\":[{\"id\":\"1\",\"title\":\"A\",\"notes\":\"\",\"seconds\":2},{\"id\":\"1\",\"title\":\"B\",\"notes\":\"\",\"seconds\":3}]}");
	reject("{\"version\":1,\"cues\":[{\"id\":\"1\",\"title\":\"A\",\"notes\":\"\",\"seconds\":2.5}]}");
	reject(QByteArray(6 * 1024 * 1024 + 1, 'x'));
	writeBytes(path, valid);
	CHECK(!saveRundown(path, {{1, "A", "", 1}, {1, "B", "", 1}}, error));
	CHECK(readBytes(path) == valid);
	CHECK(!saveRundown(path, {{1, "bad\ntitle", "", 1}}, error));
	CHECK(readBytes(path) == valid);
	const QString notDirectory = dir.filePath(QStringLiteral("not-a-folder"));
	writeBytes(notDirectory, "keep");
	CHECK(!saveRundown(notDirectory + QStringLiteral("/rundown.json"), original, error));
	CHECK(!error.isEmpty() && readBytes(notDirectory) == "keep");
	// Maximum-size content can expand significantly when JSON escapes control
	// characters. Every valid rundown must still be loadable after saving.
	std::vector<Cue> large;
	for (std::uint64_t i = 1; i <= kMaxCues; ++i)
		large.push_back({i, "Large cue", std::string(kMaxNotesBytes, '\1'), kMaxDurationSeconds});
	const QString largePath = dir.filePath(QStringLiteral("large.json"));
	CHECK(saveRundown(largePath, large, error));
	CHECK(loadRundown(largePath, loaded, error) == LoadResult::Ok);
	CHECK(loaded.size() == kMaxCues && loaded.back().notes == large.back().notes);

	const QString livePath = dir.filePath(QStringLiteral("live/rundown.json"));
	std::int64_t now = 0;
	{
		CueDock dock(livePath, nullptr, [&now] { return now; });
		dock.resize(380, 900);
		dock.show();
		app.processEvents();
		auto *list = get<QListWidget>(dock, "cueList");
		auto *clock = get<QLabel>(dock, "timerDisplay");
		auto *status = get<QLabel>(dock, "timerStatus");
		auto *current = get<QLabel>(dock, "currentCue");
		auto *notes = get<QPlainTextEdit>(dock, "cueNotes");
		auto *start = get<QPushButton>(dock, "startButton");
		CHECK(list->count() == 0 && !start->isEnabled());
		get<QPushButton>(dock, "exampleButton")->click();
		CHECK(list->count() == 3 && current->text() == QStringLiteral("Welcome"));
		CHECK(clock->text() == QStringLiteral("03:00") && QFile::exists(livePath));
		CHECK(get<QLabel>(dock, "plannedTotal")->text().contains(QStringLiteral("20:00")));
		start->click();
		CHECK(start->text() == QStringLiteral("Pause timer"));
		now = 180001;
		waitMs();
		CHECK(clock->text() == QStringLiteral("+00:00") &&
		      status->text().contains(QStringLiteral("OVER TIME")));
		now = 181000;
		waitMs();
		CHECK(clock->text() == QStringLiteral("+00:01") &&
		      status->text().contains(QStringLiteral("OVER TIME")));
		CHECK(current->text() == QStringLiteral("Welcome") && list->count() == 3); // no automatic next
		QTextCursor selected = notes->textCursor();
		selected.setPosition(0);
		selected.setPosition(3, QTextCursor::KeepAnchor);
		notes->setTextCursor(selected);
		waitMs();
		CHECK(notes->textCursor().hasSelection()); // a tick must not clear the operator's selection
		get<QPushButton>(dock, "nextButton")->click();
		CHECK(current->text() == QStringLiteral("Main segment") && clock->text() == QStringLiteral("15:00"));
		CHECK(start->text() == QStringLiteral("Start timer")); // manual next always pauses
		list->setCurrentRow(2);
		CHECK(current->text() == QStringLiteral("Main segment")); // selection is not load
		start->click();
		answer(QMessageBox::No);
		get<QPushButton>(dock, "loadButton")->click();
		CHECK(current->text() == QStringLiteral("Main segment") &&
		      start->text() == QStringLiteral("Pause timer"));
		answer(QMessageBox::Yes);
		get<QPushButton>(dock, "loadButton")->click();
		CHECK(current->text() == QStringLiteral("Wrap up") && start->text() == QStringLiteral("Start timer"));
		get<QPushButton>(dock, "previousButton")->click();
		CHECK(current->text() == QStringLiteral("Main segment"));
		fillEditor(QStringLiteral("<b>Guest & questions</b>"), QStringLiteral("Private note — café"), 0, 0,
			   [&dock] { dock.nextCue(); }); // hotkey ignored in modal editor
		get<QPushButton>(dock, "addButton")->click();
		CHECK(list->count() == 4 && current->text() == QStringLiteral("Main segment"));
		CHECK(get<QLabel>(dock, "plannedTotal")->text().contains(QStringLiteral("untimed")));
		get<QPushButton>(dock, "loadButton")->click();
		CHECK(current->text() == QStringLiteral("<b>Guest & questions</b>") &&
		      current->textFormat() == Qt::PlainText);
		CHECK(current->toolTip().contains(QStringLiteral("&lt;b&gt;Guest &amp; questions&lt;/b&gt;")));
		CHECK(clock->text() == QStringLiteral("00:00") && status->text().contains(QStringLiteral("UNTIMED")));
		CHECK(!get<QProgressBar>(dock, "timerProgress")->isVisible());
		start->click();
		now += 61000;
		waitMs();
		CHECK(clock->text() == QStringLiteral("01:01"));
		get<QPushButton>(dock, "resetButton")->click();
		CHECK(clock->text() == QStringLiteral("00:00") && start->text() == QStringLiteral("Start timer"));
		fillEditor(QStringLiteral("Guest revised"), QStringLiteral("Keep this safe"), 2, 5);
		get<QPushButton>(dock, "editButton")->click();
		CHECK(current->text() == QStringLiteral("Guest revised") && clock->text() == QStringLiteral("02:05"));
		answer(QMessageBox::No);
		get<QPushButton>(dock, "removeButton")->click();
		CHECK(list->count() == 4);
		get<QPushButton>(dock, "upButton")->click();
		CHECK(list->currentRow() == 2 && current->text() == QStringLiteral("Guest revised"));
		get<QPushButton>(dock, "downButton")->click();
		CHECK(list->currentRow() == 3);
		const QString exported = dir.filePath(QStringLiteral("exported.json"));
		selectFile(exported);
		get<QPushButton>(dock, "exportButton")->click();
		CHECK(QFile::exists(exported));
		answer(QMessageBox::Yes);
		get<QPushButton>(dock, "removeButton")->click();
		CHECK(list->count() == 3 && current->text() == QStringLiteral("No cue loaded") && !start->isEnabled());
		CHECK(get<QLabel>(dock, "upNext")->text().contains(QStringLiteral("Load a cue")));
		// Select a real JSON export, then approve replacement in the subsequent confirmation.
		QTimer::singleShot(0, [&] {
			auto *dialog = qobject_cast<QFileDialog *>(QApplication::activeModalWidget());
			CHECK(dialog);
			dialog->selectFile(exported);
			answer(QMessageBox::Yes);
			CHECK(QMetaObject::invokeMethod(dialog, "accept", Qt::DirectConnection));
		});
		get<QPushButton>(dock, "importButton")->click();
		CHECK(list->count() == 4 && current->text() == QStringLiteral("Welcome") &&
		      !status->text().contains(QStringLiteral("RUNNING")));
		CHECK(loadRundown(livePath, loaded, error) == LoadResult::Ok && loaded.size() == 4 &&
		      loaded.back().title == "Guest revised");
		if (qEnvironmentVariableIsSet("CUEBLOOM_UI_SCREENSHOT"))
			CHECK(dock.grab().save(qEnvironmentVariable("CUEBLOOM_UI_SCREENSHOT")));
	}
	{
		CueDock reopened(livePath);
		reopened.resize(380, 800);
		reopened.show();
		app.processEvents();
		CHECK(get<QListWidget>(reopened, "cueList")->count() == 4);
		CHECK(get<QLabel>(reopened, "currentCue")->text() == QStringLiteral("Welcome"));
		CHECK(get<QPushButton>(reopened, "startButton")->text() == QStringLiteral("Start timer"));
	}
	const QString corrupt = dir.filePath(QStringLiteral("corrupt.json"));
	writeBytes(corrupt, "broken and must remain untouched");
	{
		CueDock safe(corrupt);
		safe.resize(340, 600);
		safe.show();
		app.processEvents();
		CHECK(!get<QPushButton>(safe, "addButton")->isEnabled());
		CHECK(!get<QPushButton>(safe, "importButton")->isEnabled());
		CHECK(get<QLabel>(safe, "problemLabel")->text().contains(QStringLiteral("NOT overwritten")));
		CHECK(readBytes(corrupt) == "broken and must remain untouched");
	}
	// Even a very long unbroken title must not make controls disappear beyond
	// the edge of a narrow OBS dock (vertical scrolling remains available).
	const QString narrowPath = dir.filePath(QStringLiteral("narrow.json"));
	const std::string longTitle(kMaxTitleBytes, 'W');
	CHECK(saveRundown(narrowPath, {{1, longTitle, "", 0}, {2, longTitle, "", 1}}, error));
	{
		std::int64_t narrowNow = 0;
		CueDock narrow(narrowPath, nullptr, [&narrowNow] { return narrowNow; });
		narrow.resize(250, 800);
		narrow.show();
		app.processEvents();
		auto *scroll = narrow.findChild<QScrollArea *>();
		auto *current = get<QLabel>(narrow, "currentCue");
		auto *upNext = get<QLabel>(narrow, "upNext");
		auto *clock = get<QLabel>(narrow, "timerDisplay");
		CHECK(scroll && narrow.width() == 250);
		CHECK(scroll->widget()->width() <= scroll->viewport()->width());
		CHECK(current->text() == QString::fromStdString(longTitle) &&
		      current->toolTip().contains(QString::fromStdString(longTitle)));
		auto *accessibleCurrent = QAccessible::queryAccessibleInterface(current);
		CHECK(accessibleCurrent && accessibleCurrent->text(QAccessible::Name) == current->text());
		CHECK(upNext->text().contains(QString::fromStdString(longTitle)) &&
		      upNext->toolTip().contains(QString::fromStdString(longTitle)));
		CHECK(current->heightForWidth(current->width()) == 2 * current->fontMetrics().lineSpacing());
		CHECK(upNext->heightForWidth(upNext->width()) == 2 * upNext->fontMetrics().lineSpacing());
		if (qEnvironmentVariableIsSet("CUEBLOOM_NARROW_SCREENSHOT"))
			CHECK(narrow.grab().save(qEnvironmentVariable("CUEBLOOM_NARROW_SCREENSHOT")));

		const int shortClockFont = clock->font().pointSize();
		get<QPushButton>(narrow, "startButton")->click();
		narrowNow = kMaxElapsedMs;
		waitMs();
		CHECK(clock->text() == QStringLiteral("168:00:00"));
		CHECK(clock->fontMetrics().horizontalAdvance(clock->text()) <= clock->contentsRect().width());
		CHECK(clock->font().pointSize() < shortClockFont);
		CHECK(scroll->widget()->width() <= scroll->viewport()->width());
		const int narrowClockFont = clock->font().pointSize();
		narrow.resize(500, 800);
		app.processEvents();
		CHECK(clock->font().pointSize() > narrowClockFont);
		CHECK(clock->fontMetrics().horizontalAdvance(clock->text()) <= clock->contentsRect().width());
		narrow.resize(250, 800);
		app.processEvents();
		get<QPushButton>(narrow, "nextButton")->click();
		get<QPushButton>(narrow, "startButton")->click();
		narrowNow += kMaxElapsedMs;
		waitMs();
		CHECK(clock->text() == QStringLiteral("+167:59:59"));
		CHECK(clock->fontMetrics().horizontalAdvance(clock->text()) <= clock->contentsRect().width());
		CHECK(scroll->widget()->width() <= scroll->viewport()->width());
		if (qEnvironmentVariableIsSet("CUEBLOOM_LONG_CLOCK_SCREENSHOT"))
			CHECK(narrow.grab().save(qEnvironmentVariable("CUEBLOOM_LONG_CLOCK_SCREENSHOT")));
	}
	std::cout << "CueBloom Qt UI and storage: " << checks << " checks passed\n";
}
