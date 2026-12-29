# SWUBot session 1

All work is local to `feature/swubot`. Machine-readable trials and decisions are in [experiments.jsonl](experiments.jsonl).

## Baseline and prerequisite

- Started from `85bf5564` with Crossfire 1.5.0. On 40 frozen tournament games the authoritative engine averaged 3.176 ms per input. The first simulation and query changes matched the pre-edit 100-game trace and the LocalGame parity run.
- The untouched commit passed 3,787 checks and failed three. The first speedup branch passed 3,792 and failed the same catalog, official leader count and title checks. Saved the speedup changes separately while expanding coverage at the user's request.
- Crossfire's 2,473 entries included seven preview IDs replaced in the official catalog. The remaining gap was 71 Twin Suns cards and 15 Icons cards, including one leader. The prerequisite keeps the 1.5.0 content hash and release contract for historical games. It covers two-player core practice only.
- Built the local 1.6.0 catalog with Darth Maul, the other 85 missing cards and seven canonical ID replacements. The source of card identities and printed text is the checked-in official catalog. All 2,559 identities now resolve, including 180 leaders. This is coverage of core practice. The release was neither published nor activated.
- Verified a new three-command 1.5.0 journal recorded on `85bf5564` using two retired preview IDs. Hand-to-deck choices are private in new games. Old journals retain their exact facts and the projector redacts the affected private choices. Checked token replacement, leader roles, ability loss and 48 seeded all-new-card games. The follow-up read-only review had no actionable findings.
- The first full prerequisite run passed 3,870 checks, missed one additional Icons preview ID fixture, and hit the unmodified timeouts on two full replay tests. Both replay tests passed together on an isolated rerun. Updated only the seven canonical IDs in that preview fixture. Version references in the broader repository documentation were left outside this session’s file scope.
- Director Krennic’s official text uses a minimum cost of seven. With user approval his earlier maximum-cost test now explicitly uses 1.5.0 and keeps every assertion. In 1.6.0 six is ineligible, seven costs five and eight costs six. The corrected `3fcc982a` passed all 3,882 checks, the demo replay, the 992-node schema check, the local release export and the executable archive smoke test. Both targeted follow-up reviews had no actionable findings.

## Phase 0

The simulator is internal. It accepts typed, offered choices and injected chance inputs and discards both ordinary and Exploit rollback journals. Live `advance` still parses and independently checks the input, resolves and records facts and validates the state. Read caches end before mutation. Run `bun --no-env-file play/bot/gate.ts` for the frozen 100-game digest and exact forced-step parity, or `bun --no-env-file play/bot/benchmark.ts 40 sim` for the profiling workload.

- Isolated CPU 0 means on 40 games were 0.756, 0.752 and 0.809 ms. On 100 games they were 0.726, 0.734, 0.718 and 0.694 ms. All matched the 1.5.0 pre-edit digests. The 100-game LocalGame comparison matched every settled position across 31 leaders, 10,986 decisions, 825 forced choices and 428 random requests. A separate 48-game check compared the 1.6 changes with both fast paths.
- Stopped under the <1 ms plateau rule after the three measured p50 improvements below 10%. The primary 0.5 ms target was not reached. Structured copies and trigger and ability evaluation remain prominent. The reverted specialized card copier and contended measurements are retained in the ledger.
- Full Gate 0 check passed 3,889 tests and the replay demo. Added a permanent 1.6 differential trace after review. It matches all 3,989 inputs against the `3fcc982a` authority, superseding the earlier one-off check before Krennic’s correction. Entry 22 misstates the reviewer’s command order. The reproducible arguments are `100 sim`, and those unverified times are excluded.
- Eight simultaneous CPU-pinned workers achieved 5,606 steps/s summed over timed steps and 3,825 steps/s including setup and hashing (90,576 steps in 23.68 s). This is below 15,000 steps/s. Use measured rates for offline scheduling. No additional optimization passes under the stop rule.

## Phase 1

- Local read-only export found 62,027 supported mainboards among 64,707 public system-imported tournament decks. Canonicalizing quantities yielded 53,296 unique lists. Joining lists under each leader by set or multiset Jaccard ≥ 0.85 produced 27,201 transitive components. Train contains 20,401 components and 36,854 lists. Validation with familiar leaders contains 2,720 components and 4,848 lists. The card ablation holds out 50 cards and filters its roster to lists actually containing them.
- Pinned index SHA-256 is `8c3d9045afcf05386155c9ec9184205f95979026a543462384a70f1315208eac`. The detailed data stays in ignored storage. The three sealed partitions were generated, hashed on write and left unopened. To reproduce using the same sanitized database, run `bun run play:bot:eval --export-decks`.
- `bun run play:bot:eval --pairs 250 --workers 6` ran both assignments for 500 lists spanning 134 validation leaders. After separating the host and policy RNG streams Greedy-Script vs Random had 478 wins and 22 losses, 95.6% wins (Wilson 95% interval 93.4–97.1%). No errors, cutoffs, illegal inputs or timeouts. Self-play scored 50% with matching per-pair input digests. Calibration anchors cannot be promoted. Greedy-Script vs itself scored 50% and did not pass the >90% promotion threshold. Four lists also ran through a custom JSON manifest.
- Each CLI run saves a Markdown report, JSON results, a split-specific rating history and up to eight projected loss traces under the ignored `.swubase/swubot/arena/` directory. Offsets count pairs and the seed fixes both roster and draws. Counts, checksums and paths are in the ledger. The two control assignments use identical seat RNG streams. Missing analysis or invalid moves stop evaluation.
- The independent tactical track engine-verified 128 one-HP pairs before inference, with 114 leaders and 128 different attackers. Greedy-Script solved both decisions on every pair. Greedy-Script solved five of six additional action chains covering combat, removal, Plot and initiative. It missed the Shield sequence. These diagnostics are never training data.
- Review identified a host-seed disclosure in the first calibration protocol and a shortcut in the Plot puzzle. Replaced the ID with a constant, used independent streams and secret projection keys, and verified the Plot line fails without both attacks. Source digests separate implementations and rating histories. Short and open-list trials cannot qualify a candidate. The first repeat stopped on two valid names absent from the legacy title snapshot. Reproduced both, switched validation to the engine's active names and added all-title coverage. The focused follow-up review had no new actionable findings.
- Gate 1 passed all 3,912 tests. The final calibration used source digest `d00a0215fcf5` (prefix), 23 focused tests passed, and the reviewed change contains no detailed deck data.

## Phase 2

- `play/bot/agent.ts` creates the seat policy. It profiles the starting list once. Legal composite choices, visible tactical proofs, the race and material evaluator, Beam/Expectimax and single-observer PUCT run in process. Search compares all root choices on common samples. It resolves payments, choices and triggers before advancing one action ply and carries initiative through regroup. After six continuation choices it completes long chains in priority order. A 95-command replay with a repeated damage effect went from 7,539 to 3,911 nodes on the 24 target decisions.
- The closed-list prior uses only the 36,854 train lists and 2,000 distinct mainboard cards. If absent, the loader rebuilds it from the pinned train partition and checks `play/bot/beliefs/pin.json`. Open-list practice uses the supplied multiset. `bun --no-env-file play/bot/beliefs/validate.ts` measured 38,784 targets on 4,848 validation lists. Four observed cards improved top-12 accuracy from 51.39% to 53.83% with smoothed likelihoods. Uniform compatible draws scored 1.35%.
- Policies get seat projections and a sampler. The server alone keeps command handles. Samples replace hidden slots, remove unannounced triggers and normalize IDs. The arena also varies hidden cards, bindings and private draw triggers at real decisions. New tests include simultaneous draws, inspections, rescues, Credits, Exploit and Plot. If the observer has already claimed, a failed search followed immediately by a play can look like a search hit. The sampler counts the revealed title and leaves the ambiguous position unknown.
- Loss reviews exposed a wasted deploy, an Exploit retry loop and premature claims. The stronger Greedy-Script won 497/500 against Random. Regression positions cover the opposing initiative lines, small attackers after a claim, and a defense that cannot count on a favorable mill. The loss verifier uses projected traces and exact recorded search cutoffs. The eight worst development losses must replay to identical command digests. A failed batch gets no ladder weight.
- The first timed qualification had 321 wins in 329 completed games before engine failures. The first 300 and 1,000 ms comparisons completed 59 and 137 games. All three batches were rejected. A bot-side filter for conflicting discard permissions could suppress the only legal Salvage play, so it was removed. With user approval `65dbe1b5` resolves that interaction with Cobb Vanth, Maz Kanata’s delayed return, Lightsaber recursion with Advantage and rescue uniqueness in 1.6.0. Six new tests failed on the previous build. All 3,918 checks passed after the fixes, both frozen traces matched and parity stayed exact over 100 games. The 1.6.0 catalog checksum is unchanged. Earlier experimental 1.6.0 builds differ in these positions. Cham Syndulla’s outgoing damage trigger remains a separate known issue.

### Closed-list measurements

Source SHA-256 `bd7979ed6c667194f9f568b4e2f422c65984961ca361171295a1ac0527b11683`, `val-seen-leaders`, seed 2481. Each pair uses both seat assignments for the same two lists and draw seed. Earlier pilots are excluded. Wilson intervals describe individual games. Paired intervals resample complete matchups 20,000 times with seed 457921 and take the 2.5th and 97.5th percentiles. The pooled comparison keeps all four games of each matchup together.

| PUCT versus Beam/Expectimax | Wins / games | Paired score, 95% interval | Mean deepest action ply, PUCT / Beam | Mean ms, PUCT / Beam |
| --- | ---: | ---: | ---: | ---: |
| 300 ms | 147 / 288 | 51.0% (46.9–55.2%) | 4.10 / 3.01 | 234 / 237 |
| 1,000 ms | 170 / 288 | 59.0% (54.5–63.5%) | 5.37 / 4.16 | 764 / 763 |
| Equal-weight combined | 317 / 576 | 55.0% (51.6–58.5%) | | |

Selected **PUCT ISMCTS** by the combined score. The shorter comparison alone is inconclusive. The two runs completed 54,190 hidden-state checks. All retained losses replayed exactly. Added engine-verified regressions for a phase-only power boost before regroup, a decoy in an opponent-chosen sacrifice and a zero-power Raid token.

| PUCT versus Greedy-Script | Wins / games | Wilson 95% | Decisions audited | Mean / p95 / max ms |
| --- | ---: | ---: | ---: | ---: |
| 300 ms, 8 workers | 482 / 500 | 94.4–97.7% | 20,750 | 230 / 322 / 1,015 |
| 100 ms, 4 workers | 473 / 500 | 92.3–96.3% | 20,988 | 78 / 112 / 441 |

Both settings completed 500 distinct lists spanning 134 leaders, self-play scored 50%, and every one of 128 tactical pairs and six longer chains passed. Zero errors, illegal moves, timeouts, cutoffs or observed information leaks. Each batch retained eight exact loss replays. Both counted a loss involving Cham. The budgets limit additional search. A proof or complete action can run over. The only 300 ms decision over one second had 16 units and 18 options. It replayed in 330 ms on an isolated core. For the lower-latency run, every call was under one second. Reproduce it with `bun run play:bot:eval --candidate puct --opponent greedy --timed --budget 100 --workers 4 --pairs 250`. Omit `--timed` for deterministic work limits.

### Search budget

| Direct PUCT comparison | Wins / games | Paired score, 95% interval | Direct Elo difference, 95% interval | Workers |
| --- | ---: | ---: | ---: | ---: |
| 400 vs 100 ms | 234 / 400 | 58.5% (54.8–62.3%) | +60 (+33 to +87) | 8 |
| 1,200 vs 400 ms | 230 / 400 | 57.5% (54.0–61.0%) | +53 (+28 to +78) | 6 |

