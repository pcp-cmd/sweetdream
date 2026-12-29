export const questions=Object.freeze({
  simplify:"What is the smallest case that preserves the suspected mechanism and its key constraints?",
  implication:"Do the available conditions imply the required ones? Can a counterexample satisfy every assumption?",
  sufficiency:"Can these conditions hold together, and would they suffice for the original goal?",
  dependency:"Which step, if any, depends on the shared premise or source? How could you check it independently?",
  prediction:"Which feasible test would separate the competing predictions? What result would change your next step?",
  transfer:"Which steps carry over, and where would you first need an extra assumption?",
  evidence:"Which missing fact would change your decision, and where could you verify it?",
  verification:"Which independent check would reveal a gap between the evidence and the original requirements?",
  correction:"Which conclusions, if any, depend on the corrected, disputed or withdrawn claim?",
  citation:"A cited source was corrected, challenged or withdrawn. Does the argument depend on the affected claim?"
})

export const proof=Object.freeze({
  simplify:"What is the smallest case satisfying every hypothesis? Which invariant makes the argument work or fail there?",
  implication:"Can a witness satisfy every hypothesis and falsify the exact quantified conclusion?",
  sufficiency:"Can the lemmas hold for the same witnesses and constants? Does their conjunction imply the original claim?",
  dependency:"Which unproved step, if any, do both routes need? Can you derive it without assuming the target?",
  prediction:"On which admissible example would the competing conjectures make different predictions?",
  transfer:"Does the proof transfer with the original quantifiers? Where, if anywhere, is a stronger hypothesis needed?",
  evidence:"Which earlier lemma or obstruction bears on this gap? Do its hypotheses and quantifiers match?",
  verification:"Does the proof cover every case and boundary value without circular dependencies or unjustified uniformity?",
  direct:"What follows directly from the evidence? With the original quantifiers, does it prove the claim, its negation, or neither?"
})

