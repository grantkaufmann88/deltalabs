from pathlib import Path
import sys
import tempfile
import tarfile
import io
import unittest

sys.path.insert(0, str(Path(__file__).parents[1] / 'room_app'))
from wake_core import WakeGate
from prepare_model import safe_unpack
from tars import Backend


class RoomTests(unittest.TestCase):
    def test_idle_audio_stays_local_until_wake(self):
        gate = WakeGate(prefix_blocks=2)
        self.assertIsNone(gate.capture(b'one'))
        self.assertIsNone(gate.capture(b'two'))
        self.assertIsNone(gate.capture(b'three'))
        self.assertEqual(gate.wake(), [b'two', b'three'])
        self.assertEqual(gate.capture(b'live'), b'live')
        self.assertEqual(gate.wake(), [])
        gate.sleep()
        self.assertIsNone(gate.capture(b'private room audio'))

    def test_remote_microphone_rejects_plain_http(self):
        Backend('http://localhost:4874')
        Backend('https://office.example.com')
        with self.assertRaises(ValueError):
            Backend('http://office.example.com')

    def test_model_archive_cannot_escape_its_directory(self):
        with tempfile.TemporaryDirectory() as temporary:
            archive = Path(temporary) / 'bad.tar'
            with tarfile.open(archive, 'w') as output:
                entry = tarfile.TarInfo('../outside')
                entry.size = 3
                output.addfile(entry, io.BytesIO(b'bad'))
            with self.assertRaises(ValueError):
                safe_unpack(archive, Path(temporary) / 'models')


if __name__ == '__main__':
    unittest.main()
