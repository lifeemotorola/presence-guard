/* CueBloom for OBS Studio. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#pragma once

#include "rundown.hpp"
#include <QWidget>
#include <functional>

class QLabel;
class QListWidget;
class QPlainTextEdit;
class QProgressBar;
class QPushButton;
class QTimer;

namespace cuebloom {

class CueDock : public QWidget {
public:
  // The clock is injectable for deterministic tests; production uses steady_clock.
  explicit CueDock(const QString &configPath, QWidget *parent = nullptr,
                   std::function<std::int64_t()> clock = {});
  ~CueDock() override = default;

  // OBS hotkeys marshal to these methods on the GUI thread. Modal dialogs block
  // them so a nested dialog loop cannot unexpectedly change the active cue.
  void toggleTimer();
  void nextCue();
  void resetTimer();

private:
  void buildUi();
  void refreshList();
  void refreshTimer();
  void save();
  void addCue();
  void editCue();
  void removeCue();
  void moveCue(int direction);
  void loadSelected();
  void previousCue();
  void exampleRundown();
  void importRundown();
  void exportRundown();
  void showHelp();
  bool editDialog(Cue &cue, bool adding);
  bool confirm(const QString &title, const QString &text);

  QString configPath_;
  std::function<std::int64_t()> clock_;
  Rundown rundown_;
  bool readOnly_ = false;
  bool modal_ = false;
  QString problem_;
  QListWidget *list_ = nullptr;
  QLabel *current_ = nullptr;
  QLabel *clockText_ = nullptr;
  QLabel *clockStatus_ = nullptr;
  QLabel *upNext_ = nullptr;
  QLabel *total_ = nullptr;
  QLabel *problemLabel_ = nullptr;
  QPlainTextEdit *notes_ = nullptr;
  QProgressBar *progress_ = nullptr;
  QPushButton *start_ = nullptr;
  QPushButton *reset_ = nullptr;
  QPushButton *next_ = nullptr;
  QPushButton *previous_ = nullptr;
  QPushButton *load_ = nullptr;
  QPushButton *add_ = nullptr;
  QPushButton *edit_ = nullptr;
  QPushButton *remove_ = nullptr;
  QPushButton *up_ = nullptr;
  QPushButton *down_ = nullptr;
  QPushButton *example_ = nullptr;
  QPushButton *import_ = nullptr;
  QPushButton *export_ = nullptr;
  QTimer *timer_ = nullptr;
};

} // namespace cuebloom
