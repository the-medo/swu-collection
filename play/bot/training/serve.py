"""One loopback endpoint. Batching queues are isolated by immutable checkpoint."""
import argparse
from concurrent.futures import Future
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from queue import Queue, Empty, Full
import struct
import threading
import time

import numpy as np
import torch

from export import restore, snapshot
from model import CardNet
from positions import AST, FULL, STORE, collate, positions
from shards import name


class Batcher:
    def __init__(self, path, device, slots, delay):
        data, self.pin = snapshot(path)
        self.device = device
        self.net = CardNet(data["variant"])
        restore(self.net, data, data["text"])
        self.net.to(device).eval()
        self.width = FULL if data["text"] else AST
        self.slots = slots
        self.delay = delay
        self.queue = Queue(maxsize=256)
        self.batches = 0
        self.largest = 0
        self.rows = 0
        self.requests = 0
        self.errors = 0

    def status(self):
        return dict(checkpoint=self.pin, device=self.device, batches=self.batches,
                    largest=self.largest, rows=self.rows, requests=self.requests, errors=self.errors)

    @torch.inference_mode()
    def worker(self):
        while True:
            batch = [self.queue.get()]
            count = len(batch[0][0])
            end = time.monotonic() + self.delay
            while count + 8 <= self.slots and time.monotonic() < end:
                try:
                    more = self.queue.get(timeout=max(0., end-time.monotonic()))
                except Empty:
                    break
                batch.append(more)
                count += len(more[0])
            try:
                rows = [r for group, _ in batch for r in group]
                inputs = collate(rows, self.net.variant)
                policy, value = self.net(*(x.to(self.device) for x in inputs))
                policy = policy.cpu().numpy().astype("<f4", copy=False)
                value = value.cpu().numpy().astype("<f4", copy=False)
                if not np.isfinite(policy).all() or not np.isfinite(value).all():
                    raise ValueError("Nonfinite prediction")
                self.batches += 1
                self.largest = max(self.largest, count)
                self.rows += count
                self.requests += len(batch)
                i = 0
                for group, promise in batch:
                    response = bytearray()
                    for row in group:
                        response.extend(policy[i, :len(row.actions)].tobytes())
                        response.extend(value[i].tobytes())
                        i += 1
                    promise.set_result(response)
            except Exception as error:
                self.errors += 1
                for _, promise in batch:
                    if not promise.done():
                        promise.set_exception(error)


class ActorServer(ThreadingHTTPServer):
    request_queue_size = 128


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    # Headers and small logits are separate writes. On persistent actor
    # connections a delayed ACK can otherwise stall every next decision.
    disable_nagle_algorithm = True

    def log_message(self, fmt, *args):
        if not str(args[1] if len(args) > 1 else "").startswith("2"):
            super().log_message(fmt, *args)

    def send(self, payload, kind="application/octet-stream"):
        self.send_response(200)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Content-Type", kind)
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path != "/status":
            return self.send_error(404)
        actor = self.server.actor
        others = getattr(self.server, "league", {actor.pin: actor})
        self.send(json.dumps(dict(**actor.status(), members=[a.status() for a in others.values()])).encode(),
                  "application/json")

    def do_POST(self):
        actor = self.server.actor
        actor = getattr(self.server, "league", {actor.pin: actor}).get(self.headers.get("X-Checkpoint"))
        if self.path != "/eval" or actor is None:
            return self.send_error(409)
        try:
            length = int(self.headers["Content-Length"])
            if not 0 < length <= 16*1024*1024:
                return self.send_error(413)
            data = self.rfile.read(length)
            group = []
            for p in positions(data):
                if (p.entities.shape[1] != actor.width or len(group) >= 8 or
                        len(p.entities) > 512 or len(p.actions) > 1024):
                    return self.send_error(400)
                group.append(p)
            if not group or len(data) != length:
                return self.send_error(400)
        except (ValueError, KeyError, TypeError, OverflowError, struct.error):
            return self.send_error(400)
        promise = Future()
        try:
            actor.queue.put_nowait((group, promise))
            result = promise.result(timeout=20)
        except (Full, TimeoutError):
            return self.send_error(503)
        except Exception:
            return self.send_error(500)
        self.send(result)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--name", required=True, help="Local model directory name")
    parser.add_argument("--member", action="append", default=[], help="Additional league checkpoint")
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cuda")
    parser.add_argument("--port", type=int, default=8721)
    parser.add_argument("--batch", type=int, default=64)
    parser.add_argument("--wait-ms", type=float, default=2)
    args = parser.parse_args()
    if not 8 <= args.batch <= 128 or not 0 <= args.wait_ms <= 50:
        raise ValueError("Invalid batch limits")
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    with ActorServer(("127.0.0.1", args.port), Handler) as server:
        server.league = {}
        for directory in [args.name, *args.member]:
            file = STORE/"models"/name(directory)/"latest.pt"
            if file.resolve() != file:
                raise ValueError("Expected local checkpoint")
            actor = Batcher(file, args.device, args.batch, args.wait_ms/1000)
            if actor.pin in server.league or (args.member and actor.net.variant != "A"):
                raise ValueError("Expected distinct AST checkpoints")
            server.league[actor.pin] = actor
            threading.Thread(target=actor.worker, daemon=True).start()
        server.actor = next(iter(server.league.values()))
        print(json.dumps(dict(device=args.device, port=server.server_port, checkpoint=server.actor.pin,
                              members=list(server.league))), flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
