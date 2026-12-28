# Selected research outcomes

A research outcome can be a conditional theorem, an exact test, or a counterexample that prevents a repeated mistake. This selection records four such outcomes from our ongoing research on the persistence of ordinary Tor.

| Result | What is available here | Evidence |
|---|---|---|
| [A11](conditional-persistence.md#a11-a-conditional-persistence-result) | Statement of a full-algebra special case | Internally reviewed written argument |
| [C5](conditional-persistence.md#c5-reducing-a-sufficient-condition-to-one-side) | Statement of a one-sided sufficient condition | Internally reviewed written argument |
| [M19](matrix-criterion.md) | Exact rank criterion and a reproducible calculation | Historical Lean and mathlib verification of the linear-algebra criterion; independent finite calculations |
| [Window detector calibration](window-detector.md) | Concrete false negative for a sufficient test | Self-contained mathematical calculation and finite replay |

Run the examples with Node.js:

```sh
node research/verify-examples.mjs
```

The script needs no model, network connection or package installation. It checks numerical examples only; it does not verify the original conditional proofs or the general conjecture.

The general persistence problem remains open. No result is presented as peer-reviewed acceptance, a complete proof of the conjecture, or an end-to-end benchmark of SweetDream. Original proof manuscripts, conversations, and the private research archive are not included.
