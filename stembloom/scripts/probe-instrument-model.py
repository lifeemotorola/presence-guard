#!/usr/bin/env python3
"""Report the contract of an ONNX separator without importing user audio."""
import hashlib
import json
import sys
from collections import Counter

import onnx


def digest(path):
    result = hashlib.sha256()
    with open(path, 'rb') as source:
        while chunk := source.read(4 * 1024 * 1024):
            result.update(chunk)
    return result.hexdigest()


def info(value):
    tensor = value.type.tensor_type
    shape = [d.dim_value if d.HasField('dim_value') else d.dim_param or '?' for d in tensor.shape.dim]
    return {'name': value.name, 'type': tensor.elem_type, 'shape': shape}


def emit(title, value):
    data = json.dumps(value, separators=(',', ':'))
    # GitHub Actions annotations are also available from the Checks API.
    print('::notice title=' + title + '::' + data.replace('%', '%25').replace('\r', '%0D').replace('\n', '%0A'), flush=True)


path = sys.argv[1]
model = onnx.load(path, load_external_data=False)
graph = model.graph
emit('Instrument model identity', {'sha256': digest(path), 'ir': model.ir_version,
    'opsets': [(entry.domain, entry.version) for entry in model.opset_import],
    'inputs': [info(v) for v in graph.input], 'outputs': [info(v) for v in graph.output],
    'metadata': {p.key: p.value for p in model.metadata_props}})
emit('Instrument model operators', dict(Counter(node.domain + ':' + node.op_type for node in graph.node)))
producers = {output: n for n in graph.node for output in n.output}
joins = [n for n in graph.node if n.op_type == 'Concat' and len(n.input) >= 50]
emit('Instrument mask joins', [{'name': n.name, 'outputs': list(n.output),
    'inputs': [{'value': v, 'producer': producers[v].name if v in producers else None,
                'producerInputs': list(producers[v].input) if v in producers else []} for v in n.input]}
    for n in joins])
emit('Instrument model tail', [{'name': n.name, 'op': n.op_type, 'inputs': list(n.input), 'outputs': list(n.output)}
    for n in graph.node[-30:]])
