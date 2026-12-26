#!/usr/bin/env python3
"""Create a small controlled mixture from separately recorded instrument notes.

Notes from tonejs-instruments commit 622c2f1c32c8cfce4158ddc3eb26e518ddef37e5;
its source information attributes these to VSCO Community / University of Iowa.
This narrow synthetic fixture is not representative of real music or a quality
benchmark. It deliberately has no drums to inspect likely cross-talk.
"""
from pathlib import Path
import sys
import numpy as np
import soundfile as sf

folder = Path(sys.argv[1])
length, rate = 131072, 44100
for name in ['piano', 'guitar', 'violin', 'flute']:
    audio, sample_rate = sf.read(folder / f'{name}.wav', dtype='float32', always_2d=True)
    if sample_rate != rate:
        raise ValueError(f'{name}: expected 44.1 kHz, got {sample_rate}')
    mono = audio.mean(axis=1)
    signal = np.zeros(length, dtype=np.float32)
    count = min(len(mono), length)
    signal[:count] = mono[:count]
    # Fade a truncated end rather than creating an abrupt discontinuity.
    fade = min(2048, count)
    signal[count-fade:count] *= np.linspace(1, 0, fade, dtype=np.float32)
    peak = np.max(np.abs(signal))
    if peak <= 0:
        raise ValueError(f'{name}: silent source')
    signal *= 0.11 / peak
    signal.astype('<f4').tofile(folder / f'{name}.f32')
