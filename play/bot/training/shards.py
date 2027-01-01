"""One checked chunk in memory at a time. Training never opens a validation shard."""
from __future__ import annotations

import gzip
from hashlib import sha256
import json
import random
import re
import struct
import time
from typing import NamedTuple

import numpy as np
import torch

from positions import AST, FULL, HERE, LAYOUT, STORE, Position, collate, read_position

VALIDATION = ("val-seen-leaders", "val-unseen-cards")
LENGTH = struct.Struct("<I")
MAX_CHUNK = 256 << 20


def name(value):
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}", value) or value.startswith("test-"):
        raise ValueError("Invalid run name")
    return value


def checked(file):
    if file.resolve() != file or file.stat().st_nlink != 1:
        raise ValueError(f"Unexpected linked artifact {file.name}")
    return file.read_bytes()


class Example(NamedTuple):
    position: Position
    target: dict


def kinds(row):
    if row["kind"] == "resource":
        return row["phase"] + "-resource"
    return row["kind"]


def policy_agreement(row, *, raw_visits=False):
    """Compare the teacher to the first maximum in legal menu order."""
    weights = row.get("counts", row["pi"]) if raw_visits else row["pi"]
    teacher = row["teacher"]
    top = max(weights)
    if weights[teacher] < top:
        return "strict"
    return "agree" if weights.index(top) == teacher else "tiedDisagree"


def labels(raw):
    size, = LENGTH.unpack_from(raw)
    return json.loads(raw[4:4+size]), 4+size


def verify_cap(row, opponent):
    """Unsearched shortcuts retain outcome supervision but never a visit label."""
    cap, visits = row["cap"], row["visits"]
    anchor = opponent["pool"] == "anchor" and opponent["seat"] == ("A", "B")[row["seat"]]
    profiled = anchor or row["forced"] or row["kind"] in ("mulligan", "initiative")
    if (type(cap) is not int or (cap == 0) != bool(profiled) or
            (cap and not (16 <= cap <= 24 or 96 <= cap <= 160)) or visits not in (0, cap)):
        raise ValueError("Invalid expert search cap or visits")
    row["anchor"] = anchor


def verify_search(row, version):
    visits, pi, q = row["visits"], row["pi"], row["q"]
    if not visits:
        if q is not None or "counts" in row:
            raise ValueError("Unexpected search label on shortcut")
        return
    if type(q) not in (int, float) or not -1 <= q <= 1:
        raise ValueError("Bad search label")
    if version == 1:
        # Legacy pi is exactly normalized integer visits.
        if "counts" in row or any(abs(x*visits-round(x*visits)) > 1e-5 for x in pi):
            raise ValueError("Bad search label")
        return
    counts = row.get("counts")
    if (not isinstance(counts, list) or len(counts) != len(pi)
            or any(type(n) is not int or n < 0 or (p > 0 and not n) for p, n in zip(pi, counts))
            or sum(counts) != visits):
        raise ValueError("Bad root visit counts")
    # Check uniqueness at the precision actually used by tensors().
    k = row["teacher"]
    runner = max((p for i, p in enumerate(pi) if i != k), default=0.)
    if np.float32(pi[k]) <= np.float32(runner):
        raise ValueError("Policy maximum differs from teacher or is tied")


