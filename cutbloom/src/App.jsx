import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine, ArrowLeft, Check, ChevronDown, CircleHelp, CloudUpload,
  Eraser, ImagePlus, LockKeyhole, Minus, MousePointer2, Plus, Redo2,
  RotateCcw, ScanFace, Sparkles, Undo2, WandSparkles, X,
} from 'lucide-react';
import { clamp, formatDimensions, historyLimit, outputFilename, progressLabel, validateDimensions, validateFile } from './editor-utils.js';
import { coverRectangle, findVisibleBounds, scaledDimensions } from './export-utils.js';
import { analyzeBackground } from './flat-background.js';
import { latestPageUrl, watchForUpdates } from './updates.js';

const SAMPLE_SOURCE = `${import.meta.env.BASE_URL}sample-photo.png`;
const SAMPLE_MASK = `${import.meta.env.BASE_URL}sample-cutout.png`;
const WINDOWS_BUNDLE = document.querySelector('meta[name="cutbloom-windows-bundle"]')?.content === 'true';
const COLORS = [
  { value: 'transparent', label: 'Transparent' },
  { value: '#ffffff', label: 'White' },
  { value: '#20212c', label: 'Ink' },
  { value: '#f6dfd6', label: 'Peach' },
  { value: '#dceade', label: 'Sage' },
  { value: '#e4dcf5', label: 'Lavender' },
];

function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function cloneCanvas(source) {
  const canvas = createCanvas(source.width, source.height);
  canvas.getContext('2d').drawImage(source, 0, 0);
  return canvas;
}

function imageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not decode image')); };
    image.src = url;
  });
}

function IconButton({ label, children, className = '', ...props }) {
  return <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} {...props}>{children}</button>;
}

