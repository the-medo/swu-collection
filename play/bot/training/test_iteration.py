"""Synthetic, CPU-only contracts for expert replay, promotion and recovery."""
from argparse import Namespace
from contextlib import contextmanager, redirect_stderr, redirect_stdout
import fcntl
import gzip
from io import StringIO
import json
import os
from pathlib import Path
import select
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, call, patch

import torch

import iterate
from audit import verify_mix

from iterate import check_chunks, digest, league_for, options, promotion, publish, recover, window_for
from shards import AST, Example, LENGTH, Replay, VALIDATION, decode, labels, verify_cap
from test_model import example
from train import expert_targets, loss_for


def outcome(kind="action", visits=120, anchor=False, forced=False):
    return Example(example(7, 2), dict(kind=kind, visits=visits, anchor=anchor, forced=forced, played=1))


def gate():
    def games(n):
        return dict(games=n, finished=n, auditedPositions=n, errors=0, illegal=0, timeouts=0, cutoffs=0)

    def row(part):
        return dict(partition=part, main=dict(**games(24), score=.625),
                    baseline=dict(**games(24), winRate=23/24), self=games(4), replay="selected",
                    errors=[], missing=0, invariant=True, paired=dict(pairs=12, score=.625, interval=[.51, .8]),
                    controls=dict(selfPlay=True, greedy=True, complete=True, invariance=True, tactical=True),
                    oneHp=128, chains=6, status="controls-passed")
    return dict(replayed=2, results=[row(p) for p in VALIDATION])


