// Pure training-side code. Its only input is [x,z,observed] for the fitting points.
// The initial prediction is x. Grow a correction, cheapest expressions first.
export function fit(rows) {
  const target=rows.map(([x,,y])=>y-x).join(",")
  const levels=[], seen=new Set()
  const operators=[
    ["+",(a,b)=>a+b],["-",(a,b)=>a-b],["*",(a,b)=>a*b]
  ]
  function* expressions(size) {
    if(!size) {
      yield ["0",()=>0]
      yield ["1",()=>1]
      yield ["x",x=>x]
      yield ["z",(_,z)=>z]
      return
    }
    for(let i=0;i<size;i++)
      for(const [left,f] of levels[i])
        for(const [right,g] of levels[size-1-i])
          for(const [symbol,op] of operators)
            yield ["("+left+symbol+right+")",(x,z)=>op(f(x,z),g(x,z))]
  }
  for(let size=0;size<=3;size++) {
    levels.push([])
    for(const [text,term] of expressions(size)) {
      // Keep one representative per training vector. Ties can disagree elsewhere.
      const vector=rows.map(([x,z])=>term(x,z)).join(",")
      if(seen.has(vector))continue
      seen.add(vector)
      if(vector===target)return Object.freeze({
        tried:seen.size,formula:"x+"+text,predict:(x,z)=>x+term(x,z)
      })
      levels[size].push([text,term])
    }
  }
  return Object.freeze({tried:seen.size,formula:null})
}
