# SweetDream 1.0 · Local 本机版

本机研究运行时的存储、笔记、引用和断点逻辑独立于模型宿主；此安装包当前提供 Codex 的安装、Skill 与会话历史适配。其他宿主需要自行接入并验证。

在任意项目新开 Codex 对话，输入 `$sweetdream 继续研究 Topic A，允许自由探索。` 即可。研究由当前模型完成，续题按原题号恢复。SD 保存已提交的正文、概括、课题、引用和各版断点。持续运行由宿主的 Persistent Mode 负责。升级前就打开的进程可能留着旧版代码，请在新对话中使用新版工具。

日常保存、恢复、回看和检查都使用本机 SQLite。无需 Cloudflare、外部存储服务器或额外的模型 API。Codex 本身仍按宿主的登录、模型和网络条件运行。私有云端插件独立保留。本机新增内容不会自动上传。在云端另做的研究需明确导入才会出现在电脑上。

## 日常用法

| 目的 | 直接对模型说 |
| --- | --- |
| 自由探索 | `$sweetdream 自由选题，可以联想到其他课题。` |
| 续题 | `$sweetdream 接着上次那道题研究，保留原题。` |
| 只看本题 | `$sweetdream 继续研究 Topic A，只看本题，不看地图。` |
| 检查记忆 | `$sweetdream 核对本机研究库和断点，不开题。` |
| 只读旧笔记 | `$sweetdream 只看这道题最早几条概括，不开题。` |
| 关闭回看 | `$sweetdream 这次开新题，不查历史。` |
| 停止 | `停下，把当前进展留作断点。` |

默认按本题回看。已有“研究地图 · Topic A”时，技能在匹配该示例题名时使用 `guide`，可读本题和该资料题。允许跨题才使用 `project`。开题和自然保存时会给出最多三条可忽略的提示，模型自行决定何时查、查多深，以及怎样使用 Codex 原生工具。`history:"off"` 关闭本轮回看和自动归档。没有定时弹窗、自动续跑钩子或 `dream_continue`。

一句话概括描述材料本身的对象、操作、现象和限制，保留未决部分。概括可以修订，早期笔记也能按页翻到。需要引用结论时应读原文和后来的更正。可直接问模型“本轮在哪里主动读了哪篇旧文，改变了什么判断”。

完整研究稿按原课题绑定进入本机知识库。旧快照格式的入口是资料库内的 `研究树\08-SweetDream 完整研究稿.md`。其他已授权来源使用 `SweetDream 研究稿\00 研究目录.md`。本机总目录仍在 `%LOCALAPPDATA%\SweetDream\data\catalog\current\_index.md`。单稿交付、批量暂存、下一次正常保存时刷新目录的流程沿用原版。

## 安装、升级和状态检查

1. Windows 用户需要 Node.js 22.19 及以上、Python 3.11 及以上，另需宿主 Codex 才能在对话中调用。解压后运行 `.\install.cmd`。安装不调用 npm，不要求绑定云端。升级沿用本机已有的 Obelisk 0.5.0。可选的原始会话整理器与日常研究分开，部署方法见[运行说明](SweetDream-Codex/README.md)。
2. 旧库升级前会在 `%LOCALAPPDATA%\SweetDream\backups\<时间-短号>` 备份程序、受管配置和 `notebook-before`。旧版 Markdown 缺失或与其既有指纹不符会停止升级，先核对原件。已安装的新库不会被 `--from-notebook` 覆盖。
3. 重新打开 Codex 对话。原来的八个工具名称与入参保持兼容。`dream_sync` 默认为本机检查，`pull` 只读导入，`push` 和 `both` 返回停用提示。工具中的 `verified` 描述本机核验结果，`aligned` 不代表本机和云端仍在自动同步。

在普通 Windows PowerShell 中检查安装状态。

```powershell
$sd = Join-Path $env:LOCALAPPDATA 'SweetDream\sd.cmd'
& $sd --tools
& $sd --storage check
```

新装未开题时返回 `empty`。已有库时查看 `verified`、`local` 与 `mirrors`。主库是 `%LOCALAPPDATA%\SweetDream\data\notebooks\shared-v1\state.sqlite`。同目录 `memories` 下的 Markdown 供原生工具阅读。`--storage mirrors` 只补缺失副本，不覆盖手改文件。手改内容需先自行保留，作更正时建议新写一条并关联旧笔记。

