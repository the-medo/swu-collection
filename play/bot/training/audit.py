"""Pre-training audit of completed shards, their split and the scheduled games."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import subprocess

import numpy as np

from shards import Dataset, VALIDATION, complete_blocks, decode, kinds, labels


def digest(data):
    return hashlib.sha256(json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def audit(run, allow_partial=False, excluded=()):
    report = {}
    observed, indices, lengths = [], [], {}
    per_game, terminals = {}, {}
    for part in ("train", *VALIDATION):
        data = Dataset(run, "A", part, allow_partial=allow_partial, audit=True)
        if part == "train":
            train = data
            if sorted(excluded) != train.quarantine:
                raise ValueError("Acknowledge every failed train index with --exclude-failed")
        actual = []
        origins, outcomes, decisions, visits = Counter(), Counter(), Counter(), Counter()
        forced = unseen = sampled = 0
        games = []
        for f in data.shards:
            n = 0
            for index, raw in data.members(f):
                meta, _ = labels(raw)
                a, b = meta["decks"]
                actual.append(index)
                if part == "train":
                    lengths[index] = len(meta["rows"])
                    per_game[index] = Counter()
                    terminals[index] = meta["result"]["winner"] or "draw"
                games.append([a, b, meta["seed"], meta["sources"]])
                origins.update(meta["sources"])
                outcomes[meta["result"]["winner"] or "draw"] += 1
                for pos, t in decode(raw, part, index, data.width):
                    if not all(np.isfinite(x).all() for x in (pos.entities, pos.actions, pos.picks)):
                        raise ValueError("Nonfinite training inputs")
                    if not (pos.entities[:, 0] == 1).all() or not (pos.actions[:, 0] == 1).all():
                        raise ValueError("Unexpected padding in source data")
                    label = kinds(t)
                    decisions[label] += 1
                    if t["visits"]:
                        visits[label] += 1
                    if part == "train":
                        counts = per_game[index]
                        counts[label] += 1
                        if t["visits"]:
                            counts[label+"/puct"] += 1
                        if t["forced"]:
                            counts["forced"] += 1
                        if t["teacher"] != t["played"]:
                            counts["sampled"] += 1
                    forced += t["forced"]
                    unseen += t["unseen"]
                    sampled += t["teacher"] != t["played"]
                    n += 1
            if n != f["rows"]:
                raise ValueError("Incorrect chunk row count")
        expected = {**decisions, **{k+"/puct": v for k, v in visits.items()}}
        for key, count in (("forced", forced), ("unseen", unseen), ("sampled", sampled)):
            if count:
                expected[key] = count
        if (expected != data.counts or len(games) != data.games or sum(decisions.values()) != data.rows
                or (sampled and part != "train")):
            raise ValueError("Label counters or validation policy mismatch")
        if not observed:
            plan, pin = data.plan, data.info["audit"]
        if data.plan != plan:
            raise ValueError("Mixed schedules")
        observed.append(games)
        indices.append(actual)
        report[part] = dict(manifest=data.hash, games=data.games, rows=data.rows, target=data.target,
                            sources=origins, outcomes=outcomes, counts=expected, shards=len(data.shards))
    complete = all(r["games"] == r["target"] for r in report.values())
    schedule = digest(observed)
    if not complete:
        # A partial digest cannot attest to the intended list at a missing index.
        # Regenerate the requested plan from the pinned development partitions.
        command = ["bun", "--no-env-file", str(Path(__file__).with_name("mix.ts")),
                   *(str(train.info[k]) for k in ("seed", "train", "validation"))]
        expected = json.loads(subprocess.check_output(command))
        schedule = digest(expected)
        if any(f["seed"] != expected[0][f["index"]][2] for f in train.failures):
            raise ValueError("Wrong excluded chance seed")
        if [[m[i] for i in ids] for m, ids in zip(expected, indices)] != observed:
            raise ValueError("Unmatched partial cohort")
    if schedule != pin["scheduleHash"]:
        raise ValueError("Played deck IDs, seeds or origins differ from plan")
    result = dict(plan=plan, complete=complete, schedule=schedule, partitions=report)
    if not complete:
        keep = complete_blocks(set(lengths), train.target)
        origins = Counter(x for i in sorted(keep) for x in expected[0][i][3])
        blocks = len(keep) // 10
        if origins != dict(tournament=10*blocks, mutated=5*blocks, synergy=3*blocks, random=2*blocks):
            raise ValueError("Invalid source mix")
        selection = dict(manifest=train.hash, plan=plan, schedule=schedule, lengths=lengths,
                         excluded=train.quarantine)
        file = train.directory/"selection.json"
        tmp = file.with_suffix(".tmp")
        tmp.write_text(json.dumps(selection, separators=(",", ":"))+"\n")
        tmp.replace(file)
        admitted = Dataset(run, "A", allow_partial=True)
        used = Counter()
        for i in sorted(admitted.admit):
            used.update(per_game[i])
        result["admitted"] = dict(games=admitted.games, rows=admitted.rows, selection=admitted.selection,
                                  counts=used, outcomes=Counter(terminals[i] for i in admitted.admit),
                                  sources=origins, quarantined=train.quarantine,
                                  missing=sorted(set(range(train.target))-set(lengths)))
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", required=True)
    parser.add_argument("--allow-partial", action="store_true")
    parser.add_argument("--exclude-failed", type=lambda s: [int(k) for k in s.split(",")], default=[])
    args = parser.parse_args()
    print(json.dumps(audit(args.run, args.allow_partial, args.exclude_failed)))