def decode(raw, part, index, width, *, expected_version=None):
    """Parse one complete game, checking terminal and decision labels before use."""
    meta, at = labels(raw)
    version = meta["version"]
    if (type(version) is not int or version not in (1, 2) or
            (expected_version is not None and version != expected_version) or
            meta["part"] != part or meta["index"] != index or
            not meta["rows"] or not 1 <= len(meta["rows"]) <= 1500):
        raise ValueError("Mismatched game")
    allowed = {"tournament", "mutated", "synergy", "random"} if part == "train" else {"validation"}
    if len(meta["sources"]) != 2 or not set(meta["sources"]) <= allowed:
        raise ValueError("Incompatible deck origins")
    winner = meta["result"]["winner"]
    if winner not in ("A", "B", None):
        raise ValueError("Invalid terminal result")
    remaining = meta["plies"]
    for row in meta["rows"]:
        p, at = read_position(raw, at)
        pi = row["pi"]
        if part == "train" and row["unseen"]:
            raise ValueError("Held-out exposure in training")
        if (row["seat"] not in (0,1) or type(row["visits"]) is not int or row["visits"] < 0 or
                p.entities.shape[1] != width or len(pi) != len(p.actions) or min(pi) < 0 or
                not abs(sum(pi)-1) < 1e-6 or
                any(type(row[key]) is not int or not 0 <= row[key] < len(pi) or not pi[row[key]]
                    for key in ("teacher", "played"))):
            raise ValueError("Bad policy or layout")
        verify_search(row, version)
        if "opponent" in meta:
            if part != "train":
                raise ValueError("Expert trajectories are training-only")
            verify_cap(row, meta["opponent"])
        z = 0 if winner is None else 1 if winner == ("A", "B")[row["seat"]] else -1
        if (row["z"] != z or row["remaining"] != remaining or len(row["delta"]) != 2
                or not all(isinstance(x, int) for x in row["delta"])):
            raise ValueError("Bad value or auxiliary label")
        remaining -= row["kind"] == "action"
        row["game"] = index
        yield Example(p, row)
    if at != len(raw) or remaining != 0:
        raise ValueError("Trailing bytes or ply mismatch")


def complete_blocks(observed, target):
    admitted = set()
    for start in range(0, target, 10):
        block = set(range(start, start+10))
        if block <= observed:
            admitted.update(block)
    if not admitted:
        raise ValueError("No complete ten-game mix")
    return admitted


