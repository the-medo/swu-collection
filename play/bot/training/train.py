"""Bounded supervised learner for the PUCT teacher. Resume includes optimizer and next batch."""
from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import signal
import subprocess
import time

import torch
from torch.nn import functional as F

from model import CardNet, ARCH
from positions import LAYOUT, STORE
from shards import Dataset, name, tensors, VALIDATION
from calibration import criterion, measure

SEED = 15327
LIMIT = 40_000_000_000
STOP = False


def stop(*_):
    global STOP
    STOP = True


def usage():
    # A concurrent rename can interrupt a scan. Discard its partial result.
    for _ in range(3):
        scan = subprocess.run(["du", "-sk", "--", str(STORE)], capture_output=True)
        if scan.returncode == 0:
            return int(scan.stdout.split()[0])*1024
    raise RuntimeError("Cannot measure artifact usage")


def atomic_checkpoint(path, state):
    used = usage()
    if used + 64_000_000 >= LIMIT or shutil.disk_usage(STORE).free < 64_000_000:
        raise ValueError("Checkpoint quota exceeded")
    tmp = path.with_suffix(".tmp")
    with tmp.open("wb") as file:
        torch.save(state, file)
        file.flush()
        os.fsync(file.fileno())
    os.replace(tmp, path)
    directory = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def learning_rate(i, steps, peak):
    warmup = max(1, round(steps*.04))
    if i < warmup:
        return peak*(i+1)/warmup
    fraction = (i-warmup)/max(1, steps-1-warmup)
    return peak*(.06 + .94*(1+math.cos(math.pi*fraction))/2)


def value_target(rows, outcomes, blend, smoothing):
    """Teacher Q is signed from the chooser's seat. Zero Q is even odds.

    Q alone carries no estimate of the draw rate. Keep actual draws in the
    terminal term and do not invent a draw whenever the teacher is unsure.
    """
    hard = F.one_hot(outcomes, 3).float()
    searched = torch.tensor([r.target["visits"] > 0 for r in rows])
    q = torch.tensor([r.target["q"] if r.target["visits"] else 0. for r in rows],
                     dtype=torch.float32)
    teacher = torch.stack(((1+q)/2, torch.zeros_like(q), (1-q)/2), dim=1)
    mixed = hard.lerp(teacher, searched[:, None].float()*blend)
    return (1-smoothing)*mixed + smoothing/3


def loss_for(outputs, targets):
    policy, value, aux = outputs
    pi, z, delta = targets
    ce = -(pi*F.log_softmax(policy.float(), dim=1)).sum(1)
    # A singleton offer cannot train the policy. Keep its value and aux targets.
    # BF16 represents the -10000 padding sentinel as -9984.
    active = (policy > -5000).sum(1) > 1
    p = (active * ce).sum()/active.sum().clamp_min(1)
    v = F.cross_entropy(value.float(), z)
    a = F.smooth_l1_loss(aux.float(), delta)
    return p + .5*v + .15*a, torch.stack((p, v, a)).detach()


def freeze_for_policy(model, initial, dataset, validation):
    """Keep the exact selected value function, including its shared encoder."""
    from export import restore
    if (model.variant != "A" or not validation or not initial.get("complete")
            or initial.get("policyParent") or initial.get("dataset") != dataset.hash
            or initial.get("plan") != dataset.plan or initial.get("selection") != dataset.selection
            or initial.get("validation") != {p: d.hash for p, d in validation.items()}):
        raise ValueError("Policy refinement requires the same AST training and validation cohorts")
    restore(model, initial, None)
    model.requires_grad_(False)
    model.policy.requires_grad_(True)


def improved_policy(reference, best):
    """Only serve a refinement that beats its pinned parent on both cohorts."""
    if not best or best["score"] >= reference["score"]:
        return False
    for part in VALIDATION:
        prev, cur = (m["metrics"][part]["all"] for m in (reference, best))
        if not (cur["ce"] < prev["ce"] and cur["top1"] > prev["top1"] and
                math.isclose(cur["brier"], prev["brier"], abs_tol=1e-6)):
            return False
    return True


