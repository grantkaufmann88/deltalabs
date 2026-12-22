#!/usr/bin/env python3
"""Standalone room microphone app: local keyword spotting, then real-time audio.

This process uses a restricted paired room credential, never a personal Google
refresh token or the server's OpenAI project key. Keyboard Ctrl+C stops capture.
"""
import argparse
import base64
from collections import deque
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import queue
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from wake_core import WakeGate


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


class Backend:
    def __init__(self, base, credential=None):
        self.base, self.credential = base.rstrip('/'), credential
        parsed = urllib.parse.urlparse(self.base)
        if parsed.username or parsed.password or (parsed.scheme != 'https' and not (parsed.scheme == 'http' and parsed.hostname in ('localhost', '127.0.0.1', '::1'))):
            raise ValueError('Use HTTPS for a remote server, or HTTP only on localhost.')

    def call(self, path, data=None, timeout=170):
        headers = {'Content-Type': 'application/json'}
        if self.credential:
            headers['Authorization'] = 'Bearer ' + self.credential['token']
        request = urllib.request.Request(self.base + path, headers=headers, method='POST' if data is not None else 'GET', data=json.dumps(data).encode() if data is not None else None)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            try:
                detail = json.load(error).get('error', '')
            except Exception:
                detail = ''
            raise RuntimeError('Server request failed: HTTP ' + str(error.code) + '. ' + detail) from None


