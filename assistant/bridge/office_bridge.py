#!/usr/bin/env python3
"""Outbound-only local office bridge. Standard library only; no shell execution.

PDF: sends to one configured office queue. 3MF: opens Bambu Studio for human
review; never issues start-print commands. A durable journal prevents replay.
"""
import base64
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile


def validate_3mf(path):
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        if len(entries) > 2000 or sum(x.file_size for x in entries) > 500 * 1024 * 1024:
            raise ValueError('3MF is too large when unpacked.')
        for entry in entries:
            name = entry.filename.replace('\\', '/')
            if name.startswith('/') or '..' in PurePosixPath(name).parts or ':' in name:
                raise ValueError('3MF contains an unsafe archive path.')
            if entry.flag_bits & 1:
                raise ValueError('Encrypted 3MF is unsupported.')
        names = {x.filename.lower() for x in entries}
        if '[content_types].xml' not in names or not any(n.startswith('3d/') and n.endswith('.model') for n in names):
            raise ValueError('3MF is missing its model or content types.')


def perform(job, path, env=os.environ):
    if env.get('BRIDGE_DRY_RUN', 'true').lower() != 'false':
        return 'failed', 'Dry run: file validated; no device action was performed. Set BRIDGE_DRY_RUN=false after setup.'
    if job['kind'] == 'print':
        if path.read_bytes()[:5] != b'%PDF-':
            raise ValueError('Not a PDF.')
        queue = env.get('OFFICE_PRINTER_QUEUE', '')
        if not queue or queue.startswith('-') or any(ord(c) < 32 for c in queue):
            raise ValueError('Set an explicit OFFICE_PRINTER_QUEUE on the bridge.')
        if sys.platform == 'win32':
            exe = Path(env.get('SUMATRA_PDF_EXE', ''))
            if not exe.is_absolute() or not exe.is_file():
                raise ValueError('Set SUMATRA_PDF_EXE to the installed SumatraPDF executable.')
            command = [str(exe), '-print-to', queue, '-silent', str(path)]
        else:
            exe = shutil.which('lp')
            if not exe:
                raise ValueError('Install/configure CUPS lp before printing.')
            command = [exe, '-d', queue, str(path)]
        result = subprocess.run(command, capture_output=True, timeout=90, check=False)
        if result.returncode:
            return 'failed', 'The configured print command failed. Check the local print queue.'
        return 'submitted_to_spooler', 'Submitted to the configured print spooler. Physical page output is not verified.'
    if job['kind'] == 'bambu':
        validate_3mf(path)
        exe = Path(env.get('BAMBU_STUDIO_EXE', ''))
        if not exe.is_absolute() or not exe.is_file():
            raise ValueError('Set BAMBU_STUDIO_EXE to the installed Bambu Studio executable.')
        subprocess.Popen([str(exe), str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return 'opened_in_slicer', 'Opened in Bambu Studio. A person must verify slicing, select the X1C, and start the print.'
    raise ValueError('Unsupported device operation.')


def main():
    base = os.environ.get('ASSISTANTS_URL', 'http://localhost:4874').rstrip('/')
    parsed = urllib.parse.urlparse(base)
    if parsed.scheme != 'https' and not (parsed.scheme == 'http' and parsed.hostname in ('localhost', '127.0.0.1', '::1')):
        raise SystemExit('Use HTTPS for a remote backend, or HTTP on localhost only.')
    secret = os.environ.get('OFFICE_BRIDGE_TOKEN', '')
    if len(secret) < 32:
        raise SystemExit('Set OFFICE_BRIDGE_TOKEN to the same long random bridge secret as the backend.')
    home = Path(os.environ.get('BRIDGE_DATA_DIR', str(Path.home() / '.deltalabs-bridge'))).resolve()
    home.mkdir(parents=True, exist_ok=True, mode=0o700)
    db = sqlite3.connect(home / 'journal.sqlite')
    db.execute('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL, message TEXT NOT NULL, acknowledged INTEGER NOT NULL DEFAULT 0)')
    db.commit()

    def call(route, body):
        request = urllib.request.Request(base + '/api/bridge/' + route, data=json.dumps(body).encode(), headers={'Authorization': 'Bearer ' + secret, 'Content-Type': 'application/json'}, method='POST')
        with urllib.request.urlopen(request, timeout=35) as response:
            return json.load(response)

    # A crash at the device boundary is ambiguous. Never run the device command again.
    db.execute("UPDATE jobs SET status='uncertain',message='Bridge restarted during device action. Check device before resubmitting.' WHERE status='launching'")
    db.commit()
    print('Office bridge running. Dry run:', os.environ.get('BRIDGE_DRY_RUN', 'true') != 'false', flush=True)
    while True:
        try:
            pending = db.execute('SELECT id,status,message FROM jobs WHERE acknowledged=0 AND status<>?', ('launching',)).fetchall()
            for job_id, status, message in pending:
                try:
                    call('ack', {'id': job_id, 'status': status, 'message': message})
                    db.execute('UPDATE jobs SET acknowledged=1 WHERE id=?', (job_id,))
                    db.commit()
                except urllib.error.HTTPError as error:
                    if error.code == 409:
                        db.execute('UPDATE jobs SET acknowledged=1 WHERE id=?', (job_id,))
                        db.commit()
                    else:
                        raise
            job = call('poll', {})['job']
            if job:
                job_id = job['id']
                existing = db.execute('SELECT id FROM jobs WHERE id=?', (job_id,)).fetchone()
                if existing:
                    continue
                if not all(c.isalnum() or c == '-' for c in job_id):
                    raise ValueError('Invalid job identifier.')
                extension = '.pdf' if job['kind'] == 'print' else '.3mf'
                path = home / (job_id + extension)
                status, message = 'failed', 'File validation failed.'
                try:
                    raw = base64.b64decode(job['base64'], validate=True)
                    if len(raw) > 8 * 1024 * 1024:
                        raise ValueError('File exceeds 8 MB.')
                    if job['kind'] == 'print' and not raw.startswith(b'%PDF-'):
                        raise ValueError('Not a PDF.')
                    path.write_bytes(raw)
                    if job['kind'] == 'bambu':
                        validate_3mf(path)
                    db.execute('INSERT INTO jobs VALUES (?,?,?,0)', (job_id, 'launching', 'Device operation in progress.'))
                    db.commit()
                    status, message = perform(job, path)
                except subprocess.TimeoutExpired:
                    status, message = 'uncertain', 'Print command timed out. Check device before resubmitting.'
                except Exception as error:
                    status, message = 'failed', str(error)[:1000]
                db.execute('INSERT INTO jobs VALUES (?,?,?,0) ON CONFLICT(id) DO UPDATE SET status=excluded.status,message=excluded.message', (job_id, status, message))
                db.commit()
                print('Device job:', status, flush=True)
                # Acknowledge on the next loop. A failed network request only retries ACK.
            time.sleep(3)
        except KeyboardInterrupt:
            print('Bridge stopped.')
            return
        except Exception as error:
            print('Bridge connection needs attention:', type(error).__name__, flush=True)
            time.sleep(10)


if __name__ == '__main__':
    main()
