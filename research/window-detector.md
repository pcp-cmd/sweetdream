# A detector can fail even when the object survives

Consider $A=\mathbb C[t]/(t^4)$ and $S=A/(t)$. Its minimal free resolution alternates multiplication by $t$ and $t^3$. Tensoring with $S$ makes both maps zero, so

$$
\operatorname{Tor}_n^A(S,S)\cong\mathbb C \quad(n\ge0).
$$

This familiar algebra gives a known positive signal against which to calibrate a sufficient window detector. It is not claimed as a new result.

The detector compares the coefficient tails of

$$
I_\ell(z)=(1+z)^\ell,\qquad
O_\ell(z)=(1+z+z^2+z^3)^{\ell-1}.
$$

Write a tail at threshold $k$ as the sum of coefficients at degrees at least $k$. For $\ell=2$:

| Threshold k | Input tail | Output tail |
|---:|---:|---:|
| 0 | 4 | 4 |
| 1 | 3 | 3 |
| 2 | 1 | 2 |
| 3 | 0 | 1 |

No input tail strictly exceeds its corresponding output tail. Nonnegative convolution preserves tail domination; multiplying the output by $1+z+z^2+z^3$ rather than $1+z$ only adds nonnegative contributions. Starting at $\ell=2$, this gives the same weak domination for every $\ell\ge2$.

The accompanying [script](verify-examples.mjs) independently checks the finite cases $2\le\ell\le12$ using exact integers. The elementary induction, not an extrapolation from these finite checks, explains the general comparison of these polynomials.

The example is a **false negative of the sufficient detector**, not a counterexample to E1. In fact the fixed visible pair $(S,S)$ has nonzero ordinary Tor in every degree. Keeping this distinction prevents a later study from treating failure of a test as nonexistence of its mathematical object.
