"""Report terminal development metrics for the selected AST model or matched A/B runs."""
import argparse
from collections import defaultdict
import json

import numpy as np
import torch

from export import restore, snapshot
from calibration import criterion, measure
from model import CardNet
from positions import STORE, collate
from shards import Dataset, VALIDATION, kinds, name

METRICS = ("top1", "top3", "ce", "brier", "mse", "visitTop1", "visitTop3")
LABELS = ("action", "setup-resource", "regroup-resource", "mulligan", "initiative")


class Metrics:
    def __init__(self):
        self.by_game = defaultdict(lambda: np.zeros((2, len(METRICS)+1), np.float64))
        self.calibration = np.zeros((2, 10, 3), np.float64)

    def add(self, model, game, row, logits, wdl):
        order = np.argsort(-logits, kind="stable")
        teacher = row["teacher"]
        pi = np.asarray(row["pi"])
        # Use the teacher's own tiebreak among joint visit maxima.
        visits = np.asarray(row.get("counts", pi))
        visit = teacher if visits[teacher] == visits.max() else visits.argmax()
        v = float(wdl[0]-wdl[2])
        z = row["z"]
        target = np.zeros(3)
        target[1-z] = 1
        self.by_game[game][model] += [order[0] == teacher, teacher in order[:3],
                                      -(pi @ logits), ((wdl-target)**2).sum(), (v-z)**2,
                                      order[0] == visit, visit in order[:3], 1]
        estimate = max(0., min(1., (1+v)/2))
        self.calibration[model, min(9, int(10*estimate))] += (estimate, (1+z)/2, 1)

    def result(self):
        games = np.stack([self.by_game[i] for i in sorted(self.by_game)])
        if not np.array_equal(games[:, 0, -1], games[:, 1, -1]):
            raise ValueError("Unpaired positions")
        total = games.sum(0)
        n = int(total[0, -1])
        results = {"games": len(games), "rows": n}
        for j, variant in enumerate(("A", "B")):
            bins = self.calibration[j]
            results[variant] = {**dict(zip(METRICS, (total[j, :-1]/n).tolist())),
                                "ece": float(np.abs(bins[:, 0]-bins[:, 1]).sum()/n),
                                "calibration": [[int(k), int(count), est/count, actual/count]
                                                for k,(est, actual, count) in enumerate(bins) if count]}
        # Resample whole games, including both seats and all dependent choices.
        rng = np.random.default_rng(42)
        delta = games[:, 1, :-1]-games[:, 0, :-1]
        counts = games[:, 0, -1]
        weights = rng.multinomial(len(games), np.full(len(games), 1/len(games)), size=5000)
        draws = (weights @ delta)/(weights @ counts)[:, None]
        ci = np.percentile(draws, (2.5, 97.5), axis=0)
        results["B-A"] = {metric: [float(delta[:, i].sum()/n), *ci[:, i].tolist()]
                          for i, metric in enumerate(METRICS)}
        return results


def validate(run, part, checkpoints):
    datasets = [Dataset(run, v, part) for v in ("A","B")]
    models = []
    for data, state in zip(datasets, checkpoints):
        model = CardNet(data.variant)
        restore(model, state, data.text)
        if (state["plan"] != data.plan or
                (state.get("validation") and state["validation"][part] != data.hash)):
            raise ValueError("Wrong validation cohort")
        models.append(model.eval())
    results = defaultdict(Metrics)
    with torch.inference_mode():
        for rows in datasets[0].batches(128):
            for j, model in enumerate(models):
                policy, value = model(*collate([r.position for r in rows], model.variant))
                logp = policy.log_softmax(1).numpy().astype(np.float64)
                probs = value.softmax(1).numpy().astype(np.float64)
                for i, (_, t) in enumerate(rows):
                    if t["forced"] or len(t["pi"]) < 2:
                        continue
                    label = kinds(t)
                    groups = ["all", label if label in LABELS else "other"]
                    if t["unseen"]:
                        groups.append("held-out-visible")
                    if t["visits"]:
                        groups.append("searched")
                    for key in groups:
                        results[key].add(j, t["game"], t, logp[i, :len(t["pi"])], probs[i])
    return {"partition": part, "file": datasets[0].hash, "plan": datasets[0].plan,
            "records": datasets[0].rows,
            "metrics": {k: results[k].result() for k in sorted(results)}}


def selected(run, checkpoint):
    data, pin = snapshot(checkpoint)
    if not data.get("validation") or not data.get("complete"):
        raise ValueError("Expected a complete validation-selected model")
    model = CardNet("A")
    restore(model, data, None)
    metrics = {}
    for part in VALIDATION:
        cohort = Dataset(run, "A", part)
        if cohort.hash != data["validation"][part]:
            raise ValueError("Wrong validation cohort")
        metrics[part] = measure(model, cohort, torch.device("cpu"))
    return dict(checkpoint=pin, epoch=data["best"]["epoch"], step=data["best"]["step"],
                score=criterion(metrics), validation=metrics)


def matched_steps(config):
    steps = []
    for data in config:
        if data.get("validation"):
            chosen = (data.get("best") or {}).get("step", 0)
            if not data.get("complete") or not 0 < chosen <= data["step"] <= data["steps"]:
                raise ValueError("Incomplete checkpoint selection")
        else:
            chosen = data["step"]
            if not chosen or chosen != data["steps"]:
                raise ValueError("Both learners must complete their training schedules")
        steps.append(chosen)
    keys = ["dataset", "plan", "selection", "layout", "steps", "batch", "epochs", "lr", "seed", "loss"]
    if any(c.get("validation") for c in config):
        keys += ["blend", "smoothing", "decay", "patience", "validation"]
    if any(c.get("openingPrior") for c in config):
        keys.append("openingPrior")
    for key in keys:
        if any(key not in c for c in config) or config[0][key] != config[1][key]:
            raise ValueError(f"The two checkpoints differ in {key}")
    return steps


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", required=True)
    parser.add_argument("--a", required=True)
    other = parser.add_mutually_exclusive_group(required=True)
    other.add_argument("--b")
    other.add_argument("--a-only", action="store_true")
    parser.add_argument("--threads", type=int, default=6)
    args = parser.parse_args()
    if not 1 <= args.threads <= 8:
        raise ValueError("Invalid thread count")
    torch.set_num_threads(args.threads)
    torch.set_num_interop_threads(1)
    if args.a_only:
        directory = STORE/"models"/name(args.a)
        result = selected(args.run, directory/"latest.pt")
        report = json.dumps(result, allow_nan=False)
        (directory/"validation.json").write_text(report+"\n")
        print(report)
        return
    checkpoints = [STORE/"models"/name(v)/"latest.pt" for v in (args.a, args.b)]
    config, pins = zip(*(snapshot(file) for file in checkpoints))
    steps = matched_steps(config)
    output = {"weights": pins, "selectedSteps": steps}
    if steps[0] == steps[1]:
        output["step"] = steps[0]
    for part in VALIDATION:
        output[part] = validate(args.run, part, config)
        print(json.dumps({part: output[part]["metrics"]["all"]}, allow_nan=False))
    path = STORE/"models"/(name(args.run)+"-validation.json")
    path.write_text(json.dumps(output, indent=2, allow_nan=False)+"\n")


if __name__ == "__main__":
    main()
