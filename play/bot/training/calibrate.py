"""Compare one fixed opening prior with the selected AST checkpoint. Never refit."""
import argparse
import json

import torch

from calibration import criterion, measure
from export import restore, snapshot
from model import CardNet, OPENING_PRIOR
from positions import STORE
from shards import Dataset, VALIDATION, name
from train import atomic_checkpoint


def improves(before, after):
    return criterion(after) < criterion(before) and all(
        after[p][group]["brier"] < before[p][group]["brier"]
        for p in VALIDATION for group in ("all", "setup-resource"))


def compare(run, source, output):
    parent = STORE/"models"/name(source)/"latest.pt"
    out = STORE/"models"/name(output)
    if out.resolve() != out or out.exists() or parent.resolve() != parent:
        raise ValueError("Use a new local calibration directory")
    data, pin = snapshot(parent)
    model = CardNet("A")
    restore(model, data, None)
    if not data.get("validation") or model.opening_prior or not data.get("complete"):
        raise ValueError("Expected an uncalibrated validation-selected AST model")
    before = data["best"]["metrics"]
    model.opening_prior = True
    after = {}
    for part in VALIDATION:
        cohort = Dataset(run, "A", part)
        if cohort.hash != data["validation"][part]:
            raise ValueError("Wrong validation cohort")
        after[part] = measure(model, cohort, torch.device("cpu"))
    keep = improves(before, after)
    if keep:
        # A separate artifact serves the selected weights. The parent's last
        # training step, optimizer and RNG state stay available for inspection.
        out.mkdir()
        for key in ("optimizer", "rng", "cuda_rng", "totals"):
            data.pop(key, None)
        data.update(parent=pin, inferenceOnly=True, openingPrior=OPENING_PRIOR, model=data["best"]["model"])
        data["best"].update(score=criterion(after), metrics=after)
        atomic_checkpoint(out/"latest.pt", data)
    return dict(parent=pin, prior=OPENING_PRIOR, kept=keep, selected=output if keep else source,
                before=before, after=after)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", required=True)
    parser.add_argument("--a", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--threads", type=int, default=6)
    args = parser.parse_args()
    if not 1 <= args.threads <= 8:
        raise ValueError("Invalid thread count")
    torch.set_num_threads(args.threads)
    torch.set_num_interop_threads(1)
    print(json.dumps(compare(args.run, args.a, args.name), allow_nan=False))