export default function App() {
  const [documentInfo, setDocumentInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ title: 'Getting your workspace ready', percent: 0, detail: 'Your photo stays on this device.' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tool, setTool] = useState('erase');
  const [brushSize, setBrushSize] = useState(52);
  const [removalMode, setRemovalMode] = useState('auto');
  const [graphicTolerance, setGraphicTolerance] = useState(12);
  const [lastStrategy, setLastStrategy] = useState('');
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [softness, setSoftness] = useState(35);
  const [view, setView] = useState('cutout');
  const [background, setBackground] = useState('transparent');
  const [customColor, setCustomColor] = useState('#ead7c8');
  const [backgroundPhoto, setBackgroundPhoto] = useState(null);
  const [backgroundLoading, setBackgroundLoading] = useState(false);
  const [trimExport, setTrimExport] = useState(false);
  const [trimPadding, setTrimPadding] = useState(16);
  const [exportSize, setExportSize] = useState(100);
  const [zoom, setZoom] = useState(100);
  const [dragging, setDragging] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [historyState, setHistoryState] = useState({ undo: 0, redo: 0 });
  const [stageSize, setStageSize] = useState({ width: 600, height: 480 });
  const [keyboardPosition, setKeyboardPosition] = useState('');
  const assetRef = useRef(null);
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const helpDialogRef = useRef(null);
  const cursorRef = useRef(null);
  const fileRef = useRef(null);
  const backgroundFileRef = useRef(null);
  const backgroundLoadRef = useRef(0);
  const busyRef = useRef(false);
  const editRef = useRef(false);
  const strokeRef = useRef(null);
  const keyboardBrushRef = useRef({ point: null, painting: null });
  const historyRef = useRef({ undo: [], redo: [] });
  const progressRef = useRef(() => {});
  const viewRef = useRef(view);
  const toolRef = useRef(tool);
  const sizeRef = useRef(brushSize);
  const softnessRef = useRef(softness);
  viewRef.current = view;
  toolRef.current = tool;
  sizeRef.current = brushSize;
  softnessRef.current = softness;
  progressRef.current = (key, current, total) => setProgress(progressLabel(key, current, total));

  const syncHistory = useCallback(() => {
    setHistoryState({ undo: historyRef.current.undo.length, redo: historyRef.current.redo.length });
  }, []);

  const drawPreview = useCallback(() => {
    const asset = assetRef.current;
    const canvas = canvasRef.current;
    if (!asset || !canvas) return;
    if (canvas.width !== asset.width || canvas.height !== asset.height) {
      canvas.width = asset.width;
      canvas.height = asset.height;
    }
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, asset.width, asset.height);
    context.globalCompositeOperation = 'source-over';
    context.drawImage(viewRef.current === 'original' ? asset.original : asset.source, 0, 0);
    if (viewRef.current === 'cutout') {
      context.globalCompositeOperation = 'destination-in';
      context.drawImage(asset.mask, 0, 0);
      context.globalCompositeOperation = 'source-over';
    }
  }, []);

  useEffect(() => { drawPreview(); }, [documentInfo, view, drawPreview]);
  // Revoke local image URLs on replacement/unmount, and ignore late decodes.
  useEffect(() => () => { if (backgroundPhoto?.url) URL.revokeObjectURL(backgroundPhoto.url); }, [backgroundPhoto]);
  useEffect(() => () => { backgroundLoadRef.current += 1; }, []);
  useEffect(() => {
    if (!__CUTBLOOM_ONLINE__) return undefined;
    return watchForUpdates({
      markerUrl: new URL(`${import.meta.env.BASE_URL}version.json`, window.location.href).href,
      currentVersion: __CUTBLOOM_BUILD_ID__,
      onUpdate: () => setUpdateAvailable(true),
    });
  }, []);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const update = () => setStageSize({ width: stage.clientWidth, height: stage.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const setWorking = (value) => { busyRef.current = value; setBusy(value); };
  const setWasEdited = (value) => { editRef.current = value; };

  const saveUndo = useCallback(() => {
    const asset = assetRef.current;
    if (!asset) return;
    const context = asset.mask.getContext('2d', { willReadFrequently: true });
    const history = historyRef.current;
    history.undo.push({ mask: context.getImageData(0, 0, asset.width, asset.height), source: asset.source });
    // Some history states also retain a corrected-color canvas.
    const limit = historyLimit(asset.width, asset.height, 24 * 1024 * 1024);
    if (history.undo.length > limit) history.undo.splice(0, history.undo.length - limit);
    history.redo = [];
    syncHistory();
  }, [syncHistory]);

  const undo = useCallback(() => {
    const asset = assetRef.current;
    const history = historyRef.current;
    if (!asset || busyRef.current || history.undo.length === 0) return;
    const context = asset.mask.getContext('2d', { willReadFrequently: true });
    history.redo.push({ mask: context.getImageData(0, 0, asset.width, asset.height), source: asset.source });
    const previous = history.undo.pop();
    context.putImageData(previous.mask, 0, 0);
    asset.source = previous.source;
    setWasEdited(true);
    viewRef.current = 'cutout'; setView('cutout');
    syncHistory(); drawPreview();
  }, [drawPreview, syncHistory]);

  const redo = useCallback(() => {
    const asset = assetRef.current;
    const history = historyRef.current;
    if (!asset || busyRef.current || history.redo.length === 0) return;
    const context = asset.mask.getContext('2d', { willReadFrequently: true });
    history.undo.push({ mask: context.getImageData(0, 0, asset.width, asset.height), source: asset.source });
    const next = history.redo.pop();
    context.putImageData(next.mask, 0, 0);
    asset.source = next.source;
    setWasEdited(true);
    viewRef.current = 'cutout'; setView('cutout');
    syncHistory(); drawPreview();
  }, [drawPreview, syncHistory]);

  useEffect(() => {
    if (!helpOpen) return undefined;
    const previous = document.activeElement;
    helpDialogRef.current?.focus();
    const trapFocus = (event) => {
      if (event.key !== 'Tab') return;
      const controls = [...(helpDialogRef.current?.querySelectorAll('button:not([disabled]), a[href]') || [])];
      if (!controls.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === helpDialogRef.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', trapFocus);
    return () => { document.removeEventListener('keydown', trapFocus); if (previous?.isConnected) previous.focus(); };
  }, [helpOpen]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') { setHelpOpen(false); return; }
      if (helpOpen) return;
      const tag = event.target?.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || event.target?.isContentEditable) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault(); redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [helpOpen, redo, undo]);

  async function makeDocument(file, sampleMask) {
    const image = await imageFromBlob(file);
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const dimensionError = validateDimensions(width, height);
    if (dimensionError) throw new Error(dimensionError);
    const original = createCanvas(width, height);
    original.getContext('2d').drawImage(image, 0, 0);
    const mask = createCanvas(width, height);
    const maskContext = mask.getContext('2d', { willReadFrequently: true });
    if (sampleMask) {
      const cutout = await imageFromBlob(sampleMask);
      maskContext.drawImage(cutout, 0, 0, width, height);
    } else {
      maskContext.fillStyle = '#fff';
      maskContext.fillRect(0, 0, width, height);
    }
    return { file, original, source: original, mask, baseline: cloneCanvas(mask), baselineSource: original, width, height, name: file.name || 'image', sample: Boolean(sampleMask), hasCutout: Boolean(sampleMask) };
  }

  function inspectBackground(asset) {
    const scale = Math.min(1, 192 / Math.max(asset.width, asset.height));
    const width = Math.max(2, Math.round(asset.width * scale));
    const height = Math.max(2, Math.round(asset.height * scale));
    const thumbnail = createCanvas(width, height);
    const context = thumbnail.getContext('2d', { willReadFrequently: true });
    context.drawImage(asset.original, 0, 0, width, height);
    return analyzeBackground(context.getImageData(0, 0, width, height).data, width, height);
  }

  async function removeSolidBackground(asset, backgroundColor, tolerance) {
    const pixels = asset.original.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, asset.width, asset.height);
    const worker = new Worker(new URL('./flat-worker.js', import.meta.url), { type: 'module' });
    try {
      const result = await new Promise((resolve, reject) => {
        worker.onmessage = (event) => event.data.error ? reject(new Error(event.data.error)) : resolve(event.data);
        worker.onerror = () => reject(new Error('The details worker could not finish.'));
        worker.postMessage({ pixels: pixels.data.buffer, width: asset.width, height: asset.height, background: backgroundColor, tolerance }, [pixels.data.buffer]);
      });
      const foreground = createCanvas(asset.width, asset.height);
      foreground.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(result.foreground), asset.width, asset.height), 0, 0);
      const mask = createCanvas(asset.width, asset.height);
      mask.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(result.mask), asset.width, asset.height), 0, 0);
      return { foreground, mask };
    } finally { worker.terminate(); }
  }

  async function removeBackground(asset, preserveUndo = false) {
    setProgress({ title: 'Looking at your image', percent: 3, detail: 'Your photo stays on this device.' });
    // Let the processing indicator paint before the small analysis step.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const analysis = inspectBackground(asset);
    const strategy = removalMode === 'auto'
      ? (analysis.transparent ? 'transparent' : analysis.graphic ? 'graphic' : 'photo')
      : removalMode;
    let mask, foreground = asset.original;
    if (strategy === 'graphic') {
      setProgress({ title: 'Keeping the little details', percent: 45, detail: 'Removing the solid background at full resolution.' });
      ({ mask, foreground } = await removeSolidBackground(asset, analysis.background, graphicTolerance));
    } else if (strategy === 'transparent') {
      mask = createCanvas(asset.width, asset.height);
      const context = mask.getContext('2d'); context.fillStyle = '#fff'; context.fillRect(0, 0, asset.width, asset.height);
    } else {
      setProgress({ title: 'Getting the AI ready', percent: 3, detail: 'Your photo stays on this device.' });
      const { segmentImage } = await import('./ai-remover.js');
      mask = await segmentImage(asset.file, {
        publicPath: new URL(`${import.meta.env.BASE_URL}ai-assets/`, window.location.href).href,
        kind: strategy,
        onProgress: (key, current, total) => progressRef.current(key, current, total),
      });
    }
    if (assetRef.current !== asset) return;
    if (preserveUndo) saveUndo();
    const context = asset.mask.getContext('2d', { willReadFrequently: true });
    context.clearRect(0, 0, asset.width, asset.height);
    context.drawImage(mask, 0, 0, asset.width, asset.height);
    asset.source = foreground;
    asset.baseline = cloneCanvas(asset.mask);
    asset.baselineSource = foreground;
    asset.hasCutout = true;
    setDocumentInfo({ name: asset.name, width: asset.width, height: asset.height, sample: asset.sample, hasCutout: true });
    setWasEdited(false);
    setLastStrategy(strategy);
    viewRef.current = 'cutout'; setView('cutout');
    setNotice(strategy === 'transparent'
      ? 'This image already has a transparent background. You can refine it or choose another removal mode.'
      : strategy === 'graphic'
        ? 'Background removed. Small design details were kept; check the result and refine if needed.'
        : 'Background removed. Fine-tune the edges if you like.');
    drawPreview();
  }

  async function openFile(file, sampleMask = null) {
    if (busyRef.current) return;
    const validation = validateFile(file);
    if (validation) { setError(validation); return; }
    if (assetRef.current && editRef.current && !window.confirm('Replace this image? Your brush edits will be lost unless you download them first.')) return;
    setWorking(true); setError(''); setNotice('');
    setProgress({ title: sampleMask ? 'Opening the sample' : 'Opening your image', percent: 1, detail: 'Your photo stays on this device.' });
    try {
      const asset = await makeDocument(file, sampleMask);
      assetRef.current = asset;
      keyboardBrushRef.current = { point: null, painting: null };
      setKeyboardPosition('');
      historyRef.current = { undo: [], redo: [] }; syncHistory();
      setWasEdited(false); setZoom(100); setBackground('transparent'); setLastStrategy('');
      viewRef.current = 'cutout'; setView('cutout');
      setDocumentInfo({ name: asset.name, width: asset.width, height: asset.height, sample: asset.sample, hasCutout: asset.hasCutout });
      if (!sampleMask) {
        try { await removeBackground(asset); }
        catch { setError('Automatic removal could not finish. Check your connection, then select Remove background to retry, or choose Photo · classic AI and try again. You can also erase by hand.'); }
      } else setNotice('Sample ready. Try the tools or upload your own image.');
    } catch (failure) {
      const message = failure?.message || '';
      setError(message.includes('megapixels') || message.includes('dimensions') ? message : 'We could not process that image. Try a smaller JPG, PNG, or WebP, or try again.');
    } finally { setWorking(false); }
  }

  async function openSample() {
    if (busyRef.current) return;
    try {
      const [sourceResponse, maskResponse] = await Promise.all([fetch(SAMPLE_SOURCE), fetch(SAMPLE_MASK)]);
      if (!sourceResponse.ok || !maskResponse.ok) throw new Error('Sample unavailable');
      const [source, mask] = await Promise.all([sourceResponse.blob(), maskResponse.blob()]);
      await openFile(new File([source], 'ginger-cat.png', { type: 'image/png' }), mask);
    } catch { setError('The sample could not be opened. You can still upload your own image.'); }
  }

  useEffect(() => { void openSample(); }, []); // The bundled sample requires no model download.

  async function openBackground(file) {
    const request = ++backgroundLoadRef.current;
    const validation = validateFile(file);
    if (validation) { setBackgroundLoading(false); setError(validation); return; }
    setBackgroundLoading(true); setError('');
    try {
      const image = await imageFromBlob(file);
      const dimensionError = validateDimensions(image.naturalWidth, image.naturalHeight);
      if (dimensionError) throw new Error(dimensionError);
      if (request !== backgroundLoadRef.current) return;
      const url = URL.createObjectURL(file);
      setBackgroundPhoto({ image, url, name: file.name || 'Your background' });
      setBackground('image');
      setNotice('Background image added. It stays on this device.');
    } catch (failure) {
      if (request === backgroundLoadRef.current) {
        setError(failure?.message?.includes('megapixels') || failure?.message?.includes('dimensions')
          ? failure.message : 'We could not open that background. Try a smaller JPG, PNG, or WebP.');
      }
    } finally {
      if (request === backgroundLoadRef.current) setBackgroundLoading(false);
    }
  }

  async function runAgain() {
    const asset = assetRef.current;
    if (!asset || busyRef.current) return;
    if (editRef.current && !window.confirm('Run automatic removal again? Your brush edits will be replaced, but you can undo the change.')) return;
    setWorking(true); setError(''); setNotice('');
    try { await removeBackground(asset, true); }
    catch { setError('Automatic removal could not finish. Check your connection, try Photo · classic AI, or reload the page.'); }
    finally { setWorking(false); }
  }

  function resetMask() {
    const asset = assetRef.current;
    if (!asset || busyRef.current) return;
    saveUndo();
    const context = asset.mask.getContext('2d', { willReadFrequently: true });
    context.clearRect(0, 0, asset.width, asset.height);
    context.drawImage(asset.baseline, 0, 0);
    asset.source = asset.baselineSource;
    setWasEdited(false);
    viewRef.current = 'cutout'; setView('cutout');
    drawPreview(); setNotice('Back to the last automatic cutout.');
  }

  function pointForEvent(event, canvas, asset) {
    const rect = canvas.getBoundingClientRect();
    return { x: clamp((event.clientX - rect.left) / rect.width * asset.width, 0, asset.width),
      y: clamp((event.clientY - rect.top) / rect.height * asset.height, 0, asset.height),
      radius: sizeRef.current * asset.width / rect.width / 2 };
  }

  function showCursor(event) {
    const cursor = cursorRef.current;
    const canvas = canvasRef.current;
    if (!cursor || !canvas || busyRef.current || viewRef.current !== 'cutout') return;
    const rect = canvas.getBoundingClientRect();
    cursor.style.display = 'block';
    cursor.style.left = `${event.clientX - rect.left}px`;
    cursor.style.top = `${event.clientY - rect.top}px`;
    cursor.style.width = `${sizeRef.current}px`;
    cursor.style.height = `${sizeRef.current}px`;
  }

  function stamp(context, point) {
    const radius = Math.max(0.5, point.radius);
    context.beginPath();
    context.arc(point.x, point.y, radius, 0, Math.PI * 2);
    if (softnessRef.current > 0) {
      const inner = radius * (1 - softnessRef.current / 100);
      const gradient = context.createRadialGradient(point.x, point.y, Math.max(0, inner), point.x, point.y, radius);
      gradient.addColorStop(0, 'rgba(255,255,255,1)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      context.fillStyle = gradient;
    } else context.fillStyle = '#fff';
    context.fill();
  }

  function paintBetween(from, to) {
    const asset = assetRef.current;
    if (!asset) return;
    const context = asset.mask.getContext('2d', { willReadFrequently: true });
    context.save();
    context.globalCompositeOperation = toolRef.current === 'erase' ? 'destination-out' : 'source-over';
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(distance / Math.max(1, to.radius * 0.3)));
    for (let index = 1; index <= steps; index++) {
      const amount = index / steps;
      stamp(context, { x: from.x + (to.x - from.x) * amount, y: from.y + (to.y - from.y) * amount, radius: to.radius });
    }
    context.restore();
    drawPreview();
  }

  function pointerDown(event) {
    const asset = assetRef.current;
    const canvas = canvasRef.current;
    if (!asset || !canvas || busyRef.current || viewRef.current !== 'cutout' || event.button !== 0) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    saveUndo();
    const point = pointForEvent(event, canvas, asset);
    keyboardBrushRef.current.point = { x: point.x, y: point.y };
    strokeRef.current = { pointerId: event.pointerId, point };
    paintBetween(point, point); showCursor(event);
    setWasEdited(true); setNotice('');
  }
  function pointerMove(event) {
    showCursor(event);
    const canvas = canvasRef.current; const asset = assetRef.current; const stroke = strokeRef.current;
    if (!canvas || !asset || !stroke || stroke.pointerId !== event.pointerId) return;
    const point = pointForEvent(event, canvas, asset);
    paintBetween(stroke.point, point); stroke.point = point;
  }
  function pointerEnd(event) {
    if (strokeRef.current?.pointerId !== event.pointerId) return;
    strokeRef.current = null;
    if (canvasRef.current?.hasPointerCapture(event.pointerId)) canvasRef.current.releasePointerCapture(event.pointerId);
  }

  function showKeyboardCursor() {
    const canvas = canvasRef.current; const cursor = cursorRef.current; const asset = assetRef.current;
    if (!canvas || !cursor || !asset || busyRef.current || viewRef.current !== 'cutout') return;
    const state = keyboardBrushRef.current;
    if (!state.point) state.point = { x: asset.width / 2, y: asset.height / 2 };
    const rect = canvas.getBoundingClientRect();
    cursor.style.display = 'block';
    cursor.style.left = `${state.point.x / asset.width * rect.width}px`;
    cursor.style.top = `${state.point.y / asset.height * rect.height}px`;
    cursor.style.width = `${sizeRef.current}px`;
    cursor.style.height = `${sizeRef.current}px`;
    setKeyboardPosition(`Brush ${Math.round(state.point.x / asset.width * 100)}% across, ${Math.round(state.point.y / asset.height * 100)}% down.`);
  }

  function keyboardPaint(event) {
    const canvas = canvasRef.current; const asset = assetRef.current; const state = keyboardBrushRef.current;
    if (!canvas || !asset || busyRef.current || viewRef.current !== 'cutout' || event.ctrlKey || event.metaKey || event.altKey) return;
    const isPaintKey = event.key === ' ' || event.key === 'Enter';
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!isPaintKey && !directions[event.key]) return;
    event.preventDefault();
    if (!state.point) state.point = { x: asset.width / 2, y: asset.height / 2 };
    const rect = canvas.getBoundingClientRect();
    const radius = sizeRef.current * asset.width / rect.width / 2;
    const previous = { ...state.point, radius };
    if (isPaintKey) {
      if (!state.painting) {
        state.painting = event.key;
        saveUndo(); paintBetween(previous, previous); setWasEdited(true); setNotice('');
      }
    } else {
      const [dx, dy] = directions[event.key];
      const step = (event.shiftKey ? 25 : 5) * asset.width / rect.width;
      state.point = { x: clamp(previous.x + dx * step, 0, asset.width), y: clamp(previous.y + dy * step, 0, asset.height) };
      if (state.painting) paintBetween(previous, { ...state.point, radius });
    }
    showKeyboardCursor();
  }

  function selectTool(value) {
    setTool(value); toolRef.current = value;
    viewRef.current = 'cutout'; setView('cutout');
  }

  function download() {
    const asset = assetRef.current;
    if (!asset || busyRef.current) return;
    setError('');
    try {
      const output = createCanvas(asset.width, asset.height);
      const context = output.getContext('2d', { willReadFrequently: trimExport });
      if (!context) throw new Error('Canvas unavailable');
      context.drawImage(asset.source, 0, 0);
      context.globalCompositeOperation = 'destination-in';
      context.drawImage(asset.mask, 0, 0);
      // Measure before adding a background, so a color or photo cannot prevent trimming.
      const visible = trimExport ? findVisibleBounds(context, asset.width, asset.height, trimPadding) : null;
      const bounds = visible || { x: 0, y: 0, width: asset.width, height: asset.height };
      context.globalCompositeOperation = 'destination-over';
      if (background === 'image' && backgroundPhoto) {
        const image = backgroundPhoto.image;
        const fit = coverRectangle(image.naturalWidth, image.naturalHeight, asset.width, asset.height);
        context.drawImage(image, fit.x, fit.y, fit.width, fit.height);
      } else if (background !== 'transparent' && background !== 'image') {
        context.fillStyle = background; context.fillRect(0, 0, asset.width, asset.height);
      }
      context.globalCompositeOperation = 'source-over';
      const size = scaledDimensions(bounds.width, bounds.height, exportSize);
      let finalCanvas = output;
      if (bounds.x || bounds.y || bounds.width !== asset.width || bounds.height !== asset.height || exportSize !== 100) {
        finalCanvas = createCanvas(size.width, size.height);
        const finalContext = finalCanvas.getContext('2d');
        if (!finalContext) throw new Error('Canvas unavailable');
        finalContext.imageSmoothingQuality = 'high';
        finalContext.drawImage(output, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, size.width, size.height);
      }
      finalCanvas.toBlob((blob) => {
        if (!blob) { setError('Could not create the PNG. Try a smaller image.'); return; }
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url; anchor.download = outputFilename(asset.name); anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        setNotice(trimExport && !visible ? 'Your cutout is empty, so the full canvas was exported.' : 'Your PNG is ready. Nice work!');
      }, 'image/png');
    } catch {
      setError('Could not create the PNG. Try a smaller image.');
    }
  }

  function openLatestVersion() {
    if (assetRef.current && !window.confirm('Open the update? Download your PNG first, or your current work will be lost.')) return;
    window.location.assign(latestPageUrl(window.location.href));
  }

  function onDrop(event) {
    event.preventDefault(); setDragging(false);
    if (busyRef.current) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void openFile(file);
  }

  return (
    <div className={`app-shell ${dragging ? 'is-dragging' : ''}`} onDragOver={(event) => { event.preventDefault(); if (!busyRef.current) setDragging(true); }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }} onDrop={onDrop}>
      <header className="topbar">
        <div className="brand" aria-label="CutBloom studio, by Emmanuel suah"><span className="brand-mark"><Sparkles size={19} strokeWidth={2.2} /></span><span className="brand-wordmark"><span>cut<span className="brand-accent">bloom</span><small>STUDIO</small></span><span className="brand-byline">by Emmanuel suah</span></span></div>
        <div className="topbar-center"><span className="workspace-dot" /> Background remover <span className="topbar-separator">/</span> <span className="muted">Editor</span></div>
        <div className="topbar-actions"><span className="privacy-pill"><LockKeyhole size={13} /> Private by design</span><button className="top-upload" type="button" onClick={() => fileRef.current?.click()} disabled={busy}><ImagePlus size={16} /> Upload</button><IconButton label="Help and privacy" onClick={() => setHelpOpen(true)}><CircleHelp size={19} /></IconButton><button className="top-download" type="button" onClick={download} disabled={!documentInfo || busy}><ArrowDownToLine size={16} /> Export PNG</button></div>
      </header>

      {updateAvailable && <div className="update-banner" role="status"><span>A new CutBloom update is ready. Download your PNG before updating.</span><button type="button" onClick={openLatestVersion}>Open update</button></div>}

      <main className="workspace">
        <aside className="sidebar tools-panel" aria-label="Editing tools">
          <div className="intro"><div className="eyebrow"><span className="eyebrow-dot" /> THE CUTOUT STUDIO</div><h1>Make room<br />{' '}for the magic<span>.</span></h1><p>Remove the background, keep the good stuff.</p></div>
          <div className="section-heading"><span className="step-number">01</span><span>YOUR IMAGE</span></div>
          <button className="upload-card" type="button" onClick={() => fileRef.current?.click()} disabled={busy}>
            <span className="upload-icon"><CloudUpload size={21} /></span><span><strong>Upload an image</strong><small>or drag and drop it here</small></span><Plus size={16} className="upload-plus" />
          </button>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="visually-hidden" aria-label="Choose an image" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void openFile(file); }} />
          <div className="upload-meta"><span>JPG, PNG, WEBP · up to 20 MB</span><button type="button" onClick={() => void openSample()} disabled={busy}>Use sample</button></div>
          <div className="panel-divider" />
          <div className="section-heading"><span className="step-number">02</span><span>REMOVE BACKGROUND</span></div>
          <label className="mode-label" htmlFor="removal-mode">Removal mode</label>
          <select id="removal-mode" className="mode-select" value={removalMode} onChange={(event) => setRemovalMode(event.target.value)} disabled={busy}>
            <option value="auto">Smart auto · recommended</option>
            <option value="photo">Photo · detail AI</option>
            <option value="graphic">Logo &amp; text · keep details</option>
            <option value="classic">Photo · classic AI</option>
          </select>
          {removalMode === 'graphic' && <div className="slider-group graphic-tolerance"><label htmlFor="graphic-tolerance">Background tolerance <span>{graphicTolerance}</span></label><input id="graphic-tolerance" type="range" min="0" max="40" value={graphicTolerance} onChange={(event) => setGraphicTolerance(Number(event.target.value))} disabled={busy} /><small>Best for solid backgrounds. Run removal again after changing this.</small></div>}
          <button className="remove-button" type="button" onClick={runAgain} disabled={!documentInfo || busy}><WandSparkles size={17} /> Remove background <span className="button-sparkle" aria-hidden="true">✦</span></button>
          <p className="helper-copy">{WINDOWS_BUNDLE ? 'Your image stays in your browser. The AI model is included in this Windows download.' : 'Your image stays in your browser. Photo AI downloads about 110 MB of files on first use.'}{lastStrategy === 'graphic' ? ' Last used: logo & text.' : lastStrategy === 'photo' ? ' Last used: detail AI.' : lastStrategy === 'classic' ? ' Last used: classic AI.' : ''}</p>
          <div className="panel-divider" />
          <div className="section-heading"><span className="step-number">03</span><span>REFINE YOUR CUTOUT</span></div>
          <div className="tool-switch" role="group" aria-label="Refine tool">
            <button type="button" className={tool === 'erase' ? 'selected' : ''} aria-pressed={tool === 'erase'} onClick={() => selectTool('erase')} disabled={!documentInfo || busy}><Eraser size={17} /> Erase</button>
            <button type="button" className={tool === 'restore' ? 'selected' : ''} aria-pressed={tool === 'restore'} onClick={() => selectTool('restore')} disabled={!documentInfo || busy}><RotateCcw size={16} /> Restore</button>
          </div>
          <div className="slider-group"><label htmlFor="brush-size">Brush size <span>{brushSize} px</span></label><input id="brush-size" type="range" min="10" max="140" value={brushSize} onChange={(event) => setBrushSize(Number(event.target.value))} disabled={!documentInfo || busy} /></div>
          <div className="slider-group compact"><label htmlFor="brush-softness">Softness <span>{softness}%</span></label><input id="brush-softness" type="range" min="0" max="100" value={softness} onChange={(event) => setSoftness(Number(event.target.value))} disabled={!documentInfo || busy} /></div>
          <div className="history-row"><button type="button" onClick={undo} disabled={!historyState.undo || busy}><Undo2 size={15} /> Undo</button><button type="button" onClick={redo} disabled={!historyState.redo || busy}><Redo2 size={15} /> Redo</button><button className="reset-link" type="button" onClick={resetMask} disabled={!documentInfo || busy}>Reset</button></div>
          <div className="sidebar-footer"><span className="footer-flower">✳</span><span>Made for the details that matter.</span></div>
        </aside>

        <section className="editor-panel" aria-label="Image workspace">
          <p id="keyboard-brush-help" className="visually-hidden">Use arrow keys to move the brush. Hold Space or Enter while moving to paint. Hold Shift to move faster.</p>
          <span className="visually-hidden" aria-live="polite">{keyboardPosition}</span>
          <div className="editor-heading"><div><div className="breadcrumb"><span>WORKSPACE</span><span>/</span><strong>BACKGROUND REMOVER</strong></div><h2>Your image, <em>reimagined.</em></h2><p>A little less background. A lot more possibility.</p></div><div className="heading-art" aria-hidden="true">✳</div></div>
          <div className="canvas-card">
            <div className="canvas-toolbar"><div className="file-info"><span className="file-icon"><ScanFace size={17} /></span><span className="file-info-copy"><strong>{documentInfo?.name || 'Your image'}</strong><small>{documentInfo ? formatDimensions(documentInfo.width, documentInfo.height) : 'Upload an image to begin'}</small></span>{documentInfo?.sample && <span className="sample-tag">SAMPLE</span>}</div>
              <div className="view-switch" role="group" aria-label="Image view"><button type="button" className={view === 'original' ? 'active' : ''} aria-pressed={view === 'original'} onClick={() => setView('original')} disabled={!documentInfo || busy}>Original</button><button type="button" className={view === 'cutout' ? 'active' : ''} aria-pressed={view === 'cutout'} onClick={() => setView('cutout')} disabled={!documentInfo || busy}>Cutout</button></div></div>
            <div ref={stageRef} className={`stage ${dragging ? 'drag-over' : ''}`}>
              <div className="stage-scroll"><div className="stage-center">
                {documentInfo ? <div className={`image-frame ${background === 'transparent' || background === 'image' ? 'checkerboard' : ''}`} style={{ width: `${Math.max(1, Math.min(520, stageSize.width - 40, (stageSize.height - 40) * documentInfo.width / documentInfo.height) * zoom / 100)}px`, backgroundColor: background === 'transparent' || background === 'image' ? '#fff' : background }}>
                  {background === 'image' && backgroundPhoto && <img className="background-preview" src={backgroundPhoto.url} alt="" aria-hidden="true" draggable="false" />}
                  <canvas ref={canvasRef} role="application" tabIndex={view === 'cutout' && !busy ? 0 : -1} aria-describedby="keyboard-brush-help" aria-label={`${view === 'original' ? 'Original image' : 'Editable cutout'}. ${tool === 'erase' ? 'Erase' : 'Restore'} brush selected.`} onFocus={showKeyboardCursor} onBlur={() => { keyboardBrushRef.current.painting = null; if (cursorRef.current) cursorRef.current.style.display = 'none'; }} onKeyDown={keyboardPaint} onKeyUp={(event) => { if (keyboardBrushRef.current.painting === event.key) keyboardBrushRef.current.painting = null; }} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onPointerLeave={() => { if (cursorRef.current) cursorRef.current.style.display = 'none'; }} style={{ cursor: view === 'cutout' && !busy ? 'none' : 'default' }} />
                  <span ref={cursorRef} className="brush-cursor" aria-hidden="true" />
                </div> : <div className="empty-stage"><span><ImagePlus size={30} /></span><strong>Your canvas is waiting</strong><p>Upload a photo or try our sample.</p></div>}
              </div></div>
              {dragging && !busy && <div className="drop-overlay"><CloudUpload size={34} /><strong>Drop your image here</strong><span>JPG, PNG, or WebP</span></div>}
              {busy && <div className="processing-overlay" role="status" aria-live="polite"><div className="processing-card"><span className="processing-icon"><Sparkles size={24} /></span><strong>{progress.title}</strong><p>{progress.detail}</p><div className="progress-track" role="progressbar" aria-label="Background removal progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={progress.percent}><span style={{ width: `${progress.percent}%` }} /></div><small>{progress.percent}%</small></div></div>}
            </div>
            <div className="canvas-bottom"><div className="canvas-hint"><MousePointer2 size={15} /><span>{view === 'original' ? 'Viewing the original image' : `Brush over the image to ${tool}.`}</span></div><div className="zoom-controls"><IconButton label="Zoom out" onClick={() => setZoom((value) => clamp(value - 25, 50, 200))} disabled={!documentInfo || zoom <= 50}><Minus size={15} /></IconButton><button type="button" className="zoom-value" onClick={() => setZoom(100)} disabled={!documentInfo} title="Reset zoom">{zoom}% <ChevronDown size={12} /></button><IconButton label="Zoom in" onClick={() => setZoom((value) => clamp(value + 25, 50, 200))} disabled={!documentInfo || zoom >= 200}><Plus size={15} /></IconButton></div></div>
          </div>
          <div className="workspace-note"><span className="note-icon"><Sparkles size={15} /></span><span><strong>Little tip:</strong> Use Erase and Restore to get those tricky edges just right.</span><span className="note-shortcut">CTRL / ⌘ + Z TO UNDO</span></div>
          {(error || notice) && <div className={`feedback ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}>{error || notice}<button type="button" aria-label="Dismiss message" onClick={() => { setError(''); setNotice(''); }}><X size={15} /></button></div>}
        </section>

        <aside className="sidebar output-panel" aria-label="Background and export">
          <div className="output-top"><div className="output-icon"><Sparkles size={18} /></div><span>THE FINISHING TOUCH</span></div><h2>Make it yours.</h2><p className="output-intro">A clean cutout is just the beginning.</p>
          <div className="panel-divider" />
          <div className="output-label">BACKGROUND <span>PREVIEW & EXPORT</span></div><p className="output-description">Choose a color or image, or keep it transparent.</p>
          <div className="swatch-grid" role="group" aria-label="Background color">
            {COLORS.map((color) => <button key={color.value} type="button" className={`swatch ${color.value === 'transparent' ? 'checkerboard' : ''} ${background === color.value ? 'active' : ''}`} style={{ backgroundColor: color.value === 'transparent' ? '#fff' : color.value }} aria-label={color.label} aria-pressed={background === color.value} title={color.label} onClick={() => setBackground(color.value)}>{background === color.value && <Check size={15} color={color.value === '#20212c' ? '#fff' : '#352a52'} />}</button>)}
            <label className={`swatch custom-swatch ${background !== 'image' && !COLORS.some((color) => color.value === background) ? 'active' : ''}`} title="Choose a custom color"><input type="color" aria-label="Choose a custom background color" value={customColor} onChange={(event) => { setCustomColor(event.target.value); setBackground(event.target.value); }} /><Plus size={16} /></label>
          </div>
          <div className="background-caption"><span className="tiny-swatch" style={{ backgroundColor: background === 'transparent' || background === 'image' ? '#fff' : background }} />{background === 'transparent' ? 'Transparent background' : background === 'image' ? 'Image background' : 'Color background'}</div>
          <div className="background-photo-picker">
            <input ref={backgroundFileRef} type="file" accept="image/jpeg,image/png,image/webp" className="visually-hidden" aria-label="Choose a background image" disabled={busy || backgroundLoading} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void openBackground(file); }} />
            <button type="button" className="background-photo-button" onClick={() => backgroundFileRef.current?.click()} disabled={busy || backgroundLoading}><ImagePlus size={15} /> {backgroundLoading ? 'Opening image…' : backgroundPhoto ? 'Replace background image' : 'Upload background image'}</button>
            {backgroundPhoto && <div className="background-photo-actions"><button type="button" className="use-background-button" aria-label="Use background image" onClick={() => setBackground('image')} aria-pressed={background === 'image'} disabled={busy || backgroundLoading}>Use image</button><button type="button" className="clear-background-button" aria-label="Clear background image" onClick={() => { setBackgroundPhoto(null); if (background === 'image') setBackground('transparent'); setNotice('Background image cleared.'); }} disabled={busy || backgroundLoading}>Clear</button></div>}
            <p>{backgroundPhoto ? backgroundPhoto.name : 'JPG, PNG or WebP · stays on your device'}</p>
          </div>
          <div className="panel-divider" />
          <div className="output-label">READY TO DOWNLOAD</div>
          <div className="export-options">
            <label htmlFor="export-size">Export size</label>
            <select id="export-size" className="mode-select" value={exportSize} onChange={(event) => setExportSize(Number(event.target.value))} disabled={busy}>
              <option value="100">Original size · 100%</option><option value="50">Half size · 50%</option><option value="25">Quarter size · 25%</option>
            </select>
            <label className="trim-toggle" htmlFor="trim-export"><input id="trim-export" type="checkbox" aria-label="Trim empty edges" checked={trimExport} onChange={(event) => setTrimExport(event.target.checked)} disabled={busy} /><span><strong>Trim empty edges</strong><small>Keep all visible details.</small></span></label>
            {trimExport && <div className="slider-group compact trim-padding"><label htmlFor="trim-padding">Trim padding <span>{trimPadding} px</span></label><input id="trim-padding" type="range" aria-label="Trim padding" min="0" max="100" value={trimPadding} onChange={(event) => setTrimPadding(Number(event.target.value))} disabled={busy} /><small>Padding stays within the original image.</small></div>}
          </div>
          <div className="format-card"><span className="format-icon">PNG</span><span><strong>PNG image</strong><small>{background === 'transparent' ? 'Transparent' : background === 'image' ? 'Image background' : 'Color background'} · {trimExport ? 'trimmed' : 'full frame'} · {exportSize}%</small></span><Check size={16} /></div>
          <button className="download-button" type="button" onClick={download} disabled={!documentInfo || busy}><ArrowDownToLine size={17} /> Download PNG</button>
          <p className="download-hint">{exportSize < 100 ? 'Smaller sizes can soften tiny details.' : 'Your image, ready for wherever it goes next.'}</p>
          <div className="privacy-card"><span><LockKeyhole size={17} /></span><div><strong>Just between us.</strong><p>Your photos stay on your device. No account or upload needed.</p></div></div>
          <button className="learn-link" type="button" onClick={() => setHelpOpen(true)}>How CutBloom works <ArrowLeft size={14} /></button>
        </aside>
      </main>
      {helpOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}><section ref={helpDialogRef} tabIndex={-1} className="help-dialog" role="dialog" aria-modal="true" aria-labelledby="help-title"><IconButton label="Close help" className="close-help" onClick={() => setHelpOpen(false)}><X size={19} /></IconButton><span className="modal-icon"><Sparkles size={22} /></span><div className="eyebrow">A LITTLE HELP</div><h2 id="help-title">A cleaner cut, in a few clicks.</h2><ol><li><strong>Upload a photo.</strong> The background is removed automatically.</li><li><strong>Refine the details.</strong> Paint with Erase or Restore, and use Undo if you need it. On a keyboard, focus the canvas, move with arrow keys, and hold Space to paint.</li><li><strong>Make it yours.</strong> Choose a color or your own background image, then optionally trim empty edges or resize your PNG before downloading.</li></ol><div className="help-callout"><LockKeyhole size={18} /><span>{WINDOWS_BUNDLE ? 'Photos stay in your browser. AI model files are included in your Windows download.' : __CUTBLOOM_ONLINE__ ? 'Photos stay in your browser. Photo AI files are downloaded from unpkg.com (which can see your network address); they are checked for integrity.' : 'Photos stay in your browser. Photo AI files are downloaded from the same site on first use.'} Smart auto chooses a mode; choose Logo &amp; text for solid backgrounds, or Photo for other images. Results vary, especially for white-on-white details.</span></div><p>Supports JPG, PNG and WebP up to 20 MB and 12 megapixels. This independent tool uses BiRefNet Lite, IS-Net model assets from IMG.LY, and ONNX Runtime Web under their respective licenses. <a href={`${import.meta.env.BASE_URL}licenses/NOTICE.txt`} target="_blank" rel="noreferrer">License notices</a> · <a href={`${import.meta.env.BASE_URL}source.zip`} download="cutbloom-source.zip">Download source</a>.</p><button className="download-button" type="button" onClick={() => setHelpOpen(false)}>Got it</button></section></div>}
    </div>
  );
}