def train(args):
    started = time.monotonic()
    blend = getattr(args, "blend", .3)
    smoothing = getattr(args, "smoothing", .02)
    decay = getattr(args, "weight_decay", .03)
    patience = getattr(args, "patience", 2)
    if not (1 <= args.threads <= 8 and 0 < args.minutes <= 120 and 0 < args.batch <= 1024
            and 0 < args.epochs and 0 < args.lr <= .1 and 0 <= blend <= 1
            and 0 <= smoothing < 1 and 0 <= decay <= 1 and patience >= 1):
        raise ValueError("Invalid learner arguments")
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    device = torch.device(args.device)
    dataset = Dataset(args.run, args.variant, allow_partial=args.allow_partial)
    validation = {}
    if getattr(args, "validation_run", None):
        validation = {p: Dataset(args.validation_run, args.variant, p) for p in VALIDATION}
        if any(data.plan != dataset.plan for data in validation.values()):
            raise ValueError("Wrong validation cohort")
    out = STORE/"models"/name(args.name)
    if out.resolve() != out:
        raise ValueError("Unexpected output symlink")
    out.mkdir(exist_ok=True, parents=True)
    file = out/"latest.pt"
    log = out/"history.jsonl"
    if file.exists() != args.resume:
        raise ValueError("Use --resume only with an existing learner checkpoint")
    model = CardNet(args.variant).to(device)
    refine = getattr(args, "policy_from", None)
    if refine:
        from export import snapshot
        initial, parent = snapshot(STORE/"models"/name(refine)/"latest.pt")
        freeze_for_policy(model, initial, dataset, validation)
        blend, smoothing = initial["blend"], initial["smoothing"]
        reference = {k: initial["best"][k] for k in ("score", "metrics")}
        del initial
    optimizer = torch.optim.AdamW((p for p in model.parameters() if p.requires_grad),
                                  lr=args.lr, weight_decay=decay, foreach=True)
    per_epoch = dataset.steps(args.batch)
    steps = args.epochs*per_epoch
    config = dict(arch=ARCH, layout=LAYOUT, variant=args.variant, text=dataset.text,
                  dataset=dataset.hash, plan=dataset.plan, selection=dataset.selection, seed=args.seed, batch=args.batch,
                  lr=args.lr, epochs=args.epochs, steps=steps, loss="policy+.5*soft-wdl+.15*aux",
                  blend=blend, smoothing=smoothing, decay=decay, patience=patience,
                  validation={p: d.hash for p, d in validation.items()})
    if refine:
        from model import OPENING_PRIOR
        config.update(policyParent=parent, loss="frozen-encoder-policy",
                      openingPrior=OPENING_PRIOR if model.opening_prior else None)
    def record(event, **values):
        entry = json.dumps(dict(event=event, **values), allow_nan=False)
        with log.open("a") as outlog:
            outlog.write(entry + "\n")
        print(entry, flush=True)

    step = 0
    elapsed = 0.
    best = None
    complete = False
    totals = torch.zeros(3, dtype=torch.float64, device=device)
    if args.resume:
        if file.resolve() != file:
            raise ValueError("Refusing linked checkpoint")
        saved = torch.load(file, map_location="cpu", weights_only=True)
        if saved.get("inferenceOnly") or any(saved.get(key) != value for key, value in config.items()):
            raise ValueError("Incompatible learner configuration, partition or objective")
        model.load_state_dict(saved["model"])
        optimizer.load_state_dict(saved["optimizer"])
        torch.set_rng_state(saved["rng"])
        if device.type == "cuda" and saved["cuda_rng"] is not None:
            torch.cuda.set_rng_state(saved["cuda_rng"])
        step, elapsed = saved["step"], saved["elapsed"]
        best, complete = saved["best"], saved["complete"]
        totals.copy_(saved["totals"])
        del saved
    record("resume" if args.resume else "start", config=config, device=str(device),
           threads=args.threads, games=dataset.games, rows=dataset.rows, step=step, elapsed=elapsed,
           parameters=sum(p.numel() for p in model.parameters()))
    def seconds():
        return elapsed + time.monotonic()-started

    def save():
        selection = dict(policyBaseline=reference, policyAccepted=complete and improved_policy(reference, best)) if refine else {}
        atomic_checkpoint(file, dict(**config, step=step, elapsed=seconds(), totals=totals,
                          best=best, complete=complete, **selection,
                          model=model.state_dict(), optimizer=optimizer.state_dict(),
                          rng=torch.get_rng_state(),
                          cuda_rng=torch.cuda.get_rng_state() if device.type == "cuda" else None))

    def expired():
        return (STOP or seconds() >= args.minutes*60-10 or
                (args.stop_after is not None and step >= args.stop_after))

    model.train()
    if complete:
        record("already-complete", step=step, elapsed=elapsed)
        return
    last = seconds()
    for epoch in range(step//per_epoch, args.epochs):
        for rows in dataset.batches(args.batch, epoch, args.seed, step%per_epoch):
            if expired():
                save()
                record("paused", step=step, elapsed=seconds())
                return
            x, (pi, hard, aux) = tensors(rows, args.variant)
            y = pi, value_target(rows, hard, blend, smoothing), aux
            x = tuple(t.to(device) for t in x)
            y = tuple(t.to(device) for t in y)
            lr = learning_rate(step, steps, args.lr)
            optimizer.param_groups[0]["lr"] = lr
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast(device_type=device.type, dtype=torch.bfloat16,
                                enabled=device.type == "cuda" and torch.cuda.is_bf16_supported()):
                outputs = model(*x)
            loss, terms = loss_for(outputs, y)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1., error_if_nonfinite=True)
            optimizer.step()
            totals += terms
            step += 1
            if step % per_epoch and seconds()-last >= 150:
                save()
                last = seconds()
                record("progress", step=step, lr=lr, elapsed=last, losses=(totals/(step%per_epoch)).tolist())
        if step != (epoch+1)*per_epoch:
            raise ValueError("Unexpected batch count")
        metrics = {part: measure(model, data, device) for part, data in validation.items()}
        score = criterion(metrics) if metrics else None
        if score is not None and (best is None or score < best["score"]):
            best = dict(epoch=epoch+1, step=step, score=score, metrics=metrics,
                        model={k: v.detach().to("cpu", copy=True) for k, v in model.state_dict().items()})
        stale = epoch+1-best["epoch"] if best else 0
        complete = step == steps or stale >= patience
        record("epoch", step=step, epoch=epoch+1, elapsed=seconds(), lr=lr,
               losses=(totals/per_epoch).tolist(), validation=metrics, score=score,
               selected=best["epoch"] if best else None, stale=stale)
        totals.zero_()
        save()
        last = seconds()
        if complete:
            break
    record("complete", step=step, elapsed=seconds(), earlyStop=step < steps,
           selected=best["epoch"] if best else None,
           **(dict(policyAccepted=improved_policy(reference, best), policyParent=parent) if refine else {}))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("variant", choices=["A","B"])
    parser.add_argument("--run", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--device", choices=["cpu","cuda"], default="cpu")
    parser.add_argument("--threads", type=int, default=6)
    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--batch", type=int, default=128)
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument("--lr", type=float, default=.0005)
    parser.add_argument("--blend", type=float, default=.3, help="teacher Q mass on searched rows")
    parser.add_argument("--smoothing", type=float, default=.02)
    parser.add_argument("--weight-decay", type=float, default=.03)
    parser.add_argument("--patience", type=int, default=2)
    parser.add_argument("--minutes", type=float, default=118)
    parser.add_argument("--stop-after", type=int, help="pause after this many total optimizer steps")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--policy-from", help="AST checkpoint with the same cohorts. Freeze every non-policy weight")
    parser.add_argument("--allow-partial", action="store_true", help="use audited complete ten-game blocks from a timed cut")
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    torch.set_num_interop_threads(1)
    args = parser.parse_args()
    args.validation_run = args.run
    train(args)


if __name__ == "__main__":
    main()
