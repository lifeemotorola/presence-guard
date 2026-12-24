/* Determine volume order from user-selected filenames, without treating a name as a path. */
export function orderVolumes(files) {
  if (!Array.isArray(files) || !files.length) throw new Error('Choose a ZIP file.');
  const names = new Map();
  for (const file of files) {
    if (!file || typeof file.name !== 'string' || names.has(file.name.toLowerCase())) throw new Error('Duplicate or invalid archive volume.');
    names.set(file.name.toLowerCase(), file);
  }
  const zip001 = files.find((file) => /\.zip\.\d{3,}$/i.test(file.name));
  if (zip001) {
    const match = zip001.name.match(/^(.*\.zip)\.(\d{3,})$/i);
    const prefix = `${match[1].toLowerCase()}.`;
    const parts = files.map((file) => {
      const lower = file.name.toLowerCase();
      if (!lower.startsWith(prefix) || !/^\d{3,}$/.test(lower.slice(prefix.length))) throw new Error('Choose volumes from one split ZIP only.');
      return { file, number: Number(lower.slice(prefix.length)) };
    }).sort((a, b) => a.number - b.number);
    if (parts.some((part, i) => part.number !== i + 1)) throw new Error('A ZIP volume is missing. Select every part, starting with .001.');
    return { mode: 'concatenated', name: match[1], files: parts.map((part) => part.file) };
  }
  const zip = files.find((file) => /\.zip$/i.test(file.name));
  if (!zip) {
    if (files.length === 1 && !/\.z\d{2,}$/i.test(files[0].name)) return { mode: 'single', name: files[0].name, files };
    throw new Error('Choose the final .zip file and all of its parts.');
  }
  const base = zip.name.slice(0, -4).toLowerCase();
  const parts = files.filter((file) => file !== zip).map((file) => {
    const match = file.name.match(/^(.*)\.z(\d{2,})$/i);
    if (!match || match[1].toLowerCase() !== base) throw new Error('Choose volumes from one split ZIP only.');
    return { file, number: Number(match[2]) };
  }).sort((a, b) => a.number - b.number);
  if (parts.some((part, i) => part.number !== i + 1)) throw new Error('A ZIP volume is missing. Select every .z01, .z02… part and the final .zip file.');
  return { mode: parts.length ? 'split' : 'single', name: zip.name, files: [...parts.map((part) => part.file), zip] };
}
