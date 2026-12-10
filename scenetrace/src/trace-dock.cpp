/* SceneTrace for OBS Studio. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#include "trace-dock.hpp"
#include "report.hpp"

#include <QAbstractItemView>
#include <QFileDialog>
#include <QFileInfo>
#include <QFont>
#include <QFrame>
#include <QGridLayout>
#include <QHeaderView>
#include <QHBoxLayout>
#include <QLabel>
#include <QMessageBox>
#include <QPushButton>
#include <QScrollBar>
#include <QTabWidget>
#include <QTableWidget>
#include <QTimer>
#include <QVBoxLayout>

#include <utility>

namespace scenetrace {
namespace {
QString text(const std::string &value)
{
	return QString::fromUtf8(value.data(), static_cast<qsizetype>(value.size()));
}
QLabel *label(const QString &value, QWidget *parent, const char *name = nullptr)
{
	auto *result = new QLabel(value, parent);
	result->setTextFormat(Qt::PlainText); // scene names must never be treated as rich text
	result->setWordWrap(true);
	if (name)
		result->setObjectName(QString::fromLatin1(name));
	return result;
}
void setCell(QTableWidget *table, int row, int column, const QString &value, const QString &tip = {})
{
	auto *item = table->item(row, column);
	if (!item) {
		item = new QTableWidgetItem;
		table->setItem(row, column, item);
	}
	item->setText(value);
	item->setToolTip(tip);
}
QString coverageTip(const Metric &metric)
{
	return QStringLiteral("Measured for %1; counter gaps: %2. A dash means no frames were measured.")
		.arg(durationText(metric.coverageMs), QString::number(static_cast<qulonglong>(metric.gaps)));
}
void configureTable(QTableWidget *table, const QStringList &headers)
{
	table->setColumnCount(static_cast<int>(headers.size()));
	table->setHorizontalHeaderLabels(headers);
	table->verticalHeader()->setVisible(false);
	table->setEditTriggers(QAbstractItemView::NoEditTriggers);
	table->setSelectionBehavior(QAbstractItemView::SelectRows);
	table->setSelectionMode(QAbstractItemView::SingleSelection);
	table->setAlternatingRowColors(true);
	table->setShowGrid(false);
	table->setWordWrap(false);
	table->horizontalHeader()->setSectionResizeMode(QHeaderView::ResizeToContents);
	table->horizontalHeader()->setStretchLastSection(false);
	table->verticalHeader()->setDefaultSectionSize(28);
	table->setMinimumHeight(120);
}
} // namespace

TraceDock::TraceDock(Reader reader, QWidget *parent) : QWidget(parent), reader_(std::move(reader))
{
	setObjectName(QStringLiteral("sceneTraceDock"));
	buildUi();
	timer_ = new QTimer(this);
	timer_->setInterval(1000);
	connect(timer_, &QTimer::timeout, this, [this] { captureBoundary(); });
	refresh();
}

void TraceDock::buildUi()
{
	auto *root = new QVBoxLayout(this);
	root->setContentsMargins(12, 12, 12, 12);
	root->setSpacing(9);

	auto *eyebrow = label(QStringLiteral("SCENETRACE  /  OBSERVATION DESK"), this);
	QFont small = eyebrow->font();
	small.setPointSizeF(small.pointSizeF() * 0.88);
	small.setBold(true);
	eyebrow->setFont(small);
	root->addWidget(eyebrow);
	auto *title = label(QStringLiteral("Find the moment things changed."), this);
	QFont large = title->font();
	large.setPointSizeF(large.pointSizeF() * 1.35);
	large.setBold(true);
	title->setFont(large);
	root->addWidget(title);
	auto *intro = label(
		QStringLiteral("A private, scene-aware diary of OBS frame counters. No broadcast controls."), this);
	root->addWidget(intro);

	auto *statusRow = new QHBoxLayout;
	status_ = label({}, this, "observationStatus");
	QFont statusFont = status_->font();
	statusFont.setBold(true);
	status_->setFont(statusFont);
	elapsed_ = label(QStringLiteral("00:00:00"), this, "elapsedTime");
	elapsed_->setAlignment(Qt::AlignRight | Qt::AlignVCenter);
	elapsed_->setFont(statusFont);
	statusRow->addWidget(status_, 1);
	statusRow->addWidget(elapsed_);
	root->addLayout(statusRow);
	program_ = label({}, this, "programScene");
	root->addWidget(program_);

	auto *card = new QFrame(this);
	card->setFrameShape(QFrame::StyledPanel);
	card->setObjectName(QStringLiteral("summaryCard"));
	auto *grid = new QGridLayout(card);
	grid->setContentsMargins(10, 9, 10, 9);
	grid->setHorizontalSpacing(12);
	grid->setVerticalSpacing(4);
	auto *cardTitle = label(QStringLiteral("SESSION  ·  LOST / TOTAL FRAMES"), card);
	cardTitle->setFont(small);
	grid->addWidget(cardTitle, 0, 0, 1, 2);
	const auto addMetric = [&](int row, const QString &caption, QLabel *&value, const char *name) {
		grid->addWidget(label(caption, card), row, 0);
		value = label(QStringLiteral("—"), card, name);
		value->setAlignment(Qt::AlignRight | Qt::AlignVCenter);
		grid->addWidget(value, row, 1);
	};
	addMetric(1, QStringLiteral("Rendering missed"), render_, "renderMetric");
	addMetric(2, QStringLiteral("Encoding skipped"), encode_, "encodeMetric");
	addMetric(3, QStringLiteral("Main stream dropped"), network_, "networkMetric");
	root->addWidget(card);
	coverage_ = label({}, this, "coverageNote");
	root->addWidget(coverage_);

	auto *tabs = new QTabWidget(this);
	tabs->setObjectName(QStringLiteral("detailTabs"));
	scenes_ = new QTableWidget(tabs);
	scenes_->setObjectName(QStringLiteral("sceneTable"));
	configureTable(scenes_, {QStringLiteral("Program scene"), QStringLiteral("Time"), QStringLiteral("Render"),
				 QStringLiteral("Encode"), QStringLiteral("Stream")});
	scenes_->horizontalHeader()->setSectionResizeMode(0, QHeaderView::Stretch);
	tabs->addTab(scenes_, QStringLiteral("By scene"));
	events_ = new QTableWidget(tabs);
	events_->setObjectName(QStringLiteral("eventTable"));
	configureTable(events_, {QStringLiteral("Time"), QStringLiteral("Program scene"), QStringLiteral("Event")});
	events_->horizontalHeader()->setSectionResizeMode(2, QHeaderView::Stretch);
	tabs->addTab(events_, QStringLiteral("Timeline"));
	root->addWidget(tabs, 1);
	limits_ = label({}, this, "limitNote");
	root->addWidget(limits_);

	toggle_ = new QPushButton(this);
	toggle_->setObjectName(QStringLiteral("toggleObservation"));
	toggle_->setMinimumHeight(34);
	QFont buttonFont = toggle_->font();
	buttonFont.setBold(true);
	toggle_->setFont(buttonFont);
	root->addWidget(toggle_);
	auto *actions = new QHBoxLayout;
	export_ = new QPushButton(QStringLiteral("Export report…"), this);
	export_->setObjectName(QStringLiteral("exportReport"));
	clear_ = new QPushButton(QStringLiteral("Clear"), this);
	clear_->setObjectName(QStringLiteral("clearReport"));
	auto *help = new QPushButton(QStringLiteral("How to read this"), this);
	help->setObjectName(QStringLiteral("helpButton"));
	actions->addWidget(export_, 1);
	actions->addWidget(clear_);
	actions->addWidget(help);
	root->addLayout(actions);
	connect(toggle_, &QPushButton::clicked, this, [this] { toggleObservation(); });
	connect(export_, &QPushButton::clicked, this, [this] { exportFile(); });
	connect(clear_, &QPushButton::clicked, this, [this] { clearReport(); });
	connect(help, &QPushButton::clicked, this, [this] { showHelp(); });
}

void TraceDock::captureBoundary()
{
	if (!trace_.running())
		return;
	trace_.sample(reader_());
	refresh();
}

void TraceDock::refresh()
{
	const bool running = trace_.running();
	const bool hasReport = trace_.hasReport();
	status_->setText(running ? QStringLiteral("●  OBSERVING")
				 : (hasReport ? QStringLiteral("■  STOPPED · IN MEMORY") : QStringLiteral("○  READY")));
	elapsed_->setText(durationText(trace_.elapsedMs()));
	program_->setText(hasReport ? QStringLiteral("Program: %1").arg(text(trace_.lastReading().scene.name))
				    : QStringLiteral("Press Start observing to begin; a stream is not required."));
	toggle_->setText(running ? QStringLiteral("Stop observing") : QStringLiteral("Start observing"));
	export_->setEnabled(hasReport);
	clear_->setEnabled(hasReport && !running);

	const auto sum = totals(trace_);
	render_->setText(metricText(sum.render, sum.observedMs));
	encode_->setText(metricText(sum.encode, sum.observedMs));
	network_->setText(metricText(sum.network, sum.observedMs));
	render_->setToolTip(coverageTip(sum.render));
	encode_->setToolTip(coverageTip(sum.encode));
	network_->setToolTip(coverageTip(sum.network));
	coverage_->setText(
		QStringLiteral("— means no frames measured. * means partial coverage. Stream = main OBS output only."));

	const int sceneScroll = scenes_->verticalScrollBar()->value();
	scenes_->setUpdatesEnabled(false);
	scenes_->setRowCount(static_cast<int>(trace_.scenes().size()));
	for (std::size_t index = 0; index < trace_.scenes().size(); ++index) {
		const auto &row = trace_.scenes()[index];
		const int i = static_cast<int>(index);
		setCell(scenes_, i, 0, text(row.scene.name), text(row.scene.id));
		setCell(scenes_, i, 1, durationText(row.observedMs));
		setCell(scenes_, i, 2, metricText(row.render, row.observedMs), coverageTip(row.render));
		setCell(scenes_, i, 3, metricText(row.encode, row.observedMs), coverageTip(row.encode));
		setCell(scenes_, i, 4, metricText(row.network, row.observedMs), coverageTip(row.network));
	}
	scenes_->verticalScrollBar()->setValue(sceneScroll);
	scenes_->setUpdatesEnabled(true);

	const int eventScroll = events_->verticalScrollBar()->value();
	events_->setUpdatesEnabled(false);
	events_->setRowCount(static_cast<int>(trace_.events().size()));
	for (std::size_t index = 0; index < trace_.events().size(); ++index) {
		const auto &event = trace_.events()[trace_.events().size() - 1 - index];
		const int i = static_cast<int>(index);
		const QString range = event.fromMs == event.toMs ? durationText(event.toMs)
								 : durationText(event.fromMs) + QStringLiteral("–") +
									   durationText(event.toMs);
		setCell(events_, i, 0, range);
		setCell(events_, i, 1, text(event.scene));
		setCell(events_, i, 2, eventText(event));
	}
	events_->verticalScrollBar()->setValue(eventScroll);
	events_->setUpdatesEnabled(true);

	QStringList notes;
	if (trace_.unobservedMs())
		notes << QStringLiteral("Sampling gap: %1 not attributed").arg(durationText(trace_.unobservedMs()));
	if (trace_.omittedEvents())
		notes << QStringLiteral("%1 older events omitted").arg(static_cast<qulonglong>(trace_.omittedEvents()));
	if (trace_.sceneLimitReached())
		notes << QStringLiteral("Extra scenes combined in Other scenes");
	if (notes.isEmpty())
		notes << QStringLiteral("Scene association is approximate; not a viewer-quality test.");
	limits_->setText(notes.join(QStringLiteral(" · ")));
}

void TraceDock::toggleObservation()
{
	if (trace_.running()) {
		timer_->stop();
		trace_.stop(reader_());
	} else {
		if (trace_.hasReport() &&
		    QMessageBox::question(
			    this, QStringLiteral("Start a new observation?"),
			    QStringLiteral(
				    "This clears the current in-memory report. Export it first if you want to keep it."),
			    QMessageBox::Yes | QMessageBox::No, QMessageBox::No) != QMessageBox::Yes)
			return;
		trace_.begin(reader_());
		timer_->start();
	}
	refresh();
}

void TraceDock::clearReport()
{
	if (trace_.running() || !trace_.hasReport())
		return;
	if (QMessageBox::question(
		    this, QStringLiteral("Clear this report?"),
		    QStringLiteral("The in-memory observation will be removed. Exported files are not affected."),
		    QMessageBox::Yes | QMessageBox::No, QMessageBox::No) != QMessageBox::Yes)
		return;
	trace_.clear();
	refresh();
}

void TraceDock::exportFile()
{
	if (!trace_.hasReport())
		return;
	QString selected;
	QString path = QFileDialog::getSaveFileName(this, QStringLiteral("Export SceneTrace report"),
						    QStringLiteral("scenetrace-report"),
						    QStringLiteral("Text report (*.txt);;JSON report (*.json)"),
						    &selected);
	if (path.isEmpty())
		return;
	ReportFormat format = ReportFormat::Text;
	if (path.endsWith(QStringLiteral(".json"), Qt::CaseInsensitive))
		format = ReportFormat::Json;
	else if (!path.endsWith(QStringLiteral(".txt"), Qt::CaseInsensitive) &&
		 selected.startsWith(QStringLiteral("JSON")))
		format = ReportFormat::Json;
	if (QFileInfo(path).suffix().isEmpty())
		path += format == ReportFormat::Json ? QStringLiteral(".json") : QStringLiteral(".txt");
	// The native dialog runs a nested event loop; include the latest live sample.
	if (trace_.running())
		captureBoundary();
	QString error;
	if (!exportReport(path, trace_, format, error)) {
		QMessageBox::warning(this, QStringLiteral("Could not export report"), error);
		return;
	}
	QMessageBox::information(
		this, QStringLiteral("Report saved"),
		QStringLiteral("The report contains scene names. Review it before sharing.\n\n%1").arg(path));
}

void TraceDock::showHelp()
{
	QMessageBox::information(
		this, QStringLiteral("How to read SceneTrace"),
		QStringLiteral(
			"Start observing, run a private test or your normal show, then stop and export a report if needed. "
			"Times start when observation starts, not when streaming or recording starts.\n\n"
			"Render and encoding counters are OBS-wide, including other active outputs. Stream drops cover only "
			"the main OBS streaming output. A dash means no frames were measured, not zero loss. "
			"An asterisk means coverage is incomplete. Scene attribution is approximate, especially during "
			"transitions; a scene is not necessarily the cause.\n\n"
			"This is not a viewer-side monitor or a repair tool. No scene, output, or audio settings are changed. "
			"The report stays in memory until you export it, clear it, or close OBS. Scene names may be sensitive."));
}

} // namespace scenetrace
