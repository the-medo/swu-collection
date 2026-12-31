# SWUBot neural search

These offline tools run from the repository root. Bun owns game decisions and CPU inference. Python handles training, export, verification and the optional GPU inference server. **Use AST-only A for Session 3.** For Session 3A, start with [host preparation](#session-3-host-preparation) and stop at [Human Checkpoint 3A](#human-checkpoint-3a). The [CPU smoke](#bounded-cpu-smoke) and [Session 3B launch](#session-3-expert-launch-and-recovery) are separate workflows. The older paired text experiment is documented for reproducibility.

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
- CPU search groups up to eight leaves. Pending visits count toward exploration. An already observed edge retains its mean during a reservation, and an unvisited edge uses virtual loss. To time batches 1, 2, 4 and 8 on identical real turns, run `play/bot/training/cloud.sh search-bench s25-A-policy mean`. The microbenchmark uses an unrelated mixture of position sizes, so padding and throughput differ.

## Stage 4.1 data and learner

The actor, learner and serving commands share [one launcher](../../play/bot/training/cloud.sh). Use Bash on Linux from the checkout. The training input is the checksum-pinned sanitized train partition plus the two development manifests used for disjointness and dedicated evaluation. Copy **only** these three partition files when moving to another machine. For a learner-only host, the finished training shards and their run metadata suffice. Keep the Git metadata on the generation host for source checks.

| Command | Inputs under `.swubase/swubot` |
| --- | --- |
| `generate` | `decks/<dataset digest>/{train,val-seen-leaders,val-unseen-cards}.json` and the optional `text` directory |
| `train` | `shards/<run>/run.json`, training manifest and listed chunks, both validation partitions and, for an audited time limit, `train/selection.json` |
| `validate` | Both validation directories and one complete A checkpoint with `--a-only` or matched A and B checkpoints |
| `calibrate` | Selected AST-only checkpoint and its two validation partitions |
| `export` | Checkpoint, `check/A.swu` or `check/B.swu`, plus `text/text.json` for B |
| `serve` | A `latest.pt` per checkpoint, with additional AST models supplied via repeated `--member` |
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

The Stage 4.1 teacher uses the Step 0 heuristic PUCT at 100 ms, including 250 ms for setup pairs. It records the legal completion set before search pruning. Version 2 separates observed integer root counts (`counts`, summing to `visits`) from the exported probabilities (`pi`). The teacher index and selected Q still come from the original final ranking. The policy calculation runs after selection and uses only information already available to that search.

1. Keep the chosen root. Remove probability from unvisited moves, alternatives exposed to immediate lethal in any sampled world, speculative attacks rejected by the defensive check and other proven unsafe alternatives. This also applies when the winner is risky. If no safe alternative remains, the label is one-hot. This includes positions where every move loses immediately.
2. Start from the remaining counts. If the teacher ties or trails the largest runner, increase its target weight to `max(runner + 1, teacher + N/3)`, where `N` is the remaining total. This mixes in at least 25% teacher mass on a conflict, with a one-visit minimum lead.
3. Multiply each retained runner by `exp((score − bestScore) / 0.25)` and normalize all weights. Close scores keep soft probabilities among safe alternatives. The writer and learner check for a unique teacher maximum at FP32 precision. The audit checks the original integer counts independently.

Proofs, forced inputs and scripted openings have zero visits, null Q and no count vector. The actual played index is stored separately. For diversity, 10% of searched training decisions through round three sample from squared target probabilities. Validation always uses the teacher. The terminal label is relative to the chooser. Auxiliary targets are base HP changes for both seats by the first decision of the next round or game end, and remaining action plies including the current action.

Version 1 cohorts such as `s2-smoke` still use normalized integer visits. Keep old runs immutable. For version 1 distillation only, `train A --policy-target teacher-quarter` applies step 2 to stored visits, without the unavailable risk and score information. The default `--policy-target stored` consumes stored probabilities directly. Version 2 and expert replay require this default. The learner pins the loss on resume. Replay training windows require a single trajectory version. An older frozen validation set can still evaluate a new replay window.

Each worker retains up to one chunk of compressed **completed** games. A `.swg` file contains repeated little-endian uint32 byte lengths and gzip members. Each decompressed member contains a uint32 JSON length, the UTF-8 game and target metadata, then one SWU1 record per input. The worker syncs and renames the shard before publishing its SHA-256 commit marker. Resume verifies the plan, complete bot and engine source hash, and every committed shard. It fills only missing indices and refuses an expired deadline. Failure markers identify the original seed and index. An outstanding failure blocks training even if the run has since expired. An interrupted, uncommitted chunk can be replayed. A timed run can complete with a shorter final chunk. Compare actual counts with targets in each split's final `manifest.json`. A `STOP` file in the run directory asks workers to flush after their current game. The generator reserves room for all simultaneous writers under the 40 GB quota.

Processing stops on a failed game. Resume with identical inputs before the deadline. The writer closes the affected chunk at the last completed game, retains the error marker and retries that exact index. A successful retry resolves the marker. Never delete failure markers to admit a run.

To count policy conflicts after admission, run `"$runner" audit --run <name> --policy-only` with the original cohort option (`--allow-partial` for `s2-smoke`, `--expert` for an expert generation). This reads the selected rows without rewriting the audit or selection. It reports each decision kind separately.

- On searched rows, `disagree` compares the teacher to the first maximum of `pi` in legal menu order. `strict` counts teachers below the maximum. Their difference counts disagreements due to ties. Mean entropy is in nats.
- `visitDisagree` uses the first maximum of the original counts. It can remain positive after score adjustment. Version 2 requires zero `disagree` and zero `tiedMax` on searched rows.
- `unsearchedDisagree` covers rows with zero recorded visits. In expert games the pinned opponent keeps its historical probabilities and records no visit label. Its choices may disagree with those probabilities. Verify the source of any such rows. The learner excludes the opponent's rows from both policy losses.

The AST-only validation report gives teacher top-1 and hard teacher CE alongside CE against the stored distribution. The overall metric includes all non-forced decisions with at least two legal candidates. Agreement slices cover only actual searches and omit empty groups.

- `agree` and `disagree` use the stored distribution. `strict` and `tiedDisagree` partition disagreements. All version 2 searches fall in `agree`.
- `visitAgree` and `visitDisagree` use the first maximum of the original counts, including on version 2. They coincide with the stored-distribution groups for version 1. Each slice also appears by kind for actions, setup and regroup, e.g. `action/visitDisagree`.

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

The learner streams checksum-verified chunks. It independently shuffles chunks and length-bucketed batches each epoch. Model A strips any text columns. The loss is policy cross-entropy plus 0.5 times WDL cross-entropy plus 0.15 times auxiliary smooth L1. On searched rows, `--blend` sets the weight of the signed teacher Q, mapped to win and loss masses `(1+Q)/2` and `(1-Q)/2`. The rest comes from the actual outcome. Unsearched rows retain the terminal label. The default blend is 0.3. The Session 2.5 screen selected 0.5 for distillation. WDL smoothing defaults to 0.02 and AdamW decay to 0.03. HP targets are divided by 10 and action counts by 80. Singleton offers only train value and auxiliary heads. AdamW uses 4% warmup and cosine decay.

After each epoch, validation uses terminal outcomes on both development splits. The lower of two scores wins, with equal split weights and a per-split score of `0.9 × Brier + 0.1 × setup Brier + 0.2 × value CE + 0.25 × policy CE`. Two stale epochs stop training by default. The learner writes `history.jsonl` and atomically replaces `latest.pt` after each epoch and roughly every 150 seconds. The selected weights are separate from the latest optimizer step. Use `--stop-after 2`, then replace that argument with `--resume` to test recovery. Resume checks the dataset and validation hashes, schedule, objective and any parent model, then restores weights, optimizer, RNG, counters, elapsed time and next batch. Export and serving require complete selection.

For A alone use `validate --run <run> --a <name> --a-only`. The report is `models/<name>/validation.json`. The optional `calibrate --run <run> --a <name> --name <new>` compares a fixed setup-only prior against that model. It retains 20% of the win-minus-loss margin, preserving draws and all post-setup logits. A new inference-only artifact is written only if both overall and setup Brier improve on each split and the selection score falls. Use the printed `selected` name. For a short policy refinement, `train A --policy-from <selected> --run <run> --name <new> --epochs 3 --lr 0.00025 --patience 1` freezes the encoder and value weights. Repeat the original cohort options such as `--allow-partial`. A refinement must improve policy CE and top-1 on each split, preserve Brier and lower the overall score. If `policyAccepted` is false, keep its parent.

The paired report is `models/<run>-validation.json`. Both checkpoints must have matching cohorts, loss and schedule. Validation-selected runs can stop at different epochs. Legacy runs must finish their original schedules. Primary top-1 and top-3 measure agreement with the teacher's choice. Separate visit scores compare with the highest visit count, taking the teacher's choice on a tie where possible. Cross-entropy uses the full soft target. Brier is the sum of squared errors across three outcomes and MSE uses the signed win-minus-loss value. Ten equal-width calibration bins compare predicted win-plus-half-draw with realized score. All these statistics exclude forced inputs and singleton menus. The B-minus-A intervals resample complete games 5,000 times.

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
  --run demo-ablation --a s25-A-policy --a-only --seed 78133 --workers 6 --pairs 146 --controls 32
```

The comparison requires the rebased Phase 2.5 anchor Git object `7a2c326e` (byte-identical to the six `ef22785e` policy modules). Six policy files are byte-verified under the ignored artifact directory. Both seats share the current engine and seat adapter. The raw comparison uses Greedy-Script. Pure and 50% blended neural search use identical decision budgets to the original heuristic search at 300 and 1,000 ms. All cells share deck, seat and seed assignments within a partition. Fixed-work mirrors require identical input digests. Diagnostics include the 128 One-HP pairs, all six chains, exact policy invariance, per-decision hidden mutation checks, and Greedy-Script controls. A win rate of 90% or lower against the script fails that control. A full pass requires all 128 pairs and six chains. A completed evaluation can return success while individual cells fail qualification. Errors, missing games, incomplete replays or broken seat mirrors fail the command. Raw results remain visible even if a control fails.

By default the arena includes the raw policy and searches at `--alphas 1,0.5` and `--budgets 300,1000`. Use `--search-only` to omit the raw cell. Alpha controls only the leaf value. The default `--prior-source neural` uses learned priors even at zero. The following two commands reproduce the 48-pair decomposition on the same decks, seeds and seats.

```bash
runner=play/bot/training/cloud.sh
screen=(--a s25-A-policy --a-only --seed 78133 --workers 6 --pairs 48 --controls 32
        --budgets 300 --search-only)
taskset -c 0-7 "$runner" arena "${screen[@]}" --run demo-prior --alphas 0
taskset -c 0-7 "$runner" arena "${screen[@]}" --run demo-value --alphas 0.5 --prior-source heuristic
```

The second command uses the original rank priors at the root and every deeper PUCT node. It still pays for neural value inference. Compare depth as well as score in timed runs. Leave `--learned-openings` off for this diagnostic. It independently enables learned mulligans even with heuristic tree priors. Raw play always uses network logits against Greedy. The anchor flags cannot override a promotion gate.

Results are written one pair at a time under `arena/<run>`. Add `--resume` to complete missing pairs with the same source and settings, or `--report` for a read-only summary of finished games. The runner checks the worst recorded loss per cell against its search boundaries. Intervals use a paired bootstrap over decks and chance seeds, with both seats together. For a matched text comparison, replace `--a-only` with `--b <name>`. That summary includes the B-minus-A effect at each budget. If a game fails, the comparison fails. A separate diagnostic interval in that case excludes the whole seed pair in both models and lists the exclusions. These smoke results do not update a production model or start a self-play league.

## Stage 4.2 expert iteration

The [iteration driver](../../play/bot/training/iterate.py) runs on **one Linux host**. It owns the loopback server and shuts it down before learning. Each actor has one synchronous client. The server batches concurrent requests by the SHA-256 of the checkpoint. A connection failure or HTTP 503 permits one identical retry within the original deadline. A missing model, wrong hash, expired deadline, invalid response or parity failure stops the run. There is no script or CPU-model fallback. The CUDA learner uses BF16 autocast with FP32 losses. Actor inference uses FP32, and independent gate games use the native CPU FP32 export.

Each generation starts from the last promoted AST model. Every ten games include six opponents from that model, three sampled from past promotions with linearly increasing weight by recency, and one from the historical heuristic anchor. Until a second model has qualified, the three history slots also use the initial model. The candidate alternates seats. A rejected candidate never becomes an opponent.

Each quartet of actual PUCT searches gets three fast budgets of 16–24 actual root visits and one full budget of 96–160. Full searches mix 20% seeded Dirichlet noise into the root priors. Tactical and single-choice shortcuts record zero visits and leave the reserved budget for the next search. The audit checks the assigned budgets, actual visits, decks, seeds, league, terminal labels, hidden-state comparisons and held-out cards. The rolling buffer interleaves whole training chunks from the last four generations by default. Choose three to five with `--window`. Old files remain available for provenance and resume.

The learner sharpens the stored full-search probabilities at temperature 0.7. The full/fast distinction always uses actual visits. Fast actions, forced inputs and anchor actions carry no policy loss. Setup mulligans and full-search resource choices add an advantage-weighted loss on the move actually played. Its weight is `0.35 × exp(clip(z − V, −1.5, 1.5))`, using the full game result and a detached baseline. All rows retain WDL and auxiliary supervision. The expert WDL target uses 30% selected root Q on searched rows. The frozen validation sets are used only for evaluation and selection.

The expert actor samples each two-choice mulligan from a mixture of 65% learned policy, 25% opening rollout and 10% uniform exploration. Both sides of a promotion match use the most probable choice deterministically. This lets a learned opening change future play while keeping the original Stage 4.1 opening rollouts intact.

### Bounded CPU smoke

Use a fresh name and the Session 2.5 export. These commands exercise an actual interrupted learner, finish the two-generation run, then verify the completed run without replaying games. The smoke deadline spans all active stages and the pause between invocations. Keep the commands together.

```bash
set -euo pipefail
runner=play/bot/training/cloud.sh
smoke=(--smoke --run demo-expert --initial s25-A-policy --validation-run s2-smoke
       --generations 2 --games 20 --workers 4 --window 4 --pairs 12 --controls 12 --disk-gb 40)
taskset -c 0-7 "$runner" iterate "${smoke[@]}" --pause-after 2
taskset -c 0-7 "$runner" iterate "${smoke[@]}" --resume
taskset -c 0-7 "$runner" iterate "${smoke[@]}" --resume
```

The smoke uses CPU FP32 and a 25-minute limit. Each worker writes its short tail in this sub-50-game run. Its paired gates use a fixed work allowance of 32 on both sides. A clean rejection exercises the gate successfully. These games cannot qualify a model for deployment.

### Session 3 host preparation

**Wait for human approval before renting or launching.** Choose one Linux host with **16–64 vCPUs and one BF16-capable CUDA GPU**. Examples include a 16-vCPU L40S, a 28-vCPU RTX A6000 or A100, a 31-vCPU H100, and 48–64 vCPU boxes with an RTX 4090 or L40S. Verify the actual GPU and CPU allocation during preflight. Use Linux 5.3+ with `pidfd_open`, a working CUDA driver, Git, Bash, GNU core utilities, `lscpu`, `taskset`, Python 3.13 with venv support and Bun 1.4.4. Use the same reviewed checkout on both machines with the baseline Git object available. Run long stages inside `tmux`.

- Check `lscpu -p=CPU,CORE,SOCKET`, `taskset -pc $$` and any host quota. Match `--workers` to available CPU capacity. Start near the number of physical cores and increase toward the allowed logical CPU count if games per second improve. Cloud iteration accepts **8–256** actors and defaults to 48. Set the value explicitly in both the generation and iteration arrays on smaller hosts. For cloud runs, `--workers`, `--gate-workers`, and `--disk-gb` are host-runtime flags and may change across `--resume` when moving a run between hosts; if moving an interrupted generation (not a completed generation boundary), confirm the old host is stopped and remove any stale `shards/<run>/actor.lock` (from the old hostname) before resuming on the new host. Local smoke limits and worker pinning are unchanged.
- Timed cloud arenas use one allowed logical CPU per physical core. The iteration gate requests `min(16, workers)` by default. An explicit `--gate-workers` must be between one and the actor count. Keep other CPU-heavy work off the machine during timed measurements.
- The examples set `--disk-gb 300` on persistent storage. Allow space for all generations, models, the environment and arena runs. Generation reserves an additional `workers × (256 MiB + 16 KiB)` under the artifact ceiling. At 128 workers that alone is about 34.4 GB (68.7 GB at 256 workers). The local ceiling is 40 GB. CPU smoke results cannot verify GPU throughput or durability.

Prepare only the necessary inputs on the source machine. Run from the repository root with a fresh archive name. The AST learner reads only AST columns in the original validation shards. This transfer needs no training trajectories, text cache, virtual environment, secrets or sealed partitions.

```bash
set -euo pipefail
SW=.swubase/swubot
dataset=$(bun --no-env-file -e "import {dataset} from './play/bot/eval/manifest.ts'; console.log(dataset)")
bundle="$SW/session3-input.tar"
test ! -e "$bundle"
tar -cf "$bundle" -- \
  "$SW/decks/$dataset"/{train,val-seen-leaders,val-unseen-cards}.json \
  "$SW/check/A.swu" "$SW/shards/s2-smoke/run.json" \
  "$SW/shards/s2-smoke"/val-{seen-leaders,unseen-cards}/{manifest.json,chunk-*.swg} \
  "$SW/models/s25-A-policy/latest.pt" \
  "$SW/models/s25-A-policy/export"/{model.json,reference.json,fp32.onnx,int8.onnx}
sha256sum "$bundle" > "$bundle.sha256"
git rev-parse HEAD
```

Transfer those two files to the same relative paths in the fresh host checkout. Confirm the Git revision printed above and the archive digest before extracting. Use a fresh artifact area to avoid overwriting runs. The launcher installs the pinned PyTorch version. If the host requires a specific CUDA wheel source, pass its pip index option to `setup`. The preflight must identify BF16 support on the GPU.

```bash
set -euo pipefail
SW=.swubase/swubot
runner=play/bot/training/cloud.sh
git rev-parse HEAD
git cat-file -e '7a2c326e^{commit}'
sha256sum -c "$SW/session3-input.tar.sha256"
tar --keep-old-files -xf "$SW/session3-input.tar"
nvidia-smi
lscpu -p=CPU,CORE,SOCKET
taskset -pc $$
bun --version
python3 --version
"$runner" setup
"$SW/venv/bin/python" - <<'PY'
import torch
assert torch.cuda.is_available() and torch.cuda.is_bf16_supported()
print(torch.__version__, torch.version.cuda, torch.cuda.get_device_name(0))
PY
"$runner" check
bun --no-env-file play/bot/beliefs/prior.ts
"$runner" validate --run s2-smoke --a s25-A-policy --a-only
"$runner" bench "$SW/models/s25-A-policy/export"
```

Check the GPU server before generating any training data. In one terminal run

```bash
play/bot/training/cloud.sh serve --name s25-A-policy --device cuda --port 8721 --batch 64 --wait-ms 2
```

In another terminal, wait for the startup JSON and run the clients below. Check that the checkpoint matches the startup pin, all eight clients report 256 positions, the maximum difference is below 0.0001 and every invariance check passes. The server counters should show no errors and a largest batch above eight. Stop the manual server with Ctrl+C. The iteration driver manages a separate ephemeral port.

```bash
set -euo pipefail
runner=play/bot/training/cloud.sh
clients=()
for i in {1..8}; do
  "$runner" actor s25-A-policy 8721 &
  clients+=("$!")
done
for pid in "${clients[@]}"; do wait "$pid"; done
.swubase/swubot/venv/bin/python - <<'PY'
import json
from urllib.request import urlopen
with urlopen("http://127.0.0.1:8721/status", timeout=5) as response:
    stats = json.load(response)
print(stats)
assert stats["device"] == "cuda" and stats["errors"] == 0
assert stats["rows"] >= 8 * 256 and stats["largest"] > 8
PY
```

### Session 3 expanded warm start

For the planned full Stage 4.1 run, use a fresh AST-only cohort. The example uses 40,000 training games. The development games live under the same run name. Verify zero searched disagreements and tied maxima in the policy audit. Inspect entropy and the share of one-hot labels by kind. These commands are for an approved cloud host only.

```bash
set -euo pipefail
runner=play/bot/training/cloud.sh
gen=(--cloud --ast-only --run s3-warm --workers 48 --seed 45233 --train 40000
     --validation 256 --chunk 64 --minutes 10080 --disk-gb 300)
"$runner" generate "${gen[@]}" --plan-only
"$runner" generate "${gen[@]}"
"$runner" audit --run s3-warm
"$runner" audit --run s3-warm --policy-only
learn=(A --cloud --run s3-warm --name s3-gen0 --device cuda --threads 8 --batch 256
       --epochs 8 --blend 0.5 --smoothing 0.02 --weight-decay 0.03 --patience 2
       --minutes 10080 --disk-gb 300)
"$runner" train "${learn[@]}"
"$runner" validate --run s3-warm --a s3-gen0 --a-only
"$runner" export A --checkpoint .swubase/swubot/models/s3-gen0/latest.pt --atomic
match=(--cloud --run s3-vs-anchor --a s3-gen0 --a-only --seed 78133
       --workers 12 --pairs 146 --controls 32 --disk-gb 300)
"$runner" arena "${match[@]}"
"$runner" arena "${match[@]}" --report
```

Resume an interrupted generator, learner or arena with the matching array and `--resume`.

### Human Checkpoint 3A

**Stop for human review before starting expert play.** Read `models/s3-gen0/validation.json` and `arena/s3-vs-anchor/summary.json` in the artifact directory. Apply these diagnostics to **each** development split. Use the overall terminal Brier and teacher top-1, and report paired 95% intervals at each search budget. Review borderline values between bands individually.

| Metric | Excellent | Acceptable | Investigate |
| --- | ---: | ---: | ---: |
| Brier | ≤ 0.33 | ≤ 0.36 | > 0.38 |
| Teacher agreement | ≥ 65% | ≥ 60% | < 57% |
| 50% blend against `ef22785e` | ≥ 55% | ≥ 50% | < 47% |
| Cutoffs and hidden-information leaks | 0 | 0 | Any |
| One-HP pairs with search | 128/128 | 128/128 | Any failure |

Compare teacher top-1 on `visitDisagree` and `visitAgree` for each split, overall and by decision kind. Review one-hot rates alongside entropy, especially on risky positions with no safe alternative. Check all six chains, Greedy, seat mirrors, invariance, completeness and selected loss replays as well. Keep raw and searched cells separate. These bands guide a human decision. They do not change the automatic promotion rules below.

### Session 3 expert launch and recovery

This is a full training job. The example schedules eight generations of 20,000 games, using a distinct chance schedule each time. The first generation verifies model parity and hidden-state invariance before accepting any actor output. Every subsequent generation repeats that preflight. Use the same Bash array to resume.

```bash
set -euo pipefail
runner=play/bot/training/cloud.sh
league=(--cloud --run s3-expert --initial s3-gen0 --validation-run s3-warm
        --seed 82025 --generations 8 --games 20000 --workers 48 --chunk 64
        --window 4 --epochs 2 --batch 256 --lr 0.00005 --gate-ms 300
        --pairs 146 --controls 32 --disk-gb 300)
"$runner" iterate "${league[@]}"
```

After an interruption, restore the same source, inputs and array, then run only the resume command.

```bash
"$runner" iterate "${league[@]}" --resume
```

The run owns `iterations/<run>/state.json` under `.swubase/swubot`. It records the source fingerprint, validation and model hashes, generation schedules, audit counts, inference statistics, training progress, export hashes and decisions. A file lock excludes concurrent writers. Each `<run>-gNNN` has its own entries under `shards`, `models` and `arena`. A worker normally flushes 64 completed games atomically. Cloud chunk sizes are restricted to 50–100, with shorter tails on completion or interruption. A resume verifies published chunks, retries only missing work, restores learner state, checks exports, and completes missing gate pairs. Interrupted uncommitted chunks may be recomputed. A fully completed resume verifies receipts without another actor, training or arena run. Resolve corruption or an input mismatch before continuing. Never drop a failed game or override a promotion decision to make a run pass.

The driver handles hangups and termination. Each stage has its own process group and a supervisor holding the writer lock. If the driver is killed, the supervisor stops that group, including Bun workers. Run only one driver for a given run name. Use the driver for every stage of that run.

Cloud arena workers use one logical CPU per physical core in the allowed CPU set. Gate concurrency is independent of actor count. If machine contention caused a timeout, first finish any missing pairs with ordinary resume. Inspect the failed attempt. Only if the sole game failures were timeouts, reduce the gate worker count and explicitly rerun the **entire** arena once. The original directory is retained with a `.timed-out` suffix. The replacement uses the same schedule, policies and limits. Both directories enter the gate receipt. Omit the retry flag on subsequent resumes.

```bash
"$runner" iterate "${league[@]}" --resume --gate-workers 4 --retry-timeouts
```

For the standalone warm-start arena the corresponding command is `"$runner" arena "${match[@]}" --resume --workers 4 --retry-timeouts`. Review the archived failure alongside the replacement results.

For a small reproducible engine or actor bugfix during self-play generation that keeps the card catalog, rules, layout, league and deck schedule identical (same major/minor engine and non-decreasing patch), you can resume the **same** cloud run and keep already-committed shards with `--allow-source-fix`:

```bash
"$runner" iterate "${league[@]}" --resume --allow-source-fix
```

This updates `source` in `state.json` (appending the prior source to `sourceHistory`), advances `run.json` (recording prior plans in `previousPlans` and `sourceHistory`), rechecks every committed shard's SHA-256 and row integrity across `{plan, *previousPlans}`, and runs only the remaining and failed games under the fixed code. Keep passing `--allow-source-fix` until generation updates `run.json`; subsequent resumes with unchanged code can drop the flag. `--allow-source-fix` refuses if the current generation's gate arena has already started or if Python training code changed mid-checkpoint.

When a fix changes the gate arena, training code mid-checkpoint, or you want a clean unmixed cohort, preserve the failed run and use a **new** cloud run name with `--restart-from`. The following example assumes three of eight generations have committed gates. It rechecks the old receipts, inherits only the promoted league, starts a new replay buffer and regenerates generation four from its original chance seed. Keep the parent directory and inputs immutable. Use the same new array with `--resume` after any subsequent interruption.

```bash
recovery=("${league[@]}" --restart-from s3-expert --run s3-fixed --generations 5)
"$runner" iterate "${recovery[@]}"
```

The challenger and incumbent play on both development splits with the same 50% neural value blend, chance seeds, deck lists, seat swaps and per-decision limits. A promotion needs a **strictly positive lower 95% Elo bound on each split**, equivalent to a paired score lower bound above 50%. The interval resamples 5,000 sets of whole pairs. Fixed-work mirrors must reproduce their command digests and stay within 45–55%. The challenger must win strictly over 90% against Greedy-Script, solve 128 One-HP pairs and all six chains, pass hidden-information invariance, and complete every game and selected loss replay. Missing evidence, cutoffs, timeouts, illegal commands and errors stop the run. A statistically inconclusive result or failed strength control retains the incumbent. Only a successful gate changes this run's league.

### Periodic Session 3B anchor checks

For example, after every second completed generation, read `iterations/s3-expert/state.json` and select the most recent **promoted** checkpoint. The example assumes generation two was promoted. Replace both names for the actual model and use a fresh arena name. Run on an idle host or a separate identical checkout with the matched export, checkpoint and development inputs. An anchor comparison does not update the league.

```bash
set -euo pipefail
runner=play/bot/training/cloud.sh
anchor=(--cloud --run s3-anchor-g002 --a s3-expert-g002 --seed 78133
        --workers 12 --pairs 146 --controls 32 --disk-gb 300 --budgets 300)
"$runner" anchor-check "${anchor[@]}"
"$runner" anchor-check "${anchor[@]}" --report
```

For an interrupted comparison use `"$runner" anchor-check "${anchor[@]}" --resume`. The wrapper runs A with learned openings, neural priors and `--alphas 0.5,0.75,1.0` directly against `ef22785e`. Both sides have the same decision budget. For both budgets set `--budgets 300,1000` on the first invocation and keep it unchanged for resume and report. Check every searched cell on both splits, including controls and replays.
