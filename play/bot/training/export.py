"""Export a checkpoint or a reproducible architecture check. No validation games required."""
import argparse
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import warnings

import numpy as np
import onnx
import onnxruntime as ort
from onnxruntime.quantization import QuantType, quantize_dynamic
import torch

from model import ARCH, CardNet, OPENING_PRIOR
from positions import LAYOUT, STORE, Position, collate, positions

AXES = {"entities": {0: "b", 1: "n"}, "relations": {0: "b", 1: "n", 2: "n"},
        "actions": {0: "b", 1: "a"}, "links": {0: "b", 1: "a"},
        "picks": {0: "b", 1: "a", 2: "n"}, "policy": {0: "b", 1: "a"}, "value": {0: "b"}}


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def snapshot(path):
    # latest.pt can be atomically replaced by a concurrent learner. Bind
    # the digest and loaded tensors to the same immutable byte sequence.
    if path.resolve() != path.absolute():
        raise ValueError("Unexpected linked checkpoint")
    data = path.read_bytes()
    return torch.load(BytesIO(data), weights_only=True, map_location="cpu"), hashlib.sha256(data).hexdigest()


def load_weights(model, path, text_hash):
    return restore(model, snapshot(path)[0], text_hash)


def restore(model, data, text_hash):
    if (data.get("layout") != LAYOUT or data.get("arch") != ARCH or
            data.get("variant") != model.variant or data.get("text") != text_hash):
        raise ValueError("Incompatible checkpoint")
    if data.get("openingPrior") not in (None, OPENING_PRIOR):
        raise ValueError("Unknown value prior")
    if data.get("policyParent") and not data.get("policyAccepted"):
        raise ValueError("Unselected policy refinement. Retain the parent model")
    model.opening_prior = data.get("openingPrior") == OPENING_PRIOR
    best = data.get("best")
    if data.get("validation") and (not data.get("complete") or not best or
                                    not 0 < best["step"] <= data["step"] <= data["steps"]):
        raise ValueError("Incomplete or invalid selected checkpoint")
    model.load_state_dict(best["model"] if best else data["model"])
    keys = ("dataset", "plan", "selection", "seed", "batch", "lr", "epochs", "step", "steps", "loss")
    if not all(k in data for k in keys):
        return None
    training = {k: data[k] for k in keys}
    if model.opening_prior:
        training["openingPrior"] = OPENING_PRIOR
    if "replay" in data:
        training.update({k: data[k] for k in ("replay", "initial", "device")})
    if "policyParent" in data:
        training["policyParent"] = data["policyParent"]
    if best:
        training.update({k: data[k] for k in ("blend", "smoothing", "decay", "patience",
                                               "validation", "complete")})
        training.update(selectedStep=best["step"], selectedEpoch=best["epoch"])
    return training


def export(model, out, rows, text_hash, checkpoint_hash=None, training=None):
    model.eval()
    variant = model.variant
    out.mkdir(exist_ok=True, parents=True)
    fp, quant = out/"fp32.onnx", out/"int8.onnx"
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", category=DeprecationWarning)
        torch.onnx.export(model, collate(rows[:8], variant), str(fp), input_names=list(Position._fields),
                          output_names=["policy", "value"], dynamic_axes=AXES, opset_version=17,
                          dynamo=False)
    onnx.checker.check_model(str(fp))
    quantize_dynamic(fp, quant, op_types_to_quantize=["MatMul", "Gemm"],
                     weight_type=QuantType.QInt8, per_channel=True)
    onnx.checker.check_model(str(quant))
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = opts.inter_op_num_threads = 1
    sessions = {p.stem: ort.InferenceSession(str(p), opts, providers=["CPUExecutionProvider"])
                for p in (fp, quant)}
    errors = {k: 0. for k in sessions}
    matches = {k: 0 for k in sessions}
    reference = []
    with torch.inference_mode():
        for i in range(0, len(rows), 8):
            group = rows[i:i+8]
            inputs = collate(group, variant)
            policy, value = [t.numpy() for t in model(*inputs)]
            for j, p in enumerate(group):
                n = len(p.actions)
                if (policy[j, n:] != -10000).any():
                    raise ValueError("Unmasked padding")
                reference.append([policy[j, :n].tolist(), value[j].tolist()])
            for key, sess in sessions.items():
                logits, wdl = sess.run(None, dict(zip(Position._fields, [t.numpy() for t in inputs])))
                err = float(max(np.max(abs(policy-logits)), np.max(abs(value-wdl))))
                if not np.isfinite(err):
                    raise ValueError("Nonfinite prediction")
                errors[key] = max(errors[key], err)
                matches[key] += int((logits.argmax(1) == policy.argmax(1)).sum())
    if errors["fp32"] >= 1e-4:
        raise ValueError(f"FP32 parity failed {errors}")
    (out/"reference.json").write_text(json.dumps(reference, allow_nan=False))
    result = {"arch": ARCH, "variant": variant, "layout": LAYOUT, "text": text_hash,
              "checkpoint": checkpoint_hash, "training": training,
              "weights": {p.stem: digest(p) for p in (fp, quant)},
              "parameters": sum(p.numel() for p in model.parameters()), "positions": len(rows),
              "maxAbs": errors, "top1": {k: n/len(rows) for k,n in matches.items()}}
    (out/"model.json").write_text(json.dumps(result, indent=2))
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("variant", choices=["A","B"])
    parser.add_argument("--checkpoint", type=Path)
    parser.add_argument("--atomic", action="store_true", help="Publish a fresh checkpoint export as a unit")
    args = parser.parse_args()
    torch.set_num_threads(1)
    torch.manual_seed(423)
    variant = args.variant
    model = CardNet(variant)
    check = STORE/"check"
    text_hash = json.loads((STORE/"text/text.json").read_bytes())["hash"] if variant=="B" else None
    out = check/variant
    training = checkpoint_hash = None
    if args.checkpoint:
        data, checkpoint_hash = snapshot(args.checkpoint)
        training = restore(model, data, text_hash)
        out = args.checkpoint.parent/"export"
    rows = list(positions((check/f"{variant}.swu").read_bytes()))
    if len(rows) < 128:
        raise ValueError("Make a real search corpus first")
    start = time.monotonic()
    if args.atomic:
        if not args.checkpoint or out.exists() or out.resolve() != out.absolute():
            raise ValueError("Atomic publication requires a new checkpoint export")
        with TemporaryDirectory(dir=out.parent, prefix=".export-") as tmp:
            stage = Path(tmp)/"candidate"
            report = export(model, stage, rows, text_hash, checkpoint_hash, training)
            for path in [*stage.iterdir(), stage]:
                fd = os.open(path, os.O_RDONLY)
                try:
                    os.fsync(fd)
                finally:
                    os.close(fd)
            os.rename(stage, out)
            fd = os.open(out.parent, os.O_RDONLY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
    else:
        report = export(model, out, rows, text_hash, checkpoint_hash, training)
    print(json.dumps({**report, "exportSec": time.monotonic()-start}))


if __name__ == "__main__":
    main()
