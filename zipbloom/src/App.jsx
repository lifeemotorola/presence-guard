import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, ArrowDownToLine, ArrowRight, ArrowUpRight, Check, CheckCircle2, ChevronDown, ChevronRight,
  CircleHelp, CloudOff, Eye, EyeOff, File, FileArchive, FileAudio, FileCode2, FileImage, FileText,
  FileVideo, Folder, FolderOpen, HardDrive, Info, Laptop, LockKeyhole, Search, Settings2, ShieldCheck,
  Sparkles, UploadCloud, X, AlertTriangle,
} from 'lucide-react';
import { BrowserArchive } from './browser-engine.js';
import { friendlyError } from '../shared/reader.mjs';
import { DEFAULT_LIMIT_GIB } from '../shared/safety.mjs';

const desktop = Boolean(window.zipBloom);
const illustration = `${import.meta.env.BASE_URL}zip-illustration.png`;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const number = bytes / 1024 ** unit;
  return `${number >= 100 || unit === 0 ? number.toFixed(0) : number >= 10 ? number.toFixed(1) : number.toFixed(2)} ${units[unit]}`;
}
function fileIcon(row) {
  if (row.directory) return { Icon: Folder, color: 'folder' };
  const extension = row.path.toLowerCase().split('.').pop();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'heic', 'tif', 'tiff'].includes(extension)) return { Icon: FileImage, color: 'image' };
  if (['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg'].includes(extension)) return { Icon: FileAudio, color: 'audio' };
  if (['mp4', 'mov', 'webm', 'mkv'].includes(extension)) return { Icon: FileVideo, color: 'video' };
  if (['js', 'jsx', 'ts', 'tsx', 'html', 'css', 'json', 'py', 'java'].includes(extension)) return { Icon: FileCode2, color: 'code' };
  if (['pdf', 'txt', 'doc', 'docx', 'md', 'rtf'].includes(extension)) return { Icon: FileText, color: 'text' };
  if (['zip', '7z', 'rar'].includes(extension)) return { Icon: FileArchive, color: 'zip' };
  return { Icon: File, color: 'file' };
}
function shortPath(value) {
  if (!value) return '';
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || value;
}
function Modal({ type, close }) {
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus();
    const listener = (event) => { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', listener); return () => document.removeEventListener('keydown', listener);
  }, [close]);
  const privacy = type === 'privacy';
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div className="modal-top"><span className="modal-icon">{privacy ? <ShieldCheck size={22} /> : <Sparkles size={22} />}</span><button className="icon-button" ref={closeRef} onClick={close} aria-label="Close dialog"><X size={19} /></button></div>
      <p className="eyebrow">{privacy ? 'YOUR FILES, YOUR RULES' : 'A LITTLE GUIDANCE'}</p>
      <h2 id="modal-title">{privacy ? 'Privacy, built in.' : 'A simpler way to unzip.'}</h2>
      {privacy ? <><p>ZipBloom reads your archive on your own device. Its contents and your password are not uploaded or stored by the app.</p><ul><li>Unsafe paths, links, and colliding names are blocked.</li><li>Files are checked as they extract; the Windows app stages them before saving.</li><li>Existing files are not intentionally overwritten. Only open files you trust.</li></ul><p className="modal-note">The browser version needs permission to save to a folder. Without it, files are offered as downloads.</p></>
        : <><p>Three small steps between you and the files you need.</p><ol><li><strong>Choose a ZIP.</strong> Drop it in or browse your computer. For split archives, include all parts.</li><li><strong>Take a look.</strong> Search the contents and select only what you want.</li><li><strong>Extract safely.</strong> Choose a destination and enter the password if there is one.</li></ol><p className="modal-note">Corrupt archives, missing parts, unknown passwords, and some compression methods cannot be extracted.</p></>}
      <button className="primary-button modal-done" onClick={close}>Got it <Check size={17} /></button>
    </section>
  </div>;
}
function Logo() {
  return <div className="brand"><span className="brand-mark"><Archive size={20} strokeWidth={2.15} /></span><span><strong>ZipBloom<span className="brand-dot">.</span></strong><small>YOUR ZIP COMPANION</small></span></div>;
}
function Sidebar({ openModal }) {
  return <aside className="sidebar" aria-label="Main navigation">
    <Logo />
    <div className="nav-label">YOUR SPACE</div>
    <nav className="side-nav" aria-label="Workspace">
      <button className="nav-item active" aria-current="page" aria-label="Unzip files"><Archive size={18} /><span>Unzip files</span><span className="nav-active-dot" /></button>
      <button className="nav-item" aria-label="How it works" onClick={() => openModal('how')}><CircleHelp size={18} /><span>How it works</span></button>
      <button className="nav-item" aria-label="Privacy and safety" onClick={() => openModal('privacy')}><ShieldCheck size={18} /><span>Privacy & safety</span></button>
    </nav>
    <div className="sidebar-bottom">
      <div className="sidebar-card"><span className="sidebar-card-icon"><Sparkles size={17} /></span><strong>A little more<br />breathing room.</strong><p>Less clutter. More of what matters.</p><span className="sidebar-card-sparkle">✳</span></div>
      <div className="sidebar-foot"><span className="tiny-status" /> Made for your peace of mind</div>
    </div>
  </aside>;
}
function Topbar({ openModal }) {
  return <header className="topbar"><div className="mobile-brand"><Logo /></div><div className="breadcrumb"><span>YOUR WORKSPACE</span><ChevronRight size={14} /><strong>EXTRACT</strong></div><div className="topbar-right"><button className="local-pill" onClick={() => openModal('privacy')} aria-label="Privacy and safety"><span /> <span className="local-full">LOCAL & PRIVATE</span><span className="local-short">PRIVATE</span></button><button className="top-help" onClick={() => openModal('how')} aria-label="How it works"><CircleHelp size={19} /></button></div></header>;
}
function EmptyView({ choose, onDrop, dragging, setDragging, busy }) {
  return <>
    <div className="page-heading"><div><p className="eyebrow welcome">WELCOME TO ZIPBLOOM <span>✳</span></p><h1>A little more room<br className="heading-break" /> to breathe<span className="purple-dot">.</span></h1><p>Meet the calmer way to unpack your files.</p></div><div className="heading-side"><span className="heading-side-icon"><Sparkles size={16} /></span> THE LITTLE THINGS, SIMPLIFIED</div></div>
    <section className="hero-card" aria-labelledby="hero-title">
      <div className="hero-copy"><div className="hero-kicker"><Sparkles size={14} /> MADE FOR EASIER EVERYDAYS</div><h2 id="hero-title">Everything you need<br />is in there<span>.</span></h2><p>Big files, little files, all the files. Open your ZIP and get to the good stuff in just a few clicks.</p><button className="primary-button hero-button" onClick={choose} disabled={busy}>Choose a ZIP file <ArrowRight size={17} /></button><div className="hero-trust"><ShieldCheck size={15} /> Your files stay on your device</div></div>
      <div className="hero-art"><img src={illustration} alt="" /><span className="art-badge"><span><Check size={13} /></span> Ready when you are</span></div>
      <span className="hero-corner">✳</span>
    </section>
    <div className="section-heading"><div><p className="eyebrow">LET'S GET STARTED</p><h2>Go on, drop it in<span className="purple-dot">.</span></h2><p>We'll take it from here.</p></div><span className="supported-label"><FileArchive size={15} /> ZIP <i /> ZIP64 <i /> ENCRYPTED</span></div>
    <div className={`drop-zone ${dragging ? 'dragging' : ''}`} onDragEnter={(event) => { event.preventDefault(); setDragging(true); }} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={(event) => { event.preventDefault(); if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }} onDrop={onDrop}>
      <span className="upload-icon"><UploadCloud size={25} strokeWidth={1.7} /></span><div className="drop-copy"><strong>Drag & drop your ZIP here</strong><span>Or <button className="text-button" onClick={choose} disabled={busy}>browse files</button> on your computer</span></div><span className="drop-arrow"><ArrowUpRight size={18} /></span>
    </div>
    <div className="steps-row"><div><span className="step-number">01</span><span><strong>Pick your ZIP</strong><small>At your own pace</small></span></div><div><span className="step-number">02</span><span><strong>See what's inside</strong><small>Choose what you need</small></span></div><div><span className="step-number">03</span><span><strong>Unpack & enjoy</strong><small>Nice and easy</small></span></div></div>
    <div className="bottom-note"><span><ShieldCheck size={15} /> PRIVATE BY DESIGN</span><p>Your files aren't going anywhere but your computer.</p></div>
  </>;
}
function FileTable({ summary, selected, setSelected, search, setSearch, busy }) {
  const [shown, setShown] = useState(100);
  useEffect(() => setShown(100), [search, summary.name]);
  const filtered = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return needle ? summary.rows.filter((row) => row.path.toLocaleLowerCase().includes(needle)) : summary.rows;
  }, [summary.rows, search]);
  const selectable = filtered.filter((row) => !row.blocked);
  const all = selectable.length > 0 && selectable.every((row) => selected.has(row.id));
  const toggleAll = () => setSelected((previous) => {
    const next = new Set(previous);
    for (const row of selectable) all ? next.delete(row.id) : next.add(row.id);
    return next;
  });
  const toggle = (id) => setSelected((previous) => { const next = new Set(previous); next.has(id) ? next.delete(id) : next.add(id); return next; });
  return <section className="file-card panel" aria-labelledby="contents-title">
    <div className="panel-title-row"><div><p className="eyebrow">TAKE A LOOK</p><h2 id="contents-title">Inside your archive <span className="count-chip">{summary.rows.length}</span></h2><p>Pick the files you'd like to unpack.</p></div><span className="panel-title-icon"><FolderOpen size={19} /></span></div>
    <div className="file-tools"><label className="search-field"><Search size={17} /><span className="sr-only">Search archive contents</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search files..." /></label><span className="selection-label">{selected.size} selected</span></div>
    {summary.blockedCount > 0 && <div className="blocked-notice"><AlertTriangle size={16} /><span>{summary.blockedCount} {summary.blockedCount === 1 ? 'item has' : 'items have'} unsafe or conflicting names and cannot be extracted.</span></div>}
    <div className="table-wrap"><table className="file-table"><thead><tr><th scope="col" className="check-col"><input type="checkbox" aria-label={search ? 'Select all matching safe items' : 'Select all safe items'} checked={all} onChange={toggleAll} disabled={busy || !selectable.length} /></th><th scope="col">NAME</th><th scope="col" className="size-column">SIZE</th><th scope="col" className="status-column">STATUS</th></tr></thead><tbody>
      {filtered.slice(0, shown).map((row) => {
        const { Icon, color } = fileIcon(row), parts = row.path.replace(/\/$/, '').split('/'), name = parts.pop(), parent = parts.join('/');
        return <tr key={row.id} className={row.blocked ? 'blocked-row' : ''}><td className="check-col"><input type="checkbox" aria-label={`Select ${row.path}`} checked={selected.has(row.id)} onChange={() => toggle(row.id)} disabled={busy || Boolean(row.blocked)} /></td><td><div className="file-name-cell"><span className={`file-type-icon ${color}`}><Icon size={18} strokeWidth={1.8} /></span><span className="file-name-text"><strong title={row.path}>{name || row.path}</strong><small title={row.blocked || parent || 'Archive root'}>{row.blocked || parent || 'Archive root'}</small></span></div></td><td className="size-column">{row.directory ? '—' : formatBytes(row.size)}</td><td className="status-column">{row.blocked ? <span className="file-status warning"><AlertTriangle size={12} /> Blocked</span> : row.encrypted ? <span className="file-status locked"><LockKeyhole size={12} /> Locked</span> : <span className="file-status ready"><span /> Ready</span>}</td></tr>;
      })}
    </tbody></table>{filtered.length === 0 && <div className="empty-results"><Search size={21} /><strong>No matching files</strong><span>Try a different search.</span></div>}{shown < filtered.length && <button className="show-more" onClick={() => setShown((n) => n + 100)}>Show more files <ChevronDown size={15} /></button>}</div>
    <div className="table-footer"><span>{filtered.length === summary.rows.length ? `${summary.rows.length} items in this archive` : `${filtered.length} matching items`}</span><span><ShieldCheck size={14} /> Checked for unsafe paths</span></div>
  </section>;
}
function SettingsPanel({ selectedRows, destination, chooseDestination, useDownloads, password, setPassword, limitGiB, setLimitGiB, preserveDates, setPreserveDates, extract, cancel, busy, progress, result, openResult }) {
  const [showPassword, setShowPassword] = useState(false), [advanced, setAdvanced] = useState(false);
  const bytes = selectedRows.reduce((sum, row) => sum + row.size, 0), hasEncrypted = selectedRows.some((row) => row.encrypted);
  const hasPicker = !desktop && typeof window.showDirectoryPicker === 'function';
  const canExtract = selectedRows.length > 0 && (!desktop || destination) && (!hasEncrypted || password.length > 0);
  return <aside className="settings-card panel" aria-labelledby="settings-title"><div className="panel-title-row settings-title"><div><p className="eyebrow">MAKE IT YOURS</p><h2 id="settings-title">Extraction settings</h2><p>A few details, then you're done.</p></div><span className="panel-title-icon"><Settings2 size={18} /></span></div>
    <div className="settings-content"><label className="field-label">SAVE TO</label>
      <button className="destination-button" onClick={chooseDestination} disabled={busy || (!desktop && !hasPicker)}><span className="destination-icon"><FolderOpen size={19} /></span><span className="destination-text"><strong>{destination ? shortPath(destination.name || destination) : desktop ? 'Choose a folder' : 'Browser downloads'}</strong><small title={destination?.name || destination || ''}>{destination ? desktop ? destination : 'A new folder will be created' : desktop ? 'Select where files will go' : 'Files download individually'}</small></span><ChevronRight size={17} /></button>
      {!desktop && <p className="field-hint">{destination ? <button className="text-button" onClick={useDownloads} disabled={busy}>Use browser downloads instead</button> : hasPicker ? 'Choose a folder to keep the original folder structure. Downloads may require permission for multiple files.' : 'Downloads are individual files; folder structure is not preserved.'}</p>}
      <div className="field-heading"><label className="field-label" htmlFor="archive-password">ARCHIVE PASSWORD</label><span>{hasEncrypted ? 'REQUIRED' : 'OPTIONAL'}</span></div>
      <div className="password-field"><LockKeyhole size={17} /><input id="archive-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter password if needed" autoComplete="off" disabled={busy} /><button onClick={() => setShowPassword((value) => !value)} type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></div>
      <p className="field-hint">{hasEncrypted ? 'A password is needed for your selection.' : 'Only needed for password-protected files.'}</p>
      <div className="advanced-section"><button className="advanced-toggle" aria-expanded={advanced} onClick={() => setAdvanced((value) => !value)}><span><Settings2 size={15} /> Advanced options</span><ChevronDown className={advanced ? 'rotated' : ''} size={16} /></button>{advanced && <div className="advanced-body"><label htmlFor="output-limit">Maximum output size <span>GiB</span></label><input id="output-limit" type="number" min="0.1" max="1024" step="0.5" value={limitGiB} onChange={(event) => setLimitGiB(event.target.value)} disabled={busy} /><p>Stops extraction if selected files exceed this limit.</p>{desktop ? <label className="preserve-option"><input type="checkbox" checked={preserveDates} onChange={(event) => setPreserveDates(event.target.checked)} disabled={busy} /> Preserve file modified dates</label> : <p>The browser saves files with the current date.</p>}</div>}</div>
      <div className="summary-line"><span>YOUR SELECTION</span><strong>{selectedRows.length} {selectedRows.length === 1 ? 'item' : 'items'} <i>·</i> {formatBytes(bytes)}</strong></div>
      {busy ? <div className="progress-box"><div className="progress-heading"><strong>{progress?.phase === 'saving' ? 'Saving your files…' : 'Unpacking your files…'}</strong><span>{progress?.totalBytes ? `${Math.min(100, Math.floor(progress.doneBytes / progress.totalBytes * 100))}%` : 'Working'}</span></div><progress max={progress?.totalBytes || 1} value={progress?.totalBytes ? progress.doneBytes : 0} aria-label="Extraction progress" /><p title={progress?.current}>{progress?.current || 'Getting things ready'}</p><button className="cancel-button" onClick={cancel}>Cancel extraction</button></div>
        : <button className="primary-button extract-button" onClick={extract} disabled={!canExtract}><span>Extract selected</span><ArrowDownToLine size={18} /></button>}
      {!busy && !canExtract && <p className="extract-hint">{!selectedRows.length ? 'Select at least one safe item.' : desktop && !destination ? 'Choose a destination to continue.' : 'Enter the password to continue.'}</p>}
      <div className="safe-caption"><ShieldCheck size={16} /><span>Extracted locally, with care.<small>We never overwrite existing files.</small></span></div>
      {result && <div className="success-box" role="status"><CheckCircle2 size={19} /><div><strong>All unpacked!</strong><p>{result.downloads ? 'Download requests started. Allow multiple downloads if prompted.' : `Saved to “${result.name}”.`}</p>{desktop && <button className="text-button" onClick={openResult}>Open extracted folder <ArrowUpRight size={13} /></button>}</div></div>}
    </div>
  </aside>;
}
function LoadedView(props) {
  const { summary, choose, onDrop, dragging, setDragging, busy, selectedRows, ...rest } = props;
  return <>
    <div className="loaded-heading"><div><p className="eyebrow welcome">YOUR FILES ARE READY TO EXPLORE <span>✳</span></p><h1>Let's unpack this<span className="purple-dot">.</span></h1><p>Take a peek, make your picks, and let ZipBloom do its thing.</p></div><button className="secondary-button" onClick={choose} disabled={busy}><FileArchive size={17} /> Open another ZIP</button></div>
    <div className={`archive-banner ${dragging ? 'dragging' : ''}`} onDragEnter={(event) => { event.preventDefault(); setDragging(true); }} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={(event) => { event.preventDefault(); if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }} onDrop={onDrop}>
      <span className="archive-banner-icon"><FileArchive size={24} /></span><div className="archive-banner-name"><span className="archive-kicker">YOUR ARCHIVE</span><strong title={summary.name}>{summary.name}</strong><small>{formatBytes(summary.archiveBytes)}{summary.volumeCount > 1 ? ` · ${summary.volumeCount} parts` : ''} <i>·</i> {summary.rows.length} items</small></div><span className="archive-ready"><CheckCircle2 size={15} /> Ready to explore</span><span className="archive-banner-sparkle">✳</span>
    </div>
    <div className="workspace-grid"><FileTable summary={summary} {...rest} busy={busy} /><SettingsPanel {...rest} selectedRows={selectedRows} busy={busy} /></div>
    <div className="loaded-footer"><span><ShieldCheck size={15} /> Your files stay right here, on your device.</span><span>MADE WITH ROOM TO BREATHE <Sparkles size={14} /></span></div>
  </>;
}

