/* SceneTrace for OBS Studio. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#pragma once

#include "trace-core.hpp"
#include <QWidget>
#include <functional>

class QLabel;
class QPushButton;
class QTableWidget;
class QTimer;

namespace scenetrace {

class TraceDock : public QWidget {
public:
	using Reader = std::function<Reading()>;
	explicit TraceDock(Reader reader, QWidget *parent = nullptr);
	// Called at OBS scene/output boundaries; Qt timer also samples once a second.
	void captureBoundary();

private:
	void buildUi();
	void refresh();
	void toggleObservation();
	void clearReport();
	void exportFile();
	void showHelp();

	Reader reader_;
	Trace trace_;
	QLabel *status_ = nullptr;
	QLabel *elapsed_ = nullptr;
	QLabel *program_ = nullptr;
	QLabel *render_ = nullptr;
	QLabel *encode_ = nullptr;
	QLabel *network_ = nullptr;
	QLabel *coverage_ = nullptr;
	QLabel *limits_ = nullptr;
	QPushButton *toggle_ = nullptr;
	QPushButton *export_ = nullptr;
	QPushButton *clear_ = nullptr;
	QTableWidget *scenes_ = nullptr;
	QTableWidget *events_ = nullptr;
	QTimer *timer_ = nullptr;
};

} // namespace scenetrace
