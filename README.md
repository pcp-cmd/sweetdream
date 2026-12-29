# SweetDream 2.0

**Let the work change the next question.**

An attempt leaves a trace. That trace meets an earlier note or a new observation. The next question, test, or direction changes.

SweetDream is a research workspace for keeping that experience in play across sessions. A result gives you something to build on. A partial result marks where you still need an argument. A failed approach or counterexample can tell you what to try differently. The loop closes when reading an old note changes what you do next.

## Two versions

- [**Local**](codex/README.md) (runtime **2.0.0**): a Windows research runtime with local SQLite storage, readable Markdown notes, source references, links, corrections and checkpoints. It can work without the cloud service. The current installer provides a Codex adapter; other hosts require separate integration.
- [**Cloud**](cloud/README.md): a record service for studies, notes, links and checkpoints, with a [ChatGPT integration template](cloud/plugin/README.md). It requires a trusted identity adapter; it neither runs a model nor schedules research.

## SweetDream 2.0: General and Math

Research problems differ across disciplines, but many of the ways we investigate them are shared. We test assumptions, look for counterexamples, compare explanations, and discover connections between ideas that initially seem unrelated.

SweetDream General is designed around these common patterns. It is not tied to a particular field.

SweetDream Math is an optional specialization shaped by our ongoing mathematical research. Both modes use the same research engine and knowledge base. Math adds more targeted questions about proofs, quantifiers, lemmas, and counterexamples. The goal is to make the information more useful for the task at hand, not to make the model more powerful.

## Why SweetDream exists

Memory should do more than retrieve past answers. Even a rule that worked yesterday may fail when its conditions change. The research goal is to seek more general principles that explain multiple observations and make testable predictions, rather than accumulate isolated facts.

The model makes the intellectual move: it abstracts a method, compares its assumptions with a new problem, and investigates where the method breaks. The workspace preserves the evidence and the history of that move. Explanatory power, predictive power and explicit boundaries are directions for research, not measured scores or promises of self-improvement.

## Information gain and exploration cost

Two researchers may arrive at the same correct answer, but take very different paths to get there.

A useful observation may eliminate several plausible explanations. An earlier failed attempt may prevent us from repeating an expensive search. A proven lemma may give us a starting point that would otherwise take hours to reconstruct.

SweetDream aims to preserve and reuse such information. The objective is not simply to reduce uncertainty, but to reduce uncertainty that matters to the current question, while preserving correctness and the ability to explore alternatives.

## Open-ended research

Start with a question, resume an unfinished study, or leave the direction open. The model can read relevant earlier notes, connect methods, propose a new question, investigate a change in assumptions, and preserve the result or failure for the next session. It is not restricted to a fixed number of notes.

SweetDream keeps the original evidence alongside later corrections and links. A checkpoint marks where to pick up; it is not a claim that the work is complete. In the local version, the host model performs the research and uses the local tools to preserve its records.

## Conditional activation

A research system should not interrupt every step with another instruction.

When a research note is saved, SweetDream can compare its stated conditions, findings, and unresolved obstacles with earlier records. Where a relevant pattern appears, it may return a short question or a reference worth revisiting.

The model remains free to investigate, ignore a suggestion, or continue with its own next step. A complete research record is more valuable than forcing every observation into a predefined category.

## Case study: from a square root to a sharp cutoff

In a single exploratory test on December 12, 2026, we supplied SweetDream with two notes selected from a 468-note Obsidian math vault. The model connected their methods to control how often an error crosses a threshold, almost everywhere.

It then saw a separate problem about a series with square-root singularities, without its original solution. The model asked: **what if the exponent is not one half?**

For arbitrary real locations $r_n$ and absolutely summable weights $\sum_n |a_n| < \infty$, it obtained the precise range of positive exponents guaranteeing almost-everywhere absolute convergence of $\sum_n a_n/|x-r_n|^\alpha$: **$0<\alpha<1$**. At the critical exponent $\alpha=1$, it constructed a counterexample with divergence on a set of positive measure.

SweetDream recorded the method, source references, generalization, and counterexample. The Codex host was GPT-6.3 Astra (high); independent GPT-6.1 Sol reasoning and a GPT-6.2 Sol proof check were replayed through the earlier test interface. Two notes were the setup for that experiment, not a limit on research.

## Why Codex?

Codex is the host we use most often for research. Its local tool integration and hook system make it a practical environment for testing SweetDream's ideas.

For this reason, the current local implementation focuses on Codex. SweetDream is a research layer, not a replacement for the host model. Other hosts may require a separate integration.

## Selected research outcomes

SweetDream preserves not only successful answers, but also conditional results, exact tests and failures that change the next research question.

- [Conditional persistence results (A11 and C5)](research/conditional-persistence.md): two internally reviewed, explicitly scoped results in an ongoing study of ordinary Tor.
- [A machine-checked matrix criterion (M19)](research/matrix-criterion.md): the rank/factorization test, its evidence boundary, and a small independently reproducible example.
- [A detector can miss a real signal](research/window-detector.md): a concrete algebraic calibration example in which a sufficient counting test fails.

See the [research notes](research/README.md) for assumptions, evidence status and runnable examples. The unrestricted persistence problem remains open; the original proofs and private research archive are not included.

## Local history organization

When you explicitly want to organize previous Codex sessions, SweetDream can use [Obelisk](https://github.com/tommy0103/obelisk) by tommy0103 and contributors, through the optional `@obelisk-apps/cli@0.5.0` dependency. Its parser and incremental indexer turn local transcript events into structured records. SweetDream restricts project scope and visible messages, then exports a local JSONL snapshot. Obelisk is not used for routine note retrieval, research decisions or checkpoint storage. It is separately licensed under AGPL-3.0 and is not bundled.

## Get started

- **Local:** follow the [Windows setup guide](codex/README.md) and choose one of the two research modes below. The [earlier v1.0.0 release](https://github.com/pcp-cmd/sweetdream/releases/tag/v1.0.0) remains available.
- **Cloud:** follow the [record-service setup guide](cloud/README.md) and configure a trusted identity adapter before connecting the [ChatGPT integration](cloud/plugin/README.md).

### Choose your research mode

Use `$sweetdream` for general research or `$sweetdream-math` for mathematical research. Both modes preserve and reuse records in the same local notebook.

Follow the Windows setup guide to install the shared runtime and its two entries. Hooks are optional and can be reviewed in Codex before enabling them.

Offline tests do not require a model API key. Live research uses the model configured by the host and may consume its allowance or incur charges. The offline tests do not establish live service reliability or the correctness of model reasoning.

## License

SweetDream's project-owned source is licensed under the [MIT + No Capture License (MITNC-1.1)](LICENSE), copyright 2026 ALEKSI b. The exclusion is based on the conduct, definitions, and safeguards in the actual license text, rather than a named company. The [separate repository policy](CLAUDE.md) remains in place. This is source-available, not the standard MIT or an OSI-approved open-source license. Earlier MIT and MITNC-1.0 grants and third-party licenses remain unaffected. See [license scope](LICENSE-SCOPE.md) and the [pinned upstream v1.1 license](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE).
