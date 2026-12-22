import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location('office_bridge', Path(__file__).parents[1] / 'bridge' / 'office_bridge.py')
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class BridgeTests(unittest.TestCase):
    def test_dry_run_does_not_execute_device_command(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'test.pdf'
            path.write_bytes(b'%PDF-1.4\n%test')
            status, message = bridge.perform({'kind': 'print'}, path, {})
            self.assertEqual(status, 'failed')
            self.assertIn('no device action', message)

    def test_3mf_structure_and_paths(self):
        with tempfile.TemporaryDirectory() as directory:
            good = Path(directory) / 'good.3mf'
            with zipfile.ZipFile(good, 'w') as archive:
                archive.writestr('[Content_Types].xml', '<Types/>')
                archive.writestr('3D/3dmodel.model', '<model/>')
            bridge.validate_3mf(good)
            bad = Path(directory) / 'bad.3mf'
            with zipfile.ZipFile(bad, 'w') as archive:
                archive.writestr('../outside', 'bad')
            with self.assertRaises(ValueError):
                bridge.validate_3mf(bad)

    def test_arbitrary_device_operations_are_not_supported(self):
        with self.assertRaises(ValueError):
            bridge.perform({'kind': 'shell'}, Path('/nonexistent'), {'BRIDGE_DRY_RUN': 'false'})


if __name__ == '__main__':
    unittest.main()
