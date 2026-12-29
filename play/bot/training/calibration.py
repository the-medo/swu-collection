"""Development-only checkpoint selection on the two frozen validation cohorts."""
from collections import defaultdict

import numpy as np
import torch

from shards import VALIDATION, kinds, policy_agreement, tensors


def summarize(values):
    rows = np.concatenate(values)
    target, prediction, top1, ce, brier, value_ce, teacher_ce = rows.T
    score = np.clip((prediction + 1.) / 2., 0, 1)
    buckets = np.minimum((score * 10).astype(int), 9)
    error = np.bincount(buckets, weights=score - (target+1.)/2.)
    return dict(rows=len(rows), correct=int(top1.sum()), brier=float(brier.mean()),
                ce=float(ce.mean()), teacherCe=float(teacher_ce.mean()),
                valueCe=float(value_ce.mean()), ece=float(abs(error).sum()/len(rows)),
                mse=float(((target-prediction)**2).mean()), top1=float(top1.mean()))


@torch.inference_mode()
def measure(model, data, device):
    if data.part not in VALIDATION:
        raise ValueError("Checkpoint selection requires development data")
    groups = defaultdict(list)
    training = model.training
    model.eval()
    try:
        for batch in data.batches(128):
            rows = [r for r in batch if not r.target["forced"] and len(r.target["pi"]) > 1]
            if not rows:
                continue
            x, (pi, wdl, _) = tensors(rows, data.variant)
            logits, value = model(*(t.to(device) for t in x))
            logp = logits.cpu().double().log_softmax(1)
            logv = value.cpu().double().log_softmax(1)
            prob = logv.exp()
            target = torch.nn.functional.one_hot(wdl, 3)
            teacher = torch.tensor([r.target["teacher"] for r in rows])
            metrics = torch.stack((1-wdl, prob[:, 0]-prob[:, 2], logits.cpu().argmax(1) == teacher,
                                   -(pi*logp).sum(1), (prob-target).square().sum(1),
                                   -(target*logv).sum(1),
                                   -logp.gather(1, teacher[:, None]).squeeze(1)), dim=1).numpy()
            groups["all"].append(metrics)
            labels = np.asarray([kinds(r.target) for r in rows])
            for label in ("setup-resource", "regroup-resource", "mulligan", "action"):
                if (labels == label).any():
                    groups[label].append(metrics[labels == label])
            # Version 2 always aligns pi to the teacher. The original counts
            # still identify the positions where visits and selection diverge.
            matches = np.asarray([policy_agreement(t) if t["visits"] else "" for _, t in rows])
            visits = np.asarray([policy_agreement(t, raw_visits=True) if t["visits"] else ""
                                 for _, t in rows])
            strict, tied = matches == "strict", matches == "tiedDisagree"
            for label, mask in (("agree", matches == "agree"), ("disagree", strict | tied),
                                ("strict", strict), ("tiedDisagree", tied),
                                ("visitAgree", visits == "agree"),
                                ("visitDisagree", (visits != "") & (visits != "agree"))):
                if mask.any():
                    groups[label].append(metrics[mask])
                    for kind in ("action", "setup-resource", "regroup-resource"):
                        subset = mask & (labels == kind)
                        if subset.any():
                            groups[kind + "/" + label].append(metrics[subset])
    finally:
        model.train(training)
    if not groups:
        raise ValueError("Empty validation cohort")
    return {key: summarize(values) for key, values in groups.items()}


def criterion(metrics):
    # Equal weight by split. Setup has few rows but drives the opening.
    if set(metrics) != set(VALIDATION):
        raise ValueError("Both development splits are required")
    total = 0.
    for groups in metrics.values():
        all_rows = groups["all"]
        total += (.9*all_rows["brier"] + .1*groups["setup-resource"]["brier"] +
                  .2*all_rows["valueCe"] + .25*all_rows["ce"])
    if not np.isfinite(total):
        raise ValueError("Nonfinite validation loss")
    return total/len(metrics)
