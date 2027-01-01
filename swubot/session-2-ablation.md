# SWUBot Session 2 smoke and ablation

This report covers the bounded Stage 4.1 warm start on Crossfire 1.6.0. **A** uses 208 static AST features. **B** adds 64 frozen text features. Both use the same live features, legal candidates, two-layer 128-wide network and search adapter. See the [reproduction guide](../docs/crossfire/swubot-neural.md) and [experiment ledger](experiments.jsonl).

## Human Checkpoint 2

**Keep the heuristic PUCT baseline and hold the cloud scale-up.** The infrastructure passed the CPU gates. Neither warm start won a majority against `ef22785e` at equal time. The 50% blend consistently helped. AST-only A with that blend was the only neural configuration to pass every control on both splits at both budgets. Its best complete score was **46.92%** on unseen cards at 300 ms.

Use A as the starting point for further experiments if approved. Frozen text improved opening resource selection, but its overall unseen-card agreement gain was only 0.23 percentage points and its pure neural search was weaker. The immediate obstacles to scaling are repeatable play cancellations, an engine recursion and an intermittent defeat assertion. CUDA also needs a hardware preflight. No model was promoted and no cloud job was started.

[Policy and value metrics](#validation-policy) · [Arena results](#arena-results) · [Paired differences](#paired-differences) · [Unfinished games](#unfinished-games)

## Data and integrity

The teacher was the Step 0 heuristic PUCT at 100 ms per decision, with its inherited 250 ms setup allowance. The generated inputs include all choice types and forced continuations. The loss uses the full visit distribution where searched, the selected choice otherwise, terminal win/draw/loss, and two auxiliary targets. The selected root value is retained in the data. Neither model trained on validation positions or tactical diagnostics.

| Cohort | Games | Decisions | Distinct leaders | Held-out titles |
| --- | ---: | ---: | ---: | ---: |
| Training after selection | 3,150 | 310,295 | 162 | 0 of 50 |
| Seen-leader validation | 128 | 13,063 | 134 | 0 of 50 |
| Unseen-card validation | 128 | 12,834 | 87 | 50 of 50 |

The training lists included 3,150 tournament, 1,575 mutated, 945 synergy and 630 plausible random decks. The schedule checks train-only identities, cluster separation and title and copy overlap with both development cohorts. The admitted decks included 2,261 distinct cards. The optional MiniLM projection was fitted on 2,136 nonempty training texts only. All 256 lists in the unseen-card teacher cohort contained at least one of the held-out cards.

- The original two-hour actor clock covered both schedules and the interruptions, ending after 6,897 seconds. The first schedule (seed 45231) was discarded after an engine recursion on a Jango Fett attack against Kelleran Beq. The [run log](run-log.md) and ledger identify the engine path and the two-unit reproduction.
- The second schedule (seed 45232) resumed after an `Unsettled defeat` assertion on training index 112. That same scheduled game completed on retry. Three games reached 1,500 decisions without a terminal result (566, 2264, 2378). No outcome was imputed. The remaining jobs ran separately with the identical producer, deck pairs, seeds and deadline. The original error markers were retained.
- Of 3,200 training slots, 3,183 finished. Five ten-game blocks were incomplete, including the three affected by cutoffs. The audit discarded those blocks, including 33 finished games, before either learner ran. The 3,439 finished training and validation games passed 321,849 differential checks on hidden information before block selection. Every admitted training record matched the regenerated schedule. The training sample may underrepresent positions that lead to long or cycling games.
- The learner used the same 69 source shards, index selection, seed 15327, batch size 128 and optimizer schedule for both variants. Each paused after step two, resumed, and completed all 19,648 steps over eight epochs. A separate interrupted-run test reproduced weights, optimizer and RNG exactly. The local cohort name is `s2-smoke`. Its audit uses `--allow-partial --exclude-failed 566,2264,2378`. Both learners use `--allow-partial` with that audited selection. The two validation cohorts are complete.

## Runtime

| Variant | Parameters | Training | FP32 single / batch 8 | Max FP32 logit error | INT8 single / batch 8 |
| --- | ---: | ---: | ---: | ---: | ---: |
| A | 823,527 | 26.2 min | 0.393 / 0.467 | 0.00007439 | 0.250 / 0.299 |
| B | 831,719 | 27.9 min | 0.388 / 0.473 | 0.00003815 | 0.258 / 0.286 |

Times are mean milliseconds per position for native Bun inference on one CPU thread over 256 real positions, including padding. Both FP32 exports met the latency and parity gates. Each agreed with the PyTorch top choice on 254 of 256 inputs. All four discrepancies had reference logit gaps below 0.0000002. Dynamic INT8 changed the signed value by up to 0.254 for A and 0.246 for B on single inputs. The arena uses FP32.

The separate loopback batching test used three Bun clients and an explicit 40 ms collection window. Both checkpoints reached batches of 24 and matched the reference predictions in each client. The wrong checkpoint and malformed requests were rejected. A shorter 8 ms trial with two A clients showed no overlap. These are CPU transport tests. The local environment exposes no CUDA device to PyTorch. GPU performance remains unmeasured.

## Validation policy

All rates use non-forced decisions with at least two legal candidates. Top-1 and top-3 compare with the teacher's actual selection. Soft cross-entropy (CE, nats) uses its distribution. The delta is B minus A in percentage points, with 95% intervals from 5,000 paired whole-game resamples. `Held-out visible` is a subset with a held-out face visible, inspected or offered by name. `PUCT subset` includes only searched decisions. Subsets overlap the main categories.

| Split and choice | Rows | A top-1 / top-3 | B top-1 / top-3 | Top-1 delta [95%] | CE A / B |
| --- | ---: | ---: | ---: | ---: | ---: |
| Seen · Overall | 12,011 | 55.02% / 86.44% | 55.37% / 86.93% | +0.36 [−0.33, +1.06] | 1.4222 / 1.4240 |
| Seen · Action | 6,409 | 53.41% / 84.29% | 53.50% / 84.69% | +0.09 [−0.74, +0.97] | 1.6318 / 1.6358 |
| Seen · Setup | 256 | 52.73% / 85.16% | 61.33% / 90.23% | +8.59 [+2.34, +14.84] | 1.9873 / 1.9714 |
| Seen · Regroup | 1,688 | 39.34% / 76.95% | 42.00% / 77.07% | +2.67 [+0.42, +4.83] | 1.5813 / 1.5810 |
| Seen · Mulligan | 255 | 60.78% / 100.00% | 60.78% / 100.00% | +0.00 [+0.00, +0.00] | 0.6702 / 0.6683 |
| Seen · Initiative | 128 | 100.00% / 100.00% | 100.00% / 100.00% | +0.00 [+0.00, +0.00] | 0.0001 / 0.0001 |
| Seen · Other prompts | 3,275 | 64.21% / 94.05% | 63.30% / 94.60% | −0.92 [−2.32, +0.45] | 1.0001 / 1.0005 |
| Seen · PUCT subset | 11,427 | 54.21% / 85.85% | 54.62% / 86.41% | +0.40 [−0.32, +1.14] | 1.4634 / 1.4644 |
| Unseen · Overall | 11,840 | 54.59% / 87.36% | 54.82% / 87.16% | +0.23 [−0.34, +0.79] | 1.4178 / 1.4197 |
| Unseen · Action | 6,441 | 53.47% / 85.75% | 54.11% / 85.67% | +0.64 [−0.11, +1.40] | 1.5891 / 1.5929 |
| Unseen · Setup | 256 | 52.34% / 84.77% | 59.77% / 88.67% | +7.42 [+1.56, +13.67] | 1.9975 / 1.9911 |
| Unseen · Regroup | 1,702 | 41.60% / 78.20% | 43.30% / 77.50% | +1.70 [−0.50, +3.85] | 1.5936 / 1.5931 |
| Unseen · Mulligan | 253 | 57.31% / 100.00% | 57.31% / 100.00% | +0.00 [+0.00, +0.00] | 0.6852 / 0.6853 |
| Unseen · Initiative | 128 | 100.00% / 100.00% | 100.00% / 100.00% | +0.00 [+0.00, +0.00] | 0.0001 / 0.0001 |
| Unseen · Other prompts | 3,060 | 62.25% / 94.48% | 60.23% / 93.95% | −2.03 [−3.44, −0.56] | 1.0311 / 1.0310 |
| Unseen · Held-out visible | 6,499 | 52.79% / 85.98% | 53.04% / 85.87% | +0.25 [−0.54, +1.03] | 1.4566 / 1.4598 |
| Unseen · PUCT subset | 11,231 | 53.82% / 86.77% | 54.10% / 86.57% | +0.28 [−0.32, +0.87] | 1.4603 / 1.4619 |

The largest consistent policy improvement from text was on selecting two setup resources. On unseen cards the improvement was 7.42 points over 256 such decisions. The overall unseen top-1 difference was only +0.23 points, with an interval spanning zero. B had higher overall unseen CE by 0.00189 nats (95% interval +0.00068 to +0.00323). Among decisions with a visibly held-out card, the top-1 difference was +0.25 points. These intervals describe sampling variation across validation games for one training seed.

## Validation value

Brier is the sum of squared errors across win, draw and loss. MSE compares predicted win minus loss with the signed result. ECE is the decision-weighted absolute error in predicted score across ten equal-width bins. Lower is better for all three. No validation game was drawn. A constant 50/50 forecast has Brier 0.5 and MSE 1 here.

| Split and choice | Rows | Brier A / B | MSE A / B | ECE A / B |
| --- | ---: | ---: | ---: | ---: |
| Seen · Overall | 12,011 | 0.4164 / 0.4690 | 0.8327 / 0.9379 | 0.1140 / 0.1524 |
| Seen · Action | 6,409 | 0.4082 / 0.4616 | 0.8163 / 0.9231 | 0.1104 / 0.1507 |
| Seen · Setup | 256 | 0.5761 / 0.6218 | 1.1523 / 1.2437 | 0.1692 / 0.2467 |
| Seen · Regroup | 1,688 | 0.4386 / 0.4879 | 0.8771 / 0.9758 | 0.1319 / 0.1708 |
| Seen · Mulligan | 255 | 0.5813 / 0.5966 | 1.1626 / 1.1932 | 0.1870 / 0.2017 |
| Seen · Initiative | 128 | 0.5886 / 0.6065 | 1.1773 / 1.2130 | 0.2071 / 0.2641 |
| Seen · Other prompts | 3,275 | 0.3889 / 0.4464 | 0.7778 / 0.8928 | 0.1030 / 0.1348 |
| Seen · PUCT subset | 11,427 | 0.4152 / 0.4698 | 0.8304 / 0.9397 | 0.1126 / 0.1525 |
| Unseen · Overall | 11,840 | 0.4322 / 0.4480 | 0.8645 / 0.8959 | 0.1287 / 0.1370 |
| Unseen · Action | 6,441 | 0.4175 / 0.4341 | 0.8350 / 0.8682 | 0.1208 / 0.1307 |
| Unseen · Setup | 256 | 0.5362 / 0.5237 | 1.0725 / 1.0474 | 0.1615 / 0.1579 |
| Unseen · Regroup | 1,702 | 0.4439 / 0.4616 | 0.8878 / 0.9231 | 0.1319 / 0.1390 |
| Unseen · Mulligan | 253 | 0.5556 / 0.5536 | 1.1112 / 1.1072 | 0.1711 / 0.1710 |
| Unseen · Initiative | 128 | 0.5529 / 0.5618 | 1.1058 / 1.1236 | 0.1814 / 0.1915 |
| Unseen · Other prompts | 3,060 | 0.4328 / 0.4498 | 0.8655 / 0.8995 | 0.1353 / 0.1535 |
| Unseen · Held-out visible | 6,499 | 0.4317 / 0.4408 | 0.8634 / 0.8815 | 0.1321 / 0.1448 |
| Unseen · PUCT subset | 11,231 | 0.4352 / 0.4507 | 0.8704 / 0.9014 | 0.1299 / 0.1391 |

Both models were overconfident. In the top score bin on unseen-card games, A predicted 96.1% and realized 86.2%. B predicted 96.0% and realized 83.9%. Opening values were particularly unreliable. A had lower aggregate Brier and calibration error on both cohorts. The unseen Brier difference of +0.0157 has a wide 95% interval of −0.0398 to +0.0703. The ledger contains all calibration bins, paired differences and agreement with the visit mode.

## Arena design

The arena used closed lists, seed 78133, paired seat swaps and the same chance stream and decks for A and B. Each cell has 146 scheduled pairs. Seen-leader games cover 292 lists across 134 leaders. Unseen-card games cover all 292 qualifying lists across 87 leaders and 268 clusters. Those lists include all 50 held-out cards. Each pair is one bootstrap unit.

Raw policy uses no search and plays Greedy-Script. Searched models use the same neural prior. Pure uses the neural value, and blend averages it with the heuristic. Both play against the original six policy modules from `ef22785e`, byte-verified from Git on the shared engine. Budgets are 300 or 1,000 ms on both seats, with equal inherited setup allowances. The observed mean also includes proofs, singleton choices and early terminations. Each cell requires fixed-work digest-identical mirrors, strictly over 90% wins against Greedy-Script, no incomplete games or fallbacks, hidden-state invariance, 128 One-HP pairs and six complete chains. Searched cells have 32 additional Greedy-Script pairs each. Raw cells use their full match for that control.


### Tactical controls

| Policy | Win now | Stop lethal | Both | Chains |
| --- | ---: | ---: | ---: | ---: |
| Step 0 teacher | 128 | 128 | 128/128 | 6/6 |
| A raw | 128 | 0 | 0/128 | 5/6 |
| B raw | 128 | 1 | 1/128 | 5/6 |
| Each pure and blended search at both budgets | 128 | 128 | 128/128 | 6/6 |

The pairs span 114 leaders and 128 units. Increasing the opponent's base HP by one turns an immediate win into a position requiring defense. Both raw policies nearly always missed the defensive switch and failed the Shield chain. Keep the tactical checks active in searched play. All policies, including Greedy-Script and both historical budget settings, passed the fixed-work hidden-information checks.

## Arena results

The six workers attempted all **6,944 games** in 14 h 45 min including the controls and replays. The 5,840 main games produced 5,818 results and 22 cutoffs. The 80 mirror games and 1,024 separate Greedy-Script controls all finished. The command returned a failing exit status for the cutoffs. There were no illegal moves, errors, timeouts or fallbacks. All 537,837 hidden-state comparisons passed, including 486,866 in the main games. The selected loss from each of the 20 comparisons reproduced its command digest, covering 2,581 commands and a further 2,116 hidden-state comparisons.

Each row used 292 distinct lists. W / D / L counts every finished game. Scores give half credit for draws and use only whole seat pairs. Any row with fewer than 146 pairs is diagnostic only. Cutoffs have no score, and the other game in each affected pair also drops out of the paired estimate. The 95% intervals are percentile intervals from 5,000 resamples of whole pairs. Elo Δ is the log-odds conversion of the paired score relative to that row's opponent. It is omitted for incomplete rows.

Budgets are in milliseconds. The raw rows face Greedy-Script and use the main match as their Greedy control. All other rows face `ef22785e` and use separate controls. Seconds per game show the mean total decision time for the candidate and then its opponent across all scheduled games, including cutoffs. For failed controls, the table lists the reasons.

### Seen leaders

| Model and budget | W / D / L | Cutoffs | Pairs | Score [95%] | Elo Δ | Wins vs Greedy / games | Seconds per game | Controls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| A raw | 197 / 0 / 93 | 2 | 144 | 67.71% [63.19, 72.22] | — | 197 / 290 | 0.14 / 0.01 | Greedy, tactics, cutoff |
| A pure 300 | 83 / 0 / 208 | 1 | 145 | 28.28% [24.14, 32.41] | — | 51 / 64 | 12.65 / 13.30 | Greedy, cutoff |
| A pure 1,000 | 93 / 0 / 199 | 0 | 146 | 31.85% [27.05, 36.64] | −132.1 | 57 / 64 | 39.22 / 42.42 | Greedy |
| A blend 300 | 120 / 0 / 172 | 0 | 146 | 41.10% [35.96, 45.89] | −62.5 | 59 / 64 | 13.40 / 13.68 | Pass |
| A blend 1,000 | 135 / 0 / 157 | 0 | 146 | 46.23% [41.78, 50.68] | −26.2 | 63 / 64 | 41.69 / 42.62 | Pass |
| B raw | 185 / 0 / 105 | 2 | 144 | 63.54% [59.38, 67.71] | — | 185 / 290 | 0.16 / 0.01 | Greedy, tactics, cutoff |
| B pure 300 | 61 / 0 / 229 | 2 | 144 | 20.83% [16.67, 25.00] | — | 49 / 64 | 12.60 / 12.63 | Greedy, cutoff |
| B pure 1,000 | 73 / 0 / 219 | 0 | 146 | 25.00% [20.55, 29.79] | −190.8 | 59 / 64 | 36.58 / 40.84 | Pass |
| B blend 300 | 121 / 0 / 171 | 0 | 146 | 41.44% [36.30, 46.23] | −60.1 | 61 / 64 | 12.98 / 13.54 | Pass |
| B blend 1,000 | 125 / 0 / 167 | 0 | 146 | 42.81% [38.36, 47.26] | −50.3 | 61 / 64 | 41.78 / 43.30 | Pass |

### Unseen cards

| Model and budget | W / D / L | Cutoffs | Pairs | Score [95%] | Elo Δ | Wins vs Greedy / games | Seconds per game | Controls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| A raw | 192 / 0 / 93 | 7 | 139 | 67.99% [62.59, 73.02] | — | 192 / 285 | 0.24 / 0.01 | Greedy, tactics, cutoff |
| A pure 300 | 88 / 0 / 204 | 0 | 146 | 30.14% [25.00, 34.93] | −146.1 | 50 / 64 | 12.26 / 13.14 | Greedy |
| A pure 1,000 | 93 / 0 / 199 | 0 | 146 | 31.85% [27.05, 36.64] | −132.1 | 57 / 64 | 38.70 / 41.21 | Greedy |
| A blend 300 | 137 / 0 / 155 | 0 | 146 | 46.92% [42.12, 51.71] | −21.4 | 60 / 64 | 12.98 / 13.25 | Pass |
| A blend 1,000 | 125 / 0 / 167 | 0 | 146 | 42.81% [38.70, 46.92] | −50.3 | 60 / 64 | 40.60 / 42.06 | Pass |
| B raw | 170 / 0 / 115 | 7 | 139 | 59.71% [54.68, 64.75] | — | 170 / 285 | 0.26 / 0.01 | Greedy, tactics, cutoff |
| B pure 300 | 59 / 0 / 233 | 0 | 146 | 20.21% [16.10, 24.32] | −238.6 | 49 / 64 | 11.23 / 12.35 | Greedy |
| B pure 1,000 | 57 / 0 / 235 | 0 | 146 | 19.52% [15.41, 23.97] | −246.1 | 55 / 64 | 37.64 / 41.15 | Greedy |
| B blend 300 | 139 / 0 / 152 | 1 | 145 | 47.59% [42.76, 52.41] | — | 59 / 64 | 12.65 / 13.89 | cutoff |
| B blend 1,000 | 112 / 1 / 179 | 0 | 146 | 38.53% [33.90, 43.15] | −81.2 | 58 / 64 | 40.21 / 42.14 | Pass |

Eight of the 20 comparisons passed all controls, including seven of eight blends. The strongest complete score against the search baseline on seen leaders was A blend at 1,000 ms (46.23%). On unseen cards it was A blend at 300 ms (46.92%). Both intervals include 50%. No searched point estimate reached 50%. B blend at 300 ms on unseen cards had a higher diagnostic score of 47.59% but one game failed to finish. Both raw models won a majority of completed games against the script and fell well short of the required win rate of over 90%.

### Paired differences

Numbers are percentage points with a 95% interval and the number of matched pairs in parentheses. Each comparison uses only pairs that finished in both arms. Fewer than 146 means the contrast is diagnostic. Each test uses the same opposing policy, decks, seat assignments and chance seeds across the two arms. The estimates compare results against that shared opponent. There was no separate A versus B tournament. The intervals are unadjusted for multiple comparisons.

| Comparison | Seen leaders | Unseen cards |
| --- | ---: | ---: |
| B − A, raw | −3.85 [−8.74, +0.70] (143) | −8.82 [−14.71, −2.94] (136) |
| B − A, pure 300 | −7.34 [−12.59, −2.10] (143) | −9.93 [−16.44, −3.77] (146) |
| B − A, pure 1,000 | −6.85 [−13.01, −0.68] (146) | −12.33 [−18.15, −6.85] (146) |
| B − A, blend 300 | +0.34 [−6.51, +7.19] (146) | +1.03 [−4.83, +6.90] (145) |
| B − A, blend 1,000 | −3.42 [−8.56, +1.71] (146) | −4.28 [−10.10, +1.88] (146) |
| Blend − pure, A 300 | +12.76 [+6.90, +18.62] (145) | +16.78 [+10.27, +23.29] (146) |
| Blend − pure, A 1,000 | +14.38 [+8.56, +19.86] (146) | +10.96 [+4.79, +17.12] (146) |
| Blend − pure, B 300 | +20.83 [+15.63, +26.04] (144) | +27.59 [+21.38, +33.79] (145) |
| Blend − pure, B 1,000 | +17.81 [+12.33, +23.29] (146) | +19.01 [+13.36, +24.32] (146) |

The 50% blend gained 10.96 to 27.59 points over pure neural value across the eight matched comparisons. Each individual interval excluded zero. Adding frozen text reduced pure search scores in every comparison. The largest difference was on unseen cards at 1,000 ms, where B scored 12.33 points below A. For the blends, all four B minus A intervals included zero. Text's improvement in opening resource selection did not yield a clear increase in game strength.

The same per-decision limits produced slightly different thinking times. The candidates spent less total time on average in each searched comparison. Neural search also reached fewer plies on average in all 16 comparisons. For example, on unseen cards at 300 ms, A blend averaged 297 ms per non-forced decision against 296 ms for the baseline, and 3.69 versus 4.27 plies per searched decision. These figures describe measured workloads. The experiment did not isolate the effect of search depth from that of the predicted values.

### Unfinished games

Eighteen raw games and four 300 ms games reached 1,500 commands. The incomplete results cannot overturn the point estimates on this roster. Even the mathematical upper bound with every cutoff favorable to its candidate is 140/292 (47.95%) in the strongest affected search comparison and 199/292 (68.15%) in the strongest affected raw comparison. These bounds concern the scheduled games only. No result was imputed.

**All 22 cutoffs had a repeating cancellation.** The trace ending in `play-cancelled` was followed by the same declaration hundreds of times. Twenty-one involved Exploit. The exception was a replacement discard for Bamboozle. In the 18 zero-search cases the raw policy was the actor making the repeated choice. The following four involved a searched policy. Pair indices are zero-based.

| Comparison | Pair | Seed | Actor making repeated declaration | Card | Declarations |
| --- | ---: | ---: | --- | --- | ---: |
| A pure 300, seen | 117 | 2835677752 | Candidate B seat | Swarming Vulture Droid | 729 |
| B pure 300, seen | 96 | 1952485611 | Candidate B seat | Bamboozle | 513 |
| B pure 300, seen | 122 | 3196685171 | Candidate A seat | Infiltrating Demolisher | 722 |
| B blend 300, unseen | 129 | 3460392006 | `ef22785e` B seat | Squadron of Vultures | 713 |

For example, the Bamboozle player selected `discard-instead`, declined the discard and attempted the play again. In the blended game the historical opponent attempted 713 plays and received 712 cancellations. That comparison still fails the completion gate. The logs do not establish that the three training cutoffs had the same cause.

The offline diagnostic used the original decks, chance seed and policies from each saved pair. It fed each side's recorded search boundaries to `resolvePolicy` in order, as in [the replay worker](../play/bot/eval/worker.ts). It observed projected choices with [the trace helper](../play/bot/eval/forensics.ts) while running `playGame` with the original 1,500-command cap. It required the same command digest, boundary sequences, command count and null score. All 33,000 commands were covered. No score was replaced.

The raw path selects its top prediction before the rank filter. In the four searched traces the repeated declaration carried the reason `prevent visible loss`. The current rank penalty for a cancelled play cannot suppress it when the tactical filter leaves a single candidate. A follow-up should test a general way to avoid reissuing an identical failed declaration and payment on an unchanged board. It should still allow a different payment, a different target or a later play after the board changes. Keep this separate from card-specific tuning and verify it on independent scenarios before more data generation.

### Before scaling

1. Reproduce the cancellation cases on synthetic positions and address the rules-engine issues from generation separately. Keep the existing completion and invariance checks.
2. On approved hardware, run the launcher checks and pinned actor parity with a CUDA server. Measure batch occupancy, throughput and GPU memory on that host. The local CPU measurements do not establish GPU speed.
3. Reassess the cost of scaling after these checks. The local run stopped at Human Checkpoint 2. It used only the training partition and two development partitions. No sealed evaluation, further self-play, database work or UI work was performed.
