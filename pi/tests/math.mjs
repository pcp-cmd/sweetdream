import assert from "node:assert/strict"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { rig } from "./pi.mjs"

const [extension, cli] = process.argv.slice(2)
assert(extension && cli, "node math.mjs <sweetdream.ts> <pi/dist/bundle/cli.js>")

const {root, agent, project, vault, session:host, close} = await rig({extension,cli,respond})
const archive = join(agent, "sweetdream-math")
const cases = [
  ["Double counting", "Combinatorics", "Write the size of each set as a sum of indicators, and count the sets containing each element. The total does not depend on whether we choose an element or a set first.",
    "Incidence of vertices and edges", "Group the incidence pairs by vertex to obtain the sum of degrees. When grouped by edge, each edge contributes two endpoints, so the sum of degrees is even.",
    "Ten members of a club join three activity groups. Each member joins at least one group, and the three group sizes add to 25. How many members must be in at least two groups?"],
  ["Layer cake integration", "Calculus", "A nonnegative quantity equals the length of its lower thresholds. Convert the integral of a function to an integral over the measures of its superlevel sets, and evaluate the easier side first.",
    "Summing tail probabilities", "A nonnegative integer variable is a sum of indicators of threshold events. Reordering the nonnegative sums gives its expectation as the sum of the tail probabilities at integer thresholds.",
    "A nonnegative integer random variable takes values between zero and nine. Its tail probability at each positive integer threshold is at most the reciprocal of that threshold. How can we bound its expectation?"],
  ["Absolute convergence", "Series", "For an infinite series with signed terms, first bound the sum of absolute values. If that sum is finite, regroup by a different index.",
    "Grouping by diagonals", "Each term in a double geometric series depends only on the sum of the indices. When grouping by diagonal, count the lattice points on each diagonal.",
    "For a real parameter of magnitude less than one, sum its power with exponent i+j over all pairs of nonnegative integers. How can this double series be written as one series?"],
  ["Telescoping differences", "Sequences", "If each term is the difference of neighboring values of the same function, write the partial sum. The middle terms cancel and only the two endpoint values remain.",
    "Splitting consecutive denominators", "The reciprocal of the product of two consecutive positive integers equals the difference of their reciprocals. The partial sum therefore reduces to two terms.",
    "A sequence starts at one. Each increment is the reciprocal of the product of the current and next indices. What is the limit of the sequence?"],
  ["Finite inclusion and exclusion", "Probability", "Use a product of complement indicators to describe the case in which none of the conditions hold. Expand the finite product and group terms by how many conditions were chosen, correcting repeated counts with alternating signs.",
    "Overlap of multiples", "An integer in an interval is divisible by both of two integers exactly when it is divisible by their least common multiple. Count the overlap separately.",
    "How many integers from one through one thousand are divisible by at least one of six, ten, and fifteen? Account for the overlaps among all three conditions."],
  ["Symmetry and pairing", "Algebra", "Apply a reversible transformation to the indices of a finite sum and check that doing it twice restores the original index. Pairing terms can cancel odd-symmetric contributions and isolate fixed points.",
    "Endpoints of an arithmetic sequence", "Reverse an arithmetic sequence and add pairs of corresponding terms. The sum in each column is the same, and the middle term of an odd-length sequence is counted twice.",
    "Subtract 50 from each integer from 1 through 99, then cube each result. What is their sum? Does the same cancellation hold for fourth powers?"],
]
const questions = cases.map((row, i) => ({ title: "Held-out question " + "ABCDEF"[i], text: row[5], secret: "private-answer-marker-" + (190 + i) }))
function populate() {
  for (const [i, [a, tag, method, b, example]] of cases.entries()) {
    const { title, text, secret } = questions[i]
    function note(name, body, tool = false) {
      const header = ["---", "tags:", "  - math", "  - " + tag, ...(tool ? ["  - tool_idea"] : []), "---", ""]
      writeFileSync(join(vault, name + ".md"), [...header, ...body, ""].join("\n"))
    }
    note(a, ["> [!tip] Main idea", "> " + method, "", "For a typical use see [[" + b + "]]."], true)
    note(b, ["### Example", "", example, "", "Related: [[" + a + "]]."])
    note(title, ["> [!question] Question", "> " + text, "", "## Proof", "", secret + ". See [[" + a + "]]."])
  }
  mkdirSync(join(vault, "attachments"))
  writeFileSync(join(vault, "attachments", "do-not-read.md"), "private-nested-note-marker")
}
function files(dir, match) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(d => d.isFile() && match(d.name)).map(d => join(d.parentPath, d.name)).sort()
    .map(path => ({ path, body: readFileSync(path, "utf8") }))
}
const snapshot = () => files(vault, () => true)
const cards = () => files(archive, name => name.endsWith(".md"))
const method = "Compare indexings"
const fake = "This deliberately false quotation appears in none of the sources"
let fault = ""
const calls = []
function quote(source) {
  assert.equal(typeof source, "string")
  const excerpt = source.split("\n").map(line=>line.replace(/^>\s*/, "").trim()).find(line=>line.length>=8)?.slice(0,24).trimEnd()
  assert(excerpt, "No contiguous quote in the question or source")
  return excerpt
}
function respond(body) {
  assert(!body.tools?.length, "Math exploration must not send tools")
  assert.deepEqual(body.messages.map(m => m.role), ["system", "user"])
  const content = body.messages.at(-1).content
  const raw = typeof content === "string" ? content : content.map(c => c.text).join("")
  const input = JSON.parse(raw)
  const full = JSON.stringify(body)
  assert(!full.includes("private-nested-note-marker") && !full.includes(basename(root)))
  calls.push({ input, full })
  if(fault==="changed")for(const f of readdirSync(vault).filter(n=>n.endsWith(".md")))writeFileSync(join(vault,f),"\n",{flag:"a"})
  if (input.A && input.B) {
    assert(!input.Q)
    assert.notEqual(input.A.text, input.B.text)
    assert(input.A.text.length <= 1600 && input.B.text.length <= 1600)
    if(fault==="skip")return {skip:"There is no substantial connection yet"}
    return {
      method, trigger: "When the same total can be indexed in more than one way, compare the frequency of each contribution.",
      derivation: "Fix an object and record its contribution to the total. Change the grouping, then check that the total contribution is unchanged.",
      boundary: "Finite sums can be rearranged. Infinite sums require a separate justification.",
      quotes: { A: fault === "A" ? fake : quote(input.A.text), B: quote(input.B.text) }
    }
  }
  assert(input.hypothesis && JSON.stringify(input.hypothesis).includes(method))
  assert(!input.A && !input.B)
  const q = input.Q?.text
  assert(q && q.length <= 1000)
  const held = questions.find(item => q.includes(item.text))
  assert(held, "The second call did not receive the full question")
  const prior = calls.at(-2).full
  assert(!prior.includes(held.text) && !prior.includes(held.title) && !prior.includes(held.secret), "The held-out question leaked into method derivation")
  assert(!full.includes(held.title) && !full.includes(held.secret), "The transfer call exposed the title or original answer")
  return {
    verdict: "limited", attempt: "Mark each object's contribution in the question, then look for a second natural grouping.",
    counterexample: "Comparing group counts alone cannot establish that each group's weight is unchanged.", check: "Check how often each object occurs before and after the rearrangement.",
    quote: fault === "Q" ? fake : quote(q), variation:"Replacing the finite sum with an infinite one requires an extra condition to justify reordering."
  }
}

