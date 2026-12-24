export const guideTitle = process.env.SWEETDREAM_GUIDE_TITLE || "研究地图 · Topic A"

export function matchesGuide(question) {
  const key = process.env.SWEETDREAM_GUIDE_KEYWORD || "Topic A"
  const escaped = key.trim().split(/[\s-]+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s-]*")
  return typeof question === "string" && !!escaped && new RegExp("(?<![A-Za-z0-9_])" + escaped + "(?![A-Za-z0-9_])", "i").test(question)
}

export function guideCues({current, map, lessons, turn = 0, fallback}) {
  const result = []
  function add(cue) {
    if (cue && result.length < 3 && !result.some(item => item.id === cue.id)) result.push(cue)
  }
  if (map?.kind === "cue" && map.hint.startsWith("【地图】")) {
    add(current ?? map)
    const byKind = {失效: [], 旁支: []}
    const seen = new Set([map.id, current?.id])
    for (const cue of lessons ?? []) {
      if (cue.topic !== map.topic || cue.kind !== "cue" || seen.has(cue.id)) continue
      const match = /^【(失效|旁支) (\d{4}-(?:0[1-9]|1[0-2]))】/.exec(cue.hint)
      if (!match) continue
      seen.add(cue.id)
      byKind[match[1]].push({month: match[2], cue: {...cue, mapId: map.id}})
    }
    const failures = byKind.失效
    const failure = failures.length ? failures[turn % failures.length] : undefined
    add(failure?.cue)
    const branches = byKind.旁支
    for (let i = 0; i < branches.length; i++) {
      const branch = branches[(turn + i) % branches.length]
      if (branch.month !== failure?.month) {
        add(branch.cue)
        break
      }
    }
  }
  for (const cue of fallback ?? []) add(cue)
  return result
}
