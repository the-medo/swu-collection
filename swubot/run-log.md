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
