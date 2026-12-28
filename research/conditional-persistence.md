# Conditional persistence results

Let $A$ be a finite-dimensional basic algebra over $\mathbb C$ with Jacobson radical $J$ and infinite global dimension. Choose a complete set of primitive orthogonal idempotents $e_x$. Write $R_x=e_xA/e_xJ$ and $L_y=Ae_y/Je_y$ for the corresponding simple right and left modules.

The persistence question asks whether there is a fixed pair $(x,y)$ with $e_yAe_x\ne0$ such that $\operatorname{Tor}_n^A(R_x,L_y)\ne0$ in infinitely many degrees. The same algebra and the same original pair must be used throughout. This is the first exit (E1) in our research. The unrestricted statement remains open.

## A11: A conditional persistence result

Suppose additionally that

$$
J^4=0,\qquad (J/J^2)\otimes_{A/J}(J/J^2)\longrightarrow J^2/J^3
\quad\text{is injective}.
$$

The arrow is induced by multiplication. Under these hypotheses, the persistence conclusion holds. This is the full-algebra specialization of A11; both hypotheses belong to the stated result. No unrestricted conclusion is claimed.

## C5: Reducing a sufficient condition to one side

For a finite right $A$-module $X$, put

$$
P(X)=\{t:\operatorname{Tor}_n^A(X,L_t)\ne0\text{ for infinitely many }n\}.
$$

Choose a minimal by inclusion nonempty support $T=P(X)$ among such finite modules. Set $e=e_T=\sum_{t\in T}e_t$ and $I=eJe$. Choose a set $U$ of original labels satisfying

$$
U\supseteq T\cup\bigcup_{x:\,IAe_x\ne0}P(R_x),\qquad D=eJe_UJe.
$$

Under this setup, $DI=0$ suffices for E1; the reverse vanishing $ID=0$ is not additionally required. The result does not assert that such a vanishing condition holds for general algebras, nor that $ID=0$ alone is sufficient.

## Evidence and scope

A11 and C5 are conditional written arguments reviewed within the research project. Neither is represented as formally verified in Lean or independently peer reviewed. The original proofs are not released in this selection. In particular, the existence of a sufficient construction in every algebra is not established.
