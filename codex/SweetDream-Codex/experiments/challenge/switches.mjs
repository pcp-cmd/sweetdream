// Each set bit denotes one open switch. All three designs have six distinct
// balanced inputs and read each twice. The sensor is their only access to labels.
const switches=Array.from({length:12},(_,i)=>i), full=4095
const bit=(mask,i)=>(mask>>i)&1
const balanced=Array.from({length:full+1},(_,i)=>i)
  .filter(mask=>switches.reduce((n,i)=>n+bit(mask,i),0)===6)

// For a binary symmetric channel the entropy of the next reading is largest at
// predictive probability 1/2. Randomly reverse the order to avoid always
// preferring one side of a complementary pair in a tie.
function split(weights,used,reverse) {
  const half=weights.reduce((a,b)=>a+b)/2
  let best=Infinity, choice
  for(const base of balanced) {
    const mask=reverse?full^base:base
    if(used.includes(mask))continue
    let on=0
    for(let i=0;i<12;i++)on+=bit(mask,i)*weights[i]
    const gap=Math.abs(on-half)
    if(gap<best){best=gap;choice=mask}
  }
  return choice
}

function probe(inputs,sensor,p,order) {
  const errors=switches.map(()=>0), used=[], trace=[]
  let possible=full
  for(let k=0;k<6;k++) {
    // With the two noise rates, the scaled likelihoods are exact small integers.
    const m=inputs?.[k]??split(errors.map(n=>((1-p)/p)**(2*k-n)),used,bit(order,k))
    used.push(m)
    const a=sensor(m), b=sensor(m)
    trace.push([a,b])
    // A single outlier cannot veto a switch. Only matching rereads can.
    if(a===b)possible&=a?m:full^m
    for(const i of switches)errors[i]+=(a^bit(m,i))+(b^bit(m,i))
  }
  return {flag:possible===0,top:errors.indexOf(Math.min(...errors)),trace}
}

function randomInputs(draw) {
  const random=[], complement=[]
  while(random.length<6) {
    const m=balanced[Math.floor(draw()*balanced.length)]
    if(!random.includes(m))random.push(m)
    if(complement.length<6&&!complement.includes(m))complement.push(m,full^m)
  }
  return {random,information:null,complement}
}

function countPairs(counts,trace) {
  let any=false,repeated=false
  for(let i=0;i<6;i+=2) {
    const [a,b]=trace[i], [c,d]=trace[i+1]
    const repeat=a===c&&a===b&&a===d
    if(i===0) {
      counts.first+=Number(a===c)
      counts.firstRepeated+=Number(repeat)
    }
    any||=a===c||b===d
    repeated||=repeat
  }
  counts.any+=Number(any)
  counts.repeated+=Number(repeated)
}

export function simulate() {
  const seed=20261226, trials=1500, cells=[]
  let state=seed
  const draw=()=>((state=(1664525*state+1013904223)>>>0)/2**32)
  // Oracle definitions stay on the scoring side. No two-switch rule is a candidate.
  const laws={single:a=>a,both:(a,b)=>a&b,either:(a,b)=>a|b}
  for(const p of [0.1,0.25])for(const law of Object.keys(laws)) {
    const counts=()=>({random:0,information:0,complement:0})
    const pairs={first:0,firstRepeated:0,any:0,repeated:0}
    cells.push({p,law,flags:counts(),...(law==="single"?{identified:counts()}:{}),pairs})
  }
  for(let n=0;n<trials;n++) {
    const i=Math.floor(draw()*12), other=Math.floor(draw()*11), j=other+Number(other>=i)
    const noise=Array.from({length:12},draw), order=Math.floor(draw()*64)
    const designs=Object.entries(randomInputs(draw))
    for(const {p,law,flags,identified,pairs} of cells) {
      for(const [design,inputs] of designs) {
        let k=0
        const sensor=m=>laws[law](bit(m,i),bit(m,j))^Number(noise[k++]<p)
        const {flag,top,trace}=probe(inputs,sensor,p,order)
        flags[design]+=Number(flag)
        if(identified)identified[design]+=Number(top===i)
        if(design==="complement")countPairs(pairs,trace)
      }
    }
  }
  // A counterexample to the converse: majority of three is self-dual too.
  const vote=m=>Number(bit(m,0)+bit(m,1)+bit(m,2)>=2)
  let blindPairs=0
  for(let m=0;m<=full;m++)if(vote(m)+vote(full^m)===1)blindPairs++
  return {seed,trials,readings:12,cells,majorityPassingInputs:blindPairs}
}
