"""Own one Linux iteration stage and its workers until the driver or stage exits."""
import os
import select
import signal
import subprocess
import sys


def main():
    parent = int(sys.argv[1])
    if os.getpgrp() != os.getpid():
        raise RuntimeError("Stage requires a dedicated process group")
    # The driver passes its flock descriptor to this process only. Keep it
    # until all writers have been signalled, even if the driver is OOM-killed.
    driver = os.pidfd_open(parent)
    if os.getppid() != parent:
        raise RuntimeError("Iteration driver exited during launch")
    # The driver sends TERM to the whole group. Wait for a learner that
    # catches it to finish its atomic save before releasing the lock. A
    # caught handler (unlike SIG_IGN) resets to the default on child exec.
    signal.signal(signal.SIGTERM, lambda *_: None)
    stage = subprocess.Popen(sys.argv[2:], close_fds=True)
    try:
        job = os.pidfd_open(stage.pid)
        done, _, _ = select.select([driver, job], [], [])
        if driver not in done and stage.wait() == 0:
            return
    finally:
        # Also stop grandchildren if a Bun coordinator dies before its workers.
        if stage.returncode != 0:
            os.killpg(0, signal.SIGKILL)


if __name__ == "__main__":
    main()
