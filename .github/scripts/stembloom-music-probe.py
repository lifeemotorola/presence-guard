#!/usr/bin/env python3
"""Diagnostic on three instrumental performances and one song, not a benchmark."""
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
for label, filename, offset in (
    ('solo-piano', 'piano.mp3', 20), ('solo-violin', 'violin.mp3', 30),
    ('five-flutes', 'flutes.mp3', 20), ('song', 'song.mp3', 40),
):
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

(destination / 'README.txt').write_text("""Diagnostic clips only; not a representative benchmark.

solo-piano: Kimiko Ishizaka, J.S. Bach, Open Goldberg Variations, Variation 1,
  20 seconds into the recording, Creative Commons Zero, 2012.
  https://kimikoishizaka.bandcamp.com/album/j-s-bach-open-goldberg-variations-bwv-988-piano
solo-violin: Emil Telmanyi, J.S. Bach, Partita BWV 1004, 30 seconds in.
  Listed as public domain by https://github.com/salu133445/bach-violin-dataset
five-flutes: United States Army Old Guard Fife and Drum Corps, Boismortier,
  Concerto for Five Flutes No. 4, Mvt II, 20 seconds in, Public Domain Mark 1.0.
  https://www.chosic.com/download-audio/24372/
song: HoliznaCC0, A Little Shade, 40 seconds in, CC0.
  https://freemusicarchive.org/music/HoliznaCC0/

The excerpts are resampled to 44.1 kHz where needed and truncated to about
2.97 seconds. Target files are overlapping model estimates, not ground-truth
stems. Correlation and reconstruction scores for the solo excerpts do not
measure general separation quality on mixed music.
""")
