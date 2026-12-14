/* Keep personal files during updates/uninstall. Copyright (C) 2026 Emmanuel Suah. GPL-2.0-or-later. */
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

async function inventory(directory) {
  const files = [], directories = [];
  async function visit(relative) {
    const full = path.join(directory, relative);
    for (const item of await fs.readdir(full, { withFileTypes: true })) {
      // Refuse names needing NSIS escaping rather than emitting installer code
      // with unintended interpolation or wildcard deletion.
      if (/[\x00-\x1f"$*?]/.test(item.name)) throw new Error(`Unsafe installed filename: ${item.name}`);
      const next = relative ? path.join(relative, item.name) : item.name;
      if (item.isDirectory()) { directories.push(next); await visit(next); }
      else if (item.isFile()) {
        if (/\.forma$/i.test(item.name)) throw new Error('Project files must not be bundled as managed installation files.');
        files.push(next);
      } else throw new Error(`Unsupported link or file in installer: ${next}`);
    }
  }
  await visit('');
  return { files, directories };
}

async function makeSafeRemoveInclude(directory) {
  const { files, directories } = await inventory(directory);
  const windows = (name) => name.split(path.sep).join('\\');
  const managed = new Set([...files.map(windows), 'Uninstall FormaStudio.exe', 'uninstallerIcon.ico', 'resources\\elevate.exe']);
  const dirs = [...directories.map(windows)].sort((a, b) => b.split('\\').length - a.split('\\').length || b.localeCompare(a));
  // An update overlays the new app onto the existing installation instead of
  // the default recursive uninstall, which would erase projects saved there.
  // Uninstall removes only names shipped by this build; unknown files survive.
  // Old managed files removed by later versions can remain until removed by
  // hand. This favors personal data over aggressive cleanup.
  return [
    '; Generated: never recursively remove a user\'s installation directory.',
    '!macro customRemoveFiles',
    '  ${ifNot} ${isUpdated}',
    ...[...managed].sort().map((name) => `    Delete /REBOOTOK "$INSTDIR\\${name}"`),
    ...dirs.map((name) => `    RMDir "$INSTDIR\\${name}"`),
    '    RMDir "$INSTDIR"',
    '  ${endIf}',
    '!macroend', '',
  ].join('\n');
}
module.exports = { inventory, makeSafeRemoveInclude };