The Bradley–Terry ladder with Greedy-Script at zero gave +499, +560 and +612 at 100, 400 and 1,200 ms. Each direct comparison used the same first 200 validation pairs and the same workers for both seats. The first 1,200 ms batch was rejected, including its 223 wins in 400 main games. A fixed-work self-play call took 5.22 s on a shared core. Rerunning the whole batch with one worker per physical core kept every check, seed, work limit and timeout unchanged. The slowest self-play decision was then 2.10 s. The eight loss replays in each run matched. New regressions cover a cross-arena power boost and a defender’s optional disclosure under Condemn.

### Review and verification

- At 300 ms, the closed-list tournament model won 204/400 against the same PUCT search with uniform compatible samples. The paired interval was 47.8–54.3%. The predeclared 400-pair extension had 400 wins and 399 losses in 799 completed games. The remaining game failed, so the extension was rejected and has no rating. There is **no demonstrated win-rate benefit** over uniform sampling. Prediction improved after four public observations. Across 2,720 validation clusters, the 95% bootstrap interval for the improvement over the initial leader/base distribution was 0.181–0.219 bits per target and 1.49–3.46 percentage points in top-12 hit rate.
- Pair 458, seat B, seed 1122812914 exposed Karis creating a new phase effect while the previous effects were expiring. Her legal target on input 39 failed validation. After the same-version cleanup the position reached a defeat on input 67. This diagnostic did not repair the incomplete batch. Further regressions cover a late attack that invalidated a regroup checkpoint and a Kazuda attack that carried a modifier into the next round. All five phase and round cases now resume in a fresh process. The 1.5.0 frame order is preserved.
- Review also found a two-action line that could be called certain while the defender could still respond privately. A hand card or hidden resource now leaves that line to search. The revised tests exercise both private sources independently, together and absent. The intermediate policy won 470/500 after this change and before the additional round cleanup.
- The large comparison tables above describe the source under test at selection. The final source hash is `9a662d48d20f50d63df5f2856118482d194df8763cf88a3c3d85d09bbf18a0fd`. The corrections affect both policies. Both pass the hidden-state checks, 128/128 lethal/defense pairs and all six longer tactics at 100, 300, 400, 1,000 and 1,200 ms fixed work. The original 100-game LocalGame comparison and both frozen traces match.
- **Final qualification** at 100 ms and four workers scored **475 wins in 500 games (95.0%)**, Wilson 95% interval 92.7–96.6%, paired interval 93.0–96.8%. It completed every game across 500 distinct lists and 134 leaders. Self-play was exactly 50%. All 20,879 seat decisions passed the hidden-state differential. There were no illegal moves, errors, cutoffs or timeouts. Mean, p95 and maximum were 82, 121 and 708 ms. The tactical precheck’s p95 was 21 ms. The eight loss replays matched on 889 commands. No skipped direct base kill was flagged. Some idle attacks and the known Cham loss remain. To reproduce, use the four-worker command above on the final source.
- Five small checks on the final source used 10 matchups each, with both seats, 2/4 self-play wins and 24/24 against Greedy-Script in each control. PUCT won 10/20 and 9/20 against Beam at 300 and 1,000 ms. Higher budgets won 12/20 in both direct comparisons. Tournament beliefs won 7/20 against uniform on the separate offset-450 cohort. No match errored or timed out. These checks are too small to establish superiority or replace the earlier selection studies. They are excluded from the pooled estimates.
- With CPU 4 reserved, the final 100 games averaged 0.865 ms per simulated step (median 0.552 ms, p95 2.956 ms). The earlier concurrent result was 1.211 ms. The primary 0.5 ms goal remains open. The 100-game LocalGame comparison matched on all 10,986 decisions, 825 forced choices and 428 random requests.
- Type checks and import boundaries passed. The full command passed 4,010/4,011 with one 5 s Kaz timeout. Two retries stopped after timeouts in recovery or Support and Kaz under contention. All three files passed together on CPUs 4 and 5, 27/27 in 22.71 s. Every test passed across runs, without changing tests or timeouts. A single green invocation of the complete final suite remains unconfirmed. The independent final review found no outstanding issues in the phase and round correction. The 1.6.0 engine archive was rebuilt from `3c161ee3`. Experimental earlier builds of 1.6.0 share the version identifier and can diverge on corrected positions.
- The optional exhaustive archive check was still running at the session cap. Archive construction, parity, the replay demo and individual recovery regressions passed.
- The supplemental comparisons reproduced 32 of 40 retained losses on 2906 commands. The session cap stopped the remaining replay checks (belief). These runs are excluded from qualification.

**Session 1 stopped for human review.** No sealed partition was opened and no training or production work was started.

## Phase 2.5

This pass compares PUCT to the Phase 2 policy at `f8313672`. The arena used closed lists on `val-seen-leaders` throughout. Each pair repeats the two decks and game seed with the policies in opposite seats. Draws count for half a point. Intervals resample whole pairs 20,000 times with seed 457921.

### Fixed-work ablations

Unless a comparison is specified, each row tests one change against the preceding retained version, starting with `f8313672`. The development cohort starts at pair 500 of seed 2481. A nominal 100 ms selects the existing 55-step work budget. Setup search gets 138 steps once enabled. These small comparisons screen for regressions. The wall-clock comparisons below measure overall strength.

| Change | Pairs | W / D / L | Score (paired 95%) | Decision |
| --- | ---: | ---: | ---: | --- |
| A1 Complete trigger and continuation alternatives before evaluation | 60 | 63 / 0 / 57 | 52.5% (47.5–58.3%) | Keep |
| A2 Value Epic Actions and captives, discount units with Bounties in material | 60 | 59 / 0 / 61 | 49.2% (46.7–51.7%) | Revert |
| A2b Apply Bounty risk to the board alone so the reward cannot depress attack priority | 120 | 121 / 1 / 118 | 50.6% (48.3–52.9%) | Keep |
| A3 Own hand quality and Smuggle or Plot resource options at full weight | 120 | 117 / 0 / 123 | 48.8% (45.0–52.5%) | Revert |
| A3b Reduce curve weight for small hands and large resource pools | 180 | 178 / 0 / 182 | 49.4% (46.4–52.5%) | Revert |
| A4 Search setup and regroup with the flat hand score | 180 | 153 / 1 / 206 | 42.6% (38.5–46.9%) | Revert |
| A4b Favor the deck plan in close decisions outside lethal races | 180 | 176 / 0 / 184 | 48.9% (45.8–51.9%) | Revert |
| A3c Add the A3b hand evaluator to A4b versus A4b alone | 180 | 185 / 0 / 175 | 51.4% (47.8–55.0%) | Check net effect |
| A4c A3c and A4b together versus A2b | 240 | 231 / 0 / 249 | 48.1% (45.2–51.0%) | Revert |
| A5 Compare keeping with five engine redraws and round-one rollouts, versus A2b | 180 | 181 / 2 / 177 | 50.6% (47.8–53.3%) | Keep |
| A6 Reserve action families in every crowded shortlist | 180 | 175 / 2 / 183 | 48.9% (46.9–50.8%) | Revert |
| A6b Add missing choices to the top ten up to a cap of fourteen | 180 | 176 / 2 / 182 | 49.2% (47.5–50.8%) | Revert |
| A6c Fill spare slots from all distinct actions before considering repeated targets | 240 | 238 / 2 / 240 | 49.8% (48.3–51.3%) | Revert |
| A6d Replace repeated choices within the original shortlist only | 300 | 297 / 2 / 301 | 49.7% (48.0–51.3%) | Revert |
| A7 Pack exact kills and spread incoming indirect damage, versus A5 | 180 | 181 / 1 / 178 | 50.4% (49.0–51.9%) | Keep |
| A8 Group unit targets by attacker, matching attacks by copies and repeated leader costs | 240 | 236 / 0 / 244 | 49.2% (48.1–50.0%) | Revert |
| A8b Group matching attacks by copies and repeated costs. Group by attacker only when unit attacks fill most of the shortlist | 240 | 240 / 0 / 240 | 50.0% (50.0–50.0%) | Keep |
| A4d Compare resource choices on common worlds at matching action depths, with hand quality and both resource searches, versus A8b | 240 | 245 / 0 / 235 | 51.0% (48.3–53.8%) | Keep |

### Replay review

- The A4c replay comparison covered all 110 games from the 55 pairs with a sweep. The challenger scored 13–25 in games where its resource choices always agreed with the previous deck plan. Among first disagreements, 6 wins and 13 losses involved growing past the target. These counts describe the selected replays. They cannot isolate the cause of the losses. The position at 647A that looked like a missed finish had damage prevention in effect.
- The A6 series displaced useful plays and spread a small search budget over extra actions. I dropped the blanket reservation rule after three revisions. In A8, grouping all attacks from the same unit could still drop a different trade or a playable card. In A8b, 50 pairs had different command traces. Each policy won one game in every pair. The engine fixtures also check a five-by-five attack grid and a leader action with sixteen sacrifice payments.
- A resource choice can look stronger simply because its rollout stops after our play and the other includes a reply. A4d pairs leaves by world and ply and blends that comparison with the PUCT mean. The setup search averaged 4.59 plies and the regroup search averaged 2.70. Engine fixtures cover opening curves, retaining the only answer to lethal damage, declining an unnecessary resource, and a mulligan that depends on what the rest of the deck can actually redraw.

### Wall-clock comparison

The temporary arena loaded two pinned PUCT policies. The six baseline files (`agent`, `evaluate`, `moves`, `profile`, `search`, `tactical`) matched `git show f8313672:play/bot/<file>.ts` byte for byte. The policies shared the unchanged engine, simulator, hidden-world reader, tournament prior, RNG and seat routing. The baseline source digest is `9a662d48d20f50d63df5f2856118482d194df8763cf88a3c3d85d09bbf18a0fd`. The ledger records both source digests, the exact command, controls, timings and local replay paths for each run.

Both seats used the same nominal time limit for ordinary decisions. The new policy gets the specified 2.5× time on its initial resource pair, capped at 1,500 ms. The opponent uses its original scripted setup. The arena records timed search boundaries for replay and uses the corresponding fixed work for the exact mirrored self-play control. The original 5 s timeout applies to every decision. The pilot starts at pair 800 of seed 2481.

| Pilot | Pairs | W / D / L | Score (paired 95%) | Hidden-state checks | Setup / regroup maximum |
| --- | ---: | ---: | ---: | ---: | ---: |
| B1, 100 ms | 240 | 242 / 1 / 237 | 50.5% (46.9–54.2%) | 47,413 | 284 / 193 ms |
| B2, 400 ms | 240 | 246 / 0 / 234 | 51.3% (47.5–55.0%) | 46,997 | 1,054 / 573 ms |

Both pilots used source `64a0029171dc` against the archived policy and covered the same 480 lists and 43 leaders. Both passed all controls and reproduced eight retained losses. Neither interval excluded 50%. The 848A replay showed an attack bonus going into resources at eight resources. The 850B replay also showed a late decision between the first action next round and a four-damage attack. These motivated a separate test for preserving a winning attack with a buff through regroup.

### Follow-up screens

These use the earlier fixed-work cohort and the same controls. The new regroup fixture gives the player a 3-power attacker facing a 6-HP base. The deck order puts Surprise Strike first to resource. The correct play keeps it and attacks for six after regroup.

