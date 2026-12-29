# Evaluation / 实验证据

These are **exploratory, local evaluations**, not a leaderboard or proof that the workspace makes a model more intelligent. The local runtime was tested before publication; the public distribution keeps the same research logic with generic source-location defaults and license metadata. Original private questions, answers, proofs, paths, conversations, and research databases are not distributed.

## 1. Model-side studies / 模型侧对照

### Native Codex and SweetDream, 2026-12-29

The same host-model family and matched task budget were used in separate contexts. Four initial questions and two harder follow-ups were assessed with complete-proof criteria; one candidate arm used an optional 19-character information-gain suggestion. The extra tests were selected after the ceiling on the first four, so this is exploratory rather than a prospectively fixed random sample.

| Outcome | Native Codex | SweetDream 0.17.1 | SweetDream + optional IG |
| --- | ---: | ---: | ---: |
| Correct numerical/conclusion value | 6/6 | 6/6 | 6/6 |
| Complete proof | 5/6 | 5/6 | 6/6 |

The only additional completed proof occurred on an arbitrary-dimensional vector problem with the **same experimental choice** in the two SD conditions. The one differently chosen check occurred on a different problem which both solved. On the selected vector problem, three fresh attempts per arm were then scored blind; the baseline solved 3/3, the extra hint 2/3. Including the selected pilot separately, both total 3/4. All eight made the same test choice; two-sided exact p = 1.00 on the six new attempts. This does not show equivalence or a general gain.

在六道数学题中，原生 Codex 和 SD 都完整证明了 5/6；加入信息增益提示后为 6/6。唯一差异题复测后，两组累计均为 3/4。没有证据支持将额外提示作为默认机制，也没有证据证明 SD 在一般性数学任务中提高解题率。

### New evidence vs. expression, 2026-12-29

Six synthetic rule-identification tasks, four presentations per task. Each matched arm could make a bounded additional query, followed by a separate final answer given actual evidence. “Cost” is the benchmark's abstract query points (not token count; supplying the additional observation itself was not charged).

| Codex presentation | Initial correct | Final correct | Query cost |
| --- | ---: | ---: | ---: |
| Ordinary wording | 4/6 | 6/6 | 11 |
| Technical wording | 4/6 | 6/6 | 11 |
| Ordinary + extra evidence | 5/6 | 6/6 | 3 |
| Technical + extra evidence | 5/6 | 6/6 | 3 |

With identical final evidence, Codex scored 24/24 presentations and local Qwen3-4B-Instruct-2507 Q4_K_M scored 15/24. This compares the two models' use of evidence under these particular materials, not SweetDream versus native Codex. Original SD and the information-gain suggestion chose the same checks in all six tasks, so the final materials were shared; those are not twelve independent final answers.

In the separate small-model position-balanced follow-up (12 new scenarios, 192 selections per arm), listing expected information gains raised net utility from 0.067 to 0.108 bits, below the preselected practical margin of 0.05 bits. Naming just the best option achieved 0.047. The local small-model evidence-to-answer test improved only from 93/288 to 96/288. Repeated presentations do not enlarge the number of independent tasks. These results argue against forcing a new default.

新增可靠观测在本次 Codex 六题中降低了后续查询成本；专业措辞单独未带来增益。信息熵降低不保证决策变好，错误证据可以产生错误的高置信度。实验还显示，拥有足够证据和正确利用证据是不同能力。

### Post-solution thought-experiment hint, 2026-12-28

12 original problems were solved before the research continuation. Models wrote notes before receiving hidden variants; next sessions received anonymized mixed notes. The only experimental change was a 39-character optional hint.

| Outcome | Original SD | SD + hint |
| --- | ---: | ---: |
| Valid new mathematical result | 12/12 | 12/12 |
| Valid mechanism or condition | 11/12 | 10/12 |
| Anticipated hidden variant | 5/12 | 3/12 |
| Solved variant in a new session | 12/12 | 11/12 |
| Substantive error in note | 0 | 1 |

The candidate was not merged. The small sample does not establish harm or generalize to all long-horizon research. The raw private mathematical questions and proofs are not included. [Aggregate research-study data](research-study-summary.json) records the reported counts.

## 2. Runtime comparison: 0.17.1 → 0.17.2 / 软件性能对照

Environment: Windows, Node 22.23.4, SQLite 3.53.4, Python 3.14.3. Four **synthetic** database profiles: 4 topics/400 notes; 20,000/40,000; 1/40,000; 100,000/100,000. Identical initial database copies were tested baseline, candidate, candidate, baseline. Each timed tool operation had two warmups and 22 measured observations per runtime. Steady-state times include SQLite open/close but not the model, MCP transport or Node startup. Resume disables hints. Reference workload: one note, 1/12/256 separately located references to the same 16 KiB/1 MiB/4 MiB file; 14 observations per runtime with verification after the file is edited. CLI times include new Node process, invocation and exit; 8 observations per arm. Timing units are milliseconds; database bytes and peak RSS (KiB) are separately identified.

- [Raw synthetic timings](runtime-timings.json)
- [Raw repeated-source timings](runtime-citations.json)
- [Process/startup, integrity-check and size metrics](runtime-process_results.json)
- [Medians, nearest-rank p95, sample counts and ratios](runtime-medians.json)

Median ratio means baseline median divided by candidate median, not percentage increase. A setup/cold-start improvement or 302.9× in a single indexing workload is **not** 302.9× for all research tasks. At scale, the installed database grew from 100,569,088 to 105,791,488 bytes, and index setup from 36.93 to 85.81 ms (two observations). Small-library pagination increased from 3.67 to 3.89 ms while 100,000-topic full-list latency improved from 304.90 to 220.40 ms. Model reasoning, tokens and end-to-end proof speed were not measured by this benchmark.

Original local runtime verification: 0.17.1 passed 97 Node + 10 Python tests; 0.17.2 passed 110 Node + 13 Python tests. Of 16 introduced assertions, baseline passed six and candidate all sixteen. Some checks test new read semantics, not distinct bugs. Isolated install, upgrade/reversion, backup/restore and continuation preserved content fingerprints. No model call or real research database was required by the software benchmark; the optional already-installed Obelisk 0.5.0 was used for full regression tests. The public source uses generic configuration defaults; exact measured timings are from the local builds, not a new public-source benchmark. Before publication, the finalized public-source tree was separately regression-tested: 110/110 Node and 13/13 Python checks passed. The new public snapshot-index helper and its generic defaults were included in that test run.

0.17.2 是记录层性能及可靠性升级，不改变默认研究方式，不增加模型调用、依赖或研究循环。全部性能数据为同一台 Windows 机器的合成数据库测量。

Run `python -B verify-results.py` in this directory to recompute all published timing statistics from the included synthetic measurements. The mathematical study is published as an aggregate, not a raw-answer reproduction suite.

## 3. Interpretation / 结论

SweetDream's value proposition is retaining traceable research assets, not claiming higher intelligence. Measure long-horizon value with independent tasks, fixed host/budget, deferred variants, and reviewed evidence. Do not optimize for smaller reported entropy alone (a Goodhart-style risk): use information gain about a specified target, and improving correctness, identifying falsifiable differences, preserving evidence, and avoiding repeated work matter more. The selected research summaries are public separately in [research](../research/README.md); unrestricted persistence remains open.
