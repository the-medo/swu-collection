"""Model contracts independent of the optional local checkpoints or decks."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import torch

from export import load_weights
from model import ARCH, CardNet
from positions import LAYOUT, ACTION, FULL, Position, collate, positions


def example(n, a):
    rng = np.random.default_rng(n)
    entities = rng.standard_normal((n, FULL), dtype=np.float32)
    actions = rng.standard_normal((a, ACTION), dtype=np.float32)
    entities[:, 0] = actions[:, 0] = 1
    picks = np.zeros((a, n), dtype=np.float32)
    picks[:, 4] = 1
    return Position(entities, rng.integers(0, 64, (n, n), dtype=np.uint8), actions,
                    rng.integers(0, n, (a, 2), dtype=np.int32), picks)


class ModelTests(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(21)
        torch.set_num_threads(1)

    def test_padding_and_relations(self):
        small, large = example(7, 2), example(47, 17)
        for variant in ["A", "B"]:
            model = CardNet(variant).eval()
            self.assertTrue(800000 < sum(p.numel() for p in model.parameters()) < 2000000)
            p, v = model(*collate([small], variant))
            batched, values = model(*collate([large, small], variant))
            torch.testing.assert_close(p[0], batched[1, :2])
            torch.testing.assert_close(v[0], values[1])
            self.assertEqual(float(batched[1].softmax(0)[2:].detach().sum()), 0)
            clear = small._replace(relations=np.zeros_like(small.relations))
            self.assertFalse(torch.allclose(p, model(*collate([clear], variant))[0]))

    def test_identical_start_and_auxiliary_gradients(self):
        rows = [example(12, 3), example(9, 2)]
        a = CardNet("A")
        torch.manual_seed(21)
        b = CardNet("B")
        inputs = collate(rows, "B")
        inputs[0][:, :, -64:] = 0
        for x, y in zip(a(*collate(rows, "A")), b(*inputs)):
            torch.testing.assert_close(x, y)
        policy, wdl, aux = b(*collate(rows, "B"))
        self.assertEqual(tuple(aux.shape), (2, 3))
        (wdl[:, 1].mean()+aux.mean()+policy[:, 0].mean()).backward()
        for param in b.parameters():
            self.assertTrue(torch.isfinite(param.grad).all())
        self.assertEqual(len(b.eval()(*inputs)), 2)

    def test_reject_same_width_schema_change(self):
        net = CardNet("A")
        with TemporaryDirectory() as tmp:
            file = Path(tmp)/"checkpoint.pt"
            data = dict(arch=ARCH, variant="A", text=None, model=net.state_dict())
            for layout in [None, dict(LAYOUT, version="other-version")]:
                torch.save(dict(data, layout=layout), file)
                with self.assertRaises(ValueError):
                    load_weights(net, file, None)
            torch.save(dict(data, layout=LAYOUT), file)
            load_weights(net, file, None)

    def test_short_wire_fails(self):
        with self.assertRaises(ValueError):
            list(positions(b"BAD1" + bytes(60)))


if __name__ == "__main__":
    unittest.main()
