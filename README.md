# SweetDream

**Let the work change the next question.**

Imagine a service that keeps timing out. A cold start with an empty cache works once. On another day, it times out again. When those two observations meet, the useful question changes. What was different between the two cold starts?

SweetDream is a research workspace for keeping that kind of experience in play across sessions. A result gives you something to build on. A partial result marks where you still need an argument. A failed approach or a counterexample can tell you what to try differently. Finding the old note is useful. The loop closes when reading it changes what you do next.

```text
An attempt leaves a trace.
  ↓
That trace meets another note or a new observation.
  ↓
The next question, test, or direction changes.
  ↳ The next attempt leaves a trace of its own.
```

## Start with what catches your attention

A question can lead back to old work. An old note can also start a question you hadn't planned to ask. In the [ChatGPT workflow](plugin/skills/sweetdream/SKILL.md), you can name a subject, ask to continue, or leave the direction open. The model can revisit a saved note, follow its links to earlier work, and add a correction without replacing the original. A brief question can stand on its own. You can pause with a note about where to pick up, or end the exploration without a report.

You can keep both why an idea looked promising and what eventually got in its way. Those two pieces of information are often more useful together than a polished summary.

## What the next run actually gets

The [project review test](pi/check.mjs#L116-L155) uses simulated model replies to exercise the cold-start example. SweetDream proposes a check from two earlier observations. You supply a new observation and approve a finding for a phrase you choose. A later Pi task that matches the phrase receives that finding as context. If you record a contradiction and revoke the finding, the hint stops appearing. The next review receives the contradiction alongside the earlier evidence, including the original question and its recorded outcome. That is the feedback path the test checks. It does not test whether a live model will draw the right conclusion.

Pi also has a [math-oriented exploration mode](pi/explore.ts#L120-L174). The model proposes a method from two notes before it sees the question set aside to test that method. SweetDream saves the attempt, the reported boundary or counterexample, and a possible variation. A later run can test the saved method on a different question or look for a fresh connection. In [focused study](pi/research.ts#L313-L389), the previous review directs the next lookup, and the next attempt sees the earlier work. Source checks and checkpoints preserve that handoff. A quotation can be exact without supporting a claim.

## Case study: from a square root to a sharp cutoff

In a December 12, 2026 exploration test, SweetDream selected two notes from a 468-note Obsidian math vault. One analyzed how often an error crosses a threshold; the other bounded the sum of the errors. The research model connected them: a summable cost can control how often a fixed threshold is crossed, almost everywhere.

Only then did the model see a third note's problem, without its solution. It asked whether a series with square-root singularities converges absolutely for almost every real number. The model asked a broader question: **what if the exponent is not one half?**

For arbitrary real locations $r_n$ and weights with $\sum_n |a_n| < \infty$, the resulting argument gave the exact range of positive exponents for which $\sum_n a_n/|x-r_n|^\alpha$ is guaranteed to converge absolutely almost everywhere: **$0<\alpha<1$**. At $\alpha=1$, it constructed locations and weights for which the series diverges on a set of positive measure.

This test used the Pi workflow to select and verify actual notes, with model responses generated in a separate context and replayed through the interface. It is a worked generalization of an exercise, not a claim of a new mathematical theorem or a fully autonomous live model run.

## Try the project loop

With Node.js 24, run the offline suite from this checkout:

```sh
cd pi
npm test
```

The project review test runs here. It needs neither an installed Pi host nor an API key or network access.

To try the workflow in Pi, follow the [setup guide](pi/README.md). In a project, use `/dream on` to enable project review, add your own observations with `/dream note`, and use `/dream run` to ask what would distinguish competing explanations. In this mode you supply the result of that check; SweetDream doesn't run the experiment for you.

## What runs where

- [**Codex for Windows**](https://github.com/pcp-cmd/sweetdream/releases/tag/v1.0.0): the separately published SweetDream 1.0 source release.
- [**Pi extension**](pi/README.md): local records for project review and math-oriented studies. It can work without the cloud service.
- [**Cloud record service**](cloud/README.md): stores studies, notes, links, and checkpoints. It requires a trusted identity adapter. It does not run a model or schedule research.
- [**ChatGPT plugin template**](plugin/README.md): connects a conversation to the record service once configured. The template has no live app binding and does not start work on its own.

Live Pi work uses your configured model. It may send selected material to its provider and incur charges. Focused study has no fixed total request cap. Use `/dream cancel` to prevent further requests. The offline tests do not validate a live deployment or the quality of model reasoning.
