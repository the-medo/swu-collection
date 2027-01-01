"""Pre-training audit of completed shards, their split and the scheduled games."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import subprocess

import numpy as np

from shards import Dataset, VALIDATION, complete_blocks, decode, kinds, labels, policy_agreement


def digest(data):
    return hashlib.sha256(json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def policy_counts(data):
    """Read the exact admitted cohort without rewriting its audit or selection."""
    counts = defaultdict(Counter)
    for chunk in data.shards:
        for _, row in data.load(chunk):
            c = counts[kinds(row)]
            c["rows"] += 1
            agreement = policy_agreement(row)
            mismatch = agreement != "agree"
            if not row["visits"]:
                c["unsearchedDisagree"] += mismatch
                continue
            pi = row["pi"]
            top = max(pi)
            c["searched"] += 1
            c["visitDisagree"] += policy_agreement(row, raw_visits=True) != "agree"
            c["disagree"] += mismatch
            c["strict"] += agreement == "strict"
            c["tiedMax"] += pi.count(top) > 1
            c["oneHot"] += top == 1
            c["entropy"] -= sum(p*math.log(p) for p in pi if p > 0)
    for c in counts.values():
        if c["searched"]:
            c["entropy"] /= c["searched"]
            c["share"] = c["disagree"]/c["searched"]
    return dict(games=data.games, rows=data.rows, manifest=data.hash, selection=data.selection, kinds=counts)


def verify_mix(rows):
    sizes, pending = [], None
    for row in rows:
        cap = row["cap"]
        if not cap:
            continue
        if pending is not None and pending != cap:
            raise ValueError("A shortcut consumed a reserved search cap")
        if row["visits"]:
            sizes.append(cap >= 96)
            pending = None
        else:
            pending = cap
    for i in range(0, len(sizes), 4):
        block = sizes[i:i+4]
        if sum(block) > 1 or (len(block) == 4 and sum(block) != 1):
            raise ValueError("Invalid fast/full playout mix")


def audit(run, allow_partial=False, excluded=(), *, expert=False):
    if expert and (allow_partial or excluded):
        raise ValueError("Expert replay requires a complete generation")
    report = {}
    observed, indices, lengths = [], [], {}
    per_game, terminals = {}, {}
    opponents, caps, searches = [], Counter(), Counter()
    hidden = 0
    for part in (("train",) if expert else ("train", *VALIDATION)):
        data = Dataset(run, "A", part, allow_partial=allow_partial, audit=True)
        if part == "train":
            train = data
            if expert != (train.info.get("teacher") == "expert-v1"):
                raise ValueError("Wrong generation type")
            if expert and (train.info["text"] is not None or train.info["validation"]):
                raise ValueError("Expected AST-only expert generation")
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
                if expert:
                    verify_mix(meta["rows"])
                    opponents.append([meta["opponent"][k] for k in ("seat", "pool", "name", "pin")])
                    if not 0 < meta["audited"] <= len(meta["rows"]):
                        raise ValueError("Missing hidden-information checks")
                    hidden += meta["audited"]
                a, b = meta["decks"]
                actual.append(index)
                if part == "train":
                    lengths[index] = len(meta["rows"])
                    per_game[index] = Counter()
                    terminals[index] = meta["result"]["winner"] or "draw"
                games.append([a, b, meta["seed"], meta["sources"]])
                origins.update(meta["sources"])
                outcomes[meta["result"]["winner"] or "draw"] += 1
                for pos, t in decode(raw, part, index, data.width, expected_version=data.info["version"]):
                    if not all(np.isfinite(x).all() for x in (pos.entities, pos.actions, pos.picks)):
                        raise ValueError("Nonfinite training inputs")
                    if not (pos.entities[:, 0] == 1).all() or not (pos.actions[:, 0] == 1).all():
                        raise ValueError("Unexpected padding in source data")
                    label = kinds(t)
                    decisions[label] += 1
                    if t["visits"]:
                        visits[label] += 1
                    if expert and t["cap"]:
                        size = "fast" if t["cap"] < 96 else "full"
                        caps[size] += 1
                        if t["visits"]:
                            searches[size] += 1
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
    if expert:
        pools = Counter(o[1] for o in opponents)
        blocks = len(opponents)//10
        if (not complete or len(opponents) != blocks*10 or
                pools != dict(latest=6*blocks, past=3*blocks, anchor=blocks) or
                digest(opponents) != train.info["opponents"] or
                not searches["full"] or not searches["fast"] or
                hidden != sum(f["audited"] for f in train.shards)):
            raise ValueError("Expert league, audit or search mismatch")
        observed.extend([[], []])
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
    if expert:
        result.update(pools=pools, caps=caps, searched=searches, hidden=hidden,
                      opponents=digest(opponents), generation=train.info["league"]["generation"])
        if train.previous_plans:
            result["previousPlans"] = train.previous_plans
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


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", required=True)
    parser.add_argument("--allow-partial", action="store_true")
    parser.add_argument("--expert", action="store_true")
    parser.add_argument("--policy-only", action="store_true",
                        help="Read target diagnostics on the admitted cohort, without changing its selection")
    parser.add_argument("--exclude-failed", type=lambda s: [int(k) for k in s.split(",")], default=[])
    args = parser.parse_args(argv)
    if args.policy_only:
        if args.exclude_failed or (args.expert and args.allow_partial):
            parser.error("Policy diagnostics require an already audited cohort")
        parts = ("train",) if args.expert else ("train", *VALIDATION)
        datasets = {p: Dataset(args.run, "A", p, allow_partial=args.allow_partial) for p in parts}
        train = datasets["train"]
        if (args.expert != (train.info.get("teacher") == "expert-v1")
                or any(d.plan != train.plan for d in datasets.values())):
            parser.error("Wrong policy cohort")
        print(json.dumps({p: policy_counts(d) for p, d in datasets.items()}, allow_nan=False))
    else:
        print(json.dumps(audit(args.run, args.allow_partial, args.exclude_failed, expert=args.expert)))


if __name__ == "__main__":
    main()
