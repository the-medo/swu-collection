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

## Stage 4.1 data and learner

The actor, learner and serving commands share [one launcher](../../play/bot/training/cloud.sh). Use Bash on Linux from the checkout. The training input is the checksum-pinned sanitized train partition plus the two development manifests used for disjointness and dedicated evaluation. Copy **only** these three partition files when moving to another machine. For a learner-only host, the finished training shards and their run metadata suffice. Keep the Git metadata on the generation host for source checks.

| Command | Inputs under `.swubase/swubot` |
| --- | --- |
| `generate` | `decks/<dataset digest>/{train,val-seen-leaders,val-unseen-cards}.json` and the optional `text` directory |
| `train` | `shards/<run>/run.json`, `shards/<run>/train/manifest.json` and its listed data files, plus `selection.json` only for an audited time limit |
| `validate` | Both validation directories and comparable local A and B checkpoints |
| `export` | Checkpoint, `check/A.swu` or `check/B.swu`, plus `text/text.json` for B |
| `serve` | One model directory containing `latest.pt` |
| `actor` | Its matching `export` metadata and reference predictions, the check corpus, the training prior or train manifest, and the text cache for B |

### Generate and resume

```bash
runner=play/bot/training/cloud.sh
args=(--run demo-41 --workers 8 --seed 45232 --train 3200 --validation 128 --chunk 58 --minutes 92)
taskset -c 0-7 "$runner" generate "${args[@]}" --plan-only
taskset -c 0-7 "$runner" generate "${args[@]}"
# After interruption, reuse the same schedule and model inputs.
taskset -c 0-7 "$runner" generate "${args[@]}" --resume
```

The plan checks the training prior, rejects any overlap with the 50 held-out cards and requires disjoint source clusters. Every ten training games draw 20 lists in a shuffled 10/5/3/2 mix of tournament, mutated, synergy and legal-random lists. Mutations replace three to eight cards. Both synthesized list families and mutations are checked against the validation decks using the same-leader 0.85 Jaccard boundary on titles and copies. Each validation actor uses only its own development roster. Unseen-card validation requires a held-out card in **each** deck. Use `--ast-only` for data that will never be used for the paired ablation.

The independent audit reads the finished chunks and matches the played deck IDs, chance seeds and deck origins against the planned schedule digest for a complete cohort. It also checks policy mass, integer visit counts, terminal labels, auxiliary fields, tensor finiteness and per-decision counters. An active writer or an outstanding `STOP` marker blocks learning. Resume the writer to finish the cohort first.

The teacher is the Step 0 heuristic PUCT at 100 ms, including the inherited 250 ms budget for setup pairs. It records the legal completion set before search pruning. An unvisited candidate gets zero mass. A search row stores the visit distribution, visit count, and selected root Q after the resource correction. A proof, forced input or scripted opening has a one-hot policy, zero visits and null Q. Both the teacher and executed indices are recorded. For diversity, 10% of searched training decisions through round three sample from squared visit probabilities. Evaluation never samples this way. The terminal label is relative to the chooser. Auxiliary targets are base HP changes for both seats by the first decision of the next round or game end, and remaining action plies including the current action.

Each worker retains up to one chunk of compressed **completed** games. A `.swg` file contains repeated little-endian uint32 byte lengths and gzip members. Each decompressed member contains a uint32 JSON length, the UTF-8 game and target metadata, then one SWU1 record per input. The worker syncs and renames the shard before publishing its SHA-256 commit marker. Resume verifies the plan, complete bot and engine source hash, and every committed shard. It fills only missing indices and refuses an expired deadline. Failure markers identify the original seed and index. An outstanding failure blocks training even if the run has since expired. An interrupted, uncommitted chunk can be replayed. A timed run can complete with a shorter final chunk. Compare actual counts with targets in each split's final `manifest.json`. A `STOP` file in the run directory asks workers to flush after their current game. The generator reserves room for all simultaneous writers under the 40 GB quota.

Processing stops on a failed game. Resume with identical inputs before the deadline. The writer closes the affected chunk at the last completed game, retains the error marker and retries that exact index. A successful retry resolves the marker. Never delete failure markers to admit a run.

The default learner and audit require the full cohort. If the time budget leaves **training** gaps, use `audit --run <name> --allow-partial`. This regenerates the proposed list of deck pairs and seeds, verifies every recorded game by index and writes `train/selection.json`. Pass `--allow-partial` to both learners to retain exactly the same complete ten-game blocks, preserving the planned proportions. Validation cohorts must always be complete. A paused run or unresolved error remains ineligible.

For a documented failed **training** game that cannot be labeled, `generate --resume` also accepts `--exclude-failed <indices>` before the deadline. List every excluded training index, separated by commas. Only recorded failures can be excluded. Retain the same list on subsequent resumes and explicitly repeat it for `audit --allow-partial`. The audit checks the failed seeds and the schedule at each surviving index. The learner drops each affected ten-game block in full. Report all failures and omitted counts. This procedure never assigns a terminal result or substitutes a policy. It does not apply to validation or arena games.

### Train and compare

