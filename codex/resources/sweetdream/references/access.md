## 选择入口和范围

本机使用 `sweetdream_local`，数据保存在本机 SQLite。若工具尚未加载，见下方本机入口。用户明确点名云端研究时才用独立的私有插件。同一轮只在一端开题和写入。只看记录、核对或导入时不开题，不接管。讨论插件本身不读私人研究。

- 研究时可用 `dream_start`。新题保留原话放入 `question`，自由选题可省略。续题用 `resume` 传题号，不改题。找上次研究时跳过配置的研究地图资料课题（默认示例：“研究地图 · Topic A”）。本机题号见 `goal.id`，云端见 `id`。恢复会换发 `run`，只在本端本轮的工具参数中使用，不把它写进笔记、脚本或汇报。
- 用户限定范围时优先照办。明确不查历史时用 `history:"off"` 新开题，不恢复、读旧记录、查旧库、导入历史、整理历史或传 `refs`。中途禁查立即停止回看。若之后自然保存，传 `history:"off"`，本轮保持关闭。不为切换状态而强制写入。不能借独立题号或其他工具绕过限制。
- 本机在 `dream_start` 设范围。普通课题或只看本题用 `history:"topic"`。`dream_memory` 不传 `history`，`dream_note` 仅在中途禁查时传 `"off"`。在题名匹配已配置研究地图的研究中，未另限范围时传 `history:"guide"`，仅增加匹配的资料课题。允许跨其他课题才选 `history:"project"`。若工具仍未列出 guide，保持本题权限并告知需刷新，不擅自扩大权限。

## 本机存储与历史导入

`dream_status` 查看本机状态。日常开题、续题、保存、查阅和结束均不连接云端。`dream_sync()` 默认 `check`，只检查本机 SQLite、关联和 Markdown 副本。报告 `verified`、`local` 和 `mirrors`，不据此推断云端状态。`push`、`both` 已停用，不要调用其他接口上传。`mirrorWarning` 或 `mirrorMissing` 表示副本需要核对，读取的是 SQLite 已提交的正文，手改内容仍在原路径。

仅当用户明确要求从云端导入历史时才调用本机 `dream_sync({mode:"pull"})`，也可用 `sd.cmd --storage import 文件路径` 离线导入已核对的导出包。检查 `pulled`、`verified` 和错误提示。遇到同号冲突、缺少关联或来源不匹配时保留原件。未绑定时仍可完成全部本机研究。用户叫停、禁查历史、讨论机制时不要自行导入。历史包、SQLite 文件、备份、稿件及整理缓存仅供本机使用。

## 本机入口

从任意项目使用用户级 `sweetdream_local`。若当前窗口尚未加载，可用 Windows 的 `%LOCALAPPDATA%\SweetDream\sd.cmd --tools` 核对。将 `--tools` 换成工具名，从标准输入传 UTF-8 JSON。不要把私人正文拼接到命令。若用户要求整理本地历史，在目标项目目录执行 `sd.cmd --organize`，仅处理该目录对应的会话。
