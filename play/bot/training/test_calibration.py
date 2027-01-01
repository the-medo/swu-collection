"""Soft labels, terminal validation and interruption-safe checkpoint selection."""
import io
import json
import unittest
from argparse import Namespace
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import torch

from calibration import criterion, measure
import calibrate
from export import export, restore, snapshot
from model import CardNet, OPENING_PRIOR, opening_logits
from calibrate import improves
from positions import collate
from shards import Example, VALIDATION
from test_model import example
from validate import matched_steps
import train


def row(i=0, **extra):
    target = dict(phase="setup", kind="resource", z=1, q=.4, visits=5, pi=[.6, .4],
                  teacher=0, forced=False, remaining=1, delta=[0, 0])
    target.update(extra)
    return Example(example(7+i, len(target["pi"])), target)


class Small:
    games, rows, text, plan, selection = 1, 2, None, "unit", None
    info = {"version": 1}

    def __init__(self, run, variant, part="train", **kwargs):
        self.part, self.variant, self.hash = part, variant, part

    def batches(self, batch, epoch=0, seed=0, skip=0):
        yield [row(), row(1, forced=True, pi=[1.], z=-1)]

    def steps(self, batch):
        return 1


class Selection(unittest.TestCase):
    def setUp(self):
        torch.set_num_threads(1)

    def test_alignment_preserves_runner_ratios_shortcuts_and_padding(self):
        rows = [row(teacher=1, visits=10), row(teacher=0, visits=4),
                row(teacher=0), row(teacher=1, visits=0, q=None),
                row(teacher=0, visits=0, q=None)]
        pi = torch.tensor([[.6,.1,.3,0], [.5,.5,0,0], [.6,.4,0,0],
                           [.7,.3,0,0], [1,0,0,0]])
        original = pi.clone()
        result = train.align_policy(rows, pi)
        torch.testing.assert_close(result[0], torch.tensor([6,7,3,0])/16)
        torch.testing.assert_close(result[1], torch.tensor([.625,.375,0.,0.]))
        torch.testing.assert_close(result.sum(1), torch.ones(5))
        torch.testing.assert_close(result[2:], pi[2:], rtol=0, atol=0)
        self.assertTrue((result[pi == 0] == 0).all())
        self.assertTrue(torch.equal(pi, original))

    def test_alignment_pins_resume_and_cannot_override_expert_targets(self):
        with (TemporaryDirectory() as tmp, redirect_stdout(io.StringIO()),
              patch.object(train, "STORE", Path(tmp)), patch.object(train, "Dataset", Small)):
            args = Namespace(variant="A", run="unit", validation_run="unit", name="first",
                             threads=1, batch=2, seed=13, lr=.001, epochs=1, minutes=1, device="cpu",
                             stop_after=None, resume=False, allow_partial=False, policy_target="teacher-quarter")
            train.train(args)
            data,_ = snapshot(Path(tmp)/"models/first/latest.pt")
            self.assertIn("teacher-quarter", restore(CardNet("A"),data,None)["loss"])
            args.resume = True
            args.policy_target = "stored"
            with self.assertRaisesRegex(ValueError, "objective"):
                train.train(args)
            args.policy_target = "teacher-quarter"
            with patch.object(Small, "info", {"version": 2}):
                with self.assertRaisesRegex(ValueError, "version 1 visit targets"):
                    train.train(args)
            args.replay = ["unit"]
            with self.assertRaisesRegex(ValueError, "stored search policy"):
                train.train(args)

    def test_setup_prior_preserves_draws_and_all_post_setup_logits(self):
        x = torch.zeros(4, 1, 7)
        x[:, 0, 5] = torch.tensor([.1, .2, .4, .7])
        x[0, 0, 6] = 1
        wdl = torch.tensor([[.8, .1, .1], [.1, .1, .8], [.8, .1, .1], [.8, .1, .1]])
        logits = opening_logits(wdl.log(), x)
        torch.testing.assert_close(logits[1:], wdl[1:].log(), rtol=0, atol=0)
        adjusted = logits.softmax(1)
        torch.testing.assert_close(adjusted[:, 1], wdl[:, 1])
        torch.testing.assert_close(adjusted[:, 0]-adjusted[:, 2], .7*torch.tensor([.2, -1., 1., 1.]))
        model = CardNet("A")
        from model import ARCH, LAYOUT
        data = dict(arch=ARCH, layout=LAYOUT, variant="A", text=None, model=model.state_dict())
        restore(model, dict(**data, openingPrior=OPENING_PRIOR), None)
        self.assertTrue(model.opening_prior)
        restore(model, data, None)
        self.assertFalse(model.opening_prior)
        with self.assertRaises(ValueError):
            restore(model, dict(**data, openingPrior="other"), None)

    def test_opening_prior_must_improve_both_partitions(self):
        def result(loss):
            return {p: {"all": dict(brier=loss, valueCe=.5, ce=1.),
                        "setup-resource": dict(brier=loss)} for p in VALIDATION}
        before, after = result(.45), result(.41)
        self.assertTrue(improves(before, after))
        after[VALIDATION[0]]["setup-resource"]["brier"] = .46
        self.assertFalse(improves(before, after))

    def test_derivation_selects_and_exports_but_cannot_resume(self):
        def metric(loss):
            return {"all": dict(brier=loss, ce=1., valueCe=.5), "setup-resource": dict(brier=loss)}
        with (TemporaryDirectory() as tmp, redirect_stdout(io.StringIO()),
              patch.object(train, "STORE", Path(tmp)), patch.object(train, "Dataset", Small),
              patch.object(train, "measure", side_effect=[metric(x) for x in [.4, .4, .5, .5]]),
              patch.object(calibrate, "STORE", Path(tmp)), patch.object(calibrate, "Dataset", Small),
              patch.object(calibrate, "measure", return_value=metric(.3))):
            args = Namespace(variant="A", run="unit", validation_run="unit", name="raw",
                             threads=1, batch=2, seed=13, lr=.001, epochs=2, minutes=1, device="cpu",
                             stop_after=None, resume=False, allow_partial=False)
            train.train(args)
            source = Path(tmp)/"models/raw/latest.pt"
            original, pin = snapshot(source)
            result = calibrate.compare("unit", "raw", "calibrated")
            self.assertTrue(result["kept"])
            self.assertEqual(snapshot(source)[1], pin)
            out = Path(tmp)/"models/calibrated"
            data, derived = snapshot(out/"latest.pt")
            self.assertEqual(data["parent"], pin)
            self.assertTrue(data["inferenceOnly"])
            torch.testing.assert_close(data["model"], original["best"]["model"], rtol=0, atol=0)
            args.name, args.resume = "calibrated", True
            with self.assertRaises(ValueError):
                train.train(args)
            early = example(7, 2)
            early.entities[0, 5:7] = [.1, 1.]
            raw, calibrated = CardNet("A").eval(), CardNet("A").eval()
            restore(raw, original, None)
            plan = restore(calibrated, data, None)
            report = export(calibrated, out/"export", [early], None, derived, plan)
            self.assertEqual(report["training"]["openingPrior"], OPENING_PRIOR)
            self.assertLess(report["maxAbs"]["fp32"], 1e-4)
            logits = json.loads((out/"export/reference.json").read_text())[0][1]
            actual = torch.tensor(logits).softmax(0)
            baseline = raw(*collate([early], "A"))[1][0].softmax(0)
            self.assertGreater(abs((baseline[0]-baseline[2]).item()), 1e-4)
            torch.testing.assert_close(actual[0]-actual[2], .2*(baseline[0]-baseline[2]))

    def test_signed_q_with_draw_and_unsearched_outcomes(self):
        rows = [row(q=-.6), row(q=0., z=-1), row(q=None, visits=0, z=0)]
        hard = torch.tensor([0, 2, 1])
        for blend in (0., .3, .5):
            out = train.value_target(rows, hard, blend, 0.)
            torch.testing.assert_close(out.sum(1), torch.ones(3))
            torch.testing.assert_close(out[:, 0]-out[:, 2], torch.tensor([1-1.6*blend, blend-1., 0.]))
            self.assertEqual(out[-1, 1].item(), 1.)
            smooth = train.value_target(rows, hard, blend, .02)
            torch.testing.assert_close(smooth, .98*out+.02/3)

    def test_refine_policy_never_changes_value_or_encoder_and_pins_parent(self):
        def metric(top1):
            return {"all": dict(brier=.4, top1=top1, ce=1.5-top1, valueCe=.5),
                    "setup-resource": dict(brier=.49)}
        with (TemporaryDirectory() as tmp, redirect_stdout(io.StringIO()),
              patch.object(train, "STORE", Path(tmp)), patch.object(train, "Dataset", Small),
              patch.object(train, "measure", side_effect=[metric(x) for x in [.5,.5,.6,.6,.7,.7,.4,.4]])):
            args = Namespace(variant="A", run="unit", validation_run="unit", name="first",
                             threads=1, batch=2, seed=13, lr=.001, epochs=1, minutes=1, device="cpu",
                             stop_after=None, resume=False, allow_partial=False, blend=.5, smoothing=.01)
            train.train(args)
            source = Path(tmp)/"models/first/latest.pt"
            torch.save(dict(snapshot(source)[0], openingPrior=OPENING_PRIOR, inferenceOnly=True), source)
            original, pin = snapshot(source)
            args.name, args.policy_from = "second", "first"
            args.epochs, args.stop_after, args.blend, args.smoothing = 2, 1, .3, .02
            train.train(args)
            path = Path(tmp)/"models/second/latest.pt"
            self.assertFalse(snapshot(path)[0]["complete"])
            args.resume, args.stop_after = True, None
            train.train(args)
            refined, _ = snapshot(path)
            model = CardNet("A")
            plan = restore(model, refined, None)
            self.assertEqual((plan["policyParent"], plan["blend"], plan["smoothing"]), (pin, .5, .01))
            self.assertTrue(model.opening_prior)
            self.assertTrue(refined["policyAccepted"])
            old = original["best"]["model"]
            changes = [k for k, v in model.state_dict().items() if not torch.equal(v, old[k])]
            self.assertTrue(changes)
            self.assertTrue(all(k.startswith("policy.") for k in changes))
            args.name, args.epochs, args.resume = "worse", 1, False
            train.train(args)
            worse, _ = snapshot(Path(tmp)/"models/worse/latest.pt")
            self.assertFalse(worse["policyAccepted"])
            with self.assertRaises(ValueError):
                restore(model, worse, None)
            args.name, args.epochs, args.resume = "second", 2, True
            torch.save(dict(original, seed=42), source)
            with self.assertRaises(ValueError):
                train.train(args)
            with self.assertRaises(ValueError):
                train.freeze_for_policy(model, dict(original, selection="wrong"),
                                        Small("unit", "A"), {p: Small("unit", "A", p) for p in VALIDATION})

    def test_validation_is_terminal_only_and_never_uses_forced_rows(self):
        model = CardNet("A")
        for p in model.parameters():
            p.detach().zero_()
        data = Small("run", "A", VALIDATION[0])
        result = measure(model, data, torch.device("cpu"))
        self.assertTrue(model.training)
        self.assertEqual(result["all"]["rows"], 1)
        self.assertAlmostEqual(result["all"]["brier"], 2/3)
        self.assertAlmostEqual(result["all"]["ece"], .5)
        self.assertAlmostEqual(result["all"]["ce"], .69314718)
        self.assertAlmostEqual(result["all"]["valueCe"], 1.09861229)
        self.assertTrue(all(p.grad is None for p in model.parameters()))
        with self.assertRaises(ValueError):
            criterion({data.part: result})
        with self.assertRaises(ValueError):
            measure(model, Small("run", "A"), torch.device("cpu"))

    def test_visit_slices_use_first_max_and_exclude_shortcuts(self):
        model = CardNet("A")
        for p in model.parameters():
            p.detach().zero_()
        data = Small("run", "A", VALIDATION[0])
        rows = [row(), row(1, kind="action", teacher=1), row(2, teacher=1, pi=[.5, .5], visits=2),
                row(3, teacher=0, q=None, visits=0, pi=[1., 0.])]
        with patch.object(data, "batches", return_value=[rows]):
            metrics = measure(model, data, torch.device("cpu"))
        self.assertEqual(metrics["all"]["rows"], 4)
        self.assertEqual(metrics["agree"]["correct"], 1)
        self.assertEqual(metrics["disagree"]["rows"], 2)
        self.assertEqual(metrics["disagree"]["correct"], 0)
        self.assertEqual(metrics["strict"]["rows"], 1)
        self.assertEqual(metrics["tiedDisagree"]["rows"], 1)
        self.assertEqual(metrics["action/strict"], metrics["action/disagree"])
        self.assertEqual(metrics["setup-resource/tiedDisagree"]["rows"], 1)
        self.assertEqual(metrics["setup-resource/agree"]["correct"], 1)
        self.assertNotIn("setup-resource/strict", metrics)
        self.assertAlmostEqual(metrics["disagree"]["teacherCe"], .69314718)
        self.assertEqual(metrics["agree"], metrics["visitAgree"])
        self.assertEqual(metrics["disagree"], metrics["visitDisagree"])

    def test_scored_labels_still_report_accuracy_on_raw_visit_conflicts(self):
        model = CardNet("A")
        for p in model.parameters():
            p.detach().zero_()
        data = Small("run", "A", VALIDATION[0])
        rows = [row(counts=[2, 3]), row(1, kind="action", teacher=1, pi=[.4, .6],
                                      visits=4, counts=[2, 2]),
                row(2, phase="regroup", counts=[3, 2]), row(3, q=None, visits=0)]
        with patch.object(data, "batches", return_value=[rows]):
            metrics = measure(model, data, torch.device("cpu"))
        self.assertEqual(metrics["agree"]["rows"], 3)
        self.assertNotIn("disagree", metrics)
        self.assertEqual(metrics["visitDisagree"]["rows"], 2)
        self.assertEqual(metrics["visitDisagree"]["correct"], 1)
        self.assertEqual(metrics["action/visitDisagree"]["top1"], 0.)
        self.assertEqual(metrics["setup-resource/visitDisagree"]["top1"], 1.)
        self.assertEqual(metrics["regroup-resource/visitAgree"], metrics["visitAgree"])
        self.assertEqual(metrics["visitAgree"]["rows"], 1)

    def test_resume_keeps_selected_model_and_patience(self):
        def metrics(loss):
            return {"all": dict(brier=loss, ce=loss, valueCe=loss), "setup-resource": dict(brier=loss)}
        with (TemporaryDirectory() as tmp, redirect_stdout(io.StringIO()),
              patch.object(train, "STORE", Path(tmp)), patch.object(train, "Dataset", Small),
              patch.object(train, "measure", side_effect=[metrics(x) for x in [.2,.2,.3,.3,.4,.4]])):
            args = Namespace(variant="A", run="unit", validation_run="unit", name="unit",
                             threads=1, batch=2, seed=13, lr=.001, epochs=8, minutes=1, device="cpu",
                             stop_after=2, resume=False, allow_partial=False, blend=.3)
            file = Path(tmp)/"models/unit/latest.pt"
            train.train(args)
            paused = torch.load(file, weights_only=True)
            self.assertFalse(paused["complete"])
            with self.assertRaises(ValueError):
                restore(CardNet("A"), paused, None)
            args.resume, args.stop_after, args.blend = True, None, .5
            with self.assertRaises(ValueError):
                train.train(args)
            args.blend = .3
            train.train(args)
            saved = torch.load(file, weights_only=True)
            self.assertEqual(saved["step"], 3)
            self.assertTrue(saved["complete"])
            model = CardNet("A")
            selected = restore(model, saved, None)
            self.assertEqual(selected["selectedStep"], 1)
            torch.testing.assert_close(model.state_dict(), paused["best"]["model"], rtol=0, atol=0)
            self.assertFalse(torch.equal(model.wdl.weight, saved["model"]["wdl.weight"]))
            other = dict(saved, step=4, best=dict(step=2))
            self.assertEqual(matched_steps((saved, other)), [1, 2])
            with self.assertRaises(ValueError):
                matched_steps((saved, dict(other, blend=.5)))
            with self.assertRaises(ValueError):
                matched_steps((saved, paused))


if __name__ == "__main__":
    unittest.main()
