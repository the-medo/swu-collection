# SWUBot neural search

These offline tools run from the repository root. Bun owns game decisions and CPU inference. Python is used for text preparation, training, export and verification. The game host, action validation and projection protocol are unchanged.

## Prepare a CPU environment

Use the repository lockfile and the pinned, sanitized train manifest under `.swubase/swubot/decks`. The corpus and prior builders verify its checksum. Keep caches, tensors, checkpoints and exports in the ignored artifact directory. The commands below use the tested Python 3.13 environment on Linux.

```bash
export SW=.swubase/swubot
export PY="$SW/venv/bin/python"
export OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
python3 -m venv "$SW/venv"
"$PY" -m pip install --extra-index-url https://download.pytorch.org/whl/cpu 'torch==2.8.0+cpu'
"$PY" -m pip install -r play/bot/training/requirements.txt
bun install --frozen-lockfile --ignore-scripts
"$PY" play/bot/training/test_model.py
bun --no-env-file play/bot/nn/corpus.ts
"$PY" play/bot/training/export.py A
bun --no-env-file play/bot/nn/bench.ts "$SW/check/A"
```

For the optional B comparison, run the following additional commands. On first use, the text exporter downloads the pinned MiniLM tokenizer and ONNX model and checks both digests. It embeds only the official rules, deployment and Epic Action text. The 64-dimensional PCA basis is fitted on nonempty training card texts and retained for new releases. Use the same basis and text cache with every actor and learner.

```bash
"$PY" play/bot/training/text.py
bun --no-env-file play/bot/nn/corpus.ts --text
"$PY" play/bot/training/export.py B
bun --no-env-file play/bot/nn/bench.ts "$SW/check/B"
```

Without a checkpoint, export produces deterministic **untrained** architecture checks. The benchmark compares PyTorch with the native Bun runtime on 256 real positions, including padding, legal masks and both value and policy logits. It reports single and batch-eight inference in milliseconds per position. The exporter checks both precision variants. FP32 must agree within `1e-4`. Dynamic INT8 has a separate error report and can change close choices. The synchronous native binding is pinned to `onnxruntime-node` 1.23.2. Repeat parity checks on upgrades.

## Observation and search contract

- `play/bot/nn/layout.json` pins the inputs. Each entity has 64 live fields, 208 compiled AST features and optionally 64 text features. Card IDs are cache keys only. The first four rows represent the acting seat, the mean and maximum of its remaining deck, and its opponent belief. The latter uses 64 deterministic strata for large posteriors. Unavailable opponent resource faces stay blank. Explicitly inspected cards, authorized top cards and announced hand reveals follow the chooser's visibility.
- The model sees directed attachment, capture and delayed-effect links, arena and controller relations, and one 64-field action token per legal candidate in the bot's completion set. The two endpoint indices refer to the current source and target. A normalized selection vector also represents simultaneous selections and repeated allocations. Missing endpoints use the global row. Entities and actions pad with zero presence. Padding is excluded from attention, pooling and the policy.
- The little-endian `SWU1` record contains the magic, three unsigned 32-bit dimensions (entities, actions, entity width), then row-major entity and action floats, two signed 32-bit links per action, the action-by-entity float matrix, and the entity-by-entity byte relations padded to a multiple of four. Floats are 32-bit.
- `searchPolicy('puct', budget, undefined, false, { network, alpha })` accepts a `CpuNetwork` or compatible evaluator. Values use win probability minus loss probability, signed for the root seat and blended with the heuristic at weight `alpha`. An opponent leaf uses its own sampled list and a posterior updated with public cards at the root. Tactical proofs, complete continuations, redraw rollouts and matched-ply resource comparisons stay active. `raw: true` selects the highest policy probability without search or tactical overrides, including opening choices. Omitting the neural configuration runs the heuristic agent.
- Errors in the model, weights, feature width, probabilities or inference abort the decision. There is no implicit fallback. The hidden-information audit compares original and altered states byte for byte as well as comparing their projections and sampled worlds.