| Change | Pairs | W / D / L | Score (paired 95%) | Decision |
| --- | ---: | ---: | ---: | --- |
| A9 Count attack bonuses and positive token effects in buff impact and hand mix, versus A4d | 240 | 243 / 0 / 237 | 50.6% (49.4–52.1%) | Keep |
| A10 Prioritize boosted attacks near lethal and keep a first-action win across sampled worlds | 300 | 296 / 0 / 304 | 49.3% (48.3–50.2%) | Revert |
| A10b Restrict that priority to our own follow-up inside regroup search, versus A9 | 300 | 301 / 0 / 299 | 50.2% (50.0–50.5%) | Refine |
| A10c Check the same winning play under every resource choice and sampled world, versus A10b | 240 | 240 / 0 / 240 | 50.0% (50.0–50.0%) | Keep |
| A11 Group repeated placements when targeted plays use most slots | 180 | 179 / 0 / 181 | 49.7% (49.2–50.0%) | Revert |
| A11b Apply that rule only to shortlists filled by abilities and targeted plays | 180 | 179 / 0 / 181 | 49.7% (49.2–50.0%) | Revert |
| A11c Group friendly placements when they and activations fill all the slots | 180 | 180 / 0 / 180 | 50.0% (50.0–50.0%) | Keep |
| A12 Always spend optional damage on surviving enemies after exact kills | 180 | 179 / 0 / 181 | 49.7% (49.2–50.0%) | Revert |
| A12b Offer both the exact kills and the split with extra damage before other targets | 180 | 179 / 0 / 181 | 49.7% (49.2–50.0%) | Revert |
| A12c Add that extra split only if room remains after all the original allocations | 300 | 299 / 0 / 301 | 49.8% (49.5–50.0%) | Revert |
| A13 Reuse the root shortlist for every deeper action, versus A11c | 180 | 178 / 0 / 182 | 49.4% (48.3–50.6%) | Revert |
| A13b Use the root rule at depth only if all ten slots are the same action type, versus A11c | 180 | 180 / 0 / 180 | 50.0% (50.0–50.0%) | Keep |

Five of the six losing A10 sweeps first diverged on an ordinary action. A10b limits the intervention to regroup search. A10c checks a single winning play for all resource choices in the same worlds and ignores an interrupted comparison. A11 displaced different Traitorous targets in pair 546. The retained version groups friendly placements while keeping opposing targets distinct. A13b retains the possibility of passing or claiming initiative against a leader with many ways to pay.

The optional damage extension flipped just pair 673. Replaying both seats identified the first change as spending three more points on a second unit after the first kill. All three screens scored below even, so I dropped the extra candidate. The bot retains A7's exact multi-kill allocation, including for a deployed Pilot. It spends mandatory excess on enemies first. For an “up to” amount, the exact-kill candidate may leave spare points unused. The basic allocation alternatives remain available.

### Qualification design

The frozen candidate digest is `9aaa0ba077b06dc620c76f78d80b6b2c7563ebde9bb55c6d6e6486ada5f8a643`. Run the full 1,800 pairs at each of 100 and 400 ms before scoring either budget as a win. Both schedules use seed 2481 and indices 3524–5323, with six workers on CPUs 0–5 under `taskset -c 0-7`. This yields 3,600 distinct lists per budget, 1,779 clusters and all 134 leaders. The roster wraps. No main-match list overlaps the Phase 2.5 screens or pilots, and the 1,800 game seeds differ from indices 0–1039. These are validation lists, some used in Phase 2.

Winning the head-to-head requires a score strictly above 50% at **both** budgets. For a statistically demonstrated gain, both paired 95% lower bounds must exceed 50%. The two-sided sign test on pairs with unequal scores is secondary. Report an interval crossing 50% as inconclusive. Use the fixed sample size, with no early stopping or pooling of pilots or budgets. The controls must pass separately for each run. Both policies must finish every game.

The independent review found no blocking issue on the frozen code. A win found in every sampled world is a preference in the resource score. The visit bonus can still outweigh it in a very uneven search. This is deliberate for hidden-world estimates. The separate public tactical proof still takes precedence.

### Qualification results

Phase 2.5 beat `f8313672` at both ordinary decision budgets. Both paired 95% intervals exclude 50%. The sign test counts pairs in which one policy earned more points than the other. The two budgets use the same matches and are reported separately.

| Budget | W / D / L | Score (paired 95%) | Pairs ahead / tied / behind | Two-sided sign test | Elo difference |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 ms | 2,021 / 0 / 1,579 | 56.14% (54.81–57.47%) | 431 / 1,159 / 210 | 1.67 × 10⁻¹⁸ | +42.9 |
| 400 ms | 2,057 / 2 / 1,541 | 57.17% (55.83–58.49%) | 439 / 1,179 / 182 | 1.87 × 10⁻²⁵ | +50.1 |

Both seats scored above 50% in both runs. The most common pairing was Boba Fett, Any Methods Necessary on both sides (248 pairs). As a post hoc check, removing all those pairs left 54.12% (52.67–55.61%) at 100 ms and 55.80% (54.40–57.20%) at 400 ms across the other 1,552 pairs.

| Budget | Head-to-head hidden checks | Mirrored self-play | Against Greedy | One-HP pairs | Chains | Replayed losses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 ms | 336,470 | 10–10 | 191–9 | 128/128 | 6/6 | 8/8 |
| 400 ms | 334,245 | 10–10 | 193–7 | 128/128 | 6/6 | 8/8 |

Including controls, 690,854 hidden checks passed across 7,640 completed games with zero leaks, illegal moves, errors, cutoffs or timeouts. The 16 loss replays matched the original input digests. The only apparent missed finishes in the retained traces were Talzin's Assassin twice in 4290A and Blue Leader once in 3996B. Engine replays of the direct attacks confirmed the defender could disclose for Condemn and prevent all damage. Declining would have lost, including under either trigger order in 4290A.

| Budget | Decision | Searched / offered | Mean / p95 / max (ms) | Mean plies / worlds |
| --- | --- | ---: | ---: | ---: |
| 100 ms | Setup | 3,600 / 3,600 | 252 / 260 / 291 | 6.23 / 2 |
| 100 ms | Regroup | 22,568 / 22,568 | 107 / 123 / 261 | 2.84 / 2 |
| 400 ms | Setup | 3,600 / 3,600 | 1,001 / 1,010 / 1,045 | 6.97 / 3 |
| 400 ms | Regroup | 22,474 / 22,475 | 403 / 422 / 618 | 4.11 / 3 |

The one immediate regroup decision (4334B) offered two copies of one card before the four-resource hold threshold. Phase 2.5 declined to resource 4,418 and 4,387 times respectively. Mulligan p95 was 38 and 33 ms. Action p95 was 127 and 420 ms. A search can run past its target to complete the first common world. The slowest timed decision was a ten-target deployment in 4237B at 1,460 ms. The maximum including fixed-work controls was 1,515 ms.

### Additional time comparison

With the same nominal budget, the new policy spent more total time per game on average. At 100 ms the means were 4.90 s versus 3.77 s. At 400 ms they were 18.14 s versus 14.05 s. A secondary comparison gave `f8313672` 35% more time per ordinary decision. It reused the 900 even-indexed qualification pairs, including both seats, and stayed separate from the primary results.

| Phase 2.5 / baseline | W / D / L | Score (paired 95%) | Mean thinking time per game | Hidden checks |
| --- | ---: | ---: | ---: | ---: |
| 100 / 135 ms | 993 / 0 / 807 | 55.17% (53.28–57.06%) | 4.76 / 4.89 s | 167,219 |

The gain held with less total thinking time in this comparison. All controls passed and eight losses replayed exactly. The 400 / 540 ms comparison stopped at the user's request after about 1 h 54 min. Workers return whole batches and none had finished. The ledger records the cancellation with a null score. Both equal-budget comparisons above were already complete.

### Verification

- `bun run play:check` passed type checking, import boundaries and **4,034/4,034** tests across 195 files in one clean run. The focused bot suite passed 141/141. The new 23 engine and policy tests also passed with the 400 ms work allowance. Ten targeted positions passed at each wall-clock setting. No existing test, replay fixture or timeout changed.
- `bun run play:demo` reproduced the final state. The independent 100-game LocalGame comparison matched on 10,986 decisions, 825 forced choices and 428 random requests. Both frozen traces matched. The simulation benchmark on CPU 4 averaged 0.768 ms per step.
- The temporary harness and pinned source copies live under ignored `.swubase/swubot/phase25`. The two qualification commands are recorded verbatim in the ledger. For a fresh reproduction with the standard arena, make a temporary sibling of `play/bot` with the six baseline files from Git. Link its unchanged `eval`, `beliefs`, `determinize.ts`, `sim.ts` and `random.ts` to the current bot's copies. Register its `searchPolicy('puct', { ms: budget, work, timed, replay }, undefined, uniform)` as a separate search opponent named `puct-v1` with a distinct display name. Then use `bun run play:bot:eval --candidate puct --opponent puct-v1 --timed --split val-seen-leaders --workers 6 --pairs 1800 --offset 3524 --seed 2481 --budget 100` under `taskset -c 0-7`, and repeat at 400 ms. Wall-clock visits vary across runs. Exact local replays use each seat's recorded search boundaries.

## Session 2 · Step 0

Started at `ef22785e`. Fixed outgoing and incoming combat prevention, nested combat order during Ambush, terminal distance and duplicate plain token targets. A pending heal prompt could be mistaken for the only escape from lethal. Remaining proof work now checks each legal target after direct threats and wins. No engine behavior changed.

The initial visit penalty lost 67–77 over 72 pairs. Three of the five first differences in lost sweeps were prompts inside actions. Rejected that variant. The retained version applies the extra visit preference to ordinary action estimates with an eightfold visit gap. It preserves the matched-depth comparison for resources. The same 72 pairs (seed 2481, offset 500, fixed 55 steps, 138 at setup) against the six byte-verified baseline files finished **72–72**, paired 95% interval 47.9–52.1%. This is a regression screen only. Self-play was 2–2, Greedy-Script 22–2 in our favor, with 15,653 hidden checks across all three tracks. All 128 One-HP pairs, six chains and eight loss replays passed. The focused suite passed 56/56 including three new regressions. Typecheck and diff checks passed. Independent review and follow-up informed the protection, trigger budget, token and visit checks.

## Session 2 · Phase 3

The [reproduction guide](../docs/crossfire/swubot-neural.md) covers the seat encoder, native inference and checkpoint checks. The `crossfire-ast-v1` compiler produced deterministic finite 208-float features for all **2,559** cards and an unseen synthetic definition. The optional 64-float MiniLM projection uses 2,136 nonempty training texts to fit PCA. Its cache, basis and weights are local.

The first encoder took 1.34 ms. Profiling led to release-time static compilation, 64 deterministic posterior strata, a verified remaining-multiset cache and reuse of identical play costs. The reviewed `seat-v3` layout has 64 live fields and directed byte relations. On identical 36-game training-only streams the two variants each passed **3,627/3,627** byte comparisons on original and hidden-mutated states before redaction. Mean encoder times include the typed arrays and legal choices. The corpus averaged 34.7 entities and 5.2 candidates. Long positions can exceed the mean target.

| Untrained architecture | Parameters | Encode ms | FP32 single / batch 8 ms per position | INT8 single / batch 8 | Max FP32 error |
| --- | ---: | ---: | ---: | ---: | ---: |
| A · AST | 823,527 | 0.200 | 0.386 / 0.467 | 0.236 / 0.278 | 1.50e-7 |
| B · AST and text | 831,719 | 0.209 | 0.390 / 0.476 | 0.243 / 0.285 | 1.50e-7 |

The two-layer 128-wide network uses one thread for native Bun inference. The batch timings include dynamic padding on 256 real positions. FP32 was selected for arena comparisons because quantization changed some close choices. Both networks finished a swapped pair in the engine, and raw, pure and 50% blend passed the independent policy invariants. Nonterminal search uses acting-seat priors and signs the value for the root. Virtual losses expire at batch flush. Resource comparisons still pair leaves by world and ply.

The read-only review and follow-up prompted same-width checkpoint rejection, independently numbered abilities and modes, directed scheduled effects, public evidence for the simulated opponent and additional tests. A concurrent suite loaded an earlier encoder before two newly added tests. That mixed run was discarded. Four Python contracts passed. The frozen traces matched and the independent 100-game LocalGame comparison matched on 10,986 decisions, 825 forced choices and 428 random requests. The demo reproduced its final state.

