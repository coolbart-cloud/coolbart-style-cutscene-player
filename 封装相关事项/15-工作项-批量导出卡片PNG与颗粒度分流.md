# 15-工作项：批量导出卡片PNG与颗粒度分流

> 状态：**设计中，未开工**
> 前置依赖：14-截图打标与受控存储（已完成）
> 目标：把汇流图里所有卡片的三帧（首/中/尾）批量导出为PNG，每张PNG的iTXt里植入对应动作描述 + 台词，实现"剧本颗粒→图片"的正推链路。

---

## 一、现状盘点

### 1.1 已完成（地基全部就绪）

| 能力 | 文件 | 说明 |
|---|---|---|
| PNG iTXt 文字注入/提取 | `lib/png-text.mjs` | injectITXt / extractITXt / stripITXt，零依赖 |
| 截图三件套受控存储 | `lib/shot-store.mjs` | .png + .json + .txt 落盘 `截图库/` |
| 服务端保存/索引接口 | `server.mjs` | `POST /api/shot-save` + `GET /api/shot-index` |
| 客户端保存SDK | `js/shot-save-client.js` | saveCaptureToStore / importImageToStore |
| 三帧卡片渲染引擎 | `js/frame-render.js` | renderCardFrames 首/中/尾三格，离屏WebGL |
| 倒推剧本折叠页 | `index.html` + `js/game.js` | _writeScriptSlot 填充 + _renderScriptFrames 渲染 |
| 倒推转换器（API+local双线） | `js/converters/` | storyboard_to_story / macro_to_script |
| 帧位标注生成 | `lib/frame-line.mjs` | buildFrameLine / marksFor（▲●■ + 三位seq） |
| seqMap 反查注入 | `js/game.js` `_injectShotSeqMap()` | 从 /api/shot-index 拉sidecar → marksFor消费 |

### 1.2 半吊子（有基础但没打通）

| 环节 | 现状 | 缺口 |
|---|---|---|
| 汇流图卡片三帧→自动保存 | 卡片三帧canvas只是渲染显示 | 没有"批量快照所有卡片三帧入截图库"的链路 |
| scriptChunkId 颗粒度分流 | 字段有（shot-store.mjs:129），默认取 nodeId | 没有批量场景验证"同一卡三帧共用"语义 |
| 台词行进入PNG iTXt | storyboard_to_script 生成的剧本项里**有台词行**（`台词：人物A 「你好」`） | resolveFrameLine 只抽动作行，**不抽台词行**，所以iTXt.Description里没有台词 |

### 1.3 完全不存在（0%）

| 功能 | 状态 |
|---|---|
| 一键批量导出汇流图所有卡片PNG | ❌ 不存在 |
| 展开汇流图时自动快照所有卡片三帧入截图库 | ❌ 不存在 |
| 从倒推剧本颗粒反查对应图片并批量导出 | ❌ 不存在 |
| PNG iTXt里"叙事内容"与"角色台词"分区格式 | ❌ 不存在 |

---

## 二、台词颗粒度缺失详解

### 2.1 现状链路

```
宏文本
  → macro_to_storyboard → 分镜文本
    → storyboard_to_script → 剧本项（含场景/机位/人物/台词四类行）
      → resolveFrameLine → 只抽【动作行】（人物行）
        → iTXt.Description = 动作行文本
```

**断点**：`resolveFrameLine`（lib/frame-line.mjs:241）只按 nodeId 或动作名匹配**人物行**，台词行（`台词：人物A 「你好」`）虽然在剧本项里存在，但没有被抽出来写入iTXt。

### 2.2 后果

每张PNG的iTXt.Description里只有：
```
人物A 点头（持续1.0秒） ▲001 ●001 ■001
```
**缺失**：该镜头时段内人物说的台词。

### 2.3 设计要求

PNG iTXt里的Description需要**分区格式**，叙事内容和台词分开：

```
【动作】人物A 点头（持续1.0秒） ▲001 ●001 ■001
【台词】人物A：「你好，欢迎来到方块世界。」
```

或者更结构化的JSON格式（后续可扩展）：
```json
{
  "action": "人物A 点头（持续1.0秒）",
  "marks": "▲001 ●001 ■001",
  "dialogue": [
    { "speaker": "人物A", "text": "你好，欢迎来到方块世界。" }
  ]
}
```

**待定**：用纯文本分区还是JSON格式？见"待确认项"。

---

## 三、新建文件清单

| 文件 | 职责 | 行数预估 |
|---|---|---|
| `js/batch-export.mjs` | 批量导出核心：遍历汇流图所有卡片 → 逐卡调 renderCardFrames → 逐帧调 saveCaptureToStore | ~200行 |
| `判据/P-batch-export.mjs` | 判据：批量导出后截图库条目数、scriptChunkId一致性、iTXt.Description含台词 | ~150行 |

---

## 四、已有文件修改清单

### 4.1 `lib/frame-line.mjs` — 扩展台词抽取

**新增函数**：`resolveDialogueLines(scriptText, opts)`
- 输入：剧本项全文 + { nodeId, rows, timeRange }
- 输出：该镜头时段内的所有台词行数组 `[{ speaker, text }]`
- 与 resolveFrameLine 并行：动作行走 resolveFrameLine，台词行走 resolveDialogueLines
- 合并后返回 `{ actionLine, dialogueLines }`

