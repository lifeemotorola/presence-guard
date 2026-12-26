import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine, ArrowLeftRight, ArrowRight, AudioLines, Check, CheckCircle2,
  ChevronDown, CircleHelp, CloudOff, Disc3, Download, FileAudio, FolderOpen,
  Headphones, Info, Layers3, LoaderCircle, LockKeyhole, Music2, Pause, Play,
  RotateCcw, ShieldCheck, SlidersHorizontal, Sparkles, Upload, Volume2, VolumeX, X,
} from 'lucide-react';
import { decodeAudioFile } from './audio-file.js';
import { encodeWav, formatSize, formatTime, mixInstrumental, safeBaseName, SAMPLE_RATE, STEMS, waveform } from './audio-utils.js';
import { StudioPlayer } from './player.js';
import { INSTRUMENT_STEMS, INSTRUMENT_MODEL_SIZE, lowOutput } from './instrument-model.js';
import './styles.css';

const TRACKS = [
  { id: 'vocals', name: 'Vocals', detail: 'The voice, up front', color: 'peach', icon: AudioLines },
  { id: 'drums', name: 'Drums', detail: 'The rhythm & percussion', color: 'yellow', icon: Disc3 },
  { id: 'bass', name: 'Bass', detail: 'The low end', color: 'purple', icon: SlidersHorizontal },
  { id: 'other', name: 'Other', detail: 'Everything in between', color: 'blue', icon: Music2 },
];
const INSTRUMENT_TRACKS = [
  { id: 'drums', name: 'Drums', detail: 'AI estimate', color: 'yellow', icon: Disc3 },
  { id: 'piano', name: 'Piano', detail: 'AI estimate', color: 'peach', icon: Music2 },
  { id: 'guitar', name: 'Guitar', detail: 'AI estimate', color: 'purple', icon: AudioLines },
  { id: 'violin', name: 'Violin', detail: 'AI estimate', color: 'blue', icon: Music2 },
  { id: 'flute', name: 'Flute', detail: 'AI estimate', color: 'green', icon: AudioLines },
];
const ALL_TRACK_IDS = [...new Set([...STEMS, ...INSTRUMENT_STEMS])];
const emptyControls = () => Object.fromEntries(ALL_TRACK_IDS.map((name) => [name, { level: 1, muted: false }]));
const modelURL = () => new URL(`${import.meta.env.BASE_URL}models/scnet-f192.onnx`, document.baseURI).href;
const instrumentModelURL = () => new URL(`${import.meta.env.BASE_URL}models/mega53-five.onnx`, document.baseURI).href;
const runtimeURL = () => new URL(`${import.meta.env.BASE_URL}runtime/`, document.baseURI).href;
const stopInstrumentEngine = () => {
  try { if (window.stemBloom?.stopInstrumentEngine) Promise.resolve(window.stemBloom.stopInstrumentEngine()).catch(() => {}); }
  catch { /* The app may already be closing. */ }
};

function Waveform({ values, className = '' }) {
  return <div className={`waveform ${className}`} aria-hidden="true">{values.map((value, i) => <span key={i} style={{ height: `${Math.max(8, Math.round(value * 100))}%` }} />)}</div>;
}

function IconButton({ label, children, className = '', ...props }) {
  return <button type="button" aria-label={label} title={label} className={`icon-button ${className}`} {...props}>{children}</button>;
}