class Expert(unittest.TestCase):
    def setUp(self):
        torch.set_num_threads(1)

    def test_bun_expert_games_round_trip_through_learner(self):
        blob = subprocess.check_output(
            ["bun", "--no-env-file", "play/testing/bot-expert-trajectory.ts"],
            cwd=iterate.ROOT, timeout=60)
        sampled = False
        for i, pool in enumerate(("past", "anchor")):
            length, = LENGTH.unpack_from(blob)
            raw, blob = gzip.decompress(blob[4:4+length]), blob[4+length:]
            meta, _ = labels(raw)
            self.assertEqual(meta["version"], 2)
            self.assertEqual(meta["opponent"]["pool"], pool)
            self.assertGreater(meta["audited"], 0)
            rows = [r.target for r in decode(raw, "train", i, AST)]
            verify_mix(rows)
            self.assertTrue(any(r["cap"] and not r["visits"] for r in rows))
            self.assertTrue(any(r["visits"] >= 96 for r in rows))
            for row in rows:
                self.assertEqual(row["anchor"], i == 1 and row["seat"] == 1)
                if row["anchor"]:
                    self.assertEqual(row["visits"], 0)
                if row["visits"]:
                    self.assertEqual(sum(row["counts"]), row["visits"])
                    self.assertEqual(row["pi"].index(max(row["pi"])), row["teacher"])
                    self.assertEqual(row["pi"].count(max(row["pi"])), 1)
                else:
                    self.assertNotIn("counts", row)
                if row["kind"] == "mulligan" and row["played"] != row["teacher"]:
                    sampled = True
        self.assertTrue(sampled)
        self.assertFalse(blob)

    def test_sigkill_of_driver_stops_stage_and_grandchildren(self):
        # A writer and its worker both hold the stdout pipe. EOF after the
        # controller dies proves that neither was left behind.
        driver = """
import os, signal, subprocess, sys
job = subprocess.Popen([sys.executable, "-S", sys.argv[1], str(os.getpid()),
                        sys.executable, "-S", "-c", sys.argv[2]], start_new_session=True)
print(job.pid, flush=True)
signal.pause()
"""
        writer = """
import signal, subprocess, sys
subprocess.Popen([sys.executable, "-S", "-c", "import signal; print('ready', flush=True); signal.pause()"])
signal.pause()
"""
        with subprocess.Popen([sys.executable, "-S", "-c", driver, iterate.HERE/"supervise.py", writer],
                              stdout=subprocess.PIPE, bufsize=0) as proc:
            group = None
            try:
                ready = 0
                for _ in range(2):
                    self.assertTrue(select.select([proc.stdout], [], [], 5)[0])
                    line = proc.stdout.readline()
                    if line == b"ready\n":
                        ready += 1
                    else:
                        group = int(line)
                self.assertEqual(ready, 1)
                self.assertIsNotNone(group)
                proc.kill()
                proc.wait(timeout=5)
                self.assertTrue(select.select([proc.stdout], [], [], 5)[0])
                self.assertEqual(proc.stdout.read(1), b"")
                group = None
            finally:
                proc.kill()
                if group:
                    try:
                        os.killpg(group, signal.SIGKILL)
                    except ProcessLookupError:
                        pass

    def test_driver_waits_for_interrupted_checkpoint_flush(self):
        workload = """
import signal, time
signals = {signal.SIGTERM}
signal.pthread_sigmask(signal.SIG_BLOCK, signals)
print('ready', flush=True)
signal.sigwait(signals)
time.sleep(.15)
print('saved', flush=True)
"""
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/"writer.lock"
            with path.open("w") as lock, path.open("r+") as check:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                with iterate.launch([sys.executable, "-S", "-c", workload], True, lock.fileno()) as proc:
                    try:
                        self.assertTrue(select.select([proc.stdout], [], [], 5)[0])
                        self.assertEqual(proc.stdout.readline(), "ready\n")
                        lock.close()
                        with self.assertRaises(BlockingIOError):
                            fcntl.flock(check, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    finally:
                        iterate.terminate(proc)
                    self.assertEqual(proc.returncode, 0)
                    self.assertEqual(proc.stdout.readline(), "saved\n")
                    fcntl.flock(check, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_driver_stops_writers_even_after_supervisor_failure(self):
        workload = """
import signal
signal.signal(signal.SIGTERM, signal.SIG_IGN)
print('ready', flush=True)
signal.pause()
"""
        for kill_supervisor in (True, False):
            with TemporaryDirectory() as tmp:
                path = Path(tmp)/"writer.lock"
                with path.open("w") as lock, path.open("r+") as check:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    with iterate.launch([sys.executable, "-S", "-c", workload], True, lock.fileno()) as proc:
                        try:
                            self.assertTrue(select.select([proc.stdout], [], [], 5)[0])
                            self.assertEqual(proc.stdout.readline(), "ready\n")
                            if kill_supervisor:
                                proc.kill()
                                proc.wait(timeout=5)
                            with self.assertRaises(BlockingIOError):
                                fcntl.flock(check, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        finally:
                            iterate.terminate(proc)
                        self.assertTrue(select.select([proc.stdout], [], [], 5)[0])
                        self.assertEqual(proc.stdout.read(1), "")
                        lock.close()
                        fcntl.flock(check, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_second_interrupt_escalates_before_waiting(self):
        supervisor = Mock(pid=42, returncode=None)
        supervisor.poll.return_value = None
        supervisor.wait.side_effect = [KeyboardInterrupt, -9]
        with patch.object(iterate.os, "killpg") as kill, self.assertRaises(KeyboardInterrupt):
            iterate.terminate(supervisor)
        self.assertEqual(kill.call_args_list, [call(42, signal.SIGTERM), call(42, signal.SIGKILL)])
        self.assertEqual(supervisor.wait.call_args_list, [call(timeout=4), call()])

    def test_fast_anchor_and_forced_rows_have_no_policy_gradient(self):
        rows = [outcome(visits=19), outcome("resource", 20), outcome(), outcome("resource"),
                outcome("mulligan", 0), outcome("mulligan", 0), outcome("mulligan", 0, anchor=True),
                outcome("resource", 0, forced=True), outcome("action", 0)]
        n = len(rows)
        policy = torch.zeros(n, 2, requires_grad=True)
        value = torch.zeros(n, 3, requires_grad=True)
        aux = torch.zeros(n, 3, requires_grad=True)
        hard = torch.tensor([0, 0, 0, 0, 0, 2, 0, 0, 0])
        sharp, other = expert_targets(rows, torch.tensor([[.8, .2]]*n), hard)
        self.assertGreater(sharp[2, 0].item(), .8)
        torch.testing.assert_close(sharp.sum(1), torch.ones(n))
        loss, _ = loss_for((policy, value, aux), (sharp, hard, torch.ones_like(aux), *other))
        loss.backward()
        for i in [0, 1, 6, 7, 8]:
            self.assertEqual(policy.grad[i].abs().sum().item(), 0.)
            self.assertGreater(value.grad[i].abs().sum().item(), 0.)
        self.assertLess(policy.grad[2, 0].item(), 0.)
        self.assertLess(policy.grad[3, 1].item(), policy.grad[2, 1].item())
        self.assertLess(policy.grad[4, 1].item(), policy.grad[5, 1].item())
        self.assertLess(policy.grad[5, 1].item(), 0.)
        # AWR's baseline is detached. V still has exactly the terminal CE derivative.
        expected = (value.detach().softmax(1)-torch.nn.functional.one_hot(hard, 3))*(.5/n)
        torch.testing.assert_close(value.grad, expected)

    def test_corrupt_visit_counts_are_never_admitted(self):
        def searched(sizes):
            return [dict(cap=size, visits=size) for size in sizes]
        verify_mix(searched((0, 100, 19, 20, 0, 16, 97)))
        shortcut = dict(cap=100, visits=0)
        verify_mix([shortcut, *searched((0, 100, 19, 20, 16))])
        with self.assertRaises(ValueError):
            verify_mix([shortcut, *searched((0, 19, 100, 20, 16))])
        for invalid in [(18, 19, 0, 20, 23), (111, 0, 120)]:
            with self.assertRaises(ValueError):
                verify_mix(searched(invalid))
        opponent = dict(pool="past", seat="B")
        for cap, visits in [(16,16), (160,160), (120,0), (23,0)]:
            row = dict(seat=1, kind="action", cap=cap, visits=visits, forced=False)
            verify_cap(row, opponent)
            self.assertFalse(row["anchor"])
        for cap, visits in [(0,0), (16,17), (25,25), (161,161), (140,20)]:
            with self.assertRaises(ValueError):
                verify_cap(dict(seat=1, kind="resource", cap=cap, visits=visits, forced=False), opponent)
        row = dict(seat=1, kind="action", cap=0, visits=0, forced=False)
        verify_cap(row, dict(pool="anchor", seat="B"))
        self.assertTrue(row["anchor"])

    def test_replay_does_not_mix_score_targets_and_legacy_visits(self):
        def fake(run, variant):
            info = dict(teacher="expert-v1", text=None, version=int(run),
                        league=dict(current="model", generation=int(run)),
                        audit=dict(trainHash="train", seenHash="seen", unseenHash="other", held=50))
            return Namespace(info=info, hash=run, plan=run, games=2, target=2, rows=6, quarantine=[])
        validation = {p: fake("1", "A") for p in VALIDATION}
        with patch("shards.Dataset", side_effect=fake):
            with self.assertRaisesRegex(ValueError, "Mixed replay policy versions"):
                Replay(["1","2"], validation)
            self.assertEqual(Replay(["2"], validation).current, "model")

    def test_window_interleaves_chunks_and_resume_skips_the_same_batches(self):
        def fake(run, variant):
            info = dict(teacher="expert-v1", text=None, league=dict(current="model", generation=int(run)),
                        audit=dict(trainHash="train", seenHash="seen", unseenHash="other", held=50))
            rows = [outcome() for _ in range(6)]
            for i, row in enumerate(rows):
                row.target.update(order=(run, i))
            return Namespace(info=info, hash=run, plan=run, games=2, target=2, rows=6, quarantine=[],
                             lengths={0:3, 1:3}, shards=[dict(start=0), dict(start=1)],
                             load=lambda f: rows[3*f["start"]:3*f["start"]+3], steps=lambda b: 4)
        validation = {p: fake("0", "A") for p in VALIDATION}
        with patch("shards.Dataset", side_effect=fake):
            data = Replay(["1", "2", "3"], validation)
            def sequence(skip):
                return [[r.target["order"] for r in b] for b in data.batches(2, 1, 102, skip)]
            all_rows = sequence(0)
            self.assertEqual(len(all_rows), data.steps(2))
            self.assertEqual(len({t for b in all_rows for t in b}), 18)
            self.assertEqual(all_rows[5:], sequence(5))
            for runs in [["2", "2"], ["1", "3"], ["1","2","3","4","5","6"]]:
                with self.assertRaises(ValueError):
                    Replay(runs, validation)
            validation[VALIDATION[1]].info["audit"]["held"] = 49
            with self.assertRaises(ValueError):
                Replay(["1"], validation)
        self.assertEqual(window_for("demo", 6, 3), ["demo-g004", "demo-g005", "demo-g006"])
        self.assertEqual(window_for("demo", 2, 4), ["demo-g001", "demo-g002"])

    def test_promotion_needs_both_lower_bounds_and_every_control(self):
        self.assertTrue(promotion(gate(), 12, 12)["promote"])
        for part in range(2):
            for field, value in [("oneHp", 127), ("chains", 5), ("status", "failed")]:
                result = gate()
                result["results"][part][field] = value
                self.assertFalse(promotion(result, 12, 12)["promote"])
            result = gate()
            result["results"][part]["paired"]["interval"][0] = .5
            self.assertFalse(promotion(result, 12, 12)["promote"])
            result = gate()
            result["results"][part]["baseline"]["winRate"] = .9
            self.assertFalse(promotion(result, 12, 12)["promote"])
        league = league_for(["warm", "promoted"], 3)
        self.assertEqual(league["current"], "promoted")
        self.assertEqual(league["past"], ["warm"])

    def test_invalid_arena_evidence_stops_the_loop(self):
        for group in ("main", "baseline", "self"):
            for field in ("cutoffs", "errors", "timeouts", "illegal", "auditedPositions", "finished"):
                result = gate()
                result["results"][0][group][field] = 1
                with self.assertRaises(ValueError):
                    promotion(result, 12, 12)
        for mutate in [dict(missing=1), dict(invariant=False), dict(errors=["actor"]), dict(paired=None)]:
            result = gate()
            result["results"][1].update(mutate)
            with self.assertRaises(ValueError):
                promotion(result, 12, 12)
        for result in [dict(gate(), replayed=1), dict(gate(), results=gate()["results"][:1])]:
            with self.assertRaises(ValueError):
                promotion(result, 12, 12)

    def test_atomic_state_ignores_orphans_and_rejects_rewrites(self):
        with TemporaryDirectory() as tmp:
            file = Path(tmp)/"state.json"
            original = dict(history=[{"generation": 1}])
            publish(file, original)
            file.with_suffix(".tmp").write_text("interrupted write")
            self.assertEqual(recover(file), original)
            edited = json.loads(file.read_text())
            edited["record"]["history"] = []
            file.write_text(json.dumps(edited))
            with self.assertRaises(ValueError):
                recover(file)

    def test_source_fix_inherits_only_checked_promotions_and_restarts_failed_seed(self):
        initial = dict(name="warm", pin="first")
        challenger = dict(name="old-g001", pin="second")
        args = options(["--cloud", "--run", "old", "--initial", "warm", "--validation-run", "fixed"])
        config = dict(options=vars(args), source="before", initial="warm", validation="val", corpus="ast")
        new = dict(config, source="after", options=dict(vars(args), run="new"))
        with (TemporaryDirectory() as tmp, patch.object(iterate, "STORE", Path(tmp)),
              patch.object(iterate, "member", side_effect=lambda n: {"warm": initial, "old-g001": challenger}[n]),
              patch.object(iterate, "model_files", return_value="weights"),
              patch.object(iterate, "arena_files", return_value="matches")):
            config["options"].update(pairs=12, controls=12)
            new["options"].update(pairs=12, controls=12)
            summary = iterate.directory(Path(tmp)/"arena/old-g001")/"summary.json"
            summary.write_text(json.dumps(gate()))
            record = dict(run="old-g001", league=league_for([initial], 1), candidate=challenger, files="weights",
                          gate=dict(files="matches", **promotion(gate(), 12, 12)))
            pending = dict(run="old-g002", league=league_for([initial, challenger], 2))
            path = iterate.directory(Path(tmp)/"iterations/old")/"state.json"
            publish(path, dict(config=config, history=[record, pending]))
            state = iterate.inherit("old", new, initial)
            self.assertEqual(state["promoted"], [initial, challenger])
            self.assertEqual(state["offset"]+1, 2)
            for altered in [config, dict(new, validation="other"),
                            dict(new, options=dict(new["options"], seed=9))]:
                with self.assertRaises(ValueError):
                    iterate.inherit("old", altered, initial)
            with patch.object(iterate, "arena_files", return_value="other"):
                with self.assertRaisesRegex(ValueError, "parent gate"):
                    iterate.inherit("old", new, initial)

    def test_completed_resume_rechecks_bytes_even_with_an_unchanged_manifest(self):
        with TemporaryDirectory() as tmp:
            file = Path(tmp)/"chunk-0000000.swg"
            file.write_bytes(b"first")
            data = Namespace(directory=file.parent,
                             shards=[dict(file=file.name, sha256=digest(file), bytes=5)])
            check_chunks(data)
            file.write_bytes(b"other")
            with self.assertRaises(ValueError):
                check_chunks(data)

    def test_promoted_candidate_is_the_next_parent_and_completed_resume_is_read_only(self):
        # Exercise the real history, gate decision and commit boundary with
        # synthetic evidence. No game, checkpoint or GPU needed for this test.
        started = []
        gates = []
        def fake_member(model):
            return dict(name=model, pin="pinned-"+model)
        class Fixture(iterate.Iteration):
            def generate(self, record, seed):
                if "actor" not in record:
                    started.append(record["run"])
                    record["actor"] = dict(seed=seed)

            def audit(self, record):
                pass

            def learn(self, record, seed):
                return True

            def export(self, record):
                record["candidate"] = fake_member(record["run"])
                record["files"] = {"weights": record["run"]}

            def run(self, *command, output=False):
                self.assert_arena(command)
                run = command[command.index("--run")+1]
                if "--report" in command:
                    return
                gates.append(run)
                root = iterate.directory(iterate.STORE/"arena"/run)
                summary = gate()
                if run.endswith("002"):
                    summary["results"][0]["paired"]["interval"][0] = .45
                (root/"summary.json").write_text(json.dumps(summary))

            def assert_arena(self, command):
                if command[0] != "arena":
                    raise AssertionError("Unexpected external command")

        with (TemporaryDirectory() as tmp, redirect_stdout(StringIO()),
              patch.object(iterate, "STORE", Path(tmp)), patch.object(iterate, "usage", return_value=0),
              patch.object(iterate, "member", side_effect=fake_member),
              patch.object(iterate, "model_files", side_effect=lambda n: {"weights": n}),
              patch.object(iterate, "sources", return_value={"source": "synthetic"}),
              patch.object(iterate, "arena_files", side_effect=lambda n: n),
              patch.object(iterate, "Dataset", side_effect=lambda r,v,p: Namespace(hash=p, shards=[]))):
            (iterate.directory(Path(tmp)/"check")/"A.swu").write_bytes(b"fixture")
            model = iterate.directory(Path(tmp)/"models/start/export")/"model.json"
            model.write_text(json.dumps(dict(training=dict(validation={p: p for p in VALIDATION}))))
            args = options(["--smoke", "--run", "unit", "--initial", "start", "--validation-run", "smoke"])
            job = Fixture(args)
            job.execute()
            before = job.file.read_bytes()
            first, second = recover(job.file)["history"]
            self.assertTrue(first["gate"]["promote"])
            self.assertFalse(second["gate"]["promote"])
            self.assertEqual(second["league"]["current"], first["candidate"])
            self.assertEqual(second["league"]["past"], [fake_member("start")])
            self.assertEqual(second["replay"], ["unit-g001", "unit-g002"])
            args.resume = True
            Fixture(args).execute()
            self.assertEqual(job.file.read_bytes(), before)
            self.assertEqual(started, ["unit-g001", "unit-g002"])
            self.assertEqual(gates, started)
            args.seed += 1
            with self.assertRaisesRegex(ValueError, "configuration"):
                Fixture(args).execute()
            args.seed -= 1
            (Path(tmp)/"arena/unit-g002/summary.json").write_text(json.dumps(gate()))
            with self.assertRaisesRegex(ValueError, "evidence"):
                Fixture(args).execute()

    def test_cloud_workers_and_gate_concurrency(self):
        base = ["--cloud", "--run", "unit", "--initial", "start", "--validation-run", "smoke"]
        for n in (8, 16, 28, 31, 32, 48, 64, 128, 240, 256):
            args = options([*base, "--workers", str(n), "--gate-workers", str(n)])
            self.assertEqual((args.workers, args.gate_workers), (n, n))
        for flags in (["--workers", "7"], ["--workers", "257"],
                      ["--workers", "8", "--gate-workers", "9"], ["--gate-workers", "0"]):
            with redirect_stderr(StringIO()), self.assertRaises(SystemExit):
                options([*base, *flags])

    def test_cloud_gate_defaults_fit_smaller_hosts(self):
        base = ["--cloud", "--run", "unit", "--initial", "start", "--validation-run", "smoke"]
        with (TemporaryDirectory() as tmp, patch.object(iterate, "STORE", Path(tmp)),
              redirect_stdout(StringIO())):
            for actors, expected in ((8, 8), (16, 16), (28, 16), (128, 16), (256, 16)):
                job = iterate.Iteration(options([*base, "--workers", str(actors)]))
                with patch.object(job, "run", side_effect=InterruptedError()) as launch:
                    with self.assertRaises(InterruptedError):
                        job.gate(dict(run="candidate", league={"current": {"name": "start"}}))
                    command = launch.call_args.args
                    self.assertEqual(command[0], "arena")
                    self.assertEqual(command[command.index("--workers")+1], expected)

    def test_local_limits_fail_closed(self):
        base = ["--smoke", "--run", "unit", "--initial", "start", "--validation-run", "smoke"]
        args = options(base)
        self.assertEqual((args.games, args.generations, args.disk_gb), (20, 2, 40))
        cloud = options(["--cloud", *base[1:]])
        self.assertEqual((cloud.workers, cloud.chunk, cloud.window), (48, 64, 4))
        for flags in [["--workers", "9"], ["--games", "40"], ["--window", "6"], ["--disk-gb", "41"],
                      ["--generations", "3"], ["--resume", "--pause-after", "5"],
                      ["--retry-timeouts"], ["--gate-workers", "1"], ["--restart-from", "old"]]:
            with redirect_stderr(StringIO()), self.assertRaises(SystemExit):
                options([*base, *flags])

    def test_multi_gpu_cloud_shards_actors_across_servers_and_aggregates_stats(self):
        base = ["--cloud", "--run", "unit", "--initial", "start", "--validation-run", "smoke",
                "--workers", "116"]
        league = league_for([dict(name="start", pin="pin0")], 1)
        clean_env = {k: v for k, v in os.environ.items() if k != "CUDA_VISIBLE_DEVICES"}
        with (TemporaryDirectory() as tmp, patch.object(iterate, "STORE", Path(tmp)),
              patch.dict(os.environ, clean_env, clear=True),
              patch.object(torch.cuda, "device_count", return_value=4),
              redirect_stdout(StringIO())):
            job = iterate.Iteration(options(base))
            self.assertEqual(job.server_count(), 4)
            self.assertEqual(iterate.Iteration(options([*base, "--games", "100", "--chunk", "64"])).server_count(), 2)
            with patch.dict(os.environ, {"CUDA_VISIBLE_DEVICES": "4,5,6,7"}):
                self.assertEqual(job.server_devices(), ["4", "5", "6", "7"])
            with patch.object(torch.cuda, "device_count", return_value=8):
                big = iterate.Iteration(options([*base[:-2], "--workers", "240"]))
                self.assertEqual(big.server_count(), 8)
            envs = []
            procs = []
            def fake_launch(command, output, lock, env=None):
                idx = len(procs)
                envs.append(env)
                p = Mock()
                p.stdout = StringIO(json.dumps(dict(device="cuda", port=9000+idx, members=["pin0"])) + "\n")
                p.poll.return_value = None
                procs.append(p)
                return p
            statuses = {}
            for p in range(9000, 9004):
                statuses[p] = iter([
                    dict(members=[dict(checkpoint="pin0", largest=8, requests=1, batches=1, rows=10, errors=0)]),
                    dict(members=[dict(checkpoint="pin0", largest=64, requests=11, batches=6, rows=110, errors=0)]),
                ])
            run_calls = []
            def fake_run(*command, output=False):
                run_calls.append(command)
                if command[0] == "actor":
                    return dict(checkpoint="pin0", positions=256, maxAbs=1e-6, invariant=True)
                return None
            record = dict(run="unit-g001", league=league)
            with (patch.object(iterate, "launch", side_effect=fake_launch),
                  patch.object(iterate, "terminate") as stop,
                  patch.object(select, "select", return_value=([True], [], [])),
                  patch.object(iterate, "status", side_effect=lambda port: next(statuses[port])),
                  patch.object(job, "run", side_effect=fake_run),
                  patch.object(job, "save")):
                job.generate(record, 42)
            self.assertEqual([e["CUDA_VISIBLE_DEVICES"] for e in envs], ["0", "1", "2", "3"])
            self.assertEqual(stop.call_count, 4)
            self.assertEqual([c for c in run_calls if c[0] == "actor"],
                             [("actor", "start", p) for p in range(9000, 9004)])
            gen = [c for c in run_calls if c[0] == "generate"][0]
            self.assertEqual(gen[gen.index("--port")+1], "9000,9001,9002,9003")
            self.assertEqual(record["actor"]["preflight"]["servers"], 4)
            self.assertEqual(record["actor"]["workers"], 116)
            self.assertEqual(record["actor"]["stats"],
                             [dict(checkpoint="pin0", largest=64, requests=40, batches=20, rows=400)])

    def test_allow_source_fix_resumes_cloud_run_across_actor_fix_and_records_history(self):
        base = ["--cloud", "--run", "unit", "--initial", "start", "--validation-run", "smoke"]
        # Rejected without --resume or on --smoke; allowed together with --restart-from on resume.
        for bad in (
            [*base, "--allow-source-fix"],
            ["--smoke", "--run", "unit", "--initial", "start", "--validation-run", "smoke",
             "--resume", "--allow-source-fix"],
        ):
            with redirect_stderr(StringIO()), self.assertRaises(SystemExit):
                options(bad)
        restarted = options([*base, "--resume", "--allow-source-fix", "--restart-from", "old"])
        self.assertTrue(restarted.allow_source_fix and restarted.restart_from == "old")

        old_src = dict(actor="old-actor", training="t1", torch="2.8.0+cu128", bun="1.4.4")
        new_src = dict(actor="new-actor", training="t2", torch="2.8.0+cu128", bun="1.4.4")
        initial = dict(name="start", pin="pin0")
        args = options([*base, "--generations", "1", "--games", "20", "--workers", "8",
                        "--pairs", "12", "--controls", "12", "--resume", "--allow-source-fix"])
        runtime = ("resume", "pause_after", "workers", "gate_workers", "disk_gb", "retry_timeouts", "allow_source_fix")
        opts = {k: v for k, v in vars(args).items() if k not in runtime}
        saved_config = dict(options={**opts, "workers": 56, "disk_gb": 1200}, source=old_src, initial="weights",
                            validation={"val-seen-leaders": "v1", "val-unseen-cards": "v2"},
                            corpus="ast", version=1)
        with (TemporaryDirectory() as tmp, patch.object(iterate, "STORE", Path(tmp)),
              patch.object(torch.cuda, "is_available", return_value=True),
              patch.object(torch.cuda, "is_bf16_supported", return_value=True),
              patch.object(iterate, "member", return_value=initial),
              patch.object(iterate, "model_files", return_value="weights"),
              patch.object(iterate, "digest", return_value="ast"),
              patch.object(iterate, "check_chunks"),
              patch.object(iterate, "Dataset", side_effect=[Namespace(hash="v1"), Namespace(hash="v2")] * 12),
              redirect_stdout(StringIO())):
            export_dir = iterate.directory(Path(tmp)/"models/start/export")
            (export_dir/"model.json").write_text(json.dumps(
                {"training": {"validation": {"val-seen-leaders": "v1", "val-unseen-cards": "v2"}}}))
            state_file = iterate.directory(Path(tmp)/"iterations/unit")/"state.json"
            publish(state_file, dict(
                started=1.0, config=saved_config,
                history=[dict(run="unit-g001", league=league_for([initial], 1), replay=["unit-g001"])]))
            original_state = state_file.read_bytes()
            # Changing host-runtime workers/disk_gb alone (even from a legacy state.json) resumes without --allow-source-fix.
            scaled_args = options([*base, "--generations", "1", "--games", "20", "--workers", "240",
                                   "--disk-gb", "5000", "--pairs", "12", "--controls", "12", "--resume"])
            scaled_job = iterate.Iteration(scaled_args)
            with (patch.object(iterate, "sources", return_value=old_src),
                  patch.object(scaled_job, "generate", side_effect=InterruptedError)):
                with self.assertRaises(InterruptedError):
                    scaled_job.execute()
            self.assertEqual(state_file.read_bytes(), original_state)
            # Smoke resumes still reject a changed worker count up front (smoke chunk size depends on workers).
            smoke_args = options(["--smoke", "--run", "smoke-unit", "--initial", "start",
                                  "--validation-run", "smoke", "--workers", "4"])
            smoke_runtime = ("resume", "pause_after", "gate_workers", "retry_timeouts", "allow_source_fix")
            smoke_cfg = dict(options={k: v for k, v in vars(smoke_args).items() if k not in smoke_runtime},
                             source=old_src, initial="weights",
                             validation={"val-seen-leaders": "v1", "val-unseen-cards": "v2"},
                             corpus="ast", version=1)
            smoke_file = iterate.directory(Path(tmp)/"iterations/smoke-unit")/"state.json"
            publish(smoke_file, dict(started=1.0, config=smoke_cfg, history=[]))
            changed_smoke = options(["--smoke", "--run", "smoke-unit", "--initial", "start",
                                     "--validation-run", "smoke", "--workers", "5", "--resume"])
            with patch.object(iterate, "sources", return_value=old_src):
                with self.assertRaisesRegex(ValueError, "Changed iteration configuration"):
                    iterate.Iteration(changed_smoke).execute()
            # Strict resume without --allow-source-fix still fails on changed actor source.
            strict_args = options([*base, "--generations", "1", "--games", "20", "--workers", "8",
                                   "--pairs", "12", "--controls", "12", "--resume"])
            with patch.object(iterate, "sources", return_value=new_src):
                with self.assertRaisesRegex(ValueError, "Changed iteration configuration"):
                    iterate.Iteration(strict_args).execute()
            # Changed torch version fails even with --allow-source-fix.
            bad_torch = dict(new_src, torch="2.9.0+cu128")
            with patch.object(iterate, "sources", return_value=bad_torch):
                with self.assertRaisesRegex(ValueError, "Changed iteration configuration"):
                    iterate.Iteration(args).execute()
            # Refuse before mutating state.json if a gate arena has already started.
            arena_cfg = iterate.directory(Path(tmp)/"arena/unit-g001")/"config.json"
            arena_cfg.write_text("{}")
            with patch.object(iterate, "sources", return_value=new_src):
                with self.assertRaisesRegex(ValueError, "gate arena has started"):
                    iterate.Iteration(args).execute()
            self.assertEqual(state_file.read_bytes(), original_state)
            arena_cfg.unlink()
            # Refuse before mutating state.json if training code changed mid-checkpoint.
            partial_ckpt = iterate.directory(Path(tmp)/"models/unit-g001")/"latest.pt"
            partial_ckpt.write_bytes(b"partial")
            with patch.object(iterate, "sources", return_value=new_src):
                with self.assertRaisesRegex(ValueError, "training code mid-checkpoint"):
                    iterate.Iteration(args).execute()
            self.assertEqual(state_file.read_bytes(), original_state)
            # Completed learner with existing latest.pt allows training-code fix (e.g. export.py).
            publish(state_file, dict(
                started=1.0, config=saved_config,
                history=[dict(run="unit-g001", league=league_for([initial], 1), replay=["unit-g001"],
                              actor={"ok": True}, audit={"ok": True}, learner={"ok": True})]))
            completed_job = iterate.Iteration(args)
            with (patch.object(iterate, "sources", return_value=new_src),
                  patch.object(completed_job, "audit"),
                  patch.object(completed_job, "learn", return_value=True),
                  patch.object(completed_job, "export", side_effect=InterruptedError)):
                with self.assertRaises(InterruptedError):
                    completed_job.execute()
            self.assertEqual(recover(state_file)["config"]["source"], new_src)
            partial_ckpt.unlink()
            publish(state_file, dict(
                started=1.0, config=saved_config,
                history=[dict(run="unit-g001", league=league_for([initial], 1), replay=["unit-g001"])]))
            original_state = state_file.read_bytes()
            # Incompatible schedule (e.g. minor engine bump) refuses BEFORE mutating state.json,
            # leaving --restart-from usable immediately.
            base_info = dict(
                version=2, layout={"entities": 1}, teacher="expert-v1", budgetMs=300,
                league=league_for([initial], 1), opponents={"anchor": 2}, seed=1, train=20,
                validation=0, chunk=64, text=None, audit=1, actorHash="old-actor",
                versions={"state": 109, "engine": "1.6.1", "cards": "1.6.0", "rules": "1.6.0", "format": 1},
                plans=[["train", 0, 20]],
            )
            run_dir = iterate.directory(Path(tmp)/"shards/unit-g001")
            (run_dir/"run.json").write_text(json.dumps(
                {"plan": "plan-old", "previousPlans": ["plan-earlier"], "info": base_info}))
            incompatible_info = {**base_info, "actorHash": "new-actor",
                                 "versions": {**base_info["versions"], "engine": "1.7.0"}}
            bad_job = iterate.Iteration(args)
            with (patch.object(iterate, "sources", return_value=new_src),
                  patch.object(bad_job, "run", return_value={"plan": "plan-minor", "info": incompatible_info})):
                with self.assertRaisesRegex(ValueError, "Incompatible source fix"):
                    bad_job.execute()
            self.assertEqual(state_file.read_bytes(), original_state)
            restart_cfg = {**saved_config, "options": {**opts, "run": "unit-clean"}, "source": new_src}
            inherited = iterate.inherit("unit", restart_cfg, initial)
            self.assertEqual(inherited["offset"], 0)
            self.assertEqual(inherited["promoted"], [initial])
            # Reverting to an earlier plan also refuses before mutating state.json.
            revert_info = {**base_info, "actorHash": "reverted-actor"}
            revert_job = iterate.Iteration(args)
            with (patch.object(iterate, "sources", return_value=new_src),
                  patch.object(revert_job, "run", return_value={"plan": "plan-earlier", "info": revert_info})):
                with self.assertRaisesRegex(ValueError, "earlier actor plan"):
                    revert_job.execute()
            self.assertEqual(state_file.read_bytes(), original_state)
            # Valid --allow-source-fix updates source, records sourceHistory, and forwards flag to generate.
            compatible_info = {**base_info, "actorHash": "new-actor",
                               "versions": {**base_info["versions"], "engine": "1.6.2"}}
            job = iterate.Iteration(args)
            run_calls = []
            def fake_run(*command, output=False):
                run_calls.append(command)
                if "--plan-only" in command:
                    return dict(plan="plan-new", info=compatible_info)
                if command[0] == "actor":
                    return dict(checkpoint="pin0", positions=256, maxAbs=1e-6, invariant=True)
                return None
            stat_seq = iter([
                dict(members=[dict(checkpoint="pin0", largest=8, requests=1, batches=1, rows=10, errors=0)]),
                dict(members=[dict(checkpoint="pin0", largest=64, requests=11, batches=6, rows=110, errors=0)]),
            ])
            @contextmanager
            def fake_server(_league):
                yield [9000]
            with (patch.object(iterate, "sources", return_value=new_src),
                  patch.object(job, "server", side_effect=fake_server),
                  patch.object(iterate, "status", side_effect=lambda _port: next(stat_seq)),
                  patch.object(job, "run", side_effect=fake_run),
                  patch.object(job, "audit"),
                  patch.object(job, "learn", return_value=False)):
                job.execute()
            updated = recover(state_file)
            self.assertEqual(updated["config"]["source"], new_src)
            self.assertEqual(len(updated["sourceHistory"]), 1)
            self.assertEqual(updated["sourceHistory"][0]["source"], old_src)
            gen = [c for c in run_calls if c[0] == "generate" and "--plan-only" not in c][0]
            self.assertIn("--resume", gen)
            self.assertIn("--allow-source-fix", gen)
            # Clean-cohort --restart-from remains allowed on the same fixed code via sourceHistory.
            inherited_after = iterate.inherit("unit", restart_cfg, initial)
            self.assertEqual(inherited_after["promoted"], [initial])
            # Without any source change or sourceHistory, inherit still rejects.
            publish(state_file, dict(
                started=1.0, config={**saved_config, "source": new_src},
                history=[dict(run="unit-g001", league=league_for([initial], 1), replay=["unit-g001"])]))
            with self.assertRaisesRegex(ValueError, "source fix"):
                iterate.inherit("unit", restart_cfg, initial)


if __name__ == "__main__":
    unittest.main()