**修改函数**：`resolveFrameLine` 保持不变（只抽动作行），新增 `resolveFrameLineWithDialogue` 包装函数。

### 4.2 `server.mjs` — buildFrameLine 扩展

**修改函数**：`buildFrameLine`（server.mjs:2109）
- 现在只返回 `{ text, status }`，text是动作行
- 改为返回 `{ text, status, dialogueLines }`，dialogueLines是该镜头时段的台词数组
- resolveText 回调组装 iTXt.Description 时，把台词也拼进去

### 4.3 `lib/shot-store.mjs` — iTXt.Description 格式

**修改函数**：`saveShot`（shot-store.mjs:106）
- 现在 Description = text（动作行）
- 改为 Description = 分区格式：动作行 + 空行 + 台词行
- 格式见"二、台词颗粒度缺失详解 2.3"

### 4.4 `cut-player.html` — 批量导出按钮

**新增**：一个按钮 + 点击事件处理
- 遍历 player.tracks 里所有节点（动作卡 + 机位卡）
- 对每张卡：调 renderCardFrames 拿三帧canvas → 逐帧转dataURL → 调 saveCaptureToStore
- 进度条显示："正在导出 3/12..."
- 完成后状态栏提示："已批量导出 12 张卡片 × 3 帧 = 36 张PNG"

**按钮位置**：见"五、按钮放置位置选项"

### 4.5 `js/shot-save-client.js` — 批量模式支持

**新增函数**：`batchSaveCaptures(list)`
- 输入：数组，每个元素是 { dataUrl, kind, meta, coverage, text, macro }
- 串行调用 saveCaptureToStore，避免并发打爆服务端
- 返回总成功/失败数

---

## 五、按钮放置位置选项

以下是剪辑台（cut-player.html）里4个可放置"批量导出"按钮的位置，请你选一个：

### 选项A：时间线工具栏（tl-toolbar）
- **位置**：`cut-player.html:2251` 「▷ 展开汇流图」按钮旁边
- **可见性**：始终可见（收起汇流图时也在）
- **语义**：时间线级别操作，与"展开汇流图"并列
- **样式**：与现有按钮一致（.btn）
- **优点**：不用展开汇流图就能点
- **缺点**：时间线工具栏已经有3个按钮，再加会挤

### 选项B：汇流图工具栏（flow-toolbar）
- **位置**：`cut-player.html:2429` 「🔄 刷新缩略图」按钮旁边
- **可见性**：仅展开汇流图时可见
- **语义**：汇流图级别操作，与"刷新缩略图"并列
- **样式**：与现有按钮一致（.btn）
- **优点**：语义最贴切——批量导出的就是汇流图里的卡片
- **缺点**：必须先展开汇流图才能点

### 选项C：右侧栏宏语言标签页工具栏（macro-toolbar）
- **位置**：`cut-player.html:2306` 宏语言工具栏
- **可见性**：切到"📜 宏语言"标签页时可见
- **语义**：宏语言级别操作，与"导出宏语言"并列
- **优点**：和"导出宏语言"放一起，都是导出类操作
- **缺点**：用户可能想不到在宏语言标签页里找导出图片按钮

### 选项D：顶栏（top bar）
- **位置**：`cut-player.html:1847` 顶栏，播放/暂停/停止按钮旁边
- **可见性**：始终可见
- **语义**：全局操作
- **优点**：最显眼
- **缺点**：顶栏是播放控制区，放导出按钮语义不符

---

## 六、验证方案

### 6.1 单元验证

1. **台词抽取验证**：造一个含台词的剧本项，调 resolveFrameLineWithDialogue，确认返回的 dialogueLines 非空且格式正确
2. **iTXt分区格式验证**：注入iTXt后再extract出来，确认Description里【动作】和【台词】分区清晰
3. **scriptChunkId一致性验证**：同一卡片的首/中/尾三帧，scriptChunkId必须相同

### 6.2 集成验证

1. **批量导出验证**：在汇流图里放3个动作卡 + 2个机位卡，点"批量导出"，确认截图库多出 5×3=15 张PNG
2. **台词植入验证**：导出后随机抽一张PNG，extract iTXt，确认Description里包含台词
3. **seqMap反查验证**：导出后回到主页面点"→ 转为剧本项"，确认剧本里的 ▲●■ 标注正确对应新导出的截图

### 6.3 判据验证

- 新增判据 `P-batch-export.mjs`：跑一遍批量导出流程，断言截图库条目数、scriptChunkId一致性、iTXt.Description含台词

---

## 七、待确认项

1. **按钮位置**：选A/B/C/D哪个？
2. **iTXt.Description格式**：纯文本分区（`【动作】...【台词】...`）还是JSON格式？
3. **批量导出范围**：只导动作卡？还是动作卡+机位卡（F1-F4）都导？
4. **是否自动展开**：点"批量导出"时如果汇流图没展开，是自动展开再导，还是提示用户先展开？
5. **台词格式**：台词行格式是 `台词：人物A 「你好」` 还是 `人物A：你好`？（现有storyboard_to_script输出的是前者）
