import assert from "node:assert/strict"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { rig } from "./pi.mjs"

const [extension, cli] = process.argv.slice(2)
assert(extension && cli, "node math.mjs <sweetdream.ts> <pi/dist/bundle/cli.js>")

const {root, agent, project, vault, session:host, close} = await rig({extension,cli,respond})
const archive = join(agent, "sweetdream-math")
const cases = [
  ["双重计数", "组合学", "把每个集合的大小写成指标之和，再让每个元素贡献它所属的集合数。总数不依赖先选元素还是先选集合。",
    "顶点与边的关联", "把图的关联对按顶点分组可得度数之和。换成按边分组时每条边恰好贡献两个端点，因而度数之和为偶数。",
    "一个社团的十名成员分别参加三个兴趣组，每个成员至少参加一个组，三个组的总人数为二十五，至少有多少名成员同时参加两个或三个组？"],
  ["分层积分", "微积分", "非负量可以写成所有低于它的阈值的长度。把函数的积分转成其超水平集合的测度积分，先处理容易测量的一侧。",
    "尾概率的累加", "非负整数变量的取值可以拆成一串事件的指标之和。交换非负求和的次序后，期望等于整数阈值上的尾概率之和。",
    "非负整数随机变量只取零到九之间的值，任意正整数阈值上的尾概率至多是阈值的倒数，如何给出期望的一个上界？"],
  ["绝对收敛与换序", "级数", "对于带正负号的无穷级数，先控制绝对值的累加。若绝对和有限，可按照每项的另一组指标重新组织计算。",
    "按对角线分组", "双重几何级数中每一项只依赖下标之和。按斜对角线合并时要同时计入每条对角线包含的格点数量。",
    "对于绝对值小于一的实数参数，怎样将所有非负整数下标对对应的幂次为下标之和的双重几何级数化为单重级数？"],
  ["差分与望远镜", "数列", "若求和项能写成同一函数在相邻位置的差，写出部分和即可发现中间项彼此抵消，剩下起点和终点的函数值。",
    "连续分母的裂项", "两个相邻正整数乘积的倒数等于前一个整数的倒数减去后一个整数的倒数，因此部分和只保留两项。",
    "正整数数列的第一项是一，往后每一项增加的量是当前下标与下一个下标乘积的倒数，求这个数列的极限。"],
  ["有限集合的容斥", "概率论", "用补集的指标乘积描述所有条件都不成立的情形。有限展开后按选中的条件数分组，交替修正重复计算。",
    "倍数的重合", "给定区间内的整数既被两个整数整除，等价于它被最小公倍数整除。对重合的那部分需要单独计数。",
    "在一到一千的自然数里，能够被六或十或十五之中至少一个整数整除的数有多少个？需要同时考虑三个条件的重合。"],
  ["对称性与配对", "代数", "对有限求和的下标施加一个可逆变换，检查变换两次能否复原。逐对计算可以抵消奇对称的部分，保留不动点。",
    "等差数列的首尾", "把等差数列反向排列后逐项相加，每一列的和相同。即使项数为奇数，中间项也正好按两倍计算。",
    "从一到九十九的每个整数分别减去五十后取三次幂，所得九十九个数的和是多少？若改为四次幂，抵消规律是否仍然成立？"],
]
const questions = cases.map((row, i) => ({ title: "留出题" + "甲乙丙丁戊己"[i], text: row[5], secret: "私有解答标记" + (190 + i) }))
function populate() {
  for (const [i, [a, tag, method, b, example]] of cases.entries()) {
    const { title, text, secret } = questions[i]
    function note(name, body, tool = false) {
      const header = ["---", "tags:", "  - math", "  - " + tag, ...(tool ? ["  - tool_idea"] : []), "---", ""]
      writeFileSync(join(vault, name + ".md"), [...header, ...body, ""].join("\n"))
    }
    note(a, ["> [!tip] 主要想法", "> " + method, "", "典型用法见 [[" + b + "]]。"], true)
    note(b, ["### 例子", "", example, "", "可联系 [[" + a + "]]。"])
    note(title, ["> [!question] 问题", "> " + text, "", "## 证明", "", secret + "。参见 [[" + a + "]]。"])
  }
  mkdirSync(join(vault, "附件"))
  writeFileSync(join(vault, "附件", "禁止读取.md"), "子目录私有标记")
}
function files(dir, match) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(d => d.isFile() && match(d.name)).map(d => join(d.parentPath, d.name)).sort()
    .map(path => ({ path, body: readFileSync(path, "utf8") }))
}
const snapshot = () => files(vault, () => true)
const cards = () => files(archive, name => name.endsWith(".md"))
const method = "对照索引与重复贡献的迁移检验"
const fake = "此句故意伪造且没有出现在任何输入资料中"
let fault = ""
const calls = []
function quote(source) {
  assert.equal(typeof source, "string")
  const excerpt = source.match(/[\u4e00-\u9fa5]{8,24}/u)?.[0]
  assert(excerpt, "题面或材料缺少可直接引用的连续短句")
  return excerpt
}
function respond(body) {
  assert(!body.tools?.length, "数学探索不能携带工具")
  assert.deepEqual(body.messages.map(m => m.role), ["system", "user"])
  const content = body.messages.at(-1).content
  const raw = typeof content === "string" ? content : content.map(c => c.text).join("")
  const input = JSON.parse(raw)
  const full = JSON.stringify(body)
  assert(!full.includes("子目录私有标记") && !full.includes(basename(root)))
  calls.push({ input, full })
  if(fault==="changed")for(const f of readdirSync(vault).filter(n=>n.endsWith(".md")))writeFileSync(join(vault,f),"\n",{flag:"a"})
  if (input.A && input.B) {
    assert(!input.Q)
    assert.notEqual(input.A.text, input.B.text)
    assert(input.A.text.length <= 1600 && input.B.text.length <= 1600)
    if(fault==="skip")return {skip:"目前没有充分联系"}
    return {
      method, trigger: "同一个总量有多种索引方式，可以比较每项出现次数。",
      derivation: "先固定一个对象，记录它对总量的贡献，再改变分组顺序，检查总贡献是否保持。",
      boundary: "有限求和可以直接换序。涉及无穷项时需要重新证明换序合法。",
      quotes: { A: fault === "A" ? fake : quote(input.A.text), B: quote(input.B.text) }
    }
  }
  assert(input.hypothesis && JSON.stringify(input.hypothesis).includes(method))
  assert(!input.A && !input.B)
  const q = input.Q?.text
  assert(q && q.length <= 1000)
  const held = questions.find(item => q.includes(item.text))
  assert(held, "第二次调用未收到完整题面")
  const prior = calls.at(-2).full
  assert(!prior.includes(held.text) && !prior.includes(held.title) && !prior.includes(held.secret), "留出题泄露到归纳阶段")
  assert(!full.includes(held.title) && !full.includes(held.secret), "迁移阶段泄露标题或原解答")
  return {
    verdict: "limited", attempt: "先标出题中每个对象所贡献的量，再核对是否存在第二种自然的分组。",
    counterexample: "只比较分组数量不能证明每组的权重保持不变。", check: "还需核对每个对象在变换前后的出现次数。",
    quote: fault === "Q" ? fake : quote(q), variation:"若把有限和改成无穷和，换序需要补充条件。"
  }
}

