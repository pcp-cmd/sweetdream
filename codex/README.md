# SweetDream 2.0

Windows 本机程序版本 2.0.0，共用一份运行程序和研究库。`$sweetdream` 为通用入口，`$sweetdream-math` 为可选数学入口。研究方向、是否记录、是否检索、是否采用建议由当前模型和用户决定。八个工具、SQLite 研究库、Markdown 副本、引文及历史断点与 0.17.2 共用同一格式。

## 使用

1. 使用 Python 3.11 以上、支持内置 SQLite 和 TypeScript 类型擦除的 Node.js 22.19 以上。关闭仍在使用旧版程序的进程，在本目录（`codex/`）的 PowerShell 执行 `.\install.cmd`。安装前可通过旧版 `sd.cmd --storage backup` 保留独立备份，详见[运行与备份说明](SweetDream-Codex/README.md)。安装器在已有库升级时另作备份。
2. 在 Codex CLI 里用 `/hooks` 核对来源为用户配置的两项定义，确认它们仅执行安装目录内的 `SweetDream-Codex\hooks.mjs`。根据 [Codex 的钩子审核说明](https://developers.openai.com/codex/hooks/)，新的或有变化的定义由用户审核和信任。安装器不代替用户设置信任，也不修改工具审批策略。未信任时，普通 SD 返回仍然可用。旧进程可能继续使用先前版本。
3. 在新会话里使用 `$sweetdream`，例如「$sweetdream 继续上次的研究，允许自由探索」。只在希望持续工作时选用宿主的 Persistent Mode。程序不唤醒模型，不把建议当成自动执行的任务。
4. 默认安装通用入口。数学入口只需要复制下述资源，不重复安装 MCP 运行程序。临时切换也可在一次续题、保存或研究回看中选择 `lens:"math"` 或 `lens:"general"`。模式不写入笔记，不扩大查阅权限；切换模式不需要换题或换 run。

### 可选：添加数学入口

原先单独的通用版和数学版安装包共用同一安装目录、MCP 名称与技能目录，因此两个安装包并非可并行的独立安装。这个源目录只保留通用核心，数学入口是独立技能资源。

先完成第 1 步的通用安装，然后在本目录的 PowerShell 运行：

```powershell
$src = Join-Path $PWD 'resources\sweetdream-math'
$dst = Join-Path $HOME '.agents\skills\sweetdream-math'
if (Test-Path -LiteralPath $dst) { throw '数学入口已经存在，请先核查原文件；不覆盖。' }
Copy-Item -LiteralPath $src -Destination $dst -Recurse
```

新会话使用 `$sweetdream-math`，它通过原 `sweetdream_local` 入口对数学相关调用显式传 `lens:"math"`。`$sweetdream` 继续使用同一运行程序的通用默认。二者同时指向同一研究库，同一课题不要并发写入。卸载或升级独立数学资源前，先与本目录 `resources/sweetdream-math` 的五个原文件逐一核对；仅移除或替换确认未自定义的 `sweetdream-math` 技能目录，不动通用技能、MCP 配置或数据。原安装器不管理这一可选独立目录。

## 研究问题如何选择

模型可在本来就要保存的笔记里写 `research.blocker`、`needs`、`alternative`、`test`、`observed` 等相关事实。SD 根据当前条件和同一课题可查的历史选一条问题，或保持安静。研究笔记不是指令。只给题目或交一段未标注的正文时，不假定程序已经理解其中的数学含义。

例如，单独留断点时可附临时障碍。以下用占位符表示本轮参数，实际 run 不写入脚本、笔记或报告。

~~~json
{"run":"本轮参数","checkpoint":"下一步核对边界","blocker":"端点处尚未验证"}
~~~

`blocker` 在这个用法中只影响本次选择，不会创建笔记或持久化为新的研究事实。长期保留的障碍写入带正文的 `research.blocker`。单独的断点不自动沿用先前方法问题，相关更正及引文提醒仍保留。若要临时对照新条件，允许查阅时可用以下参数调用 dream_memory。

~~~json
{"run":"本轮参数","view":"research","focus":{"needs":["同一组见证","共同常数"]},"brief":true}
~~~

`brief:true` 在研究回看时省略统计与路线列表，目录每页最多 5 条。完整题目和断点请省略 brief。只查本题用 `history:"topic"`。主动禁查时用 `history:"off"` 新开，中途禁查立即停止回看并在下次自然保存传 off。禁止靠其他工具绕过范围。`hints:false` 只将当次自动建议静默。用户叫停时停止工作。

## 两项钩子的边界

- PostToolUse 只匹配 sweetdream_local 的开题、存笔记、回看和停止。只转发程序内置英文问题，不转发笔记、引文、用户输入或原始 run。命中相同问题且上次状态仍有效时，连续补发去重。正常工具回执也保留 question，因此某次请求可能同时看到原返回和钩子提示。
- SessionStart 只匹配恢复与压缩。在同一会话、同一工作目录和同一版本偏好下，验证当前 run 和笔记修订状态后，最多补发一次尚有效的问题。临时 focus 和独立断点的临时障碍不跨会话重放。切题、停止、静默写入及禁查都会清除当前待发状态。若持续推导期间没有新的工具事件，SD 无法感知内部换题。
- 本机安装目录的 hook-state.sqlite 是独立的短期状态，保存会话与目录的组合摘要、run 摘要、版本摘要、内置问题代号和到期时间，最多 128 条。有效期 6 小时，到期在后续匹配事件中清理。没有后台任务，不存笔记正文。关闭或卸载后文件可能保留，既有研究库不依赖它。钩子异常不会要求研究重试。
- 旧版使用过的 Stop 或继续执行钩子没有恢复。CLI 的 `sd.cmd` 直接调用不经过 Codex MCP 钩子。插件、远端和其他工作台未验证。可选本地会话整理仍依赖原版 @obelisk-apps/cli 0.5.0，安装器可复用已有依赖。

## 关闭与回退

- 在此包目录运行 `.\install.cmd --no-hooks`，保留 SD 及普通 MCP 建议，移除本安装器维护的两项钩子。
- 若需退回 0.17.2，先执行本版的 `--no-hooks` 安装，再运行原版安装器。旧版不认识新选项，回退后省略它们。
- 若已添加独立数学入口，先按上文核对并移除该资源。运行 `.\install.cmd --uninstall` 撤销受安装器管理的通用入口、MCP 和两项钩子，保留数据和备份。发生并发更改或已自定义的受管段时安装器会中止，请先检查原配置。
- [工具与数据说明](SweetDream-Codex/README.md) · [研究记录](SweetDream-Codex/RESEARCH.md) · [许可证](LICENSE) · [第三方依赖](THIRD_PARTY_NOTICES.md)