class Dataset:
    def __init__(self, run, variant, part="train", *, allow_partial=False, audit=False):
        if part not in ("train", *VALIDATION):
            raise ValueError("Unsupported partition")
        if variant not in ("A", "B"):
            raise ValueError("Invalid feature variant")
        root = STORE/"shards"/name(run)
        if (root/"STOP").exists() or (root/"actor.lock").exists():
            raise ValueError("Run is interrupted or still writing")
        self.directory = root/part
        run_meta = json.loads(checked(root/"run.json"))
        info = run_meta["info"]
        raw = checked(self.directory/"manifest.json")
        self.hash = sha256(raw).hexdigest()
        manifest = json.loads(raw)
        if manifest.get("failed") or manifest.get("pending"):
            raise ValueError("Unresolved actor error")
        pin = json.loads((HERE.parent/"beliefs/pin.json").read_bytes())
        if (manifest["part"] != part or manifest["plan"] != run_meta["plan"] or
                manifest["layout"] != LAYOUT or info["layout"] != LAYOUT or
                type(info["version"]) is not int or info["version"] not in (1, 2) or
                manifest["text"] != info["text"] or
                info["audit"]["trainHash"] != pin["trainingHash"] or info["audit"]["held"] != 50):
            raise ValueError("Manifest pin mismatch")
        if variant == "B" and not manifest["text"]:
            raise ValueError("Dataset has no text blocks")
        self.part, self.variant = part, variant
        self.text = manifest["text"] if variant == "B" else None
        self.width = FULL if manifest["text"] else AST
        self.shards = manifest["shards"]
        self.rows = manifest["rows"]
        self.target = manifest["target"]
        self.games = manifest["games"]
        self.info = info
        self.plan = manifest["plan"]
        previous_plans = run_meta.get("previousPlans", [])
        if (not isinstance(previous_plans, list)
                or any(not isinstance(p, str) or not p or p == self.plan for p in previous_plans)
                or len(set(previous_plans)) != len(previous_plans)):
            raise ValueError("Invalid previousPlans metadata")
        if previous_plans and (part != "train" or info.get("teacher") != "expert-v1"):
            raise ValueError("previousPlans is only allowed for expert training runs")
        self.previous_plans = list(previous_plans)
        accepted_plans = {self.plan, *previous_plans}
        self.counts = manifest["counts"]
        if part == "train" and self.counts.get("unseen"):
            raise ValueError("Contaminated training set")
        if (not self.shards or sum(f["rows"] for f in self.shards) != self.rows or
                sum(f["games"] for f in self.shards) != manifest["games"]):
            raise ValueError("Empty or inconsistent dataset")
        prior_end = 0
        for f in self.shards:
            if (f["part"] != part or f["plan"] not in accepted_plans or f["file"] != f'chunk-{f["start"]:07d}.swg'
                    or not 1 <= f["games"] <= 100 or not 0 < f["bytes"] <= MAX_CHUNK
                    or f["start"] < prior_end or f["start"]+f["games"] > manifest["target"]):
                raise ValueError("Unexpected or duplicate chunk")
            prior_end = f["start"] + f["games"]

        self.failures = manifest.get("quarantine", [])
        self.quarantine = sorted(f["index"] for f in self.failures)
        if self.quarantine:
            if (part != "train" or len(self.quarantine) != len(set(self.quarantine)) or
                    any(f["part"] != part or f["plan"] not in accepted_plans or not f["error"] or
                        not 0 <= f["index"] < self.target or
                        any(sh["start"] <= f["index"] < sh["start"]+sh["games"] for sh in self.shards)
                        for f in manifest["quarantine"])):
                raise ValueError("Invalid training exclusion")
        self.admit = None
        self.selection = None
        self.lengths = {f["start"]: f["rows"] for f in self.shards}
        if self.games < self.target:
            elapsed = time.time()*1000 >= run_meta["deadline"]-30_000
            time_limited = manifest.get("timeLimited", False) and elapsed
            if (not allow_partial or part != "train" or not (time_limited or self.quarantine)):
                raise ValueError("Incomplete cohort. A constrained partial-cohort audit is required")
            if not time_limited:
                missing = set(range(self.target))
                for f in self.shards:
                    missing.difference_update(range(f["start"], f["start"]+f["games"]))
                if not {i//10 for i in missing} <= {i//10 for i in self.quarantine}:
                    raise ValueError("Unexplained gap outside excluded training blocks")
            if not audit:
                self.select_blocks()

    def select_blocks(self):
        # The independent audit compared *each* present record to a newly
        # regenerated plan. Keep all and only complete ten-game source blocks.
        raw = checked(self.directory/"selection.json")
        selection = json.loads(raw)
        if (selection.get("excluded", []) != self.quarantine or
                selection["manifest"] != self.hash or selection["plan"] != self.plan or
                selection["schedule"] != self.info["audit"]["scheduleHash"]):
            raise ValueError("Mismatched partial cohort audit")
        lengths = {int(k): n for k,n in selection["lengths"].items()}
        observed = {i for f in self.shards for i in range(f["start"], f["start"]+f["games"])}
        if set(lengths) != observed or sum(lengths.values()) != self.rows:
            raise ValueError("Mismatched partial game list")
        self.admit = complete_blocks(observed, self.target)
        self.lengths = {f["start"]: sum(lengths[i] for i in range(f["start"], f["start"]+f["games"])
                                        if i in self.admit) for f in self.shards}
        self.games = len(self.admit)
        self.rows = sum(self.lengths.values())
        self.selection = sha256(raw).hexdigest()

    def members(self, f):
        data = checked(self.directory/f["file"])
        if len(data) != f["bytes"] or sha256(data).hexdigest() != f["sha256"]:
            raise ValueError(f'Corrupt {f["file"]}')
        at = 0
        for index in range(f["start"], f["start"]+f["games"]):
            size, = LENGTH.unpack_from(data, at)
            at += 4
            chunk = gzip.decompress(data[at:at+size])
            at += size
            yield index, chunk
        if at != len(data):
            raise ValueError("Chunk framing mismatch")

    def load(self, f):
        rows = [r for i, raw in self.members(f) if self.admit is None or i in self.admit
                for r in decode(raw, self.part, i, self.width, expected_version=self.info["version"])]
        if len(rows) != self.lengths[f["start"]]:
            raise ValueError("Chunk row count mismatch")
        return rows

    def steps(self, batch):
        return sum((self.lengths[f["start"]] + batch - 1)//batch for f in self.shards)

    def batches(self, batch, epoch=0, seed=0, skip=0):
        """Shuffle shards, then length-bucket and shuffle minibatches within each chunk.

        Independent RNG streams per chunk let a resumed epoch bypass completed files.
        """
        return mixed_batches([self], batch, epoch, seed, skip)


def mixed_batches(datasets, batch, epoch, seed, skip):
    chunks = [(d, f) for d in datasets for f in d.shards]
    random.Random(f"{seed}-{epoch}").shuffle(chunks)
    for data, f in chunks:
        steps = (data.lengths[f["start"]] + batch - 1)//batch
        if skip >= steps:
            skip -= steps
            continue
        rows = data.load(f)
        salt = "" if len(datasets) == 1 else "-" + data.plan
        rng = random.Random(f'{seed}-{epoch}-{f["start"]}{salt}')
        rng.shuffle(rows)
        rows.sort(key=lambda r: (len(r.position.entities)//6, len(r.position.actions)))
        order = list(range(0, len(rows), batch))
        rng.shuffle(order)
        for i in order[skip:]:
            yield rows[i:i+batch]
        skip = 0
        del rows
    if skip:
        raise ValueError("Bad resume index")


class Replay:
    """Interleave checked training chunks, retaining just one decoded chunk in RAM."""
    text = selection = None

    def __init__(self, runs, validation):
        if not 1 <= len(runs) <= 5 or len(set(runs)) != len(runs) or set(validation) != set(VALIDATION):
            raise ValueError("Invalid replay window")
        self.datasets = [Dataset(run, "A") for run in runs]
        self.games = sum(d.games for d in self.datasets)
        self.rows = sum(d.rows for d in self.datasets)
        self.hash = sha256("".join(d.hash for d in self.datasets).encode()).hexdigest()
        self.plan = sha256("".join(d.plan for d in self.datasets).encode()).hexdigest()
        pins = self.datasets[-1].info["audit"]
        for data in [*self.datasets, *validation.values()]:
            if any(data.info["audit"][k] != pins[k] for k in ("trainHash", "seenHash", "unseenHash", "held")):
                raise ValueError("Mixed development partitions")
        if any(d.info["teacher"] != "expert-v1" or d.info["text"] is not None
               or d.quarantine or d.games != d.target for d in self.datasets):
            raise ValueError("Only complete AST-only expert runs are allowed")
        if len({d.info.get("version") for d in self.datasets}) != 1:
            raise ValueError("Mixed replay policy versions")
        generations = [d.info["league"]["generation"] for d in self.datasets]
        if generations != list(range(generations[-1]-len(runs)+1, generations[-1]+1)):
            raise ValueError("Nonconsecutive replay window")
        self.current = self.datasets[-1].info["league"]["current"]

    def steps(self, batch):
        return sum(d.steps(batch) for d in self.datasets)

    def batches(self, batch, epoch=0, seed=0, skip=0):
        return mixed_batches(self.datasets, batch, epoch, seed, skip)


def tensors(rows, variant):
    inputs = collate([r.position for r in rows], variant)
    pi = np.zeros(inputs[2].shape[:2], np.float32)
    wdl = np.empty(len(rows), np.int64)
    aux = np.empty((len(rows), 3), np.float32)
    for i, (_, t) in enumerate(rows):
        pi[i, :len(t["pi"])] = t["pi"]
        wdl[i] = 1-t["z"]
        aux[i] = (t["delta"][0]/10, t["delta"][1]/10, t["remaining"]/80)
    return inputs, tuple(map(torch.from_numpy, (pi, wdl, aux)))
