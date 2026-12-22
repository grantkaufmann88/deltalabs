"""Small, testable audio gate. Idle microphone samples never reach the network."""
from collections import deque
import threading
import time


class WakeGate:
    def __init__(self, prefix_blocks=8):
        self.prefix = deque(maxlen=prefix_blocks)
        self.active = False
        self.last_activity = time.monotonic()
        self.lock = threading.Lock()

    def capture(self, block):
        with self.lock:
            if self.active:
                return block
            self.prefix.append(block)
            return None

    def wake(self):
        with self.lock:
            if self.active:
                return []
            self.active = True
            self.last_activity = time.monotonic()
            prefix = list(self.prefix)
            self.prefix.clear()
            return prefix

    def touch(self):
        self.last_activity = time.monotonic()

    def sleep(self):
        with self.lock:
            self.active = False
            self.prefix.clear()

    def idle_for(self):
        return time.monotonic() - self.last_activity