The clean, stable `bun run play:check` passed **4,052/4,052** tests across 198 files, type checking and import boundaries. Only the new checks were added to the existing invariance protocol. No pre-existing test assertion, parity fixture or timeout changed.

## Session 2 · Stage 4.1 smoke

The first schedule (seed 45231) stopped on train game 674, chance seed 2375397505. Crossfire's `hasBounty` filter at `play/engine/targets.ts:140` re-entered effective-ability evaluation through a unit-count condition. A verified resume hit the same stack overflow. A two-unit board reproduces it with an ordinary Jango Fett, Renowned Bounty Hunter attack on Kelleran Beq, Where Are The Others? The ledger contains the exact command. Resolve the engine issue separately before large-scale generation. The actors had flushed 540 training and 256 validation games including the partial chunks. This cohort is excluded in full. The second schedule uses seed 45232 within the **original** two-hour wall-clock allowance. No changes were made to the engine, no fallback actor was used and no partial game was labeled.

The learner refuses active or interrupted sources. A six-step synthetic test resumed at step two and reproduced model parameters, optimizer, RNG and loss counters exactly. Separate tests check damaged data, split isolation, BF16 policy masks, calibration and paired seat matching.

Seed 45232 first stopped on an authoritative `Unsettled defeat` assertion during training game 112. A verified resume of the same job with the original clock completed that game. The two validation cohorts then reached 128 games each. Training index 566 (seed 492597306) hit the 1,500-decision limit with no result. Kept the original error and 926 committed training games. The remaining independent jobs use the same checked producer, schedule, deadline, and a separate output directory. Block 560–569 is ineligible for training.

The independent Stage 4.1 review prompted durable directory syncs, expired-resume rejection, a source pin covering engine and belief changes, explicit failure markers, and complete learner schedules before validation. Only identified training failures may be excluded. Partial training requires an independent index-by-index comparison with the regenerated plan and both learners use the same verified complete blocks of ten. Full-game evaluation keeps any failed pair in its failure count. A secondary diagnostic can show the same complete subset for both models.

The actor clock ran from 12:12:41 to 14:07:38 UTC, **6,897 s** including interruptions. The supplement used the unchanged teacher and verified actor hash. It hit two more 1,500-decision limits at indices 2264 and 2378. There were 3,183 complete games from the 3,200 scheduled training slots. Seventeen were missing, including the three unfinished games. Five ten-game blocks were removed in full. An independent audit regenerated the planned identities and chance seeds, validated each record and verified the source quotas. The raw failure evidence and immutable shard copies remain local. The hardened writer now records failure indices directly and can resume around documented training omissions.

The two models use the same **3,150 games and 310,295 decisions**. Training covered 162 leaders and 2,261 distinct card identities, with **zero** of the 50 held-out cards. Across 6,300 lists the four counts were 3,150 tournament, 1,575 mutated, 945 synergy and 630 random. PUCT visits and selected root values were recorded for all 6,300 Setup choices, 40,052 of 40,054 Regroup choices and 153,502 of 171,716 action prompts. The dataset includes 6,300 mulligans, 3,150 initiative choices and all continuations. The rest of the choices retain their one-hot targets and no invented search value.

Both validation sets finished all 128 scheduled games. All 256 lists in the unseen-card sample contained a held-out title. They covered all 50 held-out titles. The arena uses all 292 qualifying unseen-card lists. There were 321,849 successful hidden-state comparisons on the 3,439 completed training and validation games before selecting ten-game blocks.

### Warm start and validation

The [ablation report](session-2-ablation.md) breaks policy agreement, soft-target cross-entropy, WDL Brier score, signed MSE and calibration down by split and decision type. Both learners resumed at the second step and completed the same eight epochs and 19,648 batches of up to 128 inputs. A took 26.2 minutes and B took 27.9 minutes. Both met the FP32 parity and speed requirements in Bun. Maximum logit errors were 0.00007439 and 0.00003815 respectively. INT8 was faster but changed signed values by up to 0.254. The arena used FP32.

The frozen text features helped select two setup resources on unseen cards (52.34% to 59.77%, paired 95% difference +1.56 to +13.67 points). Across all 11,840 scored unseen decisions, top-1 was 54.59% for A and 54.82% for B, a difference of +0.23 points (−0.34 to +0.79). AST-only A had lower aggregate CE, Brier and calibration error on both splits. Both models were overconfident.

Three Bun actor clients shared a CPU inference server with batches of up to 24 and matched all 256 reference positions each for A and B. The checks covered pinned model snapshots, rejection of mismatched or malformed requests and policy invariance. This host had no CUDA device available. GPU runtime checks still require suitable hardware.

The Step 0 teacher and all eight Neural + PUCT variants passed the hidden-state policy checks, 128/128 One-HP pairs and 6/6 tactical chains. The raw policies won all 128 immediate lethal cases but failed the defensive half of almost every pair. A solved zero pairs and B solved one. Both failed the Shield chain. The zero-search comparisons remain diagnostics.

The independent follow-up review identified a race between disk accounting and concurrent atomic publication. Incomplete scans are discarded and retried. The final checks passed all 15 Python tests, shell syntax, the demo replay, 170 focused bot tests and **4,063/4,063** Crossfire tests with type and import checks. Existing checks and historical replays were preserved.

### Arena observations

All 40 fixed-work mirrors (80 games) matched command digests and swapped scores. The earliest zero-search A cutoff occurred at unseen-card pair 1, seed 3240828328, seat A. A separate projected trace reproduced the exact 1,500-command digest. In round five it attempted Malevolence, Grievous’s Secret Weapon 724 times. It submitted an empty Exploit payment 723 times. The engine cancelled the unaffordable play and restored the position on each completed cycle. The zero-search policy chose the declaration again. The game remains a cutoff with no assigned score. The final arena retains every failed trial and uses only complete seat pairs for any secondary estimates.

All 1,024 searched-policy games against Greedy-Script completed, including 41,437 hidden-state checks. All eight blended configurations cleared the required 58 wins in 64 games. Of the eight pure configurations, only B on seen leaders at 1,000 ms passed. The comparison uses the preselected control threshold for every cell.

### Paired results

