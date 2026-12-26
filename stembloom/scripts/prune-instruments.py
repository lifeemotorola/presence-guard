#!/usr/bin/env python3
"""Create a five-head Mega 53 graph from the pinned waveform ONNX export.

The original stem order is published by ZFTurbo. This tool removes unused mask
heads; it does not train, synthesize, or relabel instruments.
"""
import hashlib
import os
import sys

import onnx
from onnx import helper

SOURCE_SHA256 = 'd3b1c838303a44cffdb7358c536ec99ebf8ded1f1c34075144c413839b40101a'
# MVSep Mega 53: drums, piano, guitar, violin, flute (alphabetical source order).
INDICES = (15, 33, 20, 48, 17)


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        while chunk := f.read(4 * 1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def main(source, target):
    if sha256(source) != SOURCE_SHA256:
        raise ValueError('The source ONNX model failed its SHA-256 check.')
    model = onnx.load(source, load_external_data=False)
    graph = model.graph
    if len(graph.input) != 1 or graph.input[0].name != 'audio' or len(graph.output) != 1 or graph.output[0].name != 'stems':
        raise ValueError('Unexpected source model contract.')
    matches = [n for n in graph.node if n.op_type == 'Concat' and len(n.input) == 53]
    if len(matches) != 1:
        raise ValueError(f'Expected one 53-head join, found {len(matches)}.')
    join = matches[0]
    old_inputs = list(join.input)
    print('::notice title=Instrument head join::' + str({'name': join.name, 'outputs': list(join.output), 'selected': [old_inputs[i] for i in INDICES]}), flush=True)
    del join.input[:]
    join.input.extend(old_inputs[i] for i in INDICES)

    # Walk backwards from the waveform output and retain its complete upstream
    # dependencies only. ONNX is data-only; no downloaded code is executed.
    producer = {value: i for i, node in enumerate(graph.node) for value in node.output if value}
    needed_values = {'stems'}
    needed_nodes = set()
    queue = ['stems']
    while queue:
        value = queue.pop()
        node_id = producer.get(value)
        if node_id is None or node_id in needed_nodes:
            continue
        needed_nodes.add(node_id)
        for incoming in graph.node[node_id].input:
            if incoming and incoming not in needed_values:
                needed_values.add(incoming)
                queue.append(incoming)
    nodes = [node for i, node in enumerate(graph.node) if i in needed_nodes]
    initializers = [tensor for tensor in graph.initializer if tensor.name in needed_values]
    new_graph = helper.make_graph(nodes, graph.name, list(graph.input), list(graph.output), initializer=initializers)
    model.graph.CopyFrom(new_graph)
    os.makedirs(os.path.dirname(os.path.abspath(target)), exist_ok=True)
    onnx.save(model, target)
    print('::notice title=Pruned instrument model::' + str({'bytes': os.path.getsize(target), 'sha256': sha256(target), 'nodes': len(nodes), 'initializers': len(initializers)}), flush=True)


if __name__ == '__main__':
    main(*sys.argv[1:])
