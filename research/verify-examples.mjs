// Reproduce the two illustrative calculations; no dependencies or network.
function check(ok, label) {
  if (!ok) throw new Error(label);
}
function rowRank(row) {
  return row.some(x => x !== 0) ? 1 : 0;
}
function rank2(a, b) {
  return a[0] * b[1] - a[1] * b[0] !== 0
    ? 2 : Math.max(rowRank(a), rowRank(b));
}
const r = [1, 0], h1 = [2, 0], h2 = [0, 1];
check(rowRank(r) === 1 && rowRank(h1) === 1 && rowRank(h2) === 1, "individual ranks");
check(rank2(r, h1) === 1 && rank2(r, h2) === 2, "stacked ranks");
check(r[1] === 0 && h2[1] === 1, "witness (0,1)");
console.log("M19 illustrations: PASS (stacked ranks 1 and 2)");

function convolve(a, b) {
  const c = Array(a.length + b.length - 1).fill(0n);
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++)
      c[i+j] += a[i] * b[j];
  return c;
}
function power(p, n) {
  let q = [1n];
  for (let i = 0; i < n; i++) q = convolve(q, p);
  return q;
}
function tail(p, k) {
  return p.slice(k).reduce((a, b) => a+b, 0n);
}
for (let l = 2; l <= 12; l++) {
  const input = power([1n,1n], l);
  const output = power([1n,1n,1n,1n], l-1);
  for (let k = 0; k <= Math.max(input.length, output.length); k++)
    check(tail(input, k) <= tail(output, k), "tail at l=" + l + ", k=" + k);
  if (l === 2) {
    check([0,1,2,3].map(k=>tail(input,k)).join(",") === "4,3,1,0", "input tails");
    check([0,1,2,3].map(k=>tail(output,k)).join(",") === "4,3,2,1", "output tails");
  }
}
console.log("Window detector illustration: PASS (11 values of l, exact tails)");
