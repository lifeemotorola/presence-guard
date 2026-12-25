#!/usr/bin/env python3
"""Prepare a verified, local five-instrument ONNX model for StemBloom builds."""
import hashlib
import os
from pathlib import Path
import shutil
import tempfile
import urllib.request

MODEL_URL = 'https://github.com/tucktuckg00se/intersect-stem-models/releases/download/v0.2.0/mvsep_mega_53.onnx'
SOURCE_SIZE = 1415950413
SOURCE_HASH = 'd3b1c838303a44cffdb7358c536ec99ebf8ded1f1c34075144c413839b40101a'
RESULT_SIZE = 217553438
RESULT_HASH = 'ae42375edd4cbe0e94844caa6f8a8525df73dbdde2522df7ffd4347ee0d34df1'
ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / 'public' / 'models' / 'mega53-five.onnx'


def valid(path, size, expected_hash):
    if not path.is_file() or path.stat().st_size != size:
        return False
    digest = hashlib.sha256()
    with path.open('rb') as source:
        while chunk := source.read(4 * 1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest() == expected_hash


def download(path):
    print('Downloading the pinned MVSep source model (about 1.4 GB) for this build…', flush=True)
    request = urllib.request.Request(MODEL_URL, headers={'User-Agent': 'StemBloom-build/0.1'})
    total = 0
    with urllib.request.urlopen(request, timeout=120) as response, path.open('wb') as output:
        while chunk := response.read(4 * 1024 * 1024):
            total += len(chunk)
            if total > SOURCE_SIZE:
                raise ValueError('The source model exceeded its expected size.')
            output.write(chunk)
    if not valid(path, SOURCE_SIZE, SOURCE_HASH):
        raise ValueError('The source model failed its size or SHA-256 check.')


def main():
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    if valid(TARGET, RESULT_SIZE, RESULT_HASH):
        print('The verified five-instrument model is already available.')
        return
    try:
        # Load the graph tools only when the model needs preparing. No downloaded
        # Python or executable model code is run.
        import importlib.util
        module_path = Path(__file__).with_name('prune-instruments.py')
        spec = importlib.util.spec_from_file_location('prune_instruments', module_path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    except ImportError as error:
        raise RuntimeError('Install the pinned build dependency first: python -m pip install onnx==1.17.0') from error

    with tempfile.TemporaryDirectory(prefix='stembloom-instruments-') as temporary:
        folder = Path(temporary)
        provided = os.environ.get('STEMBLOOM_MEGA_SOURCE')
        if provided:
            source = Path(provided)
            if not valid(source, SOURCE_SIZE, SOURCE_HASH):
                raise ValueError('STEMBLOOM_MEGA_SOURCE failed its size or SHA-256 check.')
        else:
            source = folder / 'source.onnx'
            download(source)
        result = folder / 'mega53-five.onnx'
        print('Preparing the five instrument heads. This may take several minutes and substantial RAM…', flush=True)
        module.main(str(source), str(result))
        if not valid(result, RESULT_SIZE, RESULT_HASH):
            raise ValueError('The prepared instrument model failed its size or SHA-256 check.')
        # Copy into the destination filesystem, then atomically replace it. A
        # failed download or conversion never becomes an installed model.
        target_temp = TARGET.with_name(f'.{TARGET.name}.{os.getpid()}.tmp')
        try:
            shutil.copyfile(result, target_temp)
            os.replace(target_temp, TARGET)
        finally:
            target_temp.unlink(missing_ok=True)
    print('Verified instrument model prepared for the local app.')


if __name__ == '__main__':
    main()
