/* CueBloom for OBS Studio. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#include "cue-dock.hpp"
#include "storage.hpp"

#include <QDialog>
#include <QDialogButtonBox>
#include <QFileDialog>
#include <QFormLayout>
#include <QFrame>
#include <QGridLayout>
#include <QHBoxLayout>
#include <QLabel>
#include <QLineEdit>
#include <QListWidget>
#include <QMessageBox>
#include <QPainter>
#include <QPlainTextEdit>
#include <QProgressBar>
#include <QPushButton>
#include <QResizeEvent>
#include <QScrollArea>
#include <QSignalBlocker>
#include <QSpinBox>
#include <QStringList>
#include <QTextLayout>
#include <QTimer>
#include <QVariant>
#include <QSizePolicy>
#include <QVBoxLayout>

#include <algorithm>
#include <chrono>
#include <utility>

namespace cuebloom {

// Keep the full title available to Qt accessibility and the tooltip, while
// limiting its visual preview to two lines. Break long unspaced words too, so
// an imported title can never push the timer and controls out of the dock.
class PreviewLabel : public QLabel {
public:
	explicit PreviewLabel(QWidget *parent) : QLabel(parent)
	{
		setTextFormat(Qt::PlainText);
		setSizePolicy(QSizePolicy::Ignored, QSizePolicy::Preferred);
		setWordWrap(true);
	}
	void setText(const QString &value)
	{
		if (value == text())
			return;
		QLabel::setText(value);
		setToolTip(QStringLiteral("<qt>%1</qt>").arg(value.toHtmlEscaped()));
	}
	QSize sizeHint() const override { return minimumSizeHint(); }
	QSize minimumSizeHint() const override
	{
		const auto margins = contentsMargins();
		return {0, fontMetrics().lineSpacing() + margins.top() + margins.bottom() + 2 * margin()};
	}
	int heightForWidth(int width) const override
	{
		const auto margins = contentsMargins();
		const int textWidth = std::max(1, width - margins.left() - margins.right() - 2 * margin());
		return static_cast<int>(lines(textWidth).size()) * fontMetrics().lineSpacing() + margins.top() +
		       margins.bottom() + 2 * margin();
	}

protected:
	void paintEvent(QPaintEvent *event) override
	{
		QFrame::paintEvent(event);
		QPainter painter(this);
		painter.setPen(palette().color(foregroundRole()));
		const QRect area = contentsRect().adjusted(margin(), margin(), -margin(), -margin());
		int top = area.top();
		for (const QString &line : lines(area.width())) {
			painter.drawText(QRect(area.left(), top, area.width(), fontMetrics().lineSpacing()),
					 Qt::AlignLeading | Qt::AlignVCenter | Qt::TextSingleLine, line);
			top += fontMetrics().lineSpacing();
		}
	}

private:
	QStringList lines(int width) const
	{
		QStringList result;
		QTextLayout layout(text(), font(), this);
		QTextOption option;
		option.setWrapMode(QTextOption::WrapAtWordBoundaryOrAnywhere);
		layout.setTextOption(option);
		layout.beginLayout();
		for (int i = 0; i < 2; ++i) {
			QTextLine line = layout.createLine();
			if (!line.isValid())
				break;
			line.setLineWidth(std::max(1, width));
			const auto start = line.textStart();
			const auto end = start + line.textLength();
			result << (i == 1 && end < text().size()
					   ? fontMetrics().elidedText(text().mid(start), Qt::ElideRight, width)
					   : text().mid(start, line.textLength()));
		}
		layout.endLayout();
		if (result.isEmpty())
			result << QString();
		return result;
	}
};

// Fit long elapsed/overtime values without making a narrow dock wider than its
// viewport. Short values retain the larger, more readable default size.
class ClockLabel : public QLabel {
public:
	explicit ClockLabel(QWidget *parent) : QLabel(parent)
	{
		setSizePolicy(QSizePolicy::Ignored, QSizePolicy::Preferred);
	}
	void setText(const QString &value)
	{
		if (value == text())
			return;
		QLabel::setText(value);
		fitFont();
	}

protected:
	void resizeEvent(QResizeEvent *event) override
	{
		QLabel::resizeEvent(event);
		fitFont();
	}

private:
	void fitFont()
	{
		const int available = contentsRect().width() - 2 * margin();
		if (available <= 0 || text().isEmpty())
			return;
		QFont candidate = font();
		int lower = 1, upper = 31;
		while (lower < upper) {
			const int middle = (lower + upper + 1) / 2;
			candidate.setPointSize(middle);
			if (QFontMetrics(candidate, this).horizontalAdvance(text()) <= available)
				lower = middle;
			else
				upper = middle - 1;
		}
		if (font().pointSize() != lower) {
			candidate.setPointSize(lower);
			setFont(candidate);
		}
	}
};

namespace {
std::int64_t steadyNow()
{
	return std::chrono::duration_cast<std::chrono::milliseconds>(
		       std::chrono::steady_clock::now().time_since_epoch())
		.count();
}
QString text(const std::string &value)
{
	return QString::fromUtf8(value.data(), static_cast<qsizetype>(value.size()));
}
std::string utf8(const QString &value)
{
	const QByteArray bytes = value.toUtf8();
	return std::string(bytes.constData(), static_cast<std::size_t>(bytes.size()));
}
QString timeText(std::int64_t seconds)
{
	seconds = std::max<std::int64_t>(0, seconds);
	const auto hours = seconds / 3600;
	const auto minutes = (seconds / 60) % 60;
	const auto remainder = seconds % 60;
	if (hours > 0)
		return QStringLiteral("%1:%2:%3")
			.arg(hours)
			.arg(minutes, 2, 10, QLatin1Char('0'))
			.arg(remainder, 2, 10, QLatin1Char('0'));
	return QStringLiteral("%1:%2").arg(minutes, 2, 10, QLatin1Char('0')).arg(remainder, 2, 10, QLatin1Char('0'));
}
QPushButton *button(const QString &label, const char *name, QWidget *parent)
{
	auto *result = new QPushButton(label, parent);
	result->setObjectName(QString::fromLatin1(name));
	result->setAccessibleName(label);
	return result;
}
void plain(QLabel *label)
{
	label->setTextFormat(Qt::PlainText);
}

// Protect hotkeys during dialogs, including QMessageBox's nested event loop.
class ModalGuard {
public:
	explicit ModalGuard(bool &flag) : flag_(flag) { flag_ = true; }
	~ModalGuard() { flag_ = false; }

private:
	bool &flag_;
};
} // namespace

CueDock::CueDock(const QString &configPath, QWidget *parent, std::function<std::int64_t()> clock)
	: QWidget(parent),
	  configPath_(configPath),
	  clock_(clock ? std::move(clock) : steadyNow)
{
	setObjectName(QStringLiteral("cueBloomRoot"));
	setMinimumWidth(250);
	std::vector<Cue> loaded;
	QString error;
	const LoadResult result = loadRundown(configPath_, loaded, error);
	if (result == LoadResult::Ok) {
		rundown_.replace(std::move(loaded));
	} else if (result == LoadResult::Error) {
		readOnly_ = true;
		problem_ =
			tr("Saved rundown could not be read and was NOT overwritten. Close OBS, back up or move this file, then restart:\n%1\n%2")
				.arg(configPath_, error);
	}
	buildUi();
	refreshList();
	timer_ = new QTimer(this);
	timer_->setInterval(200);
	connect(timer_, &QTimer::timeout, this, [this] { refreshTimer(); });
	timer_->start();
}

void CueDock::buildUi()
{
	auto *outer = new QVBoxLayout(this);
	outer->setContentsMargins(0, 0, 0, 0);
	auto *scroll = new QScrollArea(this);
	scroll->setWidgetResizable(true);
	scroll->setFrameShape(QFrame::NoFrame);
	scroll->setHorizontalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
	outer->addWidget(scroll);
	auto *content = new QWidget(scroll);
	auto *layout = new QVBoxLayout(content);
	layout->setContentsMargins(12, 12, 12, 12);
	layout->setSpacing(9);
	scroll->setWidget(content);

	auto *header = new QHBoxLayout();
	auto *badge = new QLabel(QStringLiteral("CB"), content);
	badge->setAlignment(Qt::AlignCenter);
	badge->setFixedSize(36, 36);
	badge->setStyleSheet(QStringLiteral("background:#b8f1ce;color:#15352b;border-radius:10px;font-weight:700;"));
	header->addWidget(badge);
	auto *brand = new QVBoxLayout();
	brand->setSpacing(0);
	auto *title = new QLabel(QStringLiteral("CueBloom"), content);
	QFont titleFont = title->font();
	titleFont.setBold(true);
	titleFont.setPointSize(titleFont.pointSize() + 3);
	title->setFont(titleFont);
	auto *subtitle = new QLabel(tr("YOUR SHOW, IN FLOW"), content);
	subtitle->setStyleSheet(QStringLiteral("font-size:10px;"));
	subtitle->setWordWrap(true);
	subtitle->setSizePolicy(QSizePolicy::Ignored, QSizePolicy::Preferred);
	brand->addWidget(title);
	brand->addWidget(subtitle);
	header->addLayout(brand, 1);
	auto *help = button(tr("? Help"), "helpButton", content);
	help->setMaximumWidth(60);
	help->setToolTip(tr("How CueBloom works and where notes are saved"));
	header->addWidget(help);
	layout->addLayout(header);

	auto *safety = new QLabel(tr("Operator only  •  No automatic scene changes"), content);
	safety->setWordWrap(true);
	safety->setObjectName(QStringLiteral("safetyLabel"));
	layout->addWidget(safety);
	problemLabel_ = new QLabel(content);
	problemLabel_->setObjectName(QStringLiteral("problemLabel"));
	plain(problemLabel_);
	problemLabel_->setWordWrap(true);
	problemLabel_->setTextInteractionFlags(Qt::TextSelectableByMouse);
	problemLabel_->setSizePolicy(QSizePolicy::Ignored, QSizePolicy::Preferred);
	layout->addWidget(problemLabel_);

	auto *card = new QFrame(content);
	card->setObjectName(QStringLiteral("clockCard"));
	card->setStyleSheet(QStringLiteral(
		"QFrame#clockCard{background:#172e28;border:1px solid #315447;border-radius:12px;}"
		"QFrame#clockCard QLabel{color:#eef8f1;background:transparent;border:0;}"
		"QFrame#clockCard QPlainTextEdit{background:#213c33;color:#eef8f1;border:1px solid #406151;border-radius:6px;padding:5px;}"));
	auto *cardLayout = new QVBoxLayout(card);
	cardLayout->setContentsMargins(14, 12, 14, 12);
	cardLayout->setSpacing(5);
	auto *eyebrow = new QLabel(tr("LOADED CUE"), card);
	eyebrow->setStyleSheet(QStringLiteral("font-size:10px;font-weight:700;"));
	cardLayout->addWidget(eyebrow);
	current_ = new PreviewLabel(card);
	current_->setObjectName(QStringLiteral("currentCue"));
	QFont currentFont = current_->font();
	currentFont.setBold(true);
	currentFont.setPointSize(currentFont.pointSize() + 2);
	current_->setFont(currentFont);
	cardLayout->addWidget(current_);
	clockText_ = new ClockLabel(card);
	clockText_->setObjectName(QStringLiteral("timerDisplay"));
	plain(clockText_);
	QFont clockFont = clockText_->font();
	clockFont.setBold(true);
	clockFont.setPointSize(31);
	clockText_->setFont(clockFont);
	clockText_->setAccessibleName(tr("Cue timer"));
	cardLayout->addWidget(clockText_);
	clockStatus_ = new QLabel(card);
	clockStatus_->setObjectName(QStringLiteral("timerStatus"));
	plain(clockStatus_);
	clockStatus_->setWordWrap(true);
	cardLayout->addWidget(clockStatus_);
	progress_ = new QProgressBar(card);
	progress_->setObjectName(QStringLiteral("timerProgress"));
	progress_->setRange(0, 1000);
	progress_->setTextVisible(false);
	progress_->setFixedHeight(7);
	progress_->setAccessibleName(tr("Cue time used"));
	progress_->setStyleSheet(QStringLiteral(
		"QProgressBar{background:#38574a;border:0;border-radius:3px;} QProgressBar::chunk{background:#a8ecc2;border-radius:3px;}"));
	cardLayout->addWidget(progress_);
	auto *noteLabel = new QLabel(tr("PRIVATE CUE NOTES"), card);
	noteLabel->setStyleSheet(QStringLiteral("font-size:10px;font-weight:700;"));
	cardLayout->addWidget(noteLabel);
	notes_ = new QPlainTextEdit(card);
	notes_->setObjectName(QStringLiteral("cueNotes"));
	notes_->setAccessibleName(tr("Loaded cue notes"));
	notes_->setReadOnly(true);
	notes_->setMaximumHeight(80);
	notes_->setMinimumHeight(54);
	cardLayout->addWidget(notes_);
	upNext_ = new PreviewLabel(card);
	upNext_->setObjectName(QStringLiteral("upNext"));
	cardLayout->addWidget(upNext_);
	layout->addWidget(card);

	auto *transport = new QGridLayout();
	start_ = button(tr("Start timer"), "startButton", content);
	start_->setStyleSheet(QStringLiteral(
		"QPushButton{background:#b8f1ce;color:#15352b;border:0;border-radius:6px;padding:8px;font-weight:700;}"
		"QPushButton:hover{background:#d1f8df;} QPushButton:disabled{background:#61736a;color:#d4ddd6;}"));
	reset_ = button(tr("Reset"), "resetButton", content);
	previous_ = button(tr("Previous cue"), "previousButton", content);
	next_ = button(tr("Next cue"), "nextButton", content);
	transport->addWidget(start_, 0, 0);
	transport->addWidget(reset_, 0, 1);
	transport->addWidget(previous_, 1, 0);
	transport->addWidget(next_, 1, 1);
	layout->addLayout(transport);
	auto *hint = new QLabel(tr("Loading a cue resets and pauses the timer. It never advances by itself."), content);
	hint->setWordWrap(true);
	layout->addWidget(hint);

	auto *rundownHead = new QHBoxLayout();
	auto *rundownTitle = new QLabel(tr("Rundown"), content);
	QFont sectionFont = rundownTitle->font();
	sectionFont.setBold(true);
	sectionFont.setPointSize(sectionFont.pointSize() + 2);
	rundownTitle->setFont(sectionFont);
	rundownHead->addWidget(rundownTitle);
	rundownHead->addStretch();
	total_ = new QLabel(content);
	total_->setObjectName(QStringLiteral("plannedTotal"));
	plain(total_);
	total_->setWordWrap(true);
	rundownHead->addWidget(total_);
	layout->addLayout(rundownHead);
	list_ = new QListWidget(content);
	list_->setObjectName(QStringLiteral("cueList"));
	list_->setAccessibleName(tr("Rundown cues"));
	list_->setMinimumHeight(110);
	list_->setMaximumHeight(220);
	list_->setSelectionMode(QAbstractItemView::SingleSelection);
	layout->addWidget(list_);
	example_ = button(tr("Add a sample rundown"), "exampleButton", content);
	example_->setToolTip(tr("Add three editable example cues to an empty rundown"));
	layout->addWidget(example_);
	auto *actions = new QGridLayout();
	add_ = button(tr("Add cue"), "addButton", content);
	edit_ = button(tr("Edit"), "editButton", content);
	remove_ = button(tr("Remove"), "removeButton", content);
	up_ = button(tr("Move up"), "upButton", content);
	down_ = button(tr("Move down"), "downButton", content);
	load_ = button(tr("Load selected"), "loadButton", content);
	actions->addWidget(add_, 0, 0);
	actions->addWidget(edit_, 0, 1);
	actions->addWidget(remove_, 1, 0);
	actions->addWidget(load_, 1, 1);
	actions->addWidget(up_, 2, 0);
	actions->addWidget(down_, 2, 1);
	layout->addLayout(actions);
	auto *backup = new QHBoxLayout();
	import_ = button(tr("Import…"), "importButton", content);
	export_ = button(tr("Export…"), "exportButton", content);
	backup->addWidget(import_);
	backup->addWidget(export_);
	layout->addLayout(backup);
	auto *foot = new QLabel(tr("Notes are saved in plain text. Do not put secrets in a rundown."), content);
	foot->setWordWrap(true);
	layout->addWidget(foot);
	layout->addStretch();

	connect(help, &QPushButton::clicked, this, [this] { showHelp(); });
	connect(start_, &QPushButton::clicked, this, [this] { toggleTimer(); });
	connect(reset_, &QPushButton::clicked, this, [this] { resetTimer(); });
	connect(next_, &QPushButton::clicked, this, [this] { nextCue(); });
	connect(previous_, &QPushButton::clicked, this, [this] { previousCue(); });
	connect(add_, &QPushButton::clicked, this, [this] { addCue(); });
	connect(edit_, &QPushButton::clicked, this, [this] { editCue(); });
	connect(remove_, &QPushButton::clicked, this, [this] { removeCue(); });
	connect(up_, &QPushButton::clicked, this, [this] { moveCue(-1); });
	connect(down_, &QPushButton::clicked, this, [this] { moveCue(1); });
	connect(load_, &QPushButton::clicked, this, [this] { loadSelected(); });
	connect(example_, &QPushButton::clicked, this, [this] { exampleRundown(); });
	connect(import_, &QPushButton::clicked, this, [this] { importRundown(); });
	connect(export_, &QPushButton::clicked, this, [this] { exportRundown(); });
	connect(list_, &QListWidget::currentRowChanged, this, [this](int row) {
		if (row >= 0 && row < list_->count()) {
			rundown_.select(list_->item(row)->data(Qt::UserRole).toULongLong());
			refreshTimer();
		}
	});
	connect(list_, &QListWidget::itemDoubleClicked, this, [this] { loadSelected(); });
}

void CueDock::refreshList()
{
	const QSignalBlocker blocker(list_);
	list_->clear();
	int selectedRow = -1;
	int index = 0;
	for (const Cue &cue : rundown_.cues()) {
		const QString prefix = cue.id == rundown_.activeId() ? tr("[LOADED] ") : QString();
		const QString duration = cue.durationSeconds == 0 ? tr("Untimed") : timeText(cue.durationSeconds);
		auto *item = new QListWidgetItem(
			QStringLiteral("%1%2. %3  —  %4").arg(prefix).arg(index + 1).arg(text(cue.title), duration),
			list_);
		item->setData(Qt::UserRole, QVariant::fromValue<qulonglong>(cue.id));
		item->setToolTip(QStringLiteral("<qt>%1</qt>").arg(text(cue.title).toHtmlEscaped()));
		if (cue.id == rundown_.selectedId())
			selectedRow = index;
		++index;
	}
	if (selectedRow >= 0)
		list_->setCurrentRow(selectedRow);
	refreshTimer();
}

void CueDock::refreshTimer()
{
	const Cue *active = rundown_.active();
	const auto elapsed = rundown_.elapsedMs(clock_());
	problemLabel_->setText(problem_);
	problemLabel_->setVisible(!problem_.isEmpty());
	current_->setText(active ? text(active->title) : tr("No cue loaded"));
	const QString noteText = active && !active->notes.empty() ? text(active->notes) : tr("No notes for this cue.");
	// Do not reset a user's selection or scroll position on every timer tick.
	if (notes_->toPlainText() != noteText)
		notes_->setPlainText(noteText);
	int activeRow = -1, selectedRow = -1;
	for (int i = 0; i < static_cast<int>(rundown_.cues().size()); ++i) {
		if (rundown_.cues()[static_cast<std::size_t>(i)].id == rundown_.activeId())
			activeRow = i;
		if (rundown_.cues()[static_cast<std::size_t>(i)].id == rundown_.selectedId())
			selectedRow = i;
	}
	const int count = static_cast<int>(rundown_.cues().size());
	if (activeRow < 0)
		upNext_->setText(tr("UP NEXT  ·  Load a cue"));
	else if (activeRow + 1 < count)
		upNext_->setText(
			tr("UP NEXT  ·  %1").arg(text(rundown_.cues()[static_cast<std::size_t>(activeRow + 1)].title)));
	else
		upNext_->setText(tr("UP NEXT  ·  End of rundown"));
	const QString state = rundown_.running() ? tr("RUNNING") : tr("PAUSED");
	if (!active) {
		clockText_->setText(QStringLiteral("—:—"));
		clockStatus_->setText(tr("Load a cue to get started"));
		progress_->setValue(0);
		progress_->setVisible(false);
	} else if (active->durationSeconds == 0) {
		clockText_->setText(timeText(elapsed / 1000));
		clockStatus_->setText(tr("%1  ·  ELAPSED (UNTIMED)").arg(state));
		progress_->setVisible(false);
	} else {
		const std::int64_t planned = static_cast<std::int64_t>(active->durationSeconds) * 1000;
		const std::int64_t difference = planned - elapsed;
		const bool overtime = difference < 0;
		// Count down with ceiling so zero is not shown early; count overtime
		// with floor so the display never claims more time than has passed.
		const auto displayed = overtime ? -difference / 1000 : (difference + 999) / 1000;
		clockText_->setText((overtime ? QStringLiteral("+") : QString()) + timeText(displayed));
		clockStatus_->setText(overtime ? tr("%1  ·  OVER TIME").arg(state) : tr("%1  ·  REMAINING").arg(state));
		progress_->setValue(static_cast<int>(std::min<std::int64_t>(1000, elapsed * 1000 / planned)));
		progress_->setVisible(true);
		if (!progress_->property("overTime").isValid() ||
		    progress_->property("overTime").toBool() != overtime) {
			progress_->setProperty("overTime", overtime);
			progress_->setStyleSheet(
				overtime
					? QStringLiteral(
						  "QProgressBar{background:#38574a;border:0;border-radius:3px;} QProgressBar::chunk{background:#ffb1a8;border-radius:3px;}")
					: QStringLiteral(
						  "QProgressBar{background:#38574a;border:0;border-radius:3px;} QProgressBar::chunk{background:#a8ecc2;border-radius:3px;}"));
		}
	}
	start_->setText(rundown_.running() ? tr("Pause timer") : elapsed > 0 ? tr("Resume timer") : tr("Start timer"));
	start_->setAccessibleName(start_->text());
	start_->setEnabled(active != nullptr);
	reset_->setEnabled(active != nullptr);
	previous_->setEnabled(activeRow > 0);
	next_->setEnabled(activeRow >= 0 && activeRow + 1 < count);
	add_->setEnabled(!readOnly_ && count < static_cast<int>(kMaxCues));
	edit_->setEnabled(!readOnly_ && selectedRow >= 0);
	remove_->setEnabled(!readOnly_ && selectedRow >= 0);
	up_->setEnabled(!readOnly_ && selectedRow > 0);
	down_->setEnabled(!readOnly_ && selectedRow >= 0 && selectedRow + 1 < count);
	load_->setEnabled(selectedRow >= 0);
	example_->setVisible(count == 0 && !readOnly_);
	import_->setEnabled(!readOnly_);
	export_->setEnabled(!rundown_.cues().empty());
	total_->setText(tr("%1 planned%2")
				.arg(timeText(rundown_.plannedSeconds()),
				     rundown_.hasUntimed() ? tr(" + untimed") : QString()));
}

void CueDock::save()
{
	if (readOnly_)
		return;
	QString error;
	if (!saveRundown(configPath_, rundown_.cues(), error))
		problem_ = tr("Could not save. Changes are only in memory: %1").arg(error);
	else
		problem_.clear();
	refreshList();
}

bool CueDock::confirm(const QString &title, const QString &message)
{
	if (modal_)
		return false;
	ModalGuard guard(modal_);
	QMessageBox box(QMessageBox::Question, title, message, QMessageBox::Yes | QMessageBox::No, this);
	box.setDefaultButton(QMessageBox::No);
	return box.exec() == QMessageBox::Yes;
}

bool CueDock::editDialog(Cue &cue, bool adding)
{
	if (modal_)
		return false;
	ModalGuard guard(modal_);
	QDialog dialog(this);
	dialog.setObjectName(QStringLiteral("cueEditor"));
	dialog.setWindowTitle(adding ? tr("Add cue") : tr("Edit cue"));
	dialog.setMinimumWidth(340);
	auto *layout = new QVBoxLayout(&dialog);
	auto *form = new QFormLayout();
	auto *title = new QLineEdit(text(cue.title), &dialog);
	title->setObjectName(QStringLiteral("cueTitleInput"));
	title->setMaxLength(static_cast<int>(kMaxTitleBytes));
	form->addRow(tr("&Cue title"), title);
	auto *timeRow = new QHBoxLayout();
	auto *minutes = new QSpinBox(&dialog);
	minutes->setObjectName(QStringLiteral("cueMinutesInput"));
	minutes->setRange(0, 240);
	minutes->setValue(cue.durationSeconds / 60);
	minutes->setSuffix(tr(" min"));
	minutes->setAccessibleName(tr("Minutes"));
	auto *seconds = new QSpinBox(&dialog);
	seconds->setObjectName(QStringLiteral("cueSecondsInput"));
	seconds->setRange(0, 59);
	seconds->setValue(cue.durationSeconds % 60);
	seconds->setSuffix(tr(" sec"));
	seconds->setAccessibleName(tr("Seconds"));
	timeRow->addWidget(minutes);
	timeRow->addWidget(seconds);
	form->addRow(tr("Target duration"), timeRow);
	layout->addLayout(form);
	auto *explanation =
		new QLabel(tr("Set 0 minutes and 0 seconds for an untimed count-up. Maximum: 4 hours."), &dialog);
	explanation->setWordWrap(true);
	layout->addWidget(explanation);
	auto *notesLabel = new QLabel(tr("&Operator notes"), &dialog);
	layout->addWidget(notesLabel);
	auto *notes = new QPlainTextEdit(text(cue.notes), &dialog);
	notes->setObjectName(QStringLiteral("cueNotesInput"));
	notes->setAccessibleName(tr("Operator notes"));
	notes->setPlaceholderText(tr("Talking points, reminders, or a scene name…"));
	notesLabel->setBuddy(notes);
	layout->addWidget(notes);
	auto *limit = new QLabel(
		tr("Title: up to 480 UTF-8 bytes. Notes: up to 8,000 UTF-8 bytes, saved locally in plain text."),
		&dialog);
	limit->setWordWrap(true);
	layout->addWidget(limit);
	auto *buttons = new QDialogButtonBox(QDialogButtonBox::Save | QDialogButtonBox::Cancel, &dialog);
	connect(buttons, &QDialogButtonBox::rejected, &dialog, &QDialog::reject);
	connect(buttons, &QDialogButtonBox::accepted, &dialog, [&] {
		Cue next{cue.id ? cue.id : 1, utf8(title->text().trimmed()), utf8(notes->toPlainText()),
			 minutes->value() * 60 + seconds->value()};
		if (!validCue(next)) {
			QMessageBox::warning(
				&dialog, tr("Check your cue"),
				tr("Enter a single-line title of at most 480 UTF-8 bytes, keep notes under 8,000 UTF-8 bytes, and choose a duration of at most 4 hours."));
			return;
		}
		cue.title = std::move(next.title);
		cue.notes = std::move(next.notes);
		cue.durationSeconds = next.durationSeconds;
		dialog.accept();
	});
	layout->addWidget(buttons);
	title->setFocus();
	return dialog.exec() == QDialog::Accepted;
}

void CueDock::addCue()
{
	if (readOnly_ || modal_)
		return;
	Cue cue{0, "", "", 300};
	if (editDialog(cue, true) && rundown_.add(cue.title, cue.notes, cue.durationSeconds))
		save();
}
void CueDock::editCue()
{
	if (readOnly_ || modal_ || !rundown_.selected())
		return;
	Cue cue = *rundown_.selected();
	if (editDialog(cue, false) && rundown_.editSelected(cue.title, cue.notes, cue.durationSeconds))
		save();
}
void CueDock::removeCue()
{
	if (readOnly_ || modal_ || !rundown_.selected())
		return;
	const bool active = rundown_.selectedId() == rundown_.activeId();
	const QString question = active ? tr("Remove this cue? Its timer will stop and unload.")
					: tr("Remove the selected cue?");
	if (confirm(tr("Remove cue?"), question) && rundown_.removeSelected())
		save();
}
void CueDock::moveCue(int direction)
{
	if (!readOnly_ && !modal_ && rundown_.moveSelected(direction))
		save();
}
void CueDock::loadSelected()
{
	if (modal_ || !rundown_.selected())
		return;
	if (rundown_.running() &&
	    !confirm(tr("Load selected cue?"), tr("This stops and resets the current timer. Continue?")))
		return;
	if (rundown_.loadSelected())
		refreshList();
}
void CueDock::nextCue()
{
	if (!modal_ && rundown_.loadNext())
		refreshList();
}
void CueDock::previousCue()
{
	if (!modal_ && rundown_.loadPrevious())
		refreshList();
}
void CueDock::toggleTimer()
{
	if (!modal_ && rundown_.toggle(clock_()))
		refreshTimer();
}
void CueDock::resetTimer()
{
	if (!modal_ && rundown_.active()) {
		rundown_.reset();
		refreshTimer();
	}
}
void CueDock::exampleRundown()
{
	if (readOnly_ || modal_ || !rundown_.cues().empty())
		return;
	rundown_.add("Welcome", "Say hello and introduce the show.", 180);
	rundown_.add("Main segment", "Your main topic or guest goes here.", 900);
	rundown_.add("Wrap up", "Thank your viewers and share what comes next.", 120);
	rundown_.select(rundown_.cues().front().id);
	rundown_.loadSelected();
	save();
}
void CueDock::importRundown()
{
	if (readOnly_ || modal_)
		return;
	QString path;
	{
		ModalGuard guard(modal_);
		path = QFileDialog::getOpenFileName(this, tr("Import rundown"), QString(),
						    tr("CueBloom rundown (*.json);;All files (*)"));
	}
	if (path.isEmpty())
		return;
	std::vector<Cue> imported;
	QString error;
	const LoadResult result = loadRundown(path, imported, error);
	if (result != LoadResult::Ok) {
		ModalGuard guard(modal_);
		QMessageBox::warning(this, tr("Import failed"),
				     result == LoadResult::Missing ? tr("The file no longer exists.") : error);
		return;
	}
	if (!rundown_.cues().empty() &&
	    !confirm(
		    tr("Replace rundown?"),
		    tr("Import replaces the current rundown and resets the timer. Export a backup first if needed. Continue?")))
		return;
	if (rundown_.replace(std::move(imported)))
		save();
}
void CueDock::exportRundown()
{
	if (modal_ || rundown_.cues().empty())
		return;
	QString path;
	{
		ModalGuard guard(modal_);
		path = QFileDialog::getSaveFileName(this, tr("Export rundown"), QStringLiteral("CueBloom-rundown.json"),
						    tr("CueBloom rundown (*.json);;All files (*)"));
	}
	if (path.isEmpty())
		return;
	QString error;
	if (!saveRundown(path, rundown_.cues(), error)) {
		ModalGuard guard(modal_);
		QMessageBox::warning(this, tr("Export failed"), error);
	}
}
void CueDock::showHelp()
{
	if (modal_)
		return;
	ModalGuard guard(modal_);
	QMessageBox::information(
		this, tr("About CueBloom"),
		tr("CueBloom is an operator-only rundown. It does not change scenes, sources, audio, recording or streaming, and it does not create an on-stream overlay.\n\n"
		   "Add cues with a duration and private notes, then select and load a cue. Start or pause the timer; at zero it shows overtime and never advances automatically. Previous, Next and Load reset and pause the timer. An untimed cue counts up. Hover over a shortened title, or edit the cue, to see the full text.\n\n"
		   "Your rundown is saved locally as plain text in OBS plugin settings, shared across OBS profiles and scene collections. It can be exported and imported as JSON. Timer state is not saved and starts paused on restart. Notes may be visible in screen captures of OBS; never put secrets in them.\n\n"
		   "Optional shortcuts can be assigned in OBS Settings → Hotkeys and are specific to the OBS profile. Test your show before going live."));
}
} // namespace cuebloom
