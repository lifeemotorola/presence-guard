/* CueBloom. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
#include "storage.hpp"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSaveFile>
#include <cmath>

namespace cuebloom {
namespace {
// Enough for the worst-case escaped JSON of 100 valid cues, while bounded.
constexpr qint64 kMaxFileBytes = 6 * 1024 * 1024;
QString fromUtf8(const std::string &value) { return QString::fromUtf8(value.data(), static_cast<qsizetype>(value.size())); }
std::string toUtf8(const QString &value)
{
  const QByteArray bytes = value.toUtf8();
  return std::string(bytes.constData(), static_cast<std::size_t>(bytes.size()));
}
} // namespace

LoadResult loadRundown(const QString &path, std::vector<Cue> &out, QString &error)
{
  error.clear();
  QFile file(path);
  if (!file.exists())
    return LoadResult::Missing;
  if (!file.open(QIODevice::ReadOnly)) {
    error = QStringLiteral("Cannot read the rundown file: %1").arg(file.errorString());
    return LoadResult::Error;
  }
  if (file.size() > kMaxFileBytes || file.size() < 0) {
    error = QStringLiteral("The rundown file is too large.");
    return LoadResult::Error;
  }
  const QByteArray bytes = file.read(kMaxFileBytes + 1);
  if (file.error() != QFileDevice::NoError || bytes.size() > kMaxFileBytes) {
    error = QStringLiteral("Cannot read the complete rundown file.");
    return LoadResult::Error;
  }
  QJsonParseError parseError;
  const auto document = QJsonDocument::fromJson(bytes, &parseError);
  if (parseError.error != QJsonParseError::NoError || !document.isObject()) {
    error = QStringLiteral("The rundown is not valid JSON.");
    return LoadResult::Error;
  }
  const QJsonObject root = document.object();
  if (!root.value(QStringLiteral("version")).isDouble() || root.value(QStringLiteral("version")).toDouble() != 1 ||
      !root.value(QStringLiteral("cues")).isArray()) {
    error = QStringLiteral("Unsupported or incomplete rundown format.");
    return LoadResult::Error;
  }
  const QJsonArray array = root.value(QStringLiteral("cues")).toArray();
  if (array.size() > static_cast<qsizetype>(kMaxCues)) {
    error = QStringLiteral("The rundown has more than 100 cues.");
    return LoadResult::Error;
  }
  std::vector<Cue> parsed;
  parsed.reserve(static_cast<std::size_t>(array.size()));
  for (const QJsonValue &value : array) {
    if (!value.isObject()) { error = QStringLiteral("A cue is not an object."); return LoadResult::Error; }
    const QJsonObject object = value.toObject();
    if (!object.value(QStringLiteral("id")).isString() || !object.value(QStringLiteral("title")).isString() ||
        !object.value(QStringLiteral("notes")).isString() || !object.value(QStringLiteral("seconds")).isDouble()) {
      error = QStringLiteral("A cue is missing a required field.");
      return LoadResult::Error;
    }
    bool ok = false;
    const QString idText = object.value(QStringLiteral("id")).toString();
    const auto id = idText.toULongLong(&ok, 10);
    const double seconds = object.value(QStringLiteral("seconds")).toDouble();
    if (!ok || idText.isEmpty() || idText.startsWith('-') || id == 0 || !std::isfinite(seconds) ||
        seconds < 0 || seconds > kMaxDurationSeconds || std::floor(seconds) != seconds) {
      error = QStringLiteral("A cue has an invalid ID or duration.");
      return LoadResult::Error;
    }
    parsed.push_back({id, toUtf8(object.value(QStringLiteral("title")).toString()),
                      toUtf8(object.value(QStringLiteral("notes")).toString()), static_cast<int>(seconds)});
  }
  Rundown validation;
  if (!validation.replace(parsed)) {
    error = QStringLiteral("The rundown contains invalid text or duplicate IDs.");
    return LoadResult::Error;
  }
  out = std::move(parsed);
  return LoadResult::Ok;
}

bool saveRundown(const QString &path, const std::vector<Cue> &cues, QString &error)
{
  error.clear();
  Rundown validation;
  if (!validation.replace(cues)) {
    error = QStringLiteral("The rundown contains invalid cues.");
    return false;
  }
  QJsonArray array;
  for (const Cue &cue : cues) {
    array.append(QJsonObject{{QStringLiteral("id"), QString::number(cue.id)},
                             {QStringLiteral("title"), fromUtf8(cue.title)},
                             {QStringLiteral("notes"), fromUtf8(cue.notes)},
                             {QStringLiteral("seconds"), cue.durationSeconds}});
  }
  const QByteArray bytes = QJsonDocument(QJsonObject{{QStringLiteral("version"), 1},
                                                    {QStringLiteral("cues"), array}}).toJson(QJsonDocument::Indented);
  const QFileInfo info(path);
  if (!QDir().mkpath(info.absolutePath())) {
    error = QStringLiteral("Cannot create the rundown folder.");
    return false;
  }
  QSaveFile file(path);
  // Do not enable the direct-write fallback: a failed write must not truncate the old file.
  if (!file.open(QIODevice::WriteOnly) || file.write(bytes) != bytes.size() || !file.commit()) {
    error = QStringLiteral("Cannot save the rundown: %1").arg(file.errorString());
    return false;
  }
  return true;
}

} // namespace cuebloom
