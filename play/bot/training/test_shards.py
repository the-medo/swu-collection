"""Small synthetic data checks, independent of any tournament or local weight files."""
from argparse import Namespace
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from hashlib import sha256
import io
import json
from pathlib import Path
import struct
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import torch

import audit
from model import CardNet
import shards
import train
from shards import Dataset, decode, tensors
from positions import AST, FULL, LAYOUT, HEADER, HERE
from test_model import example
from train import learning_rate, loss_for
from validate import Metrics


def game(part="train", unseen=False, index=0):
    p = example(7, 3)
    meta = {"version":1,"index":index,"part":part,"sources":["mutated","tournament"],
            "result":{"winner":"A"},"plies":1,
            "rows":[dict(seat=0,kind="action",teacher=0,played=0,visits=3,pi=[2/3,1/3,0],q=.4,
                         unseen=unseen,z=1,remaining=1,delta=[0,-3])]}
    header = json.dumps(meta).encode()
    return (struct.pack("<I", len(header)) + header + HEADER.pack(b"SWU1",7,3,p.entities.shape[1])
            + p.entities.tobytes()+p.actions.tobytes()+p.links.tobytes()+p.picks.tobytes()
            + p.relations.tobytes()+bytes(3))


class Shards(unittest.TestCase):
    def setUp(self):
        torch.set_num_threads(1)

    @contextmanager
    def run_files(self, count=6, target=6):
        import gzip
        with (tempfile.TemporaryDirectory() as tmp, patch.object(shards, "STORE", Path(tmp)),
              patch.object(train, "STORE", Path(tmp))):
            root = Path(tmp)/"shards"/"synthetic"
            directory = root/"train"
            directory.mkdir(parents=True)
            out = bytearray()
            for i in range(count):
                raw = game(index=i)
                data = gzip.compress(raw)
                out += struct.pack("<I", len(data)) + data
            file = directory/"chunk-0000000.swg"
            file.write_bytes(out)
            pin = json.loads((HERE.parent/"beliefs/pin.json").read_bytes())["trainingHash"]
            info = dict(version=1,layout=LAYOUT,text="synthetic",audit=dict(held=50,trainHash=pin,scheduleHash="example"))
            (root/"run.json").write_text(json.dumps(dict(plan="synthetic",info=info,deadline=0)))
            chunk = dict(start=0,games=count,rows=count,part="train",plan="synthetic",bytes=len(out),
                         sha256=sha256(out).hexdigest(),file=file.name)
            manifest = dict(games=count,rows=count,target=target,timeLimited=True,part="train",plan="synthetic",text="synthetic",
                            layout=LAYOUT,shards=[chunk],counts={})
            (directory/"manifest.json").write_text(json.dumps(manifest))
            yield Path(tmp), file, out

    def test_isolation_and_framing(self):
        for raw in [game(part="val-seen-leaders"), game(unseen=True), game()[:-1], game()+bytes(1)]:
            with self.assertRaises((ValueError, struct.error)):
                list(decode(raw, "train", 0, FULL))
        with self.assertRaises(ValueError):
            Dataset("no-run", "B", "unknown")

    def test_policy_counts_distinguish_ties_from_strict_disagreements(self):
        def choice(teacher, pi, visits):
            return (None, dict(kind="resource", phase="regroup", visits=visits, teacher=teacher, pi=pi))
        rows = [choice(0, [1., 0.], 0), choice(1, [.5, .5], 2),
                choice(1, [.75, .25], 4), choice(0, [1., 0.], 3)]
        data = Namespace(shards=[{}], games=1, rows=4, hash='fixture', selection='block',
                         load=lambda _: rows)
        result = audit.policy_counts(data)
        group = result["kinds"]["regroup-resource"]
        self.assertEqual((group["rows"], group["searched"], group["disagree"], group["strict"]),
                         (4, 3, 2, 1))
        self.assertEqual(group["tiedMax"], 1)
        self.assertEqual(group["oneHot"], 1)
        self.assertAlmostEqual(group["share"], 2/3)
        self.assertAlmostEqual(group["entropy"], (.69314718+.56233514)/3)

    def test_policy_only_cli_reads_admission_without_rebuilding_selection(self):
        opts = ["--run", "synthetic", "--policy-only"]
        rows = list(decode(game(), "train", 0, FULL))
        data = Namespace(info=dict(teacher="puct-step0"), plan="fixture", selection="existing",
                         shards=[{}], games=1, rows=1, hash="fixture", load=lambda _: rows)
        with (patch.object(audit, "Dataset", return_value=data) as load,
              patch.object(audit, "audit", side_effect=AssertionError("unexpected write")),
              redirect_stdout(io.StringIO()) as stdout, redirect_stderr(io.StringIO())):
            audit.main([*opts, "--allow-partial"])
            result = json.loads(stdout.getvalue())
            self.assertEqual(list(result), ["train", *shards.VALIDATION])
            self.assertEqual(result["train"]["selection"], "existing")
            self.assertTrue(all(call.kwargs == {"allow_partial": True} for call in load.call_args_list))
            for flags in (["--exclude-failed", "1"], ["--expert"], ["--expert", "--allow-partial"]):
                with self.assertRaises(SystemExit):
                    audit.main([*opts, *flags])

    def test_distillation_both_variants_and_targets(self):
        rows = list(decode(game(),"train",0,FULL))
        for v in ("A","B"):
            inputs, targets = tensors(rows,v)
            self.assertEqual(inputs[0].shape[-1],FULL if v=="B" else AST)
            self.assertEqual(targets[1].item(),0)
            self.assertAlmostEqual(targets[2][0, 1].item(),-.3)
            loss, terms = loss_for(CardNet(v)(*inputs), targets)
            loss.backward()
            self.assertTrue(torch.isfinite(terms).all())
            self.assertTrue(torch.isfinite(loss))
        self.assertGreater(learning_rate(4,100,1),learning_rate(99,100,1))

    def test_scored_policy_checks_actual_counts_and_keeps_legacy_integrality(self):
        original = game()

        def encoded(version=2, **changes):
            meta, offset = shards.labels(original)
            meta["version"] = version
            row = meta["rows"][0]
            row["pi"] = [.63,.37,0.]
            if version == 2:
                row["counts"] = [1,2,0]
            row.update(changes)
            data = json.dumps(meta).encode()
            return shards.LENGTH.pack(len(data)) + data + original[offset:]

        row, = decode(encoded(), "train", 0, FULL, expected_version=2)
        self.assertEqual(row.target["counts"], [1,2,0])
        self.assertEqual(row.target["pi"], [.63,.37,0.])
        data = Namespace(shards=[{}], games=1, rows=1, hash="fixture", selection=None,
                         load=lambda _: [row])
        group = audit.policy_counts(data)["kinds"]["action"]
        self.assertEqual((group["disagree"], group["visitDisagree"]), (0, 1))
        rows = list(decode(encoded(counts=[1,1,1]), "train", 0, FULL))
        self.assertEqual(rows[0].target["pi"][-1], 0.)  # Visited, then pruned
        for bad in (encoded(version=1), encoded(version=3), encoded(counts=None),
                    encoded(counts=[1,2]), encoded(counts=[1,1,0]), encoded(counts=[1,3,-1]),
                    encoded(counts=[1.5,1.5,0]), encoded(counts=[0,3,0]), encoded(counts=[3,0,0]),
                    encoded(visits=0,q=None), encoded(q=None), encoded(q=1.1), encoded(q=True),
                    encoded(teacher=False), encoded(played=1.0), encoded(visits=True),
                    encoded(pi=[.5,.5,0]), encoded(pi=[.500000001,.499999999,0]),
                    encoded(pi=[.2,.8,0])):
            with self.assertRaises(ValueError):
                list(decode(bad, "train", 0, FULL))
        for raw, wrong in ((original, 2), (encoded(), 1)):
            with self.assertRaisesRegex(ValueError, "Mismatched game"):
                list(decode(raw, "train", 0, FULL, expected_version=wrong))

    def test_dataset_rejects_legacy_members_in_a_scored_run(self):
        with self.run_files() as (root, _, _):
            run = root/"shards"/"synthetic"/"run.json"
            meta = json.loads(run.read_bytes())
            meta["info"]["version"] = 2
            run.write_text(json.dumps(meta))
            data = Dataset("synthetic", "A")
            with self.assertRaisesRegex(ValueError, "Mismatched game"):
                data.load(data.shards[0])

    def test_visit_accuracy_and_cross_entropy_use_separate_labels(self):
        import numpy as np
        stats = Metrics()
        target = dict(teacher=0, pi=[.63,.37], counts=[1,2], z=1)
        for i in range(2):
            stats.add(i,1,target,np.log([.8,.2]),np.array([.8,.1,.1]))
        report = stats.result()["A"]
        self.assertEqual(report["top1"], 1)
        self.assertEqual(report["visitTop1"], 0)
        self.assertAlmostEqual(report["ce"], -.63*np.log(.8)-.37*np.log(.2))

    def test_resume_recreates_minibatch_order_and_refuses_corruption(self):
        with self.run_files() as (tmp, file, out):
            data = Dataset("synthetic","A")
            def order(skip):
                return [[r.target["game"] for r in rows] for rows in data.batches(2,1,77,skip)]
            self.assertEqual(order(0)[1:],order(1))
            self.assertEqual(sorted(x for b in order(0) for x in b),list(range(6)))
            file.write_bytes(out[:-1])
            with self.assertRaises(ValueError):
                order(0)

    def test_resume_matches_uninterrupted_optimizer_and_rng(self):
        with self.run_files() as (root, _, _), redirect_stdout(io.StringIO()):
            args = Namespace(variant="A", run="synthetic", name="reference", device="cpu",
                             threads=1, batch=2, seed=3, lr=.001, epochs=2, minutes=1,
                             stop_after=None, resume=False, allow_partial=False)
            train.train(args)
            args.name, args.stop_after = "continued", 2
            train.train(args)
            args.resume, args.stop_after = True, None
            args.seed += 1
            with self.assertRaises(ValueError):
                train.train(args)
            args.seed -= 1
            train.train(args)
            def weights(name):
                return torch.load(root/"models"/name/"latest.pt", weights_only=True)
            a, b = weights("reference"), weights("continued")
            self.assertEqual(a["step"], 6)
            self.assertEqual(b["step"], 6)
            for key in ("model", "optimizer", "rng", "totals"):
                torch.testing.assert_close(a[key], b[key], rtol=0, atol=0)

    def test_interrupted_or_active_sources_are_not_consumable(self):
        with self.run_files() as (root, _, _):
            for flag in ["actor.lock", "STOP"]:
                marker = root/"shards"/"synthetic"/flag
                marker.touch()
                with self.assertRaises(ValueError):
                    Dataset("synthetic", "A")
                marker.unlink()

    def test_singleton_padding_does_not_dilute_bf16_policy_loss(self):
        y = torch.tensor([[.5, .5], [1, 0]]), torch.zeros(2,dtype=torch.long), torch.zeros(2,3)
        p = torch.tensor([[0, 0], [1, -10000]], dtype=torch.bfloat16)
        loss, terms = loss_for((p, torch.zeros(2,3), torch.zeros(2,3)), y)
        self.assertAlmostEqual(terms[0].item(), .69314718)
        self.assertTrue(torch.isfinite(loss))

    def test_audited_timeout_keeps_only_complete_ten_game_blocks(self):
        with self.run_files(14, 20) as (root, _, _):
            dest = root/"shards"/"synthetic"/"train"
            with self.assertRaises(ValueError):
                Dataset("synthetic", "A")
            with self.assertRaises(FileNotFoundError):
                Dataset("synthetic", "A", allow_partial=True)
            data = Dataset("synthetic", "B", allow_partial=True, audit=True)
            selection = dict(manifest=data.hash, plan=data.plan, schedule="example",
                             lengths={i: 1 for i in range(14)})
            (dest/"selection.json").write_text(json.dumps(selection))
            learner = Dataset("synthetic", "A", allow_partial=True)
            self.assertEqual((learner.games, learner.rows, learner.steps(4)), (10,10,3))
            self.assertEqual(sorted(r.target["game"] for b in learner.batches(4) for r in b), list(range(10)))
            for key, value in (("pending",[{"index":14}]),("failed",True),("timeLimited",False)):
                path=dest/"manifest.json"
                original=path.read_text()
                path.write_text(json.dumps({**json.loads(original),key:value}))
                with self.assertRaises(ValueError):
                    Dataset("synthetic","A",allow_partial=True,audit=True)
                path.write_text(original)

    def test_explicit_quarantine_is_train_only_and_cannot_mask_unrelated_gaps(self):
        with self.run_files(14, 20) as (root, _, _):
            dest = root/"shards"/"synthetic"/"train"
            path = dest/"manifest.json"
            meta = json.loads(path.read_bytes())
            failed = dict(index=14, seed=3, error="time", part="train", plan="synthetic")
            meta.update(quarantine=[failed], timeLimited=False)
            path.write_text(json.dumps(meta))
            with self.assertRaises(ValueError):
                Dataset("synthetic", "A")
            audited = Dataset("synthetic","A",allow_partial=True,audit=True)
            self.assertEqual(audited.quarantine, [14])
            for new in ({"target":30}, {"quarantine":[dict(failed,index=13)]},
                        {"quarantine":[dict(failed,part="val-seen-leaders")]}):
                path.write_text(json.dumps({**meta, **new}))
                with self.assertRaises(ValueError):
                    Dataset("synthetic","A",allow_partial=True,audit=True)

    def test_quota_discards_partial_scans_and_never_waives_a_real_limit(self):
        failed = subprocess.CompletedProcess("du", 1, b"1 partial")
        ok = subprocess.CompletedProcess("du", 0, b"12 store")
        with patch("train.subprocess.run", side_effect=[failed, failed, ok]):
            self.assertEqual(train.usage(), 12*1024)
        with patch("train.subprocess.run", return_value=failed) as measure:
            with self.assertRaises(RuntimeError):
                train.usage()
            self.assertEqual(measure.call_count, 3)
        with patch("train.usage", return_value=train.LIMIT):
            with self.assertRaises(ValueError):
                train.atomic_checkpoint(None, {})

    def test_matched_estimates(self):
        import numpy as np
        stats=Metrics()
        target=dict(teacher=0, pi=[.25,.75],z=1)
        for i in range(2):
            stats.add(i,1,target,np.log([.8,.2]),np.array([.8,.1,.1]))
        r=stats.result()
        self.assertEqual(r["A"]["top1"],1)
        self.assertEqual(r["A"]["visitTop1"],0)
        self.assertAlmostEqual(r["B"]["mse"],.09)
        self.assertAlmostEqual(r["B"]["brier"],.06)
        self.assertAlmostEqual(r["A"]["ece"],.15)
        self.assertEqual(r["B-A"]["ce"],[0,0,0])

    def test_previous_plans_admit_mixed_expert_shards_and_reject_non_expert_or_unknown_plans(self):
        import gzip
        with self.run_files(2, 2) as (root, _, _):
            run_dir = root/"shards"/"synthetic"
            dest = run_dir/"train"
            run_meta = json.loads((run_dir/"run.json").read_bytes())
            run_meta["info"]["teacher"] = "expert-v1"
            run_meta["info"]["text"] = None
            run_meta["plan"] = "plan-new"
            run_meta["previousPlans"] = ["plan-old"]
            (run_dir/"run.json").write_text(json.dumps(run_meta))
            chunks = []
            for idx, plan_name in ((0, "plan-old"), (1, "plan-new")):
                data = gzip.compress(game(index=idx))
                raw = struct.pack("<I", len(data)) + data
                f = dest/f"chunk-{idx:07d}.swg"
                f.write_bytes(raw)
                chunks.append(dict(start=idx, games=1, rows=1, part="train", plan=plan_name,
                                   bytes=len(raw), sha256=sha256(raw).hexdigest(), file=f.name))
            manifest = dict(games=2, rows=2, target=2, timeLimited=False, part="train",
                            plan="plan-new", text=None, layout=LAYOUT, shards=chunks, counts={})
            (dest/"manifest.json").write_text(json.dumps(manifest))
            ds = Dataset("synthetic", "A")
            self.assertEqual(ds.previous_plans, ["plan-old"])
            self.assertEqual([s["plan"] for s in ds.shards], ["plan-old", "plan-new"])
            # Reject an unlisted chunk plan even when previousPlans is set.
            bad_chunks = [dict(chunks[0], plan="plan-rogue"), chunks[1]]
            (dest/"manifest.json").write_text(json.dumps({**manifest, "shards": bad_chunks}))
            with self.assertRaises(ValueError):
                Dataset("synthetic", "A")
            # Reject previousPlans on non-expert cohorts.
            (dest/"manifest.json").write_text(json.dumps(manifest))
            run_meta["info"]["teacher"] = "puct-step0"
            (run_dir/"run.json").write_text(json.dumps(run_meta))
            with self.assertRaises(ValueError):
                Dataset("synthetic", "A")


if __name__ == "__main__":
    torch.set_num_interop_threads(1)
    unittest.main()
