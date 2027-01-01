"""AST expert iteration. All coordination is confined to this checkout and loopback."""
from __future__ import annotations

import argparse
from contextlib import contextmanager, suppress
import fcntl
import hashlib
from http.client import HTTPConnection
import json
import math
import os
from pathlib import Path
import select
import shutil
import signal
import subprocess
import sys
import time

import torch

from export import snapshot
from positions import HERE, STORE, LAYOUT
from shards import checked, Dataset, name, VALIDATION
from train import usage

ANCHOR = "7a2c326eb4b760a497863c4e7b7c9730ba790513"
ROOT = HERE.parents[2]
RUNNER = HERE/"cloud.sh"


def emit(event, **details):
    print(json.dumps(dict(event=event, **details), allow_nan=False), flush=True)


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, allow_nan=False).encode()).hexdigest()


def digest(path):
    return hashlib.sha256(checked(path)).hexdigest()


def read(path):
    return json.loads(checked(path))


def publish(file, record):
    tmp = file.with_suffix(".tmp")
    if tmp.is_symlink() or file.is_symlink():
        raise ValueError("Refusing linked iteration state")
    with tmp.open("w") as out:
        json.dump(dict(record=record, sha256=fingerprint(record)), out, allow_nan=False)
        out.flush()
        os.fsync(out.fileno())
    os.replace(tmp, file)
    fd = os.open(file.parent, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def recover(file):
    data = read(file)
    if data["sha256"] != fingerprint(data["record"]):
        raise ValueError("Corrupt iteration state")
    return data["record"]


def directory(path):
    if path.resolve() != path:
        raise ValueError("Unexpected linked directory")
    path.mkdir(parents=True, exist_ok=True)
    return path


def member(model):
    root = STORE/"models"/name(model)
    meta = read(root/"export/model.json")
    pin = digest(root/"latest.pt")
    if (meta["checkpoint"] != pin or meta["variant"] != "A" or meta["text"] is not None
            or meta["layout"] != LAYOUT or meta["weights"]["fp32"] != digest(root/"export/fp32.onnx")
            or not meta["training"]["complete"] or not 0 <= meta["maxAbs"]["fp32"] < 1e-4):
        raise ValueError("Expected complete matching AST checkpoint and FP32 export")
    return dict(name=model, pin=pin)


def model_files(model):
    root = STORE/"models"/name(model)
    return {f: digest(root/f) for f in ("latest.pt", "export/model.json", "export/reference.json",
                                        "export/fp32.onnx", "export/int8.onnx")}


def check_chunks(data):
    for chunk in data.shards:
        path = data.directory/chunk["file"]
        if path.stat().st_size != chunk["bytes"] or digest(path) != chunk["sha256"]:
            raise ValueError("Corrupt generation or validation chunk")


def check_shards(run, audit, league):
    data = Dataset(run, "A")
    if (not audit["complete"] or data.plan != audit["plan"] or data.info["league"] != league
            or data.hash != audit["partitions"]["train"]["manifest"]
            or digest(data.directory.parent/"run.json") != audit["runHash"]
            or data.games != data.target or data.quarantine):
        raise ValueError("Changed generation manifest or league")
    check_chunks(data)


def arena_files(run):
    root = STORE/"arena"/name(run)
    archive = root.with_suffix(".timed-out")
    files = []
    for folder in ([root, archive] if archive.exists() else [root]):
        files += [folder/"config.json", folder/"gates.json"]
        # A timed-out game can fail the evidence check before summary publication.
        if folder == root or (folder/"summary.json").exists():
            files.append(folder/"summary.json")
        files += sorted(f for f in folder.glob("A-gate-*") if f.suffix in (".json", ".replay"))
    return fingerprint([(str(f.relative_to(root.parent)), digest(f)) for f in files])


def league_for(promoted, generation):
    return dict(generation=generation, current=promoted[-1], past=promoted[:-1], anchor=ANCHOR, alpha=.5)


def window_for(run, generation, window):
    return [name(f"{run}-g{i:03d}") for i in range(max(1, generation-window+1), generation+1)]


def _parse_version(value):
    if not isinstance(value, str):
        return None
    parts = value.split(".")
    if len(parts) != 3 or any(not p.isdigit() for p in parts):
        return None
    return tuple(int(p) for p in parts)


def _compatible_schedule(old_info, new_info):
    if not isinstance(old_info, dict) or not isinstance(new_info, dict):
        return False
    pinned = ("version", "layout", "teacher", "budgetMs", "league", "opponents",
              "seed", "train", "validation", "chunk", "text", "audit", "plans")
    if any(old_info.get(k) != new_info.get(k) for k in pinned):
        return False
    old_v, new_v = old_info.get("versions"), new_info.get("versions")
    if not isinstance(old_v, dict) or not isinstance(new_v, dict):
        return False
    if {k: v for k, v in old_v.items() if k != "engine"} != {k: v for k, v in new_v.items() if k != "engine"}:
        return False
    old_e, new_e = _parse_version(old_v.get("engine")), _parse_version(new_v.get("engine"))
    return old_e is not None and new_e is not None and old_e[:2] == new_e[:2] and new_e[2] >= old_e[2]


def _comparable_config(cfg):
    if not cfg.get("options", {}).get("cloud"):
        return cfg
    opts = {k: v for k, v in cfg["options"].items() if k not in ("workers", "disk_gb")}
    return {**cfg, "options": opts}


def inherit(previous, config, initial):
    """Rebuild the promoted league for a new run without mixing actor sources."""
    state = recover(STORE/"iterations"/name(previous)/"state.json")
    old, history = state["config"], state["history"]
    keys = ("cloud", "initial", "validation_run", "seed", "games", "gate_ms", "pairs", "controls")
    changed = (old["source"] != config["source"] or
               any(entry.get("source") != config["source"] for entry in state.get("sourceHistory", [])))
    if (not history or "gate" in history[-1] or "completed" in state or not changed
            or old["options"]["run"] != previous
            or any(old["options"][k] != config["options"][k] for k in keys)
            or any(old[k] != config[k] for k in ("initial", "validation", "corpus"))):
        raise ValueError("Expected an interrupted cloud run with matching inputs and a source fix")
    inherited = old.get("inherited", {})
    offset = inherited.get("offset", 0)
    promoted = list(inherited.get("promoted", [initial]))
    if promoted[0] != initial or any(member(m["name"]) != m for m in promoted):
        raise ValueError("Changed inherited model")
    for i, record in enumerate(history, 1):
        run = name(f"{previous}-g{i:03d}")
        if record["run"] != run or record["league"] != league_for(promoted, offset+i):
            raise ValueError("Broken parent league")
        if i == len(history):
            break
        summary = read(STORE/"arena"/run/"summary.json")
        gate = promotion(summary, old["options"]["pairs"], old["options"]["controls"])
        if (record["gate"] != dict(files=arena_files(run), **gate)
                or record["files"] != model_files(run) or record["candidate"] != member(run)):
            raise ValueError("Changed parent gate or checkpoint")
        if gate["promote"]:
            promoted.append(record["candidate"])
    return dict(parent=fingerprint(state), offset=offset+len(history)-1, promoted=promoted)


def promotion(summary, pairs, controls):
    """A positive lower bound in score space is equivalent to positive lower Elo."""
    rows = summary["results"]
    if len(rows) != 2 or {x["partition"] for x in rows} != set(VALIDATION):
        raise ValueError("Both development gates are required")
    if summary["replayed"] != sum(bool(r.get("replay")) for r in rows):
        raise ValueError("Missing selected loss replay")
    passed, evidence = True, {}
    for r in rows:
        for key, count in (("main", 2*pairs), ("self", 4), ("baseline", 2*controls)):
            g = r[key]
            if (g["games"] != count or g["finished"] != count or g["auditedPositions"] < count
                    or any(g[k] for k in ("errors", "illegal", "timeouts", "cutoffs"))):
                raise ValueError("Incomplete or invalid arena games")
        est = r["paired"]
        if (r["errors"] or r["missing"] or not r["invariant"] or not est or est["pairs"] != pairs or
                not r["controls"]["selfPlay"] or not r["controls"]["complete"]
                or not math.isclose(r["main"]["score"], est["score"])):
            raise ValueError("Missing paired or invariance evidence")
        lo, hi = est["interval"]
        if not 0 <= lo <= est["score"] <= hi <= 1:
            raise ValueError("Invalid paired bootstrap interval")
        eligible = (r["status"] == "controls-passed" and all(r["controls"].values())
                    and r["baseline"]["winRate"] > .90 and r["oneHp"] == 128 and r["chains"] == 6)
        passed &= eligible and lo > .5
        evidence[r["partition"]] = dict(controls=eligible, score=est["score"], interval=[lo, hi],
                                        lowerElo=400*math.log10(lo/(1-lo)) if 0 < lo < 1 else None,
                                        greedy=r["baseline"]["winRate"], tactics=r["oneHp"], chains=r["chains"])
    return dict(promote=passed, splits=evidence)


def terminate(proc):
    try:
        if proc.poll() is None:
            os.killpg(proc.pid, signal.SIGTERM)
            proc.wait(timeout=4)
    except (ProcessLookupError, subprocess.TimeoutExpired):
        pass
    finally:
        # A dead supervisor can leave live workers. Also escalate on a
        # second interrupt so shutdown cannot block on an unresponsive job.
        if proc.returncode != 0:
            with suppress(ProcessLookupError):
                os.killpg(proc.pid, signal.SIGKILL)
        proc.wait()


def launch(command, output, lock, env=None):
    return subprocess.Popen(
        [sys.executable, "-S", HERE/"supervise.py", str(os.getpid()), *command],
        cwd=ROOT, start_new_session=True, pass_fds=(lock,) if lock is not None else (),
        env=env, text=True, stdout=subprocess.PIPE if output else None)


def status(port):
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request("GET", "/status")
        response = connection.getresponse()
        if response.status != 200:
            raise ValueError("Inference server unavailable")
        return json.loads(response.read())
    finally:
        connection.close()


def sources():
    script = "import {provenance} from './play/bot/eval/provenance.ts'; console.log(provenance().source)"
    actor = subprocess.check_output(["bun", "--no-env-file", "-e", script], cwd=ROOT, text=True).strip()
    files = [*sorted(HERE.glob("*.py")), RUNNER, HERE/"requirements.txt"]
    return dict(actor=actor, training=fingerprint([(p.name, digest(p)) for p in files]),
                torch=str(torch.__version__), bun=subprocess.check_output(["bun", "--version"], text=True).strip())


def options(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--smoke", action="store_true", help="Two tiny CPU generations under 25 minutes")
    mode.add_argument("--cloud", action="store_true", help="Full run on this CUDA host")
    for key in ("run", "initial", "validation-run"):
        parser.add_argument("--"+key, required=True, type=name)
    for key in ("generations", "games", "workers", "pairs", "controls", "epochs", "disk-gb"):
        parser.add_argument("--"+key, type=int)
    parser.add_argument("--seed", type=int, default=82025)
    parser.add_argument("--chunk", type=int, default=64)
    parser.add_argument("--window", type=int, choices=[3, 4, 5], default=4)
    parser.add_argument("--gate-ms", type=int, choices=[300, 1000], default=300)
    parser.add_argument("--gate-workers", type=int, help="Cloud arena concurrency, capped at physical cores")
    parser.add_argument("--retry-timeouts", action="store_true", help="Archive and rerun a timed-out cloud gate once")
    parser.add_argument("--restart-from", type=name, help="Start a new cloud run after a source fix")
    parser.add_argument("--batch", type=int, default=128)
    parser.add_argument("--lr", type=float, default=.00005)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--allow-source-fix", action="store_true",
                        help="Resume a cloud run across a small engine/actor fix while keeping committed shards")
    parser.add_argument("--pause-after", type=int, help="Stop at this learner step once to exercise resume")
    args = parser.parse_args(argv)
    defaults = [("generations", 2, 6), ("games", 20, 20000), ("workers", 4, 48),
                ("pairs", 12, 146), ("controls", 12, 32), ("epochs", 1, 2), ("disk_gb", 40, 300)]
    for key, local, cloud in defaults:
        if getattr(args, key) is None:
            setattr(args, key, local if args.smoke else cloud)
    if (len(args.run) > 58 or not 1 <= args.generations <= 999 or not 0 <= args.seed < 2**32
            or not 50 <= args.chunk <= 100 or args.games < 20 or args.games % 10 or
            not 12 <= args.pairs <= 146 or not 12 <= args.controls <= 146 or
            not 1 <= args.epochs <= 8 or not 1 <= args.batch <= 1024 or not 0 < args.lr <= .1
            or not 1 <= args.disk_gb <= (40 if args.smoke else 100_000)
            or (args.pause_after is not None and (args.pause_after < 1 or args.resume))):
        parser.error("Invalid iteration parameters")
    if args.smoke and (args.games > 30 or args.generations != 2 or not 2 <= args.workers <= 6):
        parser.error("Smoke requires two 20-30 game generations and 2-6 workers")
    if args.cloud and not 8 <= args.workers <= 256:
        parser.error("Select 8-256 cloud workers")
    if args.gate_workers is not None and (not args.cloud or not 1 <= args.gate_workers <= args.workers):
        parser.error("Select a cloud gate concurrency within the actor count")
    if args.retry_timeouts and not (args.cloud and args.resume):
        parser.error("Only a cloud resume can replace a timed-out gate")
    if args.allow_source_fix and not (args.cloud and args.resume):
        parser.error("Only a cloud resume can continue across a source fix")
    if args.restart_from and (not args.cloud or args.restart_from == args.run):
        parser.error("Use a different cloud run name for a source fix")
    return args


class Iteration:
    def __init__(self, args):
        self.args = args
        self.device = "cpu" if args.smoke else "cuda"
        self.limit = args.disk_gb*1_000_000_000
        self.home = directory(STORE/"iterations"/args.run)
        self.file = self.home/"state.json"
        self.deadline = None
        self.lock = None
        self.flags = ["--disk-gb", str(args.disk_gb), "--cloud" if args.cloud else "--smoke"]

    def remaining(self):
        if self.deadline is None:
            return None
        available = self.deadline - time.time()
        if available < 1:
            raise TimeoutError("Smoke deadline expired")
        return available

    def capacity(self):
        self.remaining()
        if usage()+64_000_000 >= self.limit or shutil.disk_usage(STORE).free < 64_000_000:
            raise ValueError("Iteration disk quota exceeded")

    def save(self):
        self.capacity()
        publish(self.file, self.state)

    def run(self, *command, output=False):
        self.capacity()
        proc = launch([RUNNER, *map(str, command)], output, self.lock)
        try:
            payload, _ = proc.communicate(timeout=self.remaining())
            if proc.returncode:
                raise RuntimeError(f"{command[0]} failed with status {proc.returncode}")
            if output:
                return json.loads(payload)
        finally:
            terminate(proc)

    def server_devices(self):
        if self.device != "cuda" or not self.args.cloud:
            return []
        gpus = max(1, torch.cuda.device_count())
        visible = ([x.strip() for x in os.environ["CUDA_VISIBLE_DEVICES"].split(",") if x.strip()]
                   if os.environ.get("CUDA_VISIBLE_DEVICES") else [str(i) for i in range(gpus)])
        chunks = math.ceil(self.args.games / self.args.chunk)
        count = min(gpus, len(visible), max(1, self.args.workers // 16), max(1, chunks))
        return visible[:count]

    def server_count(self):
        return max(1, len(self.server_devices()))

    @contextmanager
    def server(self, league):
        members = [league["current"], *league["past"]]
        command = [RUNNER, "serve", "--name", members[0]["name"], "--device", self.device, "--port", "0",
                   "--batch", "64", "--wait-ms", ".25" if self.args.smoke else "2"]
        for item in members[1:]:
            command.extend(["--member", item["name"]])
        devices = self.server_devices()
        count = max(1, len(devices))
        procs, ports = [], []
        try:
            for index in range(count):
                env = {**os.environ, "CUDA_VISIBLE_DEVICES": devices[index]} if count > 1 else None
                proc = launch(command, True, self.lock, env=env)
                procs.append(proc)
            for proc in procs:
                if not select.select([proc.stdout], [], [], min(90, self.remaining() or 90))[0]:
                    raise TimeoutError("Actor server did not start")
                ready = json.loads(proc.stdout.readline())
                if ready["members"] != [m["pin"] for m in members] or ready["device"] != self.device:
                    raise ValueError("Unexpected actor checkpoint or device")
                ports.append(ready["port"])
            yield ports
            if any(proc.poll() is not None for proc in procs):
                raise RuntimeError("Actor server exited during generation")
        finally:
            for proc in procs:
                terminate(proc)
                if proc.stdout:
                    proc.stdout.close()

    def generate(self, record, seed):
        args, league, run = self.args, record["league"], record["run"]
        if "actor" in record:
            return
        emit("self-play", run=run, seed=seed, current=league["current"])
        root = STORE/"shards"/run
        command = ["generate", "--run", run, "--train", args.games, "--workers", args.workers,
                   "--minutes", 25 if args.smoke else 10080, "--seed", seed, "--chunk", args.chunk,
                   "--ast-only", "--league", json.dumps(league, separators=(",", ":")), *self.flags]
        if (root/"run.json").exists():
            command.append("--resume")
            if args.allow_source_fix:
                command.append("--allow-source-fix")
        with self.server(league) as ports:
            preflights = []
            for port in ports:
                check = self.run("actor", league["current"]["name"], port, output=True)
                if (not check["invariant"] or check["checkpoint"] != league["current"]["pin"]
                        or not 0 <= check["maxAbs"] < 1e-4):
                    raise ValueError("Failed actor preflight")
                preflights.append(check)
            preflight = dict(checkpoint=preflights[0]["checkpoint"], positions=preflights[0]["positions"],
                             maxAbs=max(p["maxAbs"] for p in preflights), invariant=True,
                             servers=len(ports))
            before = [status(port) for port in ports]
            self.run(*command, "--port", ",".join(map(str, ports)))
            after = [status(port) for port in ports]
            totals = {}
            for s_before, s_after in zip(before, after, strict=True):
                for first, last in zip(s_before["members"], s_after["members"], strict=True):
                    if last["errors"] or first["checkpoint"] != last["checkpoint"]:
                        raise ValueError("Actor error or changed model")
                    pin = last["checkpoint"]
                    entry = totals.setdefault(pin, dict(checkpoint=pin, largest=0,
                                                        requests=0, batches=0, rows=0))
                    entry["largest"] = max(entry["largest"], last["largest"])
                    for k in ("requests", "batches", "rows"):
                        entry[k] += last[k] - first[k]
                if "--resume" not in command and s_after["members"][0]["rows"] - s_before["members"][0]["rows"] <= 0:
                    raise ValueError("Unused inference server")
            stats = list(totals.values())
            if "--resume" not in command and stats[0]["rows"] <= 0:
                raise ValueError("Unused inference server")
        record["actor"] = dict(preflight=preflight, stats=stats, resumed="--resume" in command,
                               workers=args.workers)
        emit("actor-complete", run=run, **record["actor"])
        self.save()

    def audit(self, record):
        run = record["run"]
        if "audit" not in record:
            report = self.run("audit", "--run", run, "--expert", output=True)
            if not report["complete"] or report["partitions"]["train"]["games"] != self.args.games:
                raise ValueError("Generation did not complete")
            report["runHash"] = digest(STORE/"shards"/run/"run.json")
            record["audit"] = report
            emit("audited", run=run, **report)
            self.save()
        check_shards(run, record["audit"], record["league"])

    def learn(self, record, seed):
        run, args = record["run"], self.args
        checkpoint = STORE/"models"/run/"latest.pt"
        if "learner" in record:
            if digest(checkpoint) != record["learner"]["pin"]:
                raise ValueError("Learner checkpoint changed")
            return True
        current = record["league"]["current"]
        command = ["train", "A", "--run", run, "--name", run, "--device", self.device,
                   "--initial", current["name"], "--replay", *record["replay"],
                   "--validation-run", args.validation_run, "--epochs", args.epochs, "--lr", args.lr,
                   "--batch", args.batch, "--seed", seed, "--threads", 4 if args.smoke else 8,
                   "--blend", ".3", "--minutes", 25 if args.smoke else 10080, "--disk-gb", args.disk_gb]
        if args.cloud:
            command.append("--cloud")
        if "paused" in record:
            if digest(checkpoint) != record["paused"]["pin"]:
                raise ValueError("Paused learner checkpoint changed")
            record["resumedFrom"] = record.pop("paused")
            self.save()
        if checkpoint.exists():
            command.append("--resume")
        if args.pause_after:
            command.extend(["--stop-after", args.pause_after])
        emit("learning", run=run, replay=record["replay"], resume=checkpoint.exists())
        self.run(*command)
        data, pin = snapshot(checkpoint)
        if (data["initial"] != current or data["replay"] != record["replay"] or
                data["validation"] != self.state["config"]["validation"] or data["variant"] != "A"):
            raise ValueError("Unexpected learner identity")
        if not data["complete"]:
            record["paused"] = dict(step=data["step"], pin=pin)
            self.save()
            if args.pause_after and data["step"] == args.pause_after:
                emit("paused", run=run, **record["paused"])
                return False
            raise RuntimeError("Training did not finish")
        best = data["best"]
        record["learner"] = dict(pin=pin, step=data["step"], epoch=best["epoch"], score=best["score"],
                                 validation=best["metrics"], seconds=data["elapsed"])
        self.save()
        return True

    def export(self, record):
        run = record["run"]
        root = STORE/"models"/run
        if "files" not in record:
            if not (root/"export").exists():
                self.run("export", "A", "--checkpoint", root/"latest.pt", "--atomic")
            record["candidate"] = member(run)
            record["files"] = model_files(run)
            self.save()
        if (record["candidate"] != member(run) or record["files"] != model_files(run)
                or record["candidate"]["pin"] != record["learner"]["pin"]):
            raise ValueError("Changed export or checkpoint")

    def gate(self, record):
        args, run = self.args, record["run"]
        root = STORE/"arena"/run
        workers = (args.gate_workers or min(16, args.workers)) if args.cloud else args.workers
        command = ["arena", "--run", run, "--a", run, "--a-only", "--workers", workers,
                   "--pairs", args.pairs, "--controls", args.controls, "--gate-ms", args.gate_ms,
                   "--gate-against", record["league"]["current"]["name"], "--seed", args.seed, *self.flags]
        if "gate" not in record:
            emit("gate", run=run, opponent=record["league"]["current"])
            extra = ["--resume"] if (root/"config.json").exists() else []
            if args.retry_timeouts:
                extra.append("--retry-timeouts")
                args.retry_timeouts = False
            self.run(*command, *extra)
            self.run(*command, "--report")
        summary = read(root/"summary.json")
        decision = promotion(summary, args.pairs, args.controls)
        receipt = dict(files=arena_files(run), **decision)
        if "gate" in record:
            if record["gate"] != receipt:
                raise ValueError("Arena evidence or decision changed")
            return
        if sources() != self.state["config"]["source"] or record["files"] != model_files(run):
            raise ValueError("Source or export changed during iteration")
        # This one durable write is the promotion. There is no separate mutable
        # champion symlink to race with an interruption or a subsequent learner.
        record["gate"] = receipt
        self.save()
        emit("promoted" if decision["promote"] else "retained-incumbent", run=run, **decision)

    def verify_source_fix(self, pending, config):
        args, run = self.args, pending["run"]
        number = len(self.state["history"]) + config.get("inherited", {}).get("offset", 0)
        seed = (args.seed + number * 0x9E3779B9) % 2**32
        planned = self.run(
            "generate", "--run", run, "--train", args.games, "--workers", args.workers,
            "--minutes", 25 if args.smoke else 10080, "--seed", seed, "--chunk", args.chunk,
            "--ast-only", "--league", json.dumps(pending["league"], separators=(",", ":")),
            *self.flags, "--plan-only", output=True,
        )
        previous = read(STORE/"shards"/run/"run.json")
        if not _compatible_schedule(previous.get("info"), planned.get("info")):
            raise ValueError("Incompatible source fix for existing generation shards; use --restart-from")
        prior = previous.get("previousPlans") or []
        if previous.get("plan") != planned.get("plan") and planned.get("plan") in prior:
            raise ValueError("Cannot revert to an earlier actor plan")

    def execute(self):
        args = self.args
        if args.resume != self.file.exists():
            raise ValueError("Use --resume only with existing iteration state")
        if args.cloud and (not torch.cuda.is_available() or not torch.cuda.is_bf16_supported()):
            raise ValueError("Cloud iteration requires a BF16-capable CUDA GPU")
        initial = member(args.initial)
        validation = {}
        for part in VALIDATION:
            data = Dataset(args.validation_run, "A", part)
            check_chunks(data)
            validation[part] = data.hash
        meta = read(STORE/"models"/args.initial/"export/model.json")
        if meta["training"]["validation"] != validation:
            raise ValueError("Warm start and validation cohorts do not match")
        runtime = (("resume", "pause_after", "gate_workers", "retry_timeouts", "allow_source_fix")
                   + (("workers", "disk_gb") if args.cloud else ()))
        config = dict(options={k: v for k, v in vars(args).items() if k not in runtime},
                      source=sources(), initial=model_files(args.initial), validation=validation,
                      corpus=digest(STORE/"check/A.swu"), version=1)
        if args.restart_from:
            config["inherited"] = inherit(args.restart_from, config, initial)
        if args.resume:
            self.state = recover(self.file)
            if _comparable_config(self.state["config"]) != _comparable_config(config):
                old_cfg = self.state["config"]
                old_cmp, new_cmp = _comparable_config(old_cfg), _comparable_config(config)
                if (args.allow_source_fix
                        and {k: v for k, v in old_cmp.items() if k != "source"}
                        == {k: v for k, v in new_cmp.items() if k != "source"}
                        and old_cfg["source"].get("torch") == config["source"].get("torch")
                        and old_cfg["source"].get("bun") == config["source"].get("bun")):
                    pending = (self.state["history"][-1]
                               if self.state["history"] and "gate" not in self.state["history"][-1]
                               else None)
                    if pending and (STORE/"arena"/pending["run"]/"config.json").exists():
                        raise ValueError(
                            "Cannot apply --allow-source-fix after gate arena has started; use --restart-from")
                    if (pending and "learner" not in pending
                            and old_cfg["source"].get("training") != config["source"].get("training")
                            and (STORE/"models"/pending["run"]/"latest.pt").exists()):
                        raise ValueError(
                            "Cannot change training code mid-checkpoint; use --restart-from")
                    if pending and "actor" not in pending and (STORE/"shards"/pending["run"]/"run.json").exists():
                        self.verify_source_fix(pending, config)
                    self.state.setdefault("sourceHistory", []).append(
                        dict(source=old_cfg["source"], replacedAt=time.time()))
                    self.state["config"]["source"] = config["source"]
                    self.save()
                else:
                    raise ValueError("Changed iteration configuration, code, model or validation data")
        else:
            self.state = dict(started=time.time(), config=config, history=[])
            self.save()
        history = self.state["history"]
        if args.smoke and (len(history) < args.generations or "gate" not in history[-1]):
            self.deadline = self.state["started"]+25*60-5
        emit("resume" if args.resume else "start", run=args.run, device=self.device,
             options=config["options"],
             runtime=dict(workers=args.workers, gate_workers=args.gate_workers, disk_gb=args.disk_gb))
        inherited = config.get("inherited", {})
        promoted = list(inherited.get("promoted", [initial]))
        for generation in range(1, args.generations+1):
            self.capacity()
            number = generation+inherited.get("offset", 0)
            replay = window_for(args.run, generation, args.window)
            run = replay[-1]
            expected = dict(run=run, league=league_for(promoted, number), replay=replay)
            if generation > len(history):
                if any((STORE/folder/run).exists() for folder in ("models", "shards", "arena")):
                    raise ValueError("Refusing to overwrite an unrelated run")
                history.append(expected.copy())
                self.save()
            record = history[generation-1]
            if any(record.get(k) != v for k, v in expected.items()):
                raise ValueError("Inconsistent league history")
            seed = (args.seed+number*0x9E3779B9) % 2**32
            self.generate(record, seed)
            self.audit(record)
            if not self.learn(record, seed):
                return
            self.export(record)
            self.gate(record)
            if record["gate"]["promote"]:
                promoted.append(record["candidate"])
        if "completed" not in self.state:
            self.state["completed"] = time.time()
            self.save()
        emit("complete", run=args.run, generations=len(history), promoted=promoted, current=promoted[-1],
             seconds=self.state["completed"]-self.state["started"], bytes=usage())


def interrupt(*_):
    raise KeyboardInterrupt


def main():
    args = options()
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    signal.signal(signal.SIGTERM, interrupt)
    signal.signal(signal.SIGHUP, interrupt)
    iteration = Iteration(args)
    lock = os.open(iteration.home/"writer.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        iteration.lock = lock
        iteration.execute()
    finally:
        os.close(lock)


if __name__ == "__main__":
    main()
