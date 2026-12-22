#!/usr/bin/env python3
"""Download the official English KWS model and tokenize HEY TARS locally."""
import argparse
from pathlib import Path
import shutil
import tarfile
import tempfile
import urllib.request

MODEL = 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01'
URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/' + MODEL + '.tar.bz2'


def safe_unpack(archive, destination):
    destination = Path(destination).resolve()
    with tarfile.open(archive) as tar:
        members = tar.getmembers()
        if sum(x.size for x in members) > 350 * 1024 * 1024:
            raise ValueError('Model archive is unexpectedly large.')
        for member in members:
            target = (destination / member.name).resolve()
            if not target.is_relative_to(destination) or member.issym() or member.islnk():
                raise ValueError('Unsafe model archive path.')
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
            elif member.isfile():
                target.parent.mkdir(parents=True, exist_ok=True)
                with tar.extractfile(member) as source, target.open('wb') as output:
                    shutil.copyfileobj(source, output)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--destination', default=str(Path(__file__).parent / 'models'))
    args = parser.parse_args()
    destination = Path(args.destination).resolve()
    model_dir = destination / MODEL
    if not (model_dir / 'bpe.model').is_file():
        destination.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as temporary:
            archive = Path(temporary) / 'model.tar.bz2'
            print('Downloading the official sherpa-onnx English keyword model…', flush=True)
            with urllib.request.urlopen(URL, timeout=60) as response, archive.open('wb') as output:
                copied = 0
                while True:
                    block = response.read(1024 * 1024)
                    if not block:
                        break
                    copied += len(block)
                    if copied > 200 * 1024 * 1024:
                        raise ValueError('Model download is unexpectedly large.')
                    output.write(block)
            safe_unpack(archive, destination)
    import sentencepiece as spm
    tokenizer = spm.SentencePieceProcessor(model_file=str(model_dir / 'bpe.model'))
    pieces = tokenizer.encode('HEY TARS', out_type=str)
    vocabulary = {line.rsplit(maxsplit=1)[0] for line in (model_dir / 'tokens.txt').read_text().splitlines() if line.strip()}
    if not pieces or '<unk>' in pieces or not all(piece in vocabulary for piece in pieces):
        raise ValueError('The model cannot encode the wake phrase. Check the model/token files.')
    (model_dir / 'hey_tars.txt').write_text(' '.join(pieces) + '\n', encoding='utf-8')
    print('Wake phrase prepared: HEY TARS')
    print('Model directory:', model_dir)


if __name__ == '__main__':
    main()