function InfoModal({ kind, close }) {
  const closeRef = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    closeRef.current?.focus();
    const key = (event) => { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); previous?.focus?.(); };
  }, [close]);
  const privacy = kind === 'privacy';
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="modal-title" className="modal-card">
      <div className="modal-head"><div className="modal-icon">{privacy ? <ShieldCheck size={21} /> : <Sparkles size={21} />}</div><button ref={closeRef} className="icon-button" onClick={close} aria-label="Close dialog"><X size={19} /></button></div>
      <p className="eyebrow">{privacy ? 'YOUR MUSIC, YOUR BUSINESS' : 'A LITTLE HELP'}</p>
      <h2 id="modal-title">{privacy ? 'Private by design.' : 'A simpler way to separate.'}</h2>
      {privacy ? <><p>StemBloom processes your music on your computer. Your audio is not uploaded, and the installed app does not need an internet connection to separate tracks.</p><p>Choose where to save your WAV files. They stay on your device until you share or delete them.</p></> : <><ol className="modal-steps"><li><b>Add a song.</b> Choose an MP3, WAV, or another supported audio file, up to 10 minutes.</li><li><b>Separate it.</b> Choose the four-stem mix or the slower instrument estimates, then run the local AI.</li><li><b>Make it yours.</b> Listen, mute or solo the parts, and export the stems as WAV files.</li></ol><p>Exports contain the full, unmuted stems; mixer settings affect playback only. The instrumental WAV is available for the four-stem mix. Instrument estimates may overlap, contain bleed, or include sounds even when the named instrument is absent. Listen to each estimate to check it; they do not reconstruct the whole song. Use music you have permission to work with.</p></>}
      <button className="button button-primary modal-done" onClick={close}>Got it <Check size={16} /></button>
    </section>
  </div>;
}

function Sidebar({ openModal }) {
  return <aside className="sidebar">
    <div className="brand"><img src={`${import.meta.env.BASE_URL}brand.png`} alt="" /><div><span className="brand-name">stem<span>bloom</span><i>.</i></span><small>YOUR SOUND, SEPARATED</small></div></div>
    <div className="sidebar-label">WORKSPACE</div>
    <nav aria-label="Main navigation" className="side-nav">
      <a className="nav-item active" href="#studio" aria-label="Studio"><Layers3 size={18} /><span>Studio</span><span className="nav-active-dot" /></a>
      <button className="nav-item" aria-label="How it works" onClick={() => openModal('guide')}><CircleHelp size={18} /><span>How it works</span></button>
      <button className="nav-item" aria-label="Privacy" onClick={() => openModal('privacy')}><ShieldCheck size={18} /><span>Privacy</span></button>
    </nav>
    <div className="sidebar-bottom">
      <div className="privacy-card"><div className="privacy-icon"><LockKeyhole size={16} /></div><strong>Just you & your music.</strong><p>Everything happens on your device. No uploads, ever.</p><button onClick={() => openModal('privacy')}>Our privacy promise <ArrowRight size={13} /></button></div>
      <div className="sidebar-footer"><span>Made for the music.</span><span>by Emmanuel Suah</span></div>
    </div>
  </aside>;
}

function TrackRow({ track, ready, wave, control, solo, onMute, onSolo, onLevel, onExport, exporting, detail }) {
  const Icon = track.icon;
  return <article className={`track-row ${track.color} ${!ready ? 'track-waiting' : ''}`}>
    <div className="track-identity"><span className="track-icon"><Icon size={19} strokeWidth={1.8} /></span><span className="track-name"><strong>{track.name}</strong><small>{detail || track.detail}</small></span></div>
    <div className="track-wave"><Waveform values={wave} /></div>
    <div className="track-controls">
      <button className={`small-toggle ${control.muted ? 'selected' : ''}`} disabled={!ready} onClick={onMute} aria-label={`${control.muted ? 'Unmute' : 'Mute'} ${track.name}`} aria-pressed={control.muted}>M</button>
      <button className={`small-toggle ${solo ? 'selected' : ''}`} disabled={!ready} onClick={onSolo} aria-label={`${solo ? 'Unsolo' : 'Solo'} ${track.name}`} aria-pressed={solo}>S</button>
      <div className="track-volume"><Volume2 size={15} /><input type="range" min="0" max="100" value={Math.round(control.level * 100)} disabled={!ready} onChange={(event) => onLevel(Number(event.target.value) / 100)} aria-label={`${track.name} volume`} /></div>
      <IconButton label={`Export ${track.name} as WAV`} className="track-download" disabled={!ready || exporting} onClick={onExport}><ArrowDownToLine size={17} /></IconButton>
    </div>
  </article>;
}

