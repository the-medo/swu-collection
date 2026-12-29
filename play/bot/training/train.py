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
from shards import Dataset, name, tensors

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


def train(args):
    started = time.monotonic()
    if not (1 <= args.threads <= 8 and 0 < args.minutes <= 120 and 0 < args.batch <= 1024
            and 0 < args.epochs and 0 < args.lr <= .1):
        raise ValueError("Invalid learner arguments")
    torch.set_num_threads(args.threads)
    torch.manual_seed(args.seed)
    device = torch.device(args.device)
    dataset = Dataset(args.run, args.variant, allow_partial=args.allow_partial)
    out = STORE/"models"/name(args.name)
    if out.resolve() != out:
        raise ValueError("Unexpected output symlink")
    out.mkdir(exist_ok=True, parents=True)
    file = out/"latest.pt"
    log = out/"history.jsonl"
    if file.exists() != args.resume:
        raise ValueError("Use --resume only with an existing learner checkpoint")
    model = CardNet(args.variant).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=.01, foreach=True)
    per_epoch = dataset.steps(args.batch)
    steps = args.epochs*per_epoch
    config = dict(arch=ARCH, layout=LAYOUT, variant=args.variant, text=dataset.text,
                  dataset=dataset.hash, plan=dataset.plan, selection=dataset.selection, seed=args.seed, batch=args.batch,
                  lr=args.lr, epochs=args.epochs, steps=steps, loss="policy+.5*wdl+.15*aux")
    def record(event, **values):
        entry = json.dumps(dict(event=event, **values), allow_nan=False)
        with log.open("a") as outlog:
            outlog.write(entry + "\n")
        print(entry, flush=True)

    step = 0
    elapsed = 0.
    totals = torch.zeros(3, dtype=torch.float64, device=device)
    if args.resume:
        if file.resolve() != file:
            raise ValueError("Refusing linked checkpoint")
        saved = torch.load(file, map_location="cpu", weights_only=True)
        if any(saved.get(key) != value for key, value in config.items()):
            raise ValueError("Incompatible learner configuration, partition or objective")
        model.load_state_dict(saved["model"])
        optimizer.load_state_dict(saved["optimizer"])
        torch.set_rng_state(saved["rng"])
        if device.type == "cuda" and saved["cuda_rng"] is not None:
            torch.cuda.set_rng_state(saved["cuda_rng"])
        step, elapsed = saved["step"], saved["elapsed"]
        totals.copy_(saved["totals"])
        del saved
    record("resume" if args.resume else "start", config=config, device=str(device),
           threads=args.threads, games=dataset.games, rows=dataset.rows, step=step, elapsed=elapsed,
           parameters=sum(p.numel() for p in model.parameters()))
    def seconds():
        return elapsed + time.monotonic()-started

    def save():
        atomic_checkpoint(file, dict(**config, step=step, elapsed=seconds(), totals=totals,
                          model=model.state_dict(), optimizer=optimizer.state_dict(),
                          rng=torch.get_rng_state(),
                          cuda_rng=torch.cuda.get_rng_state() if device.type == "cuda" else None))

    def expired():
        return (STOP or seconds() >= args.minutes*60-10 or
                (args.stop_after is not None and step >= args.stop_after))

    model.train()
    last = seconds()
    for epoch in range(step//per_epoch, args.epochs):
        for rows in dataset.batches(args.batch, epoch, args.seed, step%per_epoch):
            if expired():
                save()
                record("paused", step=step, elapsed=seconds())
                return
            x, y = tensors(rows, args.variant)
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
        record("epoch", step=step, epoch=epoch+1, elapsed=seconds(), lr=lr,
               losses=(totals/per_epoch).tolist())
        totals.zero_()
        save()
        last = seconds()
    record("complete", step=step, elapsed=seconds())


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
    parser.add_argument("--minutes", type=float, default=118)
    parser.add_argument("--stop-after", type=int, help="pause after this many total optimizer steps")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--allow-partial", action="store_true", help="use audited complete ten-game blocks from a timed cut")
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    torch.set_num_interop_threads(1)
    train(parser.parse_args())


if __name__ == "__main__":
    main()