```bash
runner=play/bot/training/cloud.sh
"$runner" audit --run demo-41
args=(--run demo-41 --threads 6 --epochs 8 --batch 128 --seed 15327 --minutes 118)
for variant in A B; do
  taskset -c 0-7 "$runner" train "$variant" --name "demo-$variant" "${args[@]}"
  "$runner" export "$variant" --checkpoint ".swubase/swubot/models/demo-$variant/latest.pt"
  bun --no-env-file play/bot/nn/bench.ts ".swubase/swubot/models/demo-$variant/export"
done
taskset -c 0-7 "$runner" validate --run demo-41 --a demo-A --b demo-B
```

The learner streams checksum-verified chunks. It independently shuffles chunks and length-bucketed batches each epoch. Both models receive the same examples in the same order. Validation and the paired arena require two fully trained checkpoints with matching schedules, seeds, dataset and selection hashes. Model A strips the text columns. The objective combines soft policy cross-entropy, 0.5 times terminal win/draw/loss cross-entropy and 0.15 times auxiliary smooth L1. Delta HP targets are divided by 10 and action counts by 80. Singleton offers only train value and auxiliary heads. AdamW uses 4% warmup and cosine decay. The learner writes `history.jsonl` and replaces `latest.pt` after each epoch and roughly every 150 seconds. For an explicit interruption test, use `--stop-after 2` and run the same command with `--resume` in place of that argument. Resume checks the schema, dataset hash, training schedule and objective, then restores weights, optimizer, RNG, loss counters, elapsed time and next batch.

The validation report is `models/<run>-validation.json`. The two checkpoints must match by step, dataset, loss and schedule. Primary top-1 and top-3 measure agreement with the teacher's choice. Separate visit scores compare with the highest visit count, taking the teacher's choice on a tie where possible. Cross-entropy uses the full soft target. Brier is the sum of squared errors across three outcomes and MSE uses the signed win-minus-loss value. Ten equal-width calibration bins compare predicted win-plus-half-draw with realized score. All these statistics exclude forced inputs and singleton menus. The B-minus-A intervals resample complete games 5,000 times.

### Cloud handoff

A CUDA host can use the same commands with `--device cuda` on the learner. Build the venv there with `play/bot/training/cloud.sh setup` and a compatible PyTorch 2.8.0 wheel source if necessary. Copy only the listed artifacts, never a venv, host secrets or private session files. Run `play/bot/training/cloud.sh check` first. The training code enables BF16 on supported CUDA devices. Local CPU learning uses FP32.

```bash
# Terminal 1 on the actor host
play/bot/training/cloud.sh serve --name demo-A --device cuda --port 8721 --batch 64 --wait-ms 2
# Terminal 2, same host
play/bot/training/cloud.sh actor demo-A 8721
```

The server listens only on loopback. A snapshot digest covers the exact bytes loaded, including when a learner publishes a newer checkpoint during startup. It pins a checkpoint for its lifetime, combines independent requests of up to eight leaves, and returns separate legal logits and WDL values. The client checks the checkpoint digest. `GET /status` reports the checkpoint, device, number of batches and largest combined batch. The actor command checks the real parity corpus and runs a fixed-work, hidden-information search invariant. For a worker, import `createActor` from `play/bot/training/actor.ts` and construct one instance per process with the model directory name, port and neural value weight. `actor.policy(budget)` supplies the ordinary PUCT adapter. `actor.play(job, settings)` accepts one scheduled pairing and the corresponding partition, held-out set and search budget. It returns one compressed trajectory and counters for a shard writer. Call `actor.close()` on shutdown. The command-line preflight runs no games. Keep checkpoints and data from different actors or generations separate. The Stage 4.1 `generate` command always uses the fixed heuristic teacher. To test the transport on a host without CUDA, explicitly request `--device cpu` on the server. No local arena or ordinary Bun search uses this server.

### Paired arena

```bash
taskset -c 0-7 bun --no-env-file play/bot/training/arena.ts \
  --run demo-ablation --a demo-A --b demo-B --seed 78133 --workers 6 --pairs 146 --controls 32
```

The comparison requires the historical Git object `ef22785e`. Six policy files are byte-verified under the ignored artifact directory. Both seats share the current engine and seat adapter. The raw comparison uses Greedy-Script. Pure and 50% blended neural search use identical decision budgets to the original heuristic search at 300 and 1,000 ms. All cells share deck, seat and seed assignments within a partition. Fixed-work mirrors require identical input digests. Diagnostics include the 128 One-HP pairs, all six chains, exact policy invariance, per-decision hidden mutation checks, and Greedy-Script controls. A win rate of 90% or lower against the script fails that control. A full pass requires all 128 pairs and six chains. A completed evaluation can return success while individual cells fail qualification. Errors, missing games, incomplete replays or broken seat mirrors fail the command. Raw results remain visible even if a control fails.

Results are written one pair at a time under `arena/<run>`. Add `--resume` to complete missing pairs with the same source and settings, or `--report` for a read-only summary of finished games. The runner checks the worst recorded loss per cell against its search boundaries. Intervals use a paired bootstrap over decks and chance seeds, with both seats together. The summary includes the B-minus-A effect at each budget. If a game fails, the comparison fails. A separate diagnostic interval in that case excludes the whole seed pair in both models and lists the exclusions. These smoke results do not update a production model or start a self-play league.