function session(test) {
  return host(project,rpc=>test(async (message,expected=0)=>{
    const start=calls.length
    const {ui}=await rpc("prompt",message)
    assert.equal(calls.length-start,expected,message+"\n"+ui)
    assert(ui,"未收到扩展通知 "+message)
    console.log(message,fault || "正常","模型调用",expected,"次")
    return ui
  }))
}

try {
  populate()
  const before=snapshot()
  await session(async run => {
    await run("/dream preview")
    assert.match(await run("/dream explore"),/未发送/)
    await run("/dream allow")
    assert.equal(cards().length, 0)
    const result = await run("/dream explore", 2)
    const first = cards()
    assert.equal(first.length, 1, result)
    assert(first[0].body.includes(method))
    assert(first[0].body.includes("若把有限和改成无穷和"))
    const last = await run("/dream last")
    assert(last.includes(method) || last.includes(basename(first[0].path)), last)
    fault = "A"
    await run("/dream explore", 1)
    assert.deepEqual(cards(), first, "伪造归纳引用仍写入卡片")
    fault = "Q"
    await run("/dream explore", 2)
    assert.deepEqual(cards(), first, "伪造题面引用仍写入卡片")
    fault="skip"
    assert.match(await run("/dream explore",1),/没有充分联系/)
    assert.deepEqual(cards(),first)
    fault = ""
  })
  await session(async run => {
    const result = await run("/dream explore", 2)
    assert.equal(cards().length, 2, result)
    await run("/dream deny")
    assert.match(await run("/dream explore"),/未发送/)
  })
  assert.deepEqual(snapshot(), before, "数学原库被修改")
  await session(async run=>{
    await run("/dream allow")
    fault="changed"
    assert.match(await run("/dream fresh",1),/变化/)
    assert.match(await run("/dream explore",1),/变化/)
    assert.equal(cards().length,2)
  })
  console.log("通过 Pi 数学探索 RPC。合成笔记与本机模拟服务，未评价数学推理质量。")
} finally {
  close()
}
