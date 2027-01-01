"""Loopback queue and wire-order contracts with a disposable synthetic checkpoint."""
from concurrent.futures import Future
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import unittest

import numpy as np
import torch

from export import digest
from model import CardNet, ARCH
from positions import LAYOUT, HEADER, AST, collate
from serve import ActorServer, Batcher, Handler
from test_model import example


def encode(p):
    n = len(p.entities)
    return (HEADER.pack(b"SWU1", n, len(p.actions), AST) + p.entities[:, :AST].tobytes() +
            p.actions.tobytes() + p.links.tobytes() + p.picks.tobytes() + p.relations.tobytes() +
            bytes((-n*n) % 4))


class Serving(unittest.TestCase):
    def test_league_pins_route_independent_queues_without_fallback(self):
        torch.set_num_threads(1)
        with TemporaryDirectory() as root, ActorServer(("127.0.0.1", 0), Handler) as server:
            server.league = {}
            for i in [1, 2]:
                net = CardNet("A")
                with torch.no_grad():
                    net.wdl.weight.zero_()
                    net.wdl.bias.fill_(i)
                file = Path(root)/f"expert-{i}.pt"
                torch.save(dict(arch=ARCH, layout=LAYOUT, variant="A", text=None, model=net.state_dict()), file)
                actor = Batcher(file, "cpu", 8, 0)
                server.league[actor.pin] = actor
                threading.Thread(target=actor.worker, daemon=True).start()
            server.actor = next(iter(server.league.values()))
            threading.Thread(target=server.serve_forever, daemon=True).start()
            client = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            try:
                body = encode(example(8, 2))
                for i, pin in enumerate(server.league, 1):
                    client.request("POST", "/eval", body, {"X-Checkpoint": pin})
                    reply = client.getresponse()
                    self.assertEqual(reply.status, 200)
                    np.testing.assert_array_equal(np.frombuffer(reply.read(), "<f4")[-3:], [i]*3)
                client.request("GET", "/status")
                stats = json.loads(client.getresponse().read())["members"]
                self.assertEqual([x["checkpoint"] for x in stats], list(server.league))
                self.assertEqual([x["rows"] for x in stats], [1, 1])
                client.request("POST", "/eval", body, {"X-Checkpoint": "invalid"})
                error = client.getresponse()
                error.read()
                self.assertEqual(error.status, 409)
            finally:
                client.close()
                server.shutdown()

    def test_batch_and_loopback_protocol(self):
        torch.manual_seed(101)
        torch.set_num_threads(1)
        with TemporaryDirectory() as root:
            file = Path(root) / "model.pt"
            net = CardNet("A").eval()
            torch.save(dict(arch=ARCH, layout=LAYOUT, variant="A", text=None, model=net.state_dict()), file)
            identity = digest(file)
            actor = Batcher(file, "cpu", 16, .01)
            file.write_bytes(b"later learner update")
            self.assertEqual(identity, actor.pin)
            self.assertNotEqual(digest(file), actor.pin)
        rows = [example(12, 3), example(8, 2), example(15, 5)]
        with torch.no_grad():
            p, v = net(*collate(rows, "A"))
        expected = [np.concatenate((p[i, :len(row.actions)].numpy(), v[i].numpy()))
                    for i, row in enumerate(rows)]
        a, b = Future(), Future()
        actor.queue.put((rows[:1], a))
        actor.queue.put((rows[1:], b))
        threading.Thread(target=actor.worker, daemon=True).start()
        for future, parts in ((a, expected[:1]), (b, expected[1:])):
            np.testing.assert_allclose(np.frombuffer(future.result(timeout=5), "<f4"),
                                       np.concatenate(parts), atol=1e-5)
        self.assertEqual((actor.batches, actor.largest), (1, 3))
        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            server.actor = actor
            threading.Thread(target=server.serve_forever, daemon=True).start()
            def request(body=None, pin=actor.pin):
                connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
                try:
                    if body is None:
                        connection.request("GET", "/status")
                    else:
                        connection.request("POST", "/eval", body, {"X-Checkpoint": pin})
                    reply = connection.getresponse()
                    return reply.status, reply.read()
                finally:
                    connection.close()
            try:
                payload = b"".join(map(encode, rows))
                self.assertEqual(request(payload, "wrong")[0], 409)
                self.assertEqual(request(b"SWU1")[0], 400)
                self.assertEqual(request(payload*3)[0], 400)
                status, result = request(payload)
                self.assertEqual(status, 200)
                np.testing.assert_allclose(np.frombuffer(result, "<f4"), np.concatenate(expected), atol=1e-5)
                self.assertEqual(json.loads(request()[1])["batches"], 2)
            finally:
                server.shutdown()


if __name__ == "__main__":
    torch.set_num_interop_threads(1)
    unittest.main()