export default function App() {
  const inputRef = useRef(null), sessionRef = useRef(null), abortRef = useRef(null);
  const [summary, setSummary] = useState(null), [selected, setSelected] = useState(new Set()), [search, setSearch] = useState('');
  const [destination, setDestination] = useState(null), [password, setPassword] = useState(''), [limitGiB, setLimitGiB] = useState(DEFAULT_LIMIT_GIB), [preserveDates, setPreserveDates] = useState(true);
  const [working, setWorking] = useState(''), [progress, setProgress] = useState(null), [error, setError] = useState(''), [result, setResult] = useState(null), [dragging, setDragging] = useState(false), [modal, setModal] = useState('');
  const busy = Boolean(working);
  useEffect(() => desktop ? window.zipBloom.onProgress(setProgress) : undefined, []);
  const closeModal = useCallback(() => setModal(''), []);
  const acceptSummary = (next) => {
    if (!next) return;
    setSummary(next); setSelected(new Set(next.rows.filter((row) => !row.blocked).map((row) => row.id))); setSearch(''); setPassword(''); setResult(null); setError(''); setProgress(null);
  };
  const openBrowserFiles = async (files) => {
    if (!files?.length || busy) return;
    setWorking('opening'); setError('');
    try { const next = await BrowserArchive.open(files); const previous = sessionRef.current; sessionRef.current = next; if (previous) await previous.close(); acceptSummary(next.summary); }
    catch (issue) { setError(friendlyError(issue)); }
    finally { setWorking(''); }
  };
  const choose = async () => {
    if (busy) return;
    if (!desktop) { inputRef.current?.click(); return; }
    setWorking('opening'); setError('');
    try { acceptSummary(await window.zipBloom.chooseArchive()); }
    catch (issue) { setError(friendlyError(issue)); }
    finally { setWorking(''); }
  };
  const onDrop = async (event) => {
    event.preventDefault(); setDragging(false); if (busy || !event.dataTransfer.files.length) return;
    if (!desktop) { await openBrowserFiles(event.dataTransfer.files); return; }
    setWorking('opening'); setError('');
    try { acceptSummary(await window.zipBloom.openDropped(event.dataTransfer.files[0])); }
    catch (issue) { setError(friendlyError(issue)); }
    finally { setWorking(''); }
  };
  const chooseDestination = async () => {
    if (busy) return;
    try {
      if (desktop) { const folder = await window.zipBloom.chooseFolder(); if (folder) setDestination(folder); }
      else if (typeof window.showDirectoryPicker === 'function') { const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'zipbloom-output' }); setDestination(handle); }
      setError('');
    } catch (issue) { if (issue.name !== 'AbortError') setError(desktop ? friendlyError(issue) : 'Could not access that folder. You can use browser downloads instead.'); }
  };
  const selectedRows = useMemo(() => summary ? summary.rows.filter((row) => selected.has(row.id) && !row.blocked) : [], [summary, selected]);
  const extract = async () => {
    if (busy || !summary) return;
    setWorking('extracting'); setError(''); setResult(null); setProgress(null);
    const controller = new AbortController(); abortRef.current = controller;
    try {
      const options = { ids: selectedRows.map((row) => row.id), password, limitGiB: Number(limitGiB), preserveDates };
      const output = desktop ? await window.zipBloom.extract(options) : await sessionRef.current.extract({ ...options, destination, signal: controller.signal, onProgress: setProgress });
      setPassword(''); setResult(output);
    } catch (issue) { setError(friendlyError(issue)); }
    finally { abortRef.current = null; setWorking(''); setProgress(null); }
  };
  const cancel = () => { if (desktop) window.zipBloom.cancel(); else abortRef.current?.abort(); };
  const openResult = async () => { try { await window.zipBloom.openResult(); } catch (issue) { setError(friendlyError(issue)); } };
  return <div className="app-shell" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { if (!event.defaultPrevented) onDrop(event); }}>
    <Sidebar openModal={setModal} /><div className="main-shell"><Topbar openModal={setModal} /><main className={`main-content ${summary ? 'has-archive' : ''}`}>
      <input className="sr-only" ref={inputRef} type="file" multiple tabIndex={-1} aria-label="Choose ZIP archive and any volume parts" onChange={(event) => { openBrowserFiles(event.target.files); event.target.value = ''; }} />
      {error && <div className="error-banner" role="alert"><AlertTriangle size={18} /><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error"><X size={17} /></button></div>}
      {working === 'opening' && <div className="opening-status" role="status"><span className="spinner" /> Opening your archive…</div>}
      {summary ? <LoadedView summary={summary} choose={choose} onDrop={onDrop} dragging={dragging} setDragging={setDragging} busy={working === 'extracting'} selected={selected} setSelected={setSelected} selectedRows={selectedRows} search={search} setSearch={setSearch} destination={destination} chooseDestination={chooseDestination} useDownloads={() => setDestination(null)} password={password} setPassword={setPassword} limitGiB={limitGiB} setLimitGiB={setLimitGiB} preserveDates={preserveDates} setPreserveDates={setPreserveDates} extract={extract} cancel={cancel} progress={progress} result={result} openResult={openResult} />
        : <EmptyView choose={choose} onDrop={onDrop} dragging={dragging} setDragging={setDragging} busy={busy} />}
    </main></div>{modal && <Modal type={modal} close={closeModal} />}
  </div>;
}