## 导入云端历史

**已有本地导出包时只需离线导入。** 下方示例假设导出文件保存在用户选择的本机目录。请使用可信来源的导出包。文件校验值用于检查损坏，不证明发送者身份。

```powershell
$history = Join-Path $env:LOCALAPPDATA 'SweetDream\backups\history-20261222.json'
& $sd --storage import $history
& $sd --storage check
```

**首次从原云端取得历史时**，使用原账户已登录且已连接私有插件的 Codex。旧安装的绑定会转为只读历史来源。换机若确实需要重新导出，在解压目录运行 `.\install.cmd --connect "D:\备份\history-source.json"`，也可从旧安装备份中的 `runtime\connection.json` 读取标识。未绑定电脑仍能使用本地导出包。

```powershell
$history = Join-Path $env:LOCALAPPDATA 'SweetDream\backups\history-20261222.json'
& $sd --storage export-cloud $history
if ($LASTEXITCODE -eq 0) { & $sd --storage import $history }
```

导出文件必须使用新名称。明确要求只读导入时也可以调用本机 `dream_sync({mode:"pull"})` 直接合并。读取前后都会核对清单，不调用云端合并、删除或覆盖。缺少关联、未声明字段、同号异文或同刻断点冲突会中止。重复导入同一个包应看到 `pulled` 各项为零。本机较新的断点继续作为恢复位置，较旧断点可用 `dream_memory` 的 `view:"checkpoints"` 查看。

## 备份与恢复

```powershell
$dir = Join-Path $env:LOCALAPPDATA 'SweetDream\backups'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $dir "notebook-$stamp.sqlite"
& $sd --storage backup $backup
if ($LASTEXITCODE -eq 0) {
    & $sd --storage restore $backup (Join-Path $dir "verify-$stamp")
}
```

保留备份和同名 `.sha256` 文件，二者一起复制到自己控制的另一块盘。上例还原到新的验证目录，核对 `contentHash`。在从未开题、没有 `shared-v1` 的全新安装上，省略最后一个目录参数即可恢复为活动库。原目录已经存在时，恢复会拒绝替换。若确需原机回退，应先关闭正在使用 SD 的进程，另存并保留当前整个库，再恢复到空缺位置。恢复后按题号续题并换发写入编号。

SQLite 备份包含研究笔记原文、课题、关联、来源元数据、概括和断点历史。外部原始知识库、完整稿、稿件绑定与待交付文件、手改副本、旧版独立归档、总目录和 Obelisk 缓存各自留在原路径。整机迁移时请另存相关目录和授权范围内的资料原件。导出包、研究库和备份含私人明文，不要放入软件分发包或公共仓库。

撤销全局入口可运行 `.\install.cmd --uninstall`。本机 `data`、`backups` 和原私有云端保留。技术细节与复测命令见[运行说明](SweetDream-Codex/README.md)。

## 公共源码配置说明

本发行候选使用通用示例名，不附任何真实个人研究资料。资料根可以通过 `SWEETDREAM_MATH_DIR` 与 `SWEETDREAM_GAP_DIR`（历史参数名）显式指定；研究地图的题名和匹配词分别使用 `SWEETDREAM_GUIDE_TITLE` 和 `SWEETDREAM_GUIDE_KEYWORD`，均须在进程启动前设置。默认示例为 Topic A。旧个人目录、研究地图名称不会自动迁移，请显式配置。`snapshot` 适配器默认读取 `research-index.sqlite`，已有其他索引文件名可在启动前设置 `SWEETDREAM_SNAPSHOT_INDEX_FILE`，仅接受 SQLite 文件名，不接受路径。通用 SQLite 存储协议、题号、断点、正文和八个工具名称保持不变。

源码包不携带第三方依赖。可选会话整理器需自行取得固定版本 `@obelisk-apps/cli`（0.5.0），按其 AGPL-3.0 许可证使用；不安装它，日常 SQLite 的保存、回看、备份与恢复仍可使用。参阅 [第三方说明](THIRD_PARTY_NOTICES.md)。
