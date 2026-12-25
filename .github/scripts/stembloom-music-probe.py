#!/usr/bin/env python3
"""Diagnostic on a solo-piano performance and a released song, not a benchmark."""
import json
import math
from pathlib import Path
import sys
import time

import numpy as np
import onnxruntime as ort
import soundfile as sf
from scipy.signal import resample_poly

model, inputs, destination = map(Path, sys.argv[1:4])
destination.mkdir(parents=True, exist_ok=True)
names = ('drums', 'piano', 'guitar', 'violin', 'flute')
length = 131072
options = ort.SessionOptions()
options.intra_op_num_threads = 2
options.inter_op_num_threads = 1
options.enable_cpu_mem_arena = False
options.enable_mem_pattern = False
session = ort.InferenceSession(str(model), sess_options=options, providers=['CPUExecutionProvider'])
for label, filename, offset in (('solo-piano', 'piano.mp3', 20), ('song', 'song.mp3', 40)):
    path = inputs / filename
    info = sf.info(path)
    sound, rate = sf.read(path, start=offset * info.samplerate,
                          frames=math.ceil(info.samplerate * (length / 44100 + 0.1)),
                          dtype='float32', always_2d=True)
    if sound.shape[1] != 2:
        raise ValueError(f'Expected stereo input {label}: {sound.shape}')
    if rate != 44100:
        divisor = math.gcd(rate, 44100)
        sound = resample_poly(sound, 44100 // divisor, rate // divisor, axis=0).astype(np.float32)
    if len(sound) < length:
        raise ValueError(f'Input {label} was too short: {sound.shape}')
    rate = 44100
    original = sound[:length, :]
    original_rms = float(np.sqrt(np.mean(original ** 2)))
    if original_rms < 0.0001:
        raise ValueError(f'{label} excerpt is unexpectedly quiet.')
    started = time.perf_counter()
    outputs = session.run(['stems'], {'audio': np.ascontiguousarray(original.T[None, :, :])})[0]
    if outputs.shape != (1, 5, 2, length) or not np.isfinite(outputs).all():
        raise ValueError(f'{label} returned an invalid output')
    sf.write(destination / f'{label}-original.wav', original, rate, subtype='PCM_16')
    metrics = {}
    for i, name in enumerate(names):
        estimate = outputs[0, i].T
        estimate_rms = float(np.sqrt(np.mean(estimate ** 2)))
        denominator = float(np.linalg.norm(estimate.ravel()) * np.linalg.norm(original.ravel()))
        correlation = float(np.dot(estimate.ravel(), original.ravel()) / denominator) if denominator else 0.0
        error = float(np.sqrt(np.mean((original - estimate) ** 2)))
        metrics[name] = {'rms': estimate_rms, 'correlationWithInput': correlation,
                         'inputReconstructionDb': 20 * math.log10(original_rms / max(error, 1e-12))}
        sf.write(destination / f'{label}-{name}.wav', np.clip(estimate, -1, 1), rate, subtype='PCM_16')
    report = {'inputRms': original_rms, 'seconds': time.perf_counter() - started, 'targets': metrics}
    print(f'::notice title=Music probe {label}::' + json.dumps(report, separators=(',', ':')), flush=True)
    (destination / f'{label}-metrics.json').write_text(json.dumps(report, indent=2))