The fixed schedule ran for 53,111 seconds. All 20 comparisons used 146 pairs at seed 78133. Of **6,944** scheduled games across all three tracks, 6,922 finished. The 22 cutoffs triggered the expected failing exit code. There were no illegal moves, errors, timeouts, fallbacks or hidden-information failures in 537,837 checks. All 20 selected losses reproduced the original command digests. Reading the results again, matching all decks, seats and seeds and recomputing the paired differences reproduced the report. The [full arena tables](session-2-ablation.md#arena-results) include failures and intervals for all comparisons.

The strongest complete results against `ef22785e` were both A with 50% heuristic value. Seen leaders scored **46.23%** (41.78–50.68%) at 1,000 ms and unseen cards **46.92%** (42.12–51.71%) at 300 ms. Seven blends and one pure search passed all controls. No model beat the baseline. Blending helped in all eight matched comparisons. Text reduced the unseen pure score by 9.93 points at 300 ms and 12.33 points at 1,000 ms. Neither unseen blend comparison showed a clear text gain.

The additional read-only diagnostic reproduced all **22 cutoff digests** and the recorded search boundaries (33,000 commands). The same cancelled play recurred in every trace, with 21 Exploit payments and one declined Bamboozle discard. The actor was the raw policy 18 times, a pure neural search three times and the historical opponent once. In that last game `ef22785e` repeatedly attempted Squadron of Vultures. The paired comparison remains failed. The [unfinished-game evidence](session-2-ablation.md#unfinished-games) lists the seeds and roles. No evaluation or training result was replaced.

The independent final simulation gate matched both frozen traces and all 10,986 decisions, 825 forced choices and 428 random requests in 100 games. The isolated simulation mean was 0.675 ms. Source review and follow-up used local read-only Claude Code. The [handoff guide](../docs/crossfire/swubot-neural.md) covers the actor, learner, checkpoint resume, streaming data and batch server.

The final review found one test gap in concurrent quota scans. A child process now simulates two partial scans before success, three partial failures, and immediate overage. The added test leaves the arena source pin unchanged. After the addition, `bun run play:check` passed **4,064/4,064** tests and 94,580 assertions, including type and import checks. The demo, all 171 bot tests, 15 Python tests and 27 focused neural and pipeline tests passed. A comparison of 614 displayed report values against the validation and arena records found no discrepancies.

**Human Checkpoint 2.** Keep `ef22785e` as the strength reference. Use A with blending as the next experimental baseline if approved. Hold cloud scale-up until repeated cancellations, the engine failures and a CUDA preflight are addressed. No weights were promoted. Sealed splits remained unopened. No Stage 4.2, cloud deployment, migration or UI work was started.

## Session 2.5 · Engine failures

Started at `6da91446`. The two-card Jango Fett / Kelleran Beq attack re-entered the power-count query through a Bounty filter that lost its evaluation guard. Passing the guard through the query resolves both the ordinary attack and a positive Bounty from Wanted.

The saved failure for schedule 45232, train index 112 lacked commands. I verified the schedule hash, both tournament lists and chance seed 2159784169 against the successful retry. The saved 74-decision retry resourced Flarestar Attack Shuttle and ended with a win for B. Three isolated timed runs took 64, 102 and 83 decisions. Wall-clock search can change the moves even when the host seed is fixed.

A reproducible branch starts with the retry's first 24 decisions. A resources Secretive Sage, B resources Craving Power, A deploys Fennec, and B attacks Axe Woves with Imperial Door Technician to remove his Shield. A plays Flarestar and attaches Advantage to Axe. B attacks Axe with shielded Latts Razzi. Axe takes two damage with three HP and loses the third HP when Advantage defeats itself. The previous engine reached an action with a lethally damaged unit and raised `Unsettled defeat`. This demonstrates a settlement ordering bug without any rollback. It cannot establish the exact unrecorded line.

The 1.6 engine now settles after the whole removal instruction, including Shield removal before Saboteur combat and Piercing Shot damage. The 35-input branch replays with Axe defeated. All five new 1.6 cases failed on the old code. The independent read-only review requested explicit 1.5 Shield coverage. Both added cases preserve the prior damage ordering, and the follow-up review had no actionable findings.

`bun run play:check` passed **4,071/4,071** tests and 94,608 assertions including type, boundary and retained-history checks. The demo replay, coverage, schema check, both frozen traces and 100-game LocalGame comparison passed. All 10,986 decisions, 825 forced choices and 428 random requests matched. The catalog pin and all 2,559 card definitions are unchanged.

## Session 2.5 · Repeated cancellations

The previous policy ranked down an entire card title after a cancellation. Raw inference bypassed that ranking. Under visible lethal the tactical pass could reject every alternative and keep an unpaid declaration as its only defense. The seat now records the actual command, including a sampled training choice, and follows the declaration, target, modes and selected payments through rollback. The same failed completion disappears from the offer before raw inference, proof or search. Exhausting every completion closes its parent. A real visible change resets the exclusions. A declined discard has the same effect with either dummy selection.

The six `ef22785e` modules still match the pinned commit. A host-side adapter restricts only a retry in its sampled menu and translates the answer back to host positions. In particular, increasing Exploit's minimum can introduce a previously unlisted selection, so the adapter enumerates again before excluding individual failed sets. When a selection hole cannot be expressed as a range, it offers the highest ranked remaining payment from the pin. This is a shared rule against repeated cancellations and changes how a historical game can continue after a failure.

The five reduced tests recreate the acting leader, base, card, relevant prompt and visible threat. They exercise a rejected payment followed by a successful payment even if a different move was recommended. The first four exposed the false defensive claim. The separate developer-only rematches use the original lists, chance seeds, neural seat and search budgets. They use the Session 2 A export in every neural seat, including schedules originally assigned B. They are fresh games, with no attempt to recreate the unobserved decisions of a different network.

| Seed | Case | Commands to base defeat |
| --- | --- | ---: |
| 2835677752 | Swarming Vulture Droid via Count Dooku | 42 |
| 1952485611 | Bamboozle replacement discard | 104 |
| 3196685171 | Infiltrating Demolisher | 64 |
| 3460392006 | Squadron of Vultures, historical opponent | 85 |
| 3240828328 | Raw Malevolence | 72 |

All 22 previously unfinished schedules completed in 1,842 commands with **zero cutoffs, zero errors and zero hidden-state failures in 1,053 checks**. Seventeen cancellations remained legal. The longest game took 104 commands. The earlier engine archive also matched all 61 replay inputs and 371 suspended continuations in fresh processes.

`bun run play:check` passed **4,078/4,078** tests. The final focused run passed 178 bot tests and 6,874 assertions, including the added distinction between a renumbered scheduled effect and a changed scheduled round. The demo, type check and independent read-only review with follow-up passed.

## Session 2.5 · AST value calibration and search

The audited `s2-smoke` cohort is unchanged. The same 3,150 games supplied 310,295 training rows across 69 shards. Of these, 271,672 have a signed teacher value and a positive visit count. On searched rows we mix the chooser's terminal WDL with win and loss masses `(1+Q)/2` and `(1-Q)/2`. Only actual outcomes contribute draw mass before 2% uniform smoothing. AdamW decay is 0.03. No data were regenerated for this comparison.

The screen gave each arm two epochs on the same eight-epoch learning-rate schedule, batch 128, seed 15327. Lower scores win. We average `0.9 × Brier + 0.1 × setup Brier + 0.2 × value CE + 0.25 × policy CE` equally across the two validation cohorts. Forced and singleton offers are excluded from evaluation. Metrics below are ordered by seen leaders then unseen cards.

| Q mass | Epoch | Score | Brier | Setup Brier | ECE |
| ---: | ---: | ---: | --- | --- | --- |
| 0.0 | 1 | 1.08833 | 0.5390 / 0.5438 | 0.6644 / 0.6540 | 0.2060 / 0.2145 |
| 0.0 | 2 | 1.26920 | 0.6265 / 0.6688 | 0.7812 / 0.7878 | 0.2830 / 0.3002 |
| 0.3 | 1 | 0.95514 | 0.4692 / 0.4428 | 0.5443 / 0.5257 | 0.1494 / 0.1317 |
| 0.3 | 2 | 0.94354 | 0.4391 / 0.4521 | 0.5516 / 0.5440 | 0.1259 / 0.1306 |
| 0.5 | 1 | 0.86294 | 0.3754 / 0.3862 | 0.5118 / 0.5164 | 0.0516 / 0.0558 |
| 0.5 | 2 | 0.86311 | 0.3789 / 0.3859 | 0.5418 / 0.5001 | 0.0698 / 0.0640 |
| 0.5 | 3 | 0.87378 | 0.3642 / 0.4186 | 0.5234 / 0.5244 | 0.0560 / 0.0862 |

Only the 50% arm resumed, at step 4,912. Its second consecutive stale epoch stopped optimization at step 7,368. The checkpoint retains the first epoch's weights separately from the last optimizer state. The ablation and resume took 1,389.1 seconds in total.

At setup, mean absolute teacher Q on the training data was 0.146, rising to 0.630 by round eight. A fixed prior retaining 20% of the win-minus-loss margin at setup and tapering off by turn seven hurt overall Brier on both splits, so we discarded it. Limiting that adjustment to setup lowered both overall and setup Brier on both splits and preserved draw probabilities. Every other phase keeps its original logits. The new inference artifact pins its parent.

Selecting early cost 1.08 and 1.44 percentage points of top-choice agreement against the Session 2 model. We froze the encoder, value and auxiliary weights, then gave only the policy head three more epochs, with peak learning rate 0.00025. The process resumed from step 3,383. An independent tensor comparison found that only the six policy tensors changed. Agreement rose from 53.91% / 53.13% through 55.24% / 54.30% and 56.06% / 55.16% to 56.28% / 55.43%. Policy CE fell from 1.4242 / 1.4211 to 1.4154 / 1.4112. A refinement must beat its parent on both measures on each split, preserve Brier and improve the selection score. The final model passed. This took another 334.7 seconds, for **28 min 44 s** of combined training and validation in the learners. The entire window including intervening reviews and checks lasted under 34 minutes.

| Validation metric | Session 2 A seen | Selected A seen | Session 2 A unseen | Selected A unseen |
| --- | ---: | ---: | ---: | ---: |
| Overall Brier | 0.4164 | 0.3746 | 0.4322 | 0.3854 |
| Setup resource Brier | 0.5761 | 0.4920 | 0.5362 | 0.4918 |
| Mulligan Brier | 0.5813 | 0.4905 | 0.5556 | 0.4911 |
| Overall ECE | 0.1140 | 0.0467 | 0.1287 | 0.0487 |
| Top choice | 54.99% | 56.28% | 54.58% | 55.43% |
| Policy CE | 1.4222 | 1.4154 | 1.4178 | 1.4112 |
| Setup top choice | 52.73% | 60.55% | 52.34% | 62.89% |

Across 5,000 paired whole-game bootstrap resamples, overall top-choice gains were +1.29 pp [0.63, 1.92] and +0.85 pp [0.14, 1.56]. Overall Brier differences were −0.0418 [−0.0931, 0.0084] and −0.0469 [−0.1032, 0.0064]. Both Brier intervals include zero. These are development results on the 12,011 and 11,840 decision rows used for selection. The sealed partitions stayed closed.

The final `s25-A-policy` FP32 export has SHA-256 `fcf7744ad839a7ca1493c957f19a013e655d726d5026379c2f50475bcc87a935`. Maximum absolute logit error was 0.00000477 over 256 reference positions. At row 237, two actions separated by 0.000000179 in PyTorch reversed order by 0.000000060 in ONNX at both batch sizes. The remaining 255 top choices matched. INT8 reached 0.17672 maximum error. The arena uses FP32 throughout.

### CPU search

The native corpus mixes differently sized positions. In a serial comparison, CPU 0 measured 0.389 / 0.458 ms per row at batch 1 / 8 for Session 2 A and 0.389 / 0.474 for the new model. On CPU 5, in reverse order, the new model measured 0.551 / 0.640 and Session 2 A measured 0.523 / 0.643. The CPU 5 batched corpus missed 0.6 ms per row for both models. End-to-end search groups leaves from the same decision. Less padding and fewer inference calls change the ordering.

The timed probe rotates all four batch sizes through the same 40 searched action turns from eight Greedy-driven validation games. It includes the cost of the proof, selection, simulation, model and backup. The model CPU is single-threaded. All settings use the same 50% value blend.

| Batch | Visits/s, 300 ms | Depth | ms/neural row | Visits/s, 1,000 ms | Depth | ms/neural row |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 375.87 | 4.900 | 0.592 | 388.84 | 6.150 | 0.621 |
| 2 | 390.35 | 5.000 | 0.503 | 406.68 | 6.175 | 0.530 |
| 4 | 408.08 | 5.000 | 0.439 | 430.19 | 6.200 | 0.453 |
| 8 | 422.76 | 5.000 | 0.408 | 448.57 | 6.200 | 0.410 |

We kept batches of eight. Reducing the batch for later descents alone lost throughput. A reserved visit now consumes exploration mass while keeping the observed mean on a visited edge. A fresh edge still uses virtual loss. On the old checkpoint, a paired 40-turn check moved mean depth from 4.425 to 4.850 at 300 ms and from 6.075 to 6.225 at 1,000 ms. These are probe depths. The arena covers every searched decision including setup and prompts.

The full suite passed **4,080/4,080** tests, 94,761 assertions, both type checks and the import boundary check. The demo, 180 bot tests, 29 focused neural tests, 22 Python tests, both frozen hashes and the independent 100-game comparison passed. All 10,986 choices, 825 forced decisions and 428 random requests matched. Local read-only Claude Code review and follow-ups cleared checkpoint pairing, virtual reservations, opening calibration, export, policy selection and interruption recovery.

### Interrupted controls and the borrowed Pilot trigger

The first evaluation, `s25-arena`, stopped after 28 saved control pairs and 4,580 hidden-position comparisons. No rated matches had finished. It contained 54 completed games, one timeout and one engine error. We retained the failed run separately. No individual score was retried or replaced.

* A 1,000-work blend mirror at seed 3566314855 exceeded five seconds at command 205 in round 16. The same 298-visit decision took 2.55 s on an isolated core. A later decision in that diagnostic exceeded the limit when a newly launched worker shared the core. Alternate object copying, a shared read cache and their combination took 11.30, 11.25 and 11.77 s against 11.04 s over the same nine late-game choices. We discarded all three. Four arena workers on CPUs 0–3 leave CPUs 4–5 for validation. Both fresh mirrors finished in 244 commands with the original completed game's digest. The affected decision took 2.35 s. The work allowance and five-second timeout stayed fixed.
* At seed 1230351361, seat B, the 1,000 ms pure agent encountered an invalid attachment during simulation against Greedy. The saved boundaries reproduced all 75 preceding commands with digest `674bc4c5802e8812ba2b951ea6f7ae0c744b831edceb126acc8019f5e3aa43b6`. Vernestra gained Poe's When Played ability and created an X-wing. The holder lacked a printed upgrade profile. Crossfire 1.6.0 now checks that profile before offering or resolving self-attachment. The new checkpoint regression keeps the X-wing and leaves Vernestra on the ground. A fixed-boundary probe reached the next command with 27 invalid offers suppressed. The 84 focused tests passed.

After this correction, `play:check` passed **4,081/4,081** tests and 94,768 assertions. Both historical digests, the demo and the independent 100-game parity check passed again. The focused read-only Claude Code review reported no actionable findings.

### Intermediate arena design

At the requested reduction to **48 pairs** per split and configuration, the corrected run had completed 20 mirror pairs and 128 Greedy pairs. No scored game had been saved. A previous SIGTERM had interrupted it at 105 pairs. We verified all 105 receipts on recovery. We checked the schedules, decks, chance seeds, actor source, policies, baseline modules and manifests before carrying the 148 control pairs into `s25-intermediate`. All 148 files matched byte-for-byte. The repeated tactical and hidden-information checks agreed on every outcome. The fresh configuration has SHA-256 `891b933aa3407b4e6ef32c6d2e6b2461de40f9d582354ea917a67d0851bbfe52`.

The 960 main games use exactly the first 48 pairs of each Session 2 schedule at seed 78133. All 552 controls remain, with two mirror pairs in every cell and 32 Greedy pairs in each searched cell. The raw matches themselves supply their Greedy control. The timed portion uses six pinned workers. The smaller sample changes the historical comparison. The previous A blend at 1,000 ms on seen leaders scored 41/96 (42.71%) on this prefix, versus 46.23% on all 146 pairs. At 300 ms on unseen cards it scored 46/96 (47.92%) versus 46.92% on all 146 pairs. We compare paired differences on matching decks and chance seeds, keeping the full historical targets visible separately.

### Intermediate arena results

All **1,512/1,512** games finished with **zero cutoffs, timeouts, illegal commands, errors or fallbacks**. The host audited 74,632 main positions, 20,386 Greedy control positions and 4,988 mirror positions without a hidden-information discrepancy. The ten selected losses reproduced 1,283 commands and 1,052 further hidden checks. The intermediate process took 8,819 seconds. Including the earlier corrected controls and transition, the elapsed time was 11,493 seconds. A separate `--report` check passed. All 148 carried-over receipts retained their original hashes.

Scores are wins out of 96 games. There were no draws. Each interval below is a 95% bootstrap interval for the **difference** in percentage points against Session 2 A, resampling whole seat pairs 5,000 times. Raw plays Greedy-Script. The other rows play the pinned `ef22785e` heuristic on the shared corrected engine. Each Greedy percentage uses 64 separate control games for a searched policy and the main series for raw.

| Split | Policy and ms | Score | Paired change in pp [95% interval] | Greedy | Depth A / opponent | Controls |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Seen | Raw | 66 (68.75%) | +1.04 [−8.33, 10.42] | 68.75% | — | Greedy and tactics failed |
| Seen | Pure 300 | 25 (26.04%) | +1.04 [−9.38, 11.46] | 82.81% | 3.73 / 4.11 | Greedy failed |
| Seen | Pure 1,000 | 30 (31.25%) | −1.04 [−10.42, 8.33] | 95.31% | 5.16 / 5.46 | Passed |
| Seen | Blend 300 | 44 (45.83%) | +6.25 [−5.21, 17.71] | 95.31% | 3.65 / 4.08 | Passed |
| Seen | Blend 1,000 | 43 (44.79%) | +2.08 [−8.33, 12.50] | 96.88% | 5.06 / 5.50 | Passed |
| Unseen | Raw | 60 (62.50%) | −10.87 [−19.57, −2.17]† | 62.50% | — | Greedy and tactics failed |
| Unseen | Pure 300 | 35 (36.46%) | +11.46 [0.00, 21.88] | 82.81% | 4.02 / 4.28 | Greedy failed |
| Unseen | Pure 1,000 | 28 (29.17%) | −7.29 [−17.71, 3.12] | 85.94% | 5.06 / 5.27 | Greedy failed |
| Unseen | Blend 300 | 42 (43.75%) | −4.17 [−14.58, 6.25] | 93.75% | 3.80 / 4.20 | Passed |
| Unseen | Blend 1,000 | 40 (41.67%) | −1.04 [−10.42, 8.33] | 96.88% | 4.92 / 5.30 | Passed |

† Two historical raw games were cut off. The paired change is diagnostic over the 46 common complete pairs, 58/92 against 68/92. Every current score includes all 96 games.

All mirrors had complementary scores and identical command digests. Both searched approaches passed 128/128 One-HP pairs, all six chains and hidden-information invariance at both times. Raw passed invariance, 2/128 One-HP pairs and five chains. Only the blend passed every control on both splits at both times.

**Keep the heuristic as the competitive baseline.** The supervised learner improved calibration and policy agreement. Search did not establish a strength gain. Averaging the two blend budgets within each roster pair gave +4.17 pp [−4.69, 13.02] on seen leaders and −2.60 pp [−9.90, 4.69] on unseen cards. The best current scores missed the original 46.23% and 46.92% marks. Blend depth at 300 ms moved from 3.63 to 3.65 and from 3.65 to 3.80 on these paired rosters. Only pure 300 on unseen cards cleared four plies over full games. The early-action speed probe overestimated typical depth. Use the export to exercise the iteration pipeline under the unchanged gates. No arena result here authorizes a promotion or a cloud launch.

## Session 2.5 · Stage 4.2 expert iteration

The driver owns one AST league, a loopback inference server, a rolling training window and two development gates. It reuses the audited validation cohorts. Each generation must finish and pass the trajectory audit before training. A rejected candidate remains available for inspection. Its games can train the next candidate, while only promoted weights can play as opponents.

**Preflight.** In a persistent CPU connection test, two 32-request blocks had median latency of 43.02 and 43.06 ms with Nagle enabled. With TCP_NODELAY the two medians fell to 2.33 and 1.87 ms and every response byte matched. Four concurrent clients split between `s25-A` and `s25-A-policy` then matched all 256 reference positions each with zero maximum deviation. Including invariance probes, there were 1,288 rows and 176 requests in each of two runs. The largest batch had 16 rows and there were no server errors. These measurements cover the CPU path only.

**Recovery.** The independent Claude Code review identified risks from orphan writers, a hard stop after a source fix and a permanently failed gate after machine contention. The Linux supervisor holds the writer lock through a graceful save and stops orphaned process groups. Tests exercised driver death, supervisor death, a slow save and an unresponsive writer. A corrected source must use a new cloud run and a fresh replay window. It can inherit the verified promotion history and restart the failed generation on the same seed. An explicit timeout recovery archives the whole failed gate and repeats every pair once. No game can be dropped to make a generation or gate pass.

The synthetic end-to-end fixture passed 56 neural-opponent and 66 heuristic-opponent rows from Bun through the Python decoder. All 75 actual searches matched their reserved budgets. Three shortcuts retained their caps and one sampled mulligan changed the played move. All 33 anchor rows were excluded from policy updates. Loopback fault injection verified one identical retry on HTTP 503 and immediate rejection of a wrong pin, malformed payload or HTTP 500.

### Two-generation CPU smoke

`s25-expert` used the `s25-A-policy` FP32 warm start, the frozen `s2-smoke` development splits, four actors, the four-generation replay setting, seed 82025 and 20 games per generation. Each group of 20 had 12 latest, six historical and two `ef22785e` opponents. The warm start filled the six historical slots because no second model qualified. A separate two-model preflight checked distinct historical weights.

The driver paused at learner step 2. The checkpoint matched the recorded SHA-256, and the first four training chunks were byte-identical after resume. The first learner finished at step 16. The second started from the retained incumbent and used both sets of trajectories, completing 30 steps on 3,419 rows. The loop took **548.36 seconds**, including the pause. The complete sequence including a second, read-only resume took **553 seconds** of the 1,500-second budget. The completed state digest remained `0853e629416cfdcd578452a360667b4c38832e63f1e70466d168d98090b8cac7`. The artifact store used 8.38 GB of the 40 GB ceiling at the last resume.

| Generation | Chance schedule | Seconds generating / learning / gate | Rows | Fast / full searches | Hidden checks in training | FP32 ONNX max error |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| 1 | 2654517794 | 98.20 / 11.18 / 156.86 | 1,814 | 1,133 / 376 | 1,717 | 0.00000525 |
| 2 | 1013986267 | 88.10 / 11.50 / 156.55 | 1,605 | 1,003 / 333 | 1,524 | 0.00000310 |

The two server runs handled 130,072 inference rows in 21,801 requests and 19,398 batches, with a largest batch of 24. Both actor preflights matched all 256 reference positions exactly. The eight chunks held 7,177,259 compressed bytes. Independent decoding checked every label and opponent. All 50 held-out cards stayed out of training. No games were excluded or quarantined.

Of 2,845 actual searches, 2,136 were fast (75.08%, 16–24 visits) and 709 were full (24.92%, 96–160 visits). All 698 complete quartets had exactly one full search. The 143 shortcuts preserved their assigned caps. Policy-eligible examples included all 709 full searches and 76 mulligans. The advantage term used the 76 mulligans, of which 28 sampled a different move, and 126 full resource decisions. The 144 anchor rows and all fast rows supplied value and auxiliary targets only.

| Generation | Brier seen / unseen | Setup Brier seen / unseen | ECE seen / unseen |
| --- | --- | --- | --- |
| 1 | 0.3761 / 0.3903 | 0.4916 / 0.4917 | 0.0495 / 0.0558 |
| 2 | 0.3751 / 0.3912 | 0.4937 / 0.4927 | 0.0392 / 0.0485 |

Each split used 12 swapped main pairs, 12 Greedy pairs and two mirror pairs. Both seats had fixed work 32 for the local gate. The cloud command uses timed decisions. The intervals below resample whole seed pairs.

| Generation | Split | Score against incumbent | Paired 95% interval | Greedy wins | Gate |
| --- | --- | ---: | --- | ---: | --- |
| 1 | Seen | 14/24 | 50.00–70.83% | 21/24 | Retain |
| 1 | Unseen | 11/24 | 37.50–50.00% | 23/24 | Retain |
| 2 | Seen | 12/24 | 37.50–62.50% | 20/24 | Retain |
| 2 | Unseen | 13/24 | 50.00–62.50% | 22/24 | Retain |

Both candidates solved 128/128 One-HP pairs and all six chains. All mirrors, invariance probes and four selected loss replays passed. The 208 gate games completed in 17,244 commands with 12,898 hidden checks plus 449 in replay. Across self-play, gates and replays all **16,588 hidden checks** passed. There were zero cutoffs, timeouts, illegal commands or errors. Neither candidate cleared the lower confidence bound on both splits, and each fell short of the Greedy control on seen leaders. The automatic gate retained `s25-A-policy` both times. The independent synthetic history test also verified an accepted promotion followed by rejection and a read-only completed resume.

**Final validation.** `bun run play:check` passed 4,088/4,088 tests and 95,359 assertions, both TypeScript projects and import boundaries. The demo reproduced its final state. The 100-game parity check matched all 10,986 decisions, 825 forced choices and 428 random requests. Both historical traces matched. All 187 focused bot tests passed. `cloud.sh check` passed 38 Python and 36 Bun tests. All 16 Bash examples parsed, as did seven launch and recovery argument combinations. The final focused read-only Claude Code review found no actionable issue.

**Human Checkpoint 2.5.** The local iteration and recovery pipeline passed. Keep the heuristic as the competitive reference. The 48-pair arena did not establish a strength gain or consistent depth above four at 300 ms. No cloud job was started or model promoted. GPU parity, CUDA BF16 training, throughput and durability on the rented host remain to be verified after human approval. The [Session 3 instructions](../docs/crossfire/swubot-neural.md#session-3-host-preparation) cover preparation, preflight, launch and recovery.

## Session 2.6.1 — Separate priors from value at 300 ms

`s25-A-policy` used the same FP32 export, opening rollouts and first 48 seat-swapped pairs per split as `s25-intermediate` (seed 78133). We verified the baseline modules, decks, seats and seeds. Each search played `ef22785e` with the same time budget. Scores count a draw as half a win. Intervals resample whole pairs 5,000 times.

| Tree prior | Neural value weight | Seen score (95% interval) | Unseen score (95% interval) | Greedy wins out of 64, seen / unseen | Mean plies, seen / unseen |
| --- | ---: | --- | --- | --- | --- |
| Neural (arm A) | 0 | 52.60% (45.83–59.90%) | 45.83% (39.58–51.04%) | 60 / 61 | 4.32 / 3.98 |
| Heuristic (arm B) | 0.5 | 40.63% (32.29–48.96%) | 41.67% (34.38–48.96%) | 60 / 60 | 4.28 / 4.03 |
| Neural (2.5) | 0.5 | 45.83% (36.46–55.21%) | 43.75% (36.46–50.00%) | 61 / 60 | 3.65 / 3.80 |
| Neural (2.5) | 1 | 26.04% (18.75–33.33%) | 36.46% (28.13–43.75%) | 53 / 53 | 3.73 / 4.02 |

The new arms scored 50-1-45 / 44-0-52 and 39-0-57 / 40-0-56 respectively (wins-draws-losses, seen / unseen). Paired differences below are in percentage points with 95% intervals.

| Contrast | Seen leaders | Unseen cards |
| --- | --- | --- |
| A minus 50% blend | +6.77 pp (-6.25 to +20.31) | +2.08 pp (-5.21 to +9.38) |
| A minus pure neural | +26.56 pp (+16.15 to +37.50) | +9.38 pp (+1.04 to +17.71) |
| B minus 50% blend | -5.21 pp (-15.63 to +6.25) | -2.08 pp (-12.50 to +8.33) |
| B minus pure neural | +14.58 pp (+5.21 to +23.96) | +5.21 pp (-4.17 to +14.58) |

All 656 games completed with 47,867 hidden checks and 387 more across four verified loss replays. Both arms passed invariance, 50% mirrors, 128/128 One-HP pairs and 6/6 chains. No illegal inputs, errors, cutoffs or timeouts occurred.

**Interpretation.** Arm A had the highest point estimates. Replacing the neural prior at the same 50% value blend lowered both scores. All four comparisons to the historical blend include zero. The pure neural value scored lowest and failed both Greedy controls. This points to value quality as a concern while leaving the size of the prior effect uncertain. Search depth and inference costs also varied with wall time. This screen does not justify replacing the heuristic or changing the promotion gate.

The arena now records priors, alpha and learned openings with each comparison and binds saved pairs to both policy specifications. `cloud.sh anchor-check` uses neural priors, learned openings and value weights 0.5, 0.75 and 1 against the pin. The diagnostic arms kept rollout openings. The cloud driver accepts 8–128 actors, with gate concurrency defaulting to the smaller of 16 and the actor count. Local caps remain in place. Only CLI parsing, command construction and local CPU behavior were tested.

`play:check` passed 4,093 tests and both type checks and import boundaries. `cloud.sh check` passed 40 Python and 41 Bun tests. The demo reproduced its state. The parity run matched 10,986 decisions, 825 forced choices and 428 random requests in 100 games, plus both historical digests. The independent read-only Claude Code review found no outstanding issue for this step.

## Session 2.6.2 — Policy labels on the original cohort

We read the audited `s2-smoke` selection without regenerating games or modifying the manifests. Its 69 training shards contributed 3,150 admitted games with no exposure to any of the 50 held-out cards. Each validation split contained 128 games. The audit and an independent count agreed on every kind.

**Disagree** means the teacher differed from the first maximum in the stored legal menu. **Strict** means the teacher received fewer visits than the maximum. Ties account for the difference. Percentages use searched decisions in that row. All 38,623 unsearched training decisions matched. Including shortcuts, disagreement covered 24.78% of all rows, 32.57% of actions, 3.79% of setup resources and 5.65% of regroup resources.

| Decision | All | Searched | Disagree | Share | Due to ties | Strict | Strict share |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| initiative | 3,150 | 0 | 0 | — | 0 | 0 | — |
| mulligan | 6,300 | 0 | 0 | — | 0 | 0 | — |
| setup-resource | 6,300 | 6,300 | 239 | 3.79% | 0 | 239 | 3.79% |
| action | 171,716 | 153,502 | 55,934 | 36.44% | 30,150 | 25,784 | 16.80% |
| regroup-resource | 40,054 | 40,052 | 2,264 | 5.65% | 213 | 2,051 | 5.12% |
| effect | 70,309 | 59,788 | 16,140 | 27.00% | 5,443 | 10,697 | 17.89% |
| trigger | 9,737 | 9,537 | 1,686 | 17.68% | 272 | 1,414 | 14.83% |
| trigger-player | 639 | 638 | 95 | 14.89% | 6 | 89 | 13.95% |
| search | 1,238 | 1,086 | 342 | 31.49% | 99 | 243 | 22.38% |
| delayed | 106 | 106 | 34 | 32.08% | 1 | 33 | 31.13% |
| unique | 314 | 313 | 43 | 13.74% | 13 | 30 | 9.58% |
| replacement | 427 | 345 | 107 | 31.01% | 46 | 61 | 17.68% |
| delayed-player | 5 | 5 | 2 | 40.00% | 0 | 2 | 40.00% |
| **Total** | 310,295 | 271,672 | 76,886 | 28.30% | 36,243 | 40,643 | 14.96% |

**Teacher accuracy of `s25-A-policy` on searched validation decisions**

| Split | Menu | Visit maximum agrees | Disagrees | Strict disagreements only |
| --- | --- | ---: | ---: | ---: |
| Seen | All | 5,775/8,325 (69.37%) | 568/3,102 (18.31%) | 219/1,744 (12.56%) |
| Seen | action | 2,936/4,016 (73.11%) | 429/2,254 (19.03%) | 128/1,096 (11.68%) |
| Seen | setup-resource | 148/242 (61.16%) | 7/14 (50.00%) | 7/14 (50.00%) |
| Seen | regroup-resource | 740/1,591 (46.51%) | 16/97 (16.49%) | 15/92 (16.30%) |
| Unseen | All | 5,585/8,245 (67.74%) | 549/2,986 (18.39%) | 242/1,801 (13.44%) |
| Unseen | action | 2,954/4,104 (71.98%) | 410/2,184 (18.77%) | 151/1,194 (12.65%) |
| Unseen | setup-resource | 150/236 (63.56%) | 11/20 (55.00%) | 11/20 (55.00%) |
| Unseen | regroup-resource | 726/1,608 (45.15%) | 25/94 (26.60%) | 21/85 (24.71%) |

The previously reported 16.8% counts strict action conflicts. The first-maximum rate is 36.44%. The shards store visits and the selected Q. They omit the alternatives' Q values and individual score terms, so the following are examples and overlapping indicators. The historical data cannot identify a unique cause per row.

- **Action value and risk.** In game 0, round 1, the teacher took initiative with seven visits over a ten-visit ability. Across strict action conflicts, 23,994 visit maxima were the first offered move. The teacher chose pass or initiative 12,221 times versus 2,882 for the visit leader. The score discounts immediate lethal exposure by `0.25 + 0.6 × frequency` and speculative attacks by another two when a sound defense exists. When all moves lose, the mean completed position across worlds decides.
- **Visit depth.** A higher root value can outweigh the `0.025 × log(visits)` bonus. There were 4,559 strict action conflicts with at most two teacher visits and two with an eightfold visit gap. None met both conditions for the current shallow-search penalty. The pass and initiative penalties use available face damage, capped at 0.18 for a normal pass and 0.38 for closing the phase.
- **Resources.** Game 21 chose the first setup plan with 30 visits over an alternative with 38. The teacher picked the first offer in 235 of 239 strict setup conflicts. In regroup 1,033 of 2,051 strict conflicts changed whether to grow. Outside a race, deviating from the plan costs 0.06, or 0.10 when changing the number resourced. Alternatives also receive a 75% matched-ply correction. A guaranteed first play after regroup on every world sets the base score to one before rank and visit bonuses.

### Three policy refinements

The control is the existing `s25-A-policy`. All three CPU arms started from its calibrated parent `s25-A` on exactly the same data, batch order and three-epoch schedule (seed 15327, batch 128, peak learning rate 0.00025, patience one). Blend 0.5, smoothing 0.02 and weight decay 0.03 stayed fixed. Only the six policy tensors changed. Each job had a 44.5-minute internal limit and a 45-minute external bound. There was no new value fitting.

On searched conflicts and joint maxima, **Lead** adds enough virtual visits to give the teacher a one-visit lead while preserving every alternative's relative weight. **Half** mixes 50% teacher mass into the visits. **Quarter** sets a 25% minimum teacher mixing weight on top of the Lead rule. All three preserve shortcuts and unique teacher maxima. The resource losses with Half prompted the intermediate arm.

Top-1 uses the teacher on all non-forced decisions with at least two legal options. Agree and disagree are the two searched subsets. Visit CE uses the original stored labels throughout, including shortcuts. Teacher CE is the negative log probability of the chosen move.

| Target | Split | Top-1 | Disagree | Agree | Setup | Regroup | Visit CE | Teacher CE | Brier | ECE |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Visits (2.5) | Seen | 56.28% | 18.31% | 69.37% | 60.55% | 44.79% | 1.41539 | 1.25538 | 0.37461 | 0.04674 |
| Visits (2.5) | Unseen | 55.43% | 18.39% | 67.74% | 62.89% | 44.12% | 1.41120 | 1.26111 | 0.38538 | 0.04873 |
| Lead | Seen | 57.98% | 22.08% | 70.40% | 60.16% | 45.08% | 1.41637 | 1.23500 | 0.37461 | 0.04674 |
| Lead | Unseen | 56.89% | 21.63% | 68.65% | 63.67% | 44.48% | 1.41188 | 1.24135 | 0.38538 | 0.04873 |
| Half | Seen | 58.13% | 26.11% | 69.11% | 60.16% | 43.72% | 1.43136 | 1.20129 | 0.37461 | 0.04674 |
| Half | Unseen | 57.18% | 26.72% | 67.29% | 58.59% | 43.18% | 1.42526 | 1.21141 | 0.38538 | 0.04873 |
| Quarter | Seen | 58.90% | 24.56% | 70.81% | 60.94% | 44.79% | 1.41999 | 1.20631 | 0.37461 | 0.04674 |
| Quarter | Unseen | 57.96% | 24.58% | 69.16% | 63.28% | 44.54% | 1.41452 | 1.21409 | 0.38538 | 0.04873 |

Lead passed the existing parent gate after three epochs (315.6 s). Half failed it, selected epoch one and stopped after epoch two (212.2 s). Half raised disagreement accuracy but increased visit CE above the parent on both splits, lost 11 of 256 correct unseen setup choices and hurt regroup on both splits. Quarter passed at epoch three (323.3 s). No fourth arm or full retraining was run.

**Selection for the arena.** Among refinements passing the unchanged gate against `s25-A`, require better overall and disagreement top-1 and lower teacher CE against `s25-A-policy` on both splits, unchanged value predictions and no clear resource regression. Bootstrap 5,000 times over whole validation games (128 per split). These are exploratory intervals on the development cohorts used for selection.

| Quarter minus visits, percentage points (paired 95% interval) | Seen | Unseen |
| --- | ---: | ---: |
| Overall | +2.62 (+2.01 to +3.26) | +2.53 (+1.95 to +3.10) |
| Disagree | +6.25 (+4.90 to +7.69) | +6.20 (+4.88 to +7.51) |
| Strict only | +5.33 (+3.67 to +7.21) | +5.39 (+3.96 to +7.01) |
| Disagree, action only | +8.07 (+6.46 to +9.76) | +8.06 (+6.42 to +9.68) |

Quarter also beat Lead on overall top-1 by 0.92 / 1.07 points and on disagreement top-1 by 2.48 / 2.95 points. All four paired lower bounds were positive. Setup gained one correct decision per split. Resource intervals include zero. The tradeoff against the previous refinement was +0.00460 / +0.00332 CE on the original labels and −0.04907 / −0.04702 on the teacher. The original visit-based selection score favors `s25-A-policy` (0.85748 versus 0.85847). We selected Quarter for the **teacher-alignment** experiment. The underlying acceptance and promotion rules are unchanged.

`s26-A-quarter` exported FP32 SHA-256 `7abb7907e3fa81a01aebdc2c4b00bf0d383b1c09728aa72a0db80c2559fe0e8f`. Bun FP32 at batches one and eight had maximum absolute error 0.000003815 and 255/256 identical top choices. On row 237, a PyTorch gap of 0.000000238 reversed by 0.000000119 in ONNX. The same row was a near-tie in Session 2.5. We used FP32 for every arena cell.

### Quarter against the same 48 pairs

We retained the two development schedules, seed 78133, rollout openings, 32 Greedy control pairs per searched cell, two mirror pairs per cell and the unchanged `ef22785e` opponent. Raw has no search budget and plays Greedy directly. The other cells give both players the indicated time. The 300 ms run used six pinned workers. The 1,000 ms run used four throughout to limit contention on the large fixed-work mirrors. The previous timed matches used six. The paired differences include wall-clock variation.

| Search | Split | W-D-L | Quarter | Visits | Paired difference in points (95% interval) | Greedy wins | Depth | Controls |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Raw | Seen | 67-0-29 | 69.79% | 68.75% | +1.04 (-6.25 to +8.33) | 67/96 | — | Fail |
| Raw | Unseen | 62-0-34 | 64.58% | 62.50% | +2.08 (-4.17 to +8.33) | 62/96 | — | Fail |
| 300 ms, α 0 | Seen | 46-0-50 | 47.92% | 52.60% | -4.69 (-16.67 to +6.77) | 60/64 | 3.95 | Pass |
| 300 ms, α 0 | Unseen | 49-0-47 | 51.04% | 45.83% | +5.21 (-1.04 to +11.46) | 59/64 | 3.91 | Pass |
| 300 ms, α 0.5 | Seen | 43-0-53 | 44.79% | 45.83% | -1.04 (-11.46 to +9.38) | 60/64 | 3.58 | Pass |
| 300 ms, α 0.5 | Unseen | 43-0-53 | 44.79% | 43.75% | +1.04 (-8.33 to +10.42) | 58/64 | 3.61 | Pass |
| 300 ms, α 1 | Seen | 28-0-68 | 29.17% | 26.04% | +3.13 (-6.25 to +12.50) | 52/64 | 3.95 | Fail |
| 300 ms, α 1 | Unseen | 38-0-58 | 39.58% | 36.46% | +3.13 (-5.21 to +11.46) | 56/64 | 3.99 | Fail |
| 1,000 ms, α 0.5 | Seen | 42-0-54 | 43.75% | 44.79% | -1.04 (-11.46 to +10.42) | 63/64 | 5.57 | Pass |
| 1,000 ms, α 0.5 | Unseen | 38-0-58 | 39.58% | 41.67% | -2.08 (-10.42 to +6.25) | 63/64 | 5.36 | Pass |

The two 50% blend budgets averaged -1.04 (-9.38 to +6.77) / -0.52 (-6.25 to +5.21) points versus visits. Across all four searched settings the mean difference was -0.91 (-6.38 to +4.69) / +1.82 (-2.34 to +6.25) points. These descriptive intervals resample all settings for each seed pair together. Raw is excluded.

All 1,512 games finished in 137,409 commands. The 101,953 hidden checks and another 1,247 in ten loss replays passed. Every mirror scored 50% with matching digests. There were no cutoffs, timeouts, illegal commands or errors. All searched cells passed invariance, 128/128 One-HP pairs and all six chains. Pure neural value failed Greedy on both splits. Raw failed Greedy and solved only 1/128 pairs and 5/6 chains.

**Decision.** Original visits led by one and two games in the 1,000 ms blend. At 300 ms the blend lost one on seen and gained one on unseen with Quarter. All ten paired intervals for the change include zero. Neither training objective established stronger play. Pure visits fit their own distribution better, while Quarter improved imitation on both splits, including strict conflicts. Keep the optional Quarter adjustment for legacy labels. Remove the other objectives and retain the existing default, acceptance checks and league. Carry the alignment rule into a bounded generation test. No model was promoted.

**Reproduction.** The session ledger's `commit` is the starting commit for each working diff. The reproduction record includes the original experiment digests and both retired formulas. The following record pins the rechecked audit, calibration, shard and trainer sources after splitting ties from strict conflicts. For searched conflicts and ties, let `extra = max(other π) − π_teacher + 1/N` with total visits `N`. Mix the stored distribution with the teacher one-hot at weight `extra/(1+extra)` for Lead, 0.5 for Half and `max(0.25, extra/(1+extra))` for Quarter. A separate forward check found the retained Quarter calculation identical to the trial on all three partitions. It changed 110,217 training rows including joint maxima where the teacher was first. All 271,672 searched labels had a unique teacher maximum. None was one-hot. Mean entropy moved from 1.3962 to 1.3495 nats. The original bytes remained unchanged.

Temporary read-only scripts inspected the encoded menus and computed the bootstrap intervals. The committed validation report reproduces the per-kind counts and accuracy slices. For each validation split we sorted game indices numerically and drew 5,000 vectors with `numpy.random.default_rng(42).multinomial(128, [1/128]*128, size=5000)`. Each draw divides the weighted sum of per-game hit differences by the weighted eligible row count. Bounds are the 2.5th and 97.5th percentiles. Arena resampling uses `paired.ts` with seed 7177. We averaged settings within seat and seed before computing the two summary intervals.

**Checks.** All 192 focused bot tests passed. `cloud.sh check` passed 45 Python and 41 Bun tests. The independent Claude Code reviews found reproducibility gaps in the records. After documenting the analysis and adding per-kind reporting, we reran the read-only audit and remeasured the control, Lead and Quarter with the final sources. The audit was byte-identical. Counts matched the independent extraction and both policy CE measurements agreed within 0.000001.

## Session 2.6.3 — Score-consistent PUCT targets

**Why change the label?** Quarter improved teacher agreement, including strict conflicts, on both development splits. The arena established no advantage for either target. Original visits retained a small CE advantage on their own labels. The change below addresses disagreements in future data. It has no demonstrated playing-strength benefit.

PUCT ranks roots by the original score and keeps the selected move and Q. In the exported distribution it drops unsafe alternatives, including speculative attacks rejected by the defensive check. When every choice loses immediately it keeps only the best completed position. If the chosen count ties or trails the largest safe alternative, its weight becomes the larger of that alternative plus one and its own count plus one third of the retained total. This applies the Quarter floor after pruning. Each remaining alternative gets its actual visits times `exp((score − winningScore) / 0.25)`. The scale is the base lethal-risk penalty. We chose it before the smoke to keep close scores soft. Normalize once at the end.

Version 2 records integer root counts separately from the probabilities. The writer and reader enforce a unique teacher maximum at FP32 precision. Search budgets, full-search eligibility and visit accuracy still use observed counts. The learner consumes the stored target by default. Early exploration samples from the adjusted distribution, so later positions can change even when identical positions give identical teacher choices. The version 1 reader still verifies integer visits. Replay rejects mixed generation versions and accepts older frozen validation data. The read-only audit reproduced the original cohort counts and hashes, with the additional `visitDisagree` field matching each original disagreement count.

### Disposable 30-game AST smoke

- **Stage 4.1.** A temporary observer ran the first ten training jobs of `schedule(82126, 20, 1)` with 100 fixed work units, scaled to 250 for setup. It ran the preceding agent at `5b5b8bed` beside the current agent on the same states. All 927 non-forced decisions matched on selected move, Q, menu order, nodes, depth and worlds. All 850 searches also matched on total and per-root visits. All six pinned `ef22785e` modules were byte-identical to the decomposition run.
- **Stage 4.2.** Four actors played 20 complete games at seed 82026 using the `s25-A-policy` CPU server. The 256-position preflight had zero maximum error and passed invariance. The league assigned 12 latest, six history slots using the initial model and two pinned opponents. Four audited shards held 1,165 fast and 390 full searches. Generation took 119.4 seconds. Including preflight, the server handled 71,921 positions without error.

The table compares the first maximum of the original counts with the final label on **the same decisions**. Strict conflicts exclude visit ties. Entropies are means in nats. The last column counts decisions with at least 10% probability on the runner-up.

| Decision | Searched | Raw conflicts | Strict | Unique teacher maxima | Raw entropy | Target entropy | One-hot | Runner ≥ 10% |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Action | 1,350 | 319 | 220 | 1,350 | 1.4520 | 1.1200 | 25 | 1,081 |
| Setup resource | 58 | 11 | 11 | 58 | 1.9637 | 1.8023 | 0 | 48 |
| Regroup resource | 350 | 100 | 97 | 350 | 1.5365 | 1.3752 | 6 | 339 |
| Other | 647 | 141 | 115 | 647 | 0.9524 | 0.8052 | 14 | 544 |
| **All** | **2,405** | **571** | **443** | **2,405** | **1.3422** | **1.0889** | **45** | **2,012** |

The warm observer found 36 unsafe alternatives across 13 searches, including four wholly lost positions. These 13 accounted for every one-hot warm label. All 420 searches with a safe alternative within 0.05 of the winning score retained at least two positive choices. Of those, 418 gave a runner at least 10% probability. Their mean target entropy was 1.2300 nats.

**Score evidence.** The observer recorded 95 strict conflicts in 486 action searches. In 86, the chosen root had at least joint-best value. Two chosen roots had at most two visits and one position was wholly lost. Removing the loss penalty alone would have put a runner strictly ahead twice. Removing risk or the finish override alone never reversed those action choices. Of nine strict regroup conflicts, three reversed without the plan penalty and one without the matched-ply adjustment. These effects can overlap. They describe the fixed-work sample only. The original 3,150 games lack the per-root terms needed for this test.

**Learner and safety checks.** All 2,861 rows passed decoding with zero exposure to the 50 held-out cards. All 2,728 hidden-information checks passed. The 19 unsearched disagreements were confined to the pinned opponent's 106 zero-visit rows. Both expert policy losses excluded those rows. Sharpening full searches at temperature 0.7 retained the teacher maximum in every case and gave mean entropy 0.8031 with 12 one-hot labels. Every warm game and all 16 expert replay batches produced finite losses and gradients. No optimizer step, additional training arm or promotion ran.

The [operator guide](../docs/crossfire/swubot-neural.md) covers 16–64 vCPU examples, the human review thresholds and learned-opening anchor comparisons. All 18 Bash blocks parsed. Local argument checks covered seven iteration and recovery commands, seven actor counts from 8 to 128, the learner, three anchor commands, four standalone arena forms and both decomposition commands. These checks exercised no cloud host.

**Review follow-up.** The independent Claude Code review raised a case where several moves expose the player to lethal damage and even the teacher is risky. We replayed the same 30 games using only the recorded played indices to advance. The observer verified every encoded input, policy, selected Q, visit count, chosen move and terminal result. Of the 45 one-hot targets, four had a safe teacher, 11 used the wholly lost branch and 30 had a risky teacher outside that branch. In 22 of those 30, another unsafe move was within 0.05 of the winner. Every one-hot target lacked a safe alternative. All 1,151 searches with a safe runner within 0.05 kept multiple choices.

We deliberately retain the conservative rule. Giving a risky alternative probability would also let early exploration sample it. A position where every option exposes lethal in only some sampled worlds may therefore produce a one-hot target even with close scores. No selected move in this smoke had partial exposure, so this remains a limitation to monitor. Regression tests cover risky near-ties, a visited speculative attack against a sound trade and a position where all choices lose.

AST-only validation now reports `visitAgree` and `visitDisagree` from original counts alongside the stored-target slices. This keeps the conflict diagnostic available even when every version 2 label agrees. The learner rejects the legacy Quarter option for version 2. A repeat audit and forward evaluation reproduced every previous group, model selection score and audited cohort count for the control, Lead and Quarter. The additional legacy groups matched the original overall and per-kind agreement groups exactly.

We also verified all 1,084 saved pair checksums, 28 mirror pairs and 14 selected loss replays across the four Session 2.6 arenas. Their 2,168 games contained 149,820 hidden checks. Recomputing the 20 individual paired comparisons reproduced all recorded differences and intervals. The [experiment ledger](experiments.jsonl) records the source digests, including the reviewed reader changes.

**Final validation.** `bun run play:check` passed 4,094 tests and 96,063 assertions across 206 files, both TypeScript projects and the import boundaries. All 193 focused bot tests passed. `cloud.sh check` passed 50 Python and 42 Bun tests. The demo reproduced its state. The 100-game parity check matched 10,986 decisions, 825 forced choices and 428 random requests with zero mismatches. Both historical digests matched. The independent read-only Claude Code follow-up found no actionable issue. After verifying the run manifest, league, chunk checksums and warm sample digest, we discarded the 30 smoke trajectories and removed the temporary analysis tools. Local artifacts used 8.24 GB of the 40 GB ceiling.

**Human Checkpoint 2.6 — Ready for Session 3A Cloud Launch.** The local data path is ready for human review. Keep `ef22785e` as the competitive baseline. The unseen Brier of 0.38538 and both 300 ms blend scores of 44.79% for Quarter fall in the [investigate band](../docs/crossfire/swubot-neural.md#human-checkpoint-3a). No model was promoted. We used the three permitted CPU arms, kept the original cohort intact and left sealed data untouched. No cloud host was rented or launched. GPU parity, BF16 learning, throughput and playing strength on the expanded cohort remain unverified. The [Session 3A guide](../docs/crossfire/swubot-neural.md#session-3-host-preparation) starts with host preparation and preflight.
