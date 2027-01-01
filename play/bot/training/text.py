"""One-time, local card-text cache. No Python or tokenizer in search."""
import hashlib
import json
import os
from pathlib import Path
from urllib.request import urlopen

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[3]
STORE = ROOT / ".swubase/swubot"
OUT = STORE / "text"
REVISION = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
BASE = f"https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/{REVISION}/"
DIM = 64
os.environ["TOKENIZERS_PARALLELISM"] = "false"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def asset(name, checksum):
    file = OUT / Path(name).name
    if not file.exists():
        with urlopen(BASE + name, timeout=120) as response:
            data = response.read(100_000_000)
        if digest(data) != checksum:
            raise ValueError(f"Unexpected {name} checksum")
        file.write_bytes(data)
    if digest(file.read_bytes()) != checksum:
        raise ValueError(f"Invalid cached {name}")
    return str(file)


def train_pool():
    index = (ROOT / "play/bot/eval/dataset.json").read_bytes()
    path = STORE / "decks" / digest(index) / "train.json"
    if path.resolve() != path:
        raise ValueError("Unexpected linked train data")
    data = path.read_bytes()
    if digest(data) != json.loads(index)["files"]["train"]:
        raise ValueError("Wrong training partition")
    train = json.loads(data)
    if train["split"] != "train":
        raise ValueError("Expected training decks")
    pool = set()
    for entry in train["entries"]:
        pool.update((entry["leader"], entry["base"]))
        pool.update(x["cardId"] for x in entry["deck"])
    return pool, digest(data)


def embed(texts):
    tokenizer = Tokenizer.from_file(asset("tokenizer.json",
        "be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037"))
    tokenizer.enable_padding()
    tokenizer.enable_truncation(max_length=256)
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    opts.inter_op_num_threads = 1
    model = ort.InferenceSession(asset("onnx/model.onnx",
        "6fd5d72fe4589f189f8ebc006442dbb529bb7ce38f8082112682524616046452"),
        opts, providers=["CPUExecutionProvider"])
    out = np.zeros((len(texts), 384), dtype=np.float64)
    order = sorted((i for i, t in enumerate(texts) if t), key=lambda i: len(texts[i]))
    for start in range(0, len(order), 32):
        rows = order[start:start + 32]
        tokens = tokenizer.encode_batch([texts[i] for i in rows])
        ids = np.asarray([t.ids for t in tokens], dtype=np.int64)
        mask = np.asarray([t.attention_mask for t in tokens], dtype=np.int64)
        hidden = model.run(None, {"input_ids": ids, "attention_mask": mask,
                                  "token_type_ids": np.zeros_like(ids)})[0]
        pooled = (hidden * mask[:, :, None]).sum(axis=1)
        out[rows] = pooled / np.linalg.norm(pooled, axis=1, keepdims=True)
    return out


def main():
    OUT.mkdir(exist_ok=True, parents=True)
    raw = (ROOT / "server/db/json/card-list.json").read_bytes()
    cards = json.loads(raw)
    ids = sorted(cards)
    texts = [" ".join(cards[k].get(f) or "" for f in ("text", "epicAction", "deployBox")).strip()
             for k in ids]
    train, pin = train_pool()
    rows = [i for i, k in enumerate(ids) if k in train and texts[i]]
    vectors = embed(texts)
    # Fit ONLY on the pinned training cards. Reuse this basis for new sets.
    basis_file = OUT / "basis.npz"
    if basis_file.exists():
        with np.load(basis_file, allow_pickle=False) as data:
            if str(data["pin"]) != pin or str(data["revision"]) != REVISION:
                raise ValueError("PCA training source changed")
            center, basis = data["center"], data["basis"]
    else:
        center = vectors[rows].mean(axis=0)
        x = vectors[rows] - center
        _, axes = np.linalg.eigh(x.T @ x)
        basis = axes[:, -DIM:][:, ::-1]
        basis *= np.sign(basis[np.abs(basis).argmax(axis=0), np.arange(DIM)])
        np.savez(basis_file, center=center, basis=basis, pin=pin, revision=REVISION)
    projected = (vectors - center) @ basis
    projected[[not t for t in texts]] = 0
    payload = projected.astype("<f4").tobytes()
    meta = {"version": "minilm-pca-v1", "revision": REVISION, "dim": DIM,
            "basis": digest(center.tobytes() + basis.tobytes()), "train": pin,
            "official": digest(raw), "fitCards": len(rows), "cards": len(ids),
            "hash": digest(payload)}
    (OUT / "text.bin").write_bytes(payload)
    (OUT / "text.json").write_text(json.dumps({**meta, "ids": ids}))
    print(json.dumps(meta))


if __name__ == "__main__":
    main()
