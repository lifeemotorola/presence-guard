#!/usr/bin/env python3
"""Check that pruning Mega's heads preserves their waveform outputs.

The reference retains the original 53-head join and post-processing shape, but
replaces 48 unused heads with zero tensors to stay within hosted-runner memory.
This checks the subset against that same graph with the original indexing; it
is not a perceptual quality benchmark or proof of zero cross-talk.
"""
import gc
import json
import os
from pathlib import Path
import resource
import sys

import numpy as np
import onnx
from onnx import helper
import onnxruntime as ort

model_path, fixture_dir, ref_path = map(Path, sys.argv[1:4])
indices = (15, 33, 20, 48, 17)  # drums, piano, guitar, violin, flute

print('Building original-shape reference from the verified five-head graph.', flush=True)
model = onnx.load(model_path)
nodes = model.graph.node
joins = [node for node in nodes if node.name == '/model/Concat_78' and node.op_type == 'Concat']
if len(joins) != 1 or len(joins[0].input) != 5:
    raise ValueError('Unexpected five-head graph.')
join = joins[0]
selected = dict(zip(indices, join.input))
zero = 'stembloom/reference_zero_head'
if any(zero in node.output for node in nodes):
    raise ValueError('Reference tensor name collision.')
zero_node = helper.make_node('Sub', [join.input[0], join.input[0]], [zero], name='stembloom/reference_zero')
position = next(i for i, node in enumerate(nodes) if node.name == join.name)
nodes.insert(position, zero_node)
# Inserting into protobuf may copy message objects; re-read the join in-place.
join = next(node for node in nodes if node.name == '/model/Concat_78')
del join.input[:]
join.input.extend(selected.get(index, zero) for index in range(53))
onnx.save(model, ref_path)
del model, nodes, joins, join
gc.collect()

length = 131072
mix = np.zeros(length, dtype=np.float32)
for name in ('piano', 'guitar', 'violin', 'flute'):
    samples = np.fromfile(fixture_dir / f'{name}.f32', dtype='<f4')
    if samples.shape != (length,):
        raise ValueError(f'Unexpected fixture: {name}')
    mix += samples
audio = np.stack((mix, mix))[None, ...]

def infer(path):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    session = ort.InferenceSession(os.fspath(path), sess_options=options, providers=['CPUExecutionProvider'])
    output = session.run(['stems'], {'audio': audio})[0]
    del session
    gc.collect()
    return output

print('Running the five-head graph with native ONNX Runtime.', flush=True)
subset = infer(model_path)
if subset.shape != (1, 5, 2, length) or not np.isfinite(subset).all():
    raise ValueError(f'Unexpected subset output {subset.shape}')
print('Running the original 53-head output shape with unused heads zeroed.', flush=True)
reference = infer(ref_path)
if reference.shape != (1, 53, 2, length) or not np.isfinite(reference).all():
    raise ValueError(f'Unexpected reference output {reference.shape}')
reference_selected = reference[:, indices, :, :]
difference = np.abs(subset - reference_selected)
peak = float(np.max(difference))
ref_peak = float(np.max(np.abs(reference_selected)))
report = {'maxAbsoluteDifference': peak, 'referencePeak': ref_peak,
          'perHeadMaxDifference': [float(x) for x in difference.max(axis=(0, 2, 3))],
          'maxRssKiB': resource.getrusage(resource.RUSAGE_SELF).ru_maxrss}
print('::notice title=Instrument head parity::' + json.dumps(report, separators=(',', ':')), flush=True)
if peak > 1e-5 + ref_peak * 1e-4:
    raise ValueError('Five-head output differs from the original-shape reference.')