def pair(backend, credential_file):
    request = backend.call('/api/room/pair/start', {'label': 'TARS office microphone'})
    print('Open this URL and sign in for TARS with a company Google account:', flush=True)
    print(request['verificationUrl'], flush=True)
    print('Confirm this pairing code:', request['userCode'], flush=True)
    deadline = time.monotonic() + request['expiresIn']
    while time.monotonic() < deadline:
        result = backend.call('/api/room/pair/poll', {'id': request['id'], 'deviceCode': request['deviceCode']})
        if result['status'] == 'paired':
            credential_file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            descriptor = os.open(credential_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(descriptor, 'w') as output:
                json.dump({'id': result['id'], 'token': result['token'], 'server': backend.base}, output)
            print('Microphone paired. Room access only.', flush=True)
            return
        time.sleep(3)
    raise RuntimeError('Pairing expired. Start pairing again.')


class Tars:
    def __init__(self, backend, model_dir, device=None, threshold=.35):
        import numpy as np
        import sherpa_onnx
        import sounddevice as sd
        import websocket
        self.np, self.sd, self.websocket = np, sd, websocket
        self.backend, self.device = backend, device
        self.gate = WakeGate(prefix_blocks=8)
        self.capture = queue.Queue(maxsize=40)
        self.outgoing = queue.Queue(maxsize=50)
        self.playback = queue.Queue(maxsize=200)
        self.stop_event = threading.Event()
        self.socket = None
        self.socket_lock = threading.Lock()
        self.session_lock = threading.Lock()
        self.busy = 0
        self.output_active = False
        self.last_update = utc_now()
        root = Path(model_dir)
        def model(name):
            candidates = sorted(root.glob(name + '*.onnx'), key=lambda p: ('.int8.' not in p.name, p.name))
            if not candidates:
                raise ValueError('Model file missing: ' + name + '. Run prepare_model.py first.')
            return str(candidates[0])
        for name in ('tokens.txt', 'hey_tars.txt'):
            if not (root / name).is_file():
                raise ValueError(name + ' is missing. Run prepare_model.py.')
        self.spotter = sherpa_onnx.KeywordSpotter(tokens=str(root / 'tokens.txt'), encoder=model('encoder'), decoder=model('decoder'), joiner=model('joiner'), keywords_file=str(root / 'hey_tars.txt'), num_threads=2, provider='cpu', keywords_threshold=threshold, keywords_score=1.0, num_trailing_blanks=1)
        self.kws_stream = self.spotter.create_stream()

    def put(self, target, value):
        try:
            target.put_nowait(value)
        except queue.Full:
            # Bound latency and memory; never let minutes of stale speech build up.
            try:
                target.get_nowait()
                target.put_nowait(value)
            except queue.Empty:
                pass

    def input_callback(self, data, frames, info, status):
        self.put(self.capture, data[:, 0].copy())

    def send(self, payload, connection=None):
        with self.socket_lock:
            if self.socket and (connection is None or self.socket is connection):
                self.socket.send(json.dumps(payload))

    def clear_playback(self):
        while True:
            try:
                self.playback.get_nowait()
            except queue.Empty:
                break

    def speak_loop(self):
        with self.sd.RawOutputStream(samplerate=24000, channels=1, dtype='int16', latency='low') as output:
            while not self.stop_event.is_set():
                try:
                    data = self.playback.get(timeout=.2)
                except queue.Empty:
                    self.output_active = False
                    continue
                self.output_active = True
                # Small output blocks let a speech-start event interrupt playback.
                for index in range(0, len(data), 2400):
                    if self.stop_event.is_set():
                        return
                    output.write(data[index:index+2400])
                self.gate.touch()

    def open_conversation(self, announcement=None):
        if not self.session_lock.acquire(blocking=False):
            return
        prefix = self.gate.wake()
        for block in prefix:
            self.put(self.outgoing, block)
        threading.Thread(target=self.conversation, args=(announcement,), daemon=True).start()

    def tool(self, call_id, task, connection):
        self.busy += 1
        try:
            result = self.backend.call('/api/room/device/task', {'task': task})
        except Exception as error:
            result = {'error': str(error)}
        finally:
            self.busy -= 1
        if self.socket is not connection:
            return
        self.gate.touch()
        self.send({'type': 'conversation.item.create', 'item': {'type': 'function_call_output', 'call_id': call_id, 'output': json.dumps(result)}}, connection)
        self.send({'type': 'response.create'}, connection)

    def conversation(self, announcement):
        started = time.monotonic()
        ready = threading.Event()
        handled = set()
        def sender():
            if not ready.wait(timeout=10):
                return
            while self.gate.active and self.socket is ws and not self.stop_event.is_set():
                try:
                    block = self.outgoing.get(timeout=.2)
                except queue.Empty:
                    continue
                if ready.is_set():
                    self.send({'type': 'input_audio_buffer.append', 'audio': base64.b64encode(block).decode()}, ws)
        try:
            credential = self.backend.call('/api/room/device/secret', {})
            ws = self.websocket.create_connection('wss://api.openai.com/v1/realtime?model=' + urllib.parse.quote(credential['model']), header=['Authorization: Bearer ' + credential['value']], timeout=15)
            ws.settimeout(2)
            with self.socket_lock:
                self.socket = ws
            self.send({'type': 'session.update', 'session': credential['session']})
            print('TARS awake. Audio is streaming to OpenAI. The voice is AI generated.', flush=True)
            threading.Thread(target=sender, daemon=True).start()
            while self.gate.active and not self.stop_event.is_set():
                if time.monotonic() - started > 15 * 60 or (not self.busy and self.gate.idle_for() > (12 if announcement else 40)):
                    break
                try:
                    message = ws.recv()
                except self.websocket.WebSocketTimeoutException:
                    continue
                if not message:
                    break
                event = json.loads(message)
                kind = event.get('type')
                if kind == 'session.updated':
                    ready.set()
                    if announcement:
                        self.send({'type': 'conversation.item.create', 'item': {'type': 'message', 'role': 'user', 'content': [{'type': 'input_text', 'text': 'Read this shared office announcement verbatim without adding facts: ' + announcement}]}})
                        self.send({'type': 'response.create'})
                elif kind in ('response.output_audio.delta', 'response.audio.delta'):
                    self.put(self.playback, base64.b64decode(event['delta']))
                    self.gate.touch()
                elif kind == 'input_audio_buffer.speech_started':
                    self.clear_playback()
                    self.gate.touch()
                elif kind == 'response.function_call_arguments.done':
                    call_id = event['call_id']
                    if call_id in handled:
                        continue
                    handled.add(call_id)
                    if event['name'] == 'end_conversation':
                        break
                    if event['name'] == 'ask_assistant':
                        args = json.loads(event['arguments'])
                        threading.Thread(target=self.tool, args=(call_id, args['task'], ws), daemon=True).start()
                elif kind == 'error':
                    print('Voice provider error:', event.get('error', {}).get('code', 'unknown'), flush=True)
                    break
        except Exception as error:
            print('Voice needs attention:', type(error).__name__, str(error)[:200], flush=True)
        finally:
            self.gate.sleep()
            with self.socket_lock:
                current, self.socket = self.socket, None
            if current:
                current.close()
            self.clear_playback()
            while not self.outgoing.empty():
                try:
                    self.outgoing.get_nowait()
                except queue.Empty:
                    break
            self.session_lock.release()
            print('Listening locally for Hey TARS.', flush=True)

    def updates_loop(self):
        while not self.stop_event.wait(10):
            if self.gate.active:
                continue
            try:
                result = self.backend.call('/api/room/device/updates?since=' + urllib.parse.quote(self.last_update))
                self.last_update = result['time']
                # Keep unsolicited announcements inside normal office hours.
                hour = datetime.now().hour
                if 8 <= hour < 20 and result['updates']:
                    self.open_conversation(' '.join(u['content'] for u in result['updates'])[:2000])
            except Exception as error:
                print('Room update connection:', type(error).__name__, flush=True)

    def run(self):
        self.sd.check_input_settings(device=self.device, channels=1, dtype='float32', samplerate=48000)
        self.sd.check_output_settings(channels=1, dtype='int16', samplerate=24000)
        threading.Thread(target=self.speak_loop, daemon=True).start()
        threading.Thread(target=self.updates_loop, daemon=True).start()
        print('TARS is listening locally for Hey TARS. Ctrl+C stops the microphone.', flush=True)
        try:
            with self.sd.InputStream(samplerate=48000, channels=1, dtype='float32', blocksize=4800, device=self.device, callback=self.input_callback):
                while True:
                    samples = self.capture.get()
                    pcm = (self.np.clip(samples[::2], -1, 1) * 32767).astype('<i2').tobytes()
                    outgoing = self.gate.capture(pcm)
                    if outgoing is not None:
                        self.put(self.outgoing, outgoing)
                        continue
                    if self.output_active:
                        continue
                    self.kws_stream.accept_waveform(16000, samples[::3])
                    while self.spotter.is_ready(self.kws_stream):
                        self.spotter.decode_stream(self.kws_stream)
                        if self.spotter.get_result(self.kws_stream):
                            self.spotter.reset_stream(self.kws_stream)
                            self.open_conversation()
                            break
        except KeyboardInterrupt:
            self.stop_event.set()
            self.gate.sleep()
            with self.socket_lock:
                if self.socket:
                    self.socket.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--server', default=os.environ.get('ASSISTANTS_URL', 'http://localhost:4874'))
    parser.add_argument('--pair', action='store_true')
    parser.add_argument('--credentials', default=str(Path.home() / '.tars-room' / 'device.json'))
    parser.add_argument('--model-dir', default=str(Path(__file__).parent / 'models' / 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01'))
    parser.add_argument('--device', type=int)
    parser.add_argument('--threshold', type=float, default=.35)
    args = parser.parse_args()
    credential_file = Path(args.credentials).resolve()
    backend = Backend(args.server)
    if args.pair or not credential_file.is_file():
        pair(backend, credential_file)
    credential = json.loads(credential_file.read_text())
    if credential['server'] != backend.base:
        raise SystemExit('The device credential belongs to a different backend. Pair it again.')
    backend.credential = credential
    Tars(backend, args.model_dir, args.device, args.threshold).run()


if __name__ == '__main__':
    main()