function downloadInBrowser(name, buffer) {
  const blobURL = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
  const anchor = document.createElement('a'); anchor.href = blobURL; anchor.download = name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(blobURL), 30000);
}

export default function App() {
  const [player] = useState(() => new StudioPlayer());
  const [song, setSong] = useState(null);
  const [stems, setStems] = useState(null);
  const [state, setState] = useState('empty');
  const [phase, setPhase] = useState('');
  const [progress, setProgress] = useState(null);
  const [controls, setControls] = useState(emptyControls);
  const [solo, setSolo] = useState(null);
  const [mode, setMode] = useState('original');
  const [separationMode, setSeparationMode] = useState('classic');
  const [instrumentModel, setInstrumentModel] = useState('checking');
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [master, setMaster] = useState(0.8);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const inputRef = useRef(null), workerRef = useRef(null), songToken = useRef(0);
  const busy = state === 'decoding' || state === 'separating';
  const hasStems = Boolean(stems);
  const placeholder = useMemo(() => waveform(null), []);
  const visibleMode = stems?.kind || separationMode;
  const visibleTracks = visibleMode === 'instruments' ? INSTRUMENT_TRACKS : TRACKS;

  useEffect(() => {
    let active = true;
    fetch(instrumentModelURL(), { method: 'HEAD', credentials: 'same-origin' })
      .then((response) => response.ok && Number(response.headers.get('content-length')) === INSTRUMENT_MODEL_SIZE)
      .then((available) => { if (active) setInstrumentModel(available ? 'available' : 'missing'); })
      .catch(() => { if (active) setInstrumentModel('missing'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    player.onEnded = () => { setPlaying(false); setPosition(0); };
    return () => { workerRef.current?.terminate(); stopInstrumentEngine(); player.dispose(); };
  }, [player]);
  useEffect(() => {
    if (!playing) return undefined;
    const timer = setInterval(() => setPosition(Math.max(0, player.getTime())), 150);
    return () => clearInterval(timer);
  }, [player, playing]);
  useEffect(() => {
    for (const name of ALL_TRACK_IDS) { player.setLevel(name, controls[name].level); player.setMuted(name, controls[name].muted || (solo !== null && solo !== name)); }
  }, [player, controls, solo]);
  useEffect(() => {
    const stopNavigation = (event) => { event.preventDefault(); };
    window.addEventListener('dragover', stopNavigation); window.addEventListener('drop', stopNavigation);
    return () => { window.removeEventListener('dragover', stopNavigation); window.removeEventListener('drop', stopNavigation); };
  }, []);

  const closeModal = useCallback(() => setModal(null), []);
  const loadFile = useCallback(async (file) => {
    if (!file || busy || exporting) return;
    if (stems && !window.confirm('Replace this song? Export any stems you want to keep first.')) return;
    const token = ++songToken.current;
    setError(''); setNotice(''); setState('decoding'); setPhase('Opening your audio…');
    try {
      const buffer = await decodeAudioFile(file);
      if (token !== songToken.current) return;
      player.setAudio(buffer); setPlaying(false); setPosition(0); setMode('original');
      setSong({ name: file.name, size: file.size, buffer, wave: waveform(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))) });
      setStems(null); setSolo(null); setControls(emptyControls()); setState('loaded');
    } catch (err) {
      if (token === songToken.current) { setError(err?.message || 'Could not open that file.'); setState(song ? (stems ? 'done' : 'loaded') : 'empty'); }
    }
  }, [busy, exporting, player, song, stems]);

  const chooseFile = () => inputRef.current?.click();
  const cancel = () => {
    workerRef.current?.terminate(); workerRef.current = null; stopInstrumentEngine();
    setState(song ? 'loaded' : 'empty'); setProgress(null); setPhase(''); setNotice('Separation cancelled. Your original song is still here.');
  };
  const separateSong = () => {
    if (!song || busy || exporting) return;
    if (separationMode === 'instruments' && instrumentModel !== 'available') {
      setError('The instrument model is not included in this build. Prepare it and rebuild StemBloom.'); return;
    }
    if (stems && !window.confirm('Run separation again? The current stems will be replaced.')) return;
    const runMode = separationMode, ids = runMode === 'instruments' ? INSTRUMENT_STEMS : STEMS;
    player.stop(); setPlaying(false); setPosition(0); player.setAudio(song.buffer); setMode('original');
    setStems(null); setSolo(null); setControls(emptyControls()); setError(''); setNotice(''); setProgress(null); setPhase('Preparing the AI model…'); setState('separating');
    const worker = runMode === 'instruments'
      ? new Worker(new URL('./instruments.worker.js', import.meta.url), { type: 'module' })
      : new Worker(new URL('./separate.worker.js', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onerror = () => { if (workerRef.current !== worker) return; worker.terminate(); workerRef.current = null; stopInstrumentEngine(); setError('The AI engine could not start. Try again or reinstall StemBloom.'); setState('loaded'); };
    worker.onmessage = async ({ data }) => {
      if (workerRef.current !== worker) return;
      if (data.type === 'native-request') {
        const reply = { type: 'native-response', id: data.id, ok: false };
        try {
          if (runMode !== 'instruments' || !window.stemBloom) throw new Error('Native engine unavailable.');
          if (data.action === 'start') await window.stemBloom.startInstrumentEngine();
          else if (data.action === 'run') reply.samples = await window.stemBloom.runInstrumentWindow(data.samples);
          else if (data.action === 'stop') await window.stemBloom.stopInstrumentEngine();
          else throw new Error('Unknown native request.');
          reply.ok = true;
        } catch { /* The worker switches to the compatible local engine. */ }
        if (workerRef.current === worker) worker.postMessage(reply, reply.samples instanceof Float32Array ? [reply.samples.buffer] : []);
        return;
      }
      if (data.type === 'phase') setPhase(data.phase);
      if (data.type === 'progress') { setProgress(data); setPhase(runMode === 'instruments' ? 'Estimating individual instruments…' : 'Separating your song…'); }
      if (data.type === 'error') { worker.terminate(); workerRef.current = null; stopInstrumentEngine(); setError(`Separation couldn't finish: ${data.message}`); setState('loaded'); setProgress(null); }
      if (data.type === 'complete') {
        // The worker has transferred its output buffers. Release its model and
        // WASM memory before copying the results into playback AudioBuffers.
        worker.terminate(); workerRef.current = null;
        try {
          const buffers = {}, waves = {}, quiet = {};
          const original = Array.from({ length: song.buffer.numberOfChannels }, (_, i) => song.buffer.getChannelData(i));
          for (const name of ids) {
            const channels = data.stems[name];
            if (!Array.isArray(channels) || channels.length !== 2 || channels.some((channel) => !(channel instanceof Float32Array) || channel.length !== song.buffer.length) || data.sampleRate !== SAMPLE_RATE) throw new Error('The AI returned incomplete audio.');
            if (runMode === 'instruments') quiet[name] = lowOutput(channels, original);
            const buffer = new AudioBuffer({ length: channels[0].length, numberOfChannels: 2, sampleRate: data.sampleRate });
            buffer.copyToChannel(channels[0], 0); buffer.copyToChannel(channels[1], 1);
            buffers[name] = buffer; waves[name] = waveform(channels);
            data.stems[name] = null;
          }
          player.setAudio(song.buffer, buffers);
          // Instrument estimates overlap and omit the rest of the song. Start on
          // the original; the listener can solo a candidate before mixing them.
          if (runMode === 'classic') { player.setMode('stems'); setMode('stems'); } else setMode('original');
          setStems({ buffers, waves, ids: [...ids], kind: runMode, quiet }); setState('done'); setProgress(null);
          const engineNote = data.engine === 'native' ? ' Native local CPU engine used.' : data.engine === 'wasm-fallback' ? ' Compatible local engine used; it may be slower.' : '';
          setNotice(runMode === 'classic' ? 'Your four stems are ready to play and export.' : `Instrument estimates are ready.${engineNote} Solo each one to check what the AI found.`);
        } catch (err) { setState('loaded'); setError(`Could not prepare the separated audio: ${err.message}`); }
      }
    };
    const left = song.buffer.getChannelData(0).slice();
    const right = (song.buffer.numberOfChannels > 1 ? song.buffer.getChannelData(1) : song.buffer.getChannelData(0)).slice();
    const nativeAvailable = runMode === 'instruments' && ['startInstrumentEngine', 'runInstrumentWindow', 'stopInstrumentEngine'].every((name) => typeof window.stemBloom?.[name] === 'function');
    worker.postMessage({ left, right, sampleRate: song.buffer.sampleRate, modelURL: runMode === 'instruments' ? instrumentModelURL() : modelURL(), runtimeURL: runtimeURL(), nativeAvailable }, [left.buffer, right.buffer]);
  };
  const togglePlay = async () => {
    if (!song || busy) return;
    try { if (player.playing) { player.pause(); setPlaying(false); setPosition(player.getTime()); } else { await player.play(); setPlaying(true); } }
    catch { setError('Audio playback could not start. Check your sound device and try again.'); }
  };
  const changeMode = (next) => { player.setMode(next); setMode(player.mode); };
  const seek = async (next) => { setPosition(next); try { await player.seek(next); } catch { setError('Could not move playback to that position.'); } };
  const updateControl = (id, patch) => setControls((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  const startStemMode = () => { if (hasStems && mode !== 'stems') changeMode('stems'); };

  const exportOne = async (name) => {
    if (!stems || exporting) return;
    setExporting(true); setError(''); setNotice('');
    try {
      const channels = name === 'instrumental' ? mixInstrumental(stems.buffers) : [stems.buffers[name].getChannelData(0), stems.buffers[name].getChannelData(1)];
      const { buffer, gain } = encodeWav(channels, SAMPLE_RATE);
      const filename = `${safeBaseName(song.name)}-${name}.wav`;
      if (window.stemBloom?.saveWav) {
        const result = await window.stemBloom.saveWav(filename, new Uint8Array(buffer));
        if (!result.saved) return;
        setNotice(`${result.name} saved.${gain < 1 ? ' Its level was reduced slightly to prevent clipping.' : ''}`);
      } else { downloadInBrowser(filename, buffer); setNotice(`Download started: ${filename}.${gain < 1 ? ' Its level was reduced to prevent clipping.' : ''}`); }
    } catch (err) { setError(`Could not export the WAV file: ${err.message}`); }
    finally { setExporting(false); }
  };
  const exportAll = async () => {
    if (!stems || exporting) return;
    setExporting(true); setError(''); setNotice('');
    let count = 0, reduced = false;
    try {
      if (window.stemBloom?.chooseExportFolder && !(await window.stemBloom.chooseExportFolder(stems.ids.length))) return;
      for (const name of stems.ids) {
        setNotice(`Preparing ${name} (${count + 1} of ${stems.ids.length})…`);
        await new Promise((resolve) => setTimeout(resolve, 30));
        const track = stems.buffers[name]; const { buffer, gain } = encodeWav([track.getChannelData(0), track.getChannelData(1)], SAMPLE_RATE);
        reduced ||= gain < 1;
        const filename = `${safeBaseName(song.name)}-${name}.wav`;
        if (window.stemBloom?.writeExport) await window.stemBloom.writeExport(filename, new Uint8Array(buffer));
        else downloadInBrowser(filename, buffer);
        count++;
      }
      setNotice(`${window.stemBloom ? 'Saved' : 'Downloads started for'} all ${stems.ids.length === 4 ? 'four' : 'five'} WAV files.${reduced ? ' Some levels were reduced to prevent clipping.' : ''}`);
    } catch (err) { setError(`Export stopped after ${count} file${count === 1 ? '' : 's'}: ${err.message}`); }
    finally { if (window.stemBloom?.endExport) await window.stemBloom.endExport().catch(() => {}); setExporting(false); }
  };

  return <div className="app-shell" id="studio">
    <Sidebar openModal={setModal} />
    <main className="main-content">
      <header className="topbar"><div className="breadcrumb"><span>WORKSPACE</span><span className="crumb-slash">/</span><strong>STUDIO</strong></div><div className="topbar-right"><span className="local-pill"><span /> ON-DEVICE PROCESSING</span><button className="help-button" onClick={() => setModal('guide')} aria-label="Open help"><CircleHelp size={18} /></button></div></header>
      <div className="page-content">
        <div className="intro"><div><div className="intro-kicker"><span className="kicker-line" /> YOUR PERSONAL SOUND LAB</div><h1>Every sound has<br /><em>its own story.</em></h1><p>Unmix your music into the parts you love.<br className="desktop-break" /> A little more room to hear every part.</p></div><div className="intro-art" aria-hidden="true"><div className="orbit orbit-1" /><div className="orbit orbit-2" /><div className="orbit orbit-3" /><div className="orbit-center"><AudioLines size={30} strokeWidth={1.5} /></div><span className="orbit-dot dot-one" /><span className="orbit-dot dot-two" /><span className="orbit-dot dot-three" /><div className="art-label"><span className="art-label-dot" /> MADE FOR THE MUSIC</div></div></div>
        <div className="section-heading"><div><span className="section-number">01</span><h2>Your track</h2><span className="section-subtitle">Start with a little inspiration</span></div><span className="section-side">LOCAL AUDIO FILE <span className="heading-star">✳</span></span></div>
        <fieldset className="separation-choices" disabled={busy || exporting}>
          <legend>Choose your separation</legend>
          <label className={`separation-choice ${separationMode === 'classic' ? 'is-selected' : ''}`}><input type="radio" name="separation" value="classic" checked={separationMode === 'classic'} onChange={() => setSeparationMode('classic')} /><span><strong>Four-stem mix</strong><small>Vocals, drums, bass & other · faster</small></span></label>
          <label className={`separation-choice ${separationMode === 'instruments' ? 'is-selected' : ''}`}><input type="radio" name="separation" value="instruments" checked={separationMode === 'instruments'} onChange={() => setSeparationMode('instruments')} /><span><strong>Instrument focus <em>EXPERIMENTAL</em></strong><small>Drums, piano, guitar, violin & flute · much slower</small></span></label>
        </fieldset>
        {separationMode === 'instruments' && <div className="instrument-explainer"><Info size={16} /><p>These are overlapping AI estimates, not confirmed detections. A track may contain other sounds or be quiet even when the instrument is present. Solo and listen to check. This mode can take much longer than the song and needs substantial memory.{instrumentModel === 'checking' ? ' Checking the local model…' : instrumentModel === 'missing' ? ' The instrument model is not included in this build; run the model setup and rebuild.' : ''}</p></div>}
        {hasStems && stems.kind !== separationMode && <p className="selection-note">Your selection applies to the next separation. Current results stay in the mixer until you run it again.</p>}
        <input ref={inputRef} type="file" accept="audio/*,.mp3,.wav,.flac,.ogg,.opus,.m4a,.aac" className="visually-hidden" aria-label="Choose an audio file" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; loadFile(file); }} />
        {!song ? <section aria-label="Add a song" className={`upload-card ${dragging ? 'dragging' : ''}`} onDragEnter={(event) => { event.preventDefault(); if (!busy) setDragging(true); }} onDragOver={(event) => event.preventDefault()} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }} onDrop={(event) => { event.preventDefault(); setDragging(false); loadFile(event.dataTransfer.files?.[0]); }}>
          <div className="upload-decoration"><span /><span /><span /><span /><span /></div>
          <div className="upload-icon">{state === 'decoding' ? <LoaderCircle className="spin" size={25} /> : <Upload size={24} strokeWidth={1.7} />}</div>
          <div className="upload-copy"><h3>{state === 'decoding' ? 'Opening your audio…' : 'Drop your song here'}</h3><p>or choose a file from your computer</p><small>MP3, WAV, FLAC & more <span>·</span> Up to 10 minutes / 80 MB</small></div>
          <button className="button button-primary choose-button" disabled={busy} onClick={chooseFile}><FolderOpen size={16} /> Choose audio file <ArrowRight size={16} /></button>
          <div className="upload-corner">YOUR MUSIC<br />STAYS YOURS <span>↗</span></div>
        </section> : <section aria-label="Selected song" className="song-card" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); loadFile(event.dataTransfer.files?.[0]); }}>
          <div className="song-top"><div className="song-icon"><FileAudio size={22} /></div><div className="song-info"><small>YOUR SELECTED TRACK</small><h3 title={song.name}>{song.name}</h3><p>{formatTime(song.buffer.duration)} <span>·</span> {formatSize(song.size)} <span>·</span> 44.1 kHz</p></div><button className="text-button change-button" disabled={busy || exporting} onClick={chooseFile}><ArrowLeftRight size={15} /> Change song</button></div>
          <Waveform values={song.wave} className="song-wave" />
          <div className="song-bottom"><div className="file-ready"><CheckCircle2 size={15} /> {hasStems ? `${stems.ids.length} ${stems.kind === 'instruments' ? 'estimates' : 'stems'} ready` : 'Ready to separate'} <span>·</span> stays on this device</div>
            {state === 'separating' ? <button className="button button-outline" onClick={cancel}><X size={15} /> Cancel</button> : <button className="button button-primary" onClick={separateSong} disabled={busy || exporting || (separationMode === 'instruments' && instrumentModel !== 'available')}><Sparkles size={16} /> {hasStems ? 'Separate again' : 'Separate track'} <ArrowRight size={16} /></button>}</div>
          {state === 'separating' && <div className="progress-area" role="status"><div className="progress-top"><span><LoaderCircle size={14} className="spin" /> {phase}</span><strong>{progress ? `~${Math.round(progress.ratio * 100)}%` : 'Getting ready'}</strong></div><div className="progress-bar"><div style={{ width: `${Math.max(2, (progress?.ratio || 0) * 100)}%` }} className={progress ? '' : 'indeterminate'} /></div><p>{progress ? `Section ${progress.block} of ${progress.totalBlocks}. Progress is an estimate.` : 'Loading the local AI model. This may take a moment.'} You can keep StemBloom open while it works.</p></div>}
          {state === 'decoding' && <div className="loading-overlay"><LoaderCircle className="spin" size={20} /> Opening your audio…</div>}
        </section>}
        {error && <div role="alert" className="status-message error"><Info size={17} /><span>{error}</span><IconButton label="Dismiss error" onClick={() => setError('')}><X size={16} /></IconButton></div>}
        {notice && <div role="status" className="status-message success"><CheckCircle2 size={17} /><span>{notice}</span><IconButton label="Dismiss message" onClick={() => setNotice('')}><X size={16} /></IconButton></div>}
        <div className="section-heading stems-heading"><div><span className="section-number">02</span><h2>Your stems</h2><span className="section-subtitle">A little more room to play</span></div><span className={`stem-status ${hasStems ? 'ready' : ''}`}><span /> {hasStems ? `${stems.ids.length} TRACKS READY` : 'WAITING FOR A TRACK'}</span></div>
        <section aria-label="Stem mixer" className="mixer-card">
          <div className="mixer-head"><div><p>THE MIXER <span>✳</span></p><h3>{hasStems ? 'Make it sound like you.' : visibleMode === 'instruments' ? 'A closer listen.' : 'Good things come in fours.'}</h3><small>{hasStems ? 'Mute, solo, and adjust each part to find your sound.' : visibleMode === 'instruments' ? 'Your five candidate estimates will appear here.' : 'Your four individual tracks will appear here.'}</small></div><div className="mixer-head-icon"><SlidersHorizontal size={18} /></div></div>
          <div className="track-list">{visibleTracks.map((track) => <TrackRow key={track.id} track={track} detail={hasStems && stems.kind === 'instruments' ? (stems.quiet[track.id] ? 'Low output · check by ear' : 'Estimate · check by ear') : undefined} ready={hasStems} wave={stems?.waves[track.id] || placeholder} control={controls[track.id]} solo={solo === track.id} exporting={exporting} onMute={() => { startStemMode(); updateControl(track.id, { muted: !controls[track.id].muted }); }} onSolo={() => { startStemMode(); if (solo !== track.id && controls[track.id].muted) updateControl(track.id, { muted: false }); setSolo(solo === track.id ? null : track.id); }} onLevel={(level) => { startStemMode(); updateControl(track.id, { level }); }} onExport={() => exportOne(track.id)} />)}</div>
          {hasStems && stems.kind === 'instruments' && <p className="instrument-result-note">These estimates can overlap and may contain other sounds; they are not a complete mix or proof an instrument is present.</p>}
          <div className="mixer-footer"><div className="mixer-hint"><Headphones size={16} /><span>{hasStems ? 'M = mute   ·   S = solo' : 'Separate a song to unlock your mixer'}</span></div><div className="export-actions">{visibleMode === 'classic' && <button className="button button-outline export-instrumental" disabled={!hasStems || exporting} onClick={() => exportOne('instrumental')}>Instrumental WAV</button>}<button className="button button-light" disabled={!hasStems || exporting} onClick={exportAll}>{exporting ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />} Export all <ArrowRight size={15} /></button></div></div>
        </section>
        <div className="bottom-note"><div><ShieldCheck size={16} /><span>YOUR MUSIC NEVER LEAVES YOUR DEVICE</span></div><span>CREATED FOR THE WAY YOU LISTEN <span className="note-star">✳</span></span></div>
      </div>
      <div className="transport" aria-label="Audio playback controls"><div className="transport-track"><span className="transport-art"><Music2 size={17} /></span><div><strong title={song?.name || 'No track selected'}>{song?.name || 'No track selected'}</strong><small>{song ? (mode === 'stems' ? 'Separated stems' : 'Original audio') : 'Your studio is ready'}</small></div></div><div className="transport-center"><div className="transport-buttons"><button className={`mode-button ${mode === 'original' ? 'on' : ''}`} onClick={() => changeMode('original')} disabled={!song || busy}>Original</button><IconButton label={playing ? 'Pause' : 'Play'} className="play-button" disabled={!song || busy} onClick={togglePlay}>{playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</IconButton><button className={`mode-button ${mode === 'stems' ? 'on' : ''}`} onClick={() => changeMode('stems')} disabled={!hasStems || busy}>Stems</button></div><div className="seek-row"><span>{formatTime(position)}</span><input type="range" min="0" max={song?.buffer.duration || 1} step="0.01" value={Math.min(position, song?.buffer.duration || 1)} onChange={(event) => seek(Number(event.target.value))} disabled={!song || busy} aria-label="Playback position" /><span>{formatTime(song?.buffer.duration || 0)}</span></div></div><div className="transport-volume"><Volume2 size={17} /><input type="range" min="0" max="100" value={Math.round(master * 100)} onChange={(event) => { const value = Number(event.target.value) / 100; setMaster(value); player.setMaster(value); }} aria-label="Master volume" /><span>{Math.round(master * 100)}</span></div></div>
    </main>
    {modal && <InfoModal kind={modal} close={closeModal} />}
  </div>;
}
