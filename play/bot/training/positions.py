"""SWU1 readers shared by training, export checks and the optional GPU actor."""
from __future__ import annotations

import json
from pathlib import Path
import struct
from typing import NamedTuple

import numpy as np
import torch

HERE = Path(__file__).resolve().parent
STORE = HERE.parents[2] / ".swubase/swubot"
LAYOUT = json.loads((HERE.parent / "nn/layout.json").read_bytes())
AST = LAYOUT["ast"] + LAYOUT["live"]
FULL = AST + LAYOUT["text"]
ACTION = LAYOUT["action"]
HEADER = struct.Struct("<4sIII")


class Position(NamedTuple):
    entities: np.ndarray
    relations: np.ndarray
    actions: np.ndarray
    links: np.ndarray
    picks: np.ndarray


def read_position(data, at=0):
    magic, n, a, width = HEADER.unpack_from(data, at)
    at += HEADER.size
    if magic != b"SWU1" or not n or not a or width not in (AST, FULL):
        raise ValueError("Invalid SWU1 header")

    def get(rows, cols, dtype="<f4"):
        nonlocal at
        x = np.frombuffer(data, dtype, rows*cols, at).reshape(rows, cols)
        at += x.nbytes
        return x

    entities = get(n, width)
    actions = get(a, ACTION)
    links = get(a, 2, "<i4")
    picks = get(a, n)
    relations = get(n, n, "u1")
    at += (-n*n) % 4
    if at > len(data) or links.min() < 0 or links.max() >= n or relations.max() >= LAYOUT["relations"]:
        raise ValueError("Invalid entity reference or short position")
    return Position(entities, relations, actions, links, picks), at


def positions(data):
    at = 0
    while at < len(data):
        position, at = read_position(data, at)
        yield position


def collate(rows, variant):
    """Preserve variable legal sets. Only actual entities and options have bit 0 set."""
    width = {"A": AST, "B": FULL}[variant]
    b = len(rows)
    n = max(len(p.entities) for p in rows)
    a = max(len(p.actions) for p in rows)
    out = Position(np.zeros((b, n, width), np.float32), np.zeros((b, n, n), np.uint8),
                   np.zeros((b, a, ACTION), np.float32), np.zeros((b, a, 2), np.int32),
                   np.zeros((b, a, n), np.float32))
    for i, p in enumerate(rows):
        if p.entities.shape[1] < width:
            raise ValueError("Missing text features")
        for dst, src in zip(out, p):
            dst[i, :src.shape[0], :src.shape[1]] = src[:, :dst.shape[2]]
    return tuple(map(torch.from_numpy, out))