function session(test) {
  return host(project,rpc=>test(async (message,expected=0)=>{
    const start=calls.length
    const {ui}=await rpc("prompt",message)
    assert.equal(calls.length-start,expected,message+"\n"+ui)
    assert(ui,"Missing extension notice: "+message)
    console.log(message,fault || "ok","model calls",expected)
    return ui
  }))
}

try {
  populate()
  const before=snapshot()
  await session(async run => {
    await run("/dream preview")
    assert.match(await run("/dream explore"),/Nothing was sent/)
    await run("/dream allow")
    assert.equal(cards().length, 0)
    const result = await run("/dream explore", 2)
    const first = cards()
    assert.equal(first.length, 1, result)
    assert(first[0].body.includes(method))
    assert(first[0].body.includes("Replacing the finite sum with an infinite one"))
    const last = await run("/dream last")
    assert(last.includes(method) || last.includes(basename(first[0].path)), last)
    fault = "A"
    await run("/dream explore", 1)
    assert.deepEqual(cards(), first, "Invalid method citations were saved")
    fault = "Q"
    await run("/dream explore", 2)
    assert.deepEqual(cards(), first, "An invalid quotation of the question was saved")
    fault="skip"
    assert.match(await run("/dream explore",1),/There is no substantial connection yet/)
    assert.deepEqual(cards(),first)
    fault = ""
  })
  await session(async run => {
    const result = await run("/dream explore", 2)
    assert.equal(cards().length, 2, result)
    await run("/dream deny")
    assert.match(await run("/dream explore"),/Nothing was sent/)
  })
  assert.deepEqual(snapshot(), before, "The source collection was modified")
  await session(async run=>{
    await run("/dream allow")
    fault="changed"
    assert.match(await run("/dream fresh",1),/changed/)
    assert.match(await run("/dream explore",1),/changed/)
    assert.equal(cards().length,2)
  })
  console.log("Pi math RPC passed with synthetic notes and a local mock provider. Mathematical reasoning quality was not evaluated.")
} finally {
  close()
}
