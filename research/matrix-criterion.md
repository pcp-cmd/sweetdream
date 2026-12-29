# From an obstruction to a matrix test

Let $R:V\to W_R$ and $H:V\to W_H$ be linear maps with the same finite-dimensional source $V$. Define the stacked map $T:V\to W_R\oplus W_H$ by $T(v)=(Rv,Hv)$. There is a vector $v$ such that $Rv=0$ and $Hv\ne0$ if and only if

$$
\mathrm{rank}(T)>\mathrm{rank}(R).
$$

Indeed, the kernel of the stacked map is $\ker R\cap\ker H$. When the ranks are equal, $\ker R\subseteq\ker H$, and $H$ factors through the image of $R$.

This is a standard linear-algebra fact, not a new theorem. Its role in our study is to distinguish a successful detection witness from the remaining existence problem: for the actual maps arising in the original algebra, can the obstructing factorization always be excluded in the required degrees?

## A small reproducible example

On $V=\mathbb Q^2$, use $R(x,y)=x$ and compare $H_1(x,y)=2x$ with $H_2(x,y)=y$.

| Map | Rank of R | Rank of H | Rank of stacked map | Witness |
|---|---:|---:|---:|---|
| H₁ | 1 | 1 | 1 | None |
| H₂ | 1 | 1 | 2 | (0,1) |

Equal individual ranks do not decide whether the witness exists. Run [verify-examples.mjs](verify-examples.mjs) to reproduce the ranks and witness using integer arithmetic.

## Evidence

The finite-dimensional rank and factorization equivalences were machine-checked in an earlier M19 research run using Lean 4.19.0 and mathlib 4.19.0. The signatures, build records and axiom audit were reviewed; the original Lean build is not rerun or distributed in this selection. The elementary example is newly runnable from this public page. Neither the formal check nor the example proves the existence of a witness for every original algebra or the unrestricted persistence problem.
