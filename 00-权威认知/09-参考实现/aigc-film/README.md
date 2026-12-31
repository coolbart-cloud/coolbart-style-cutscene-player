# aigc-film

一个用于 **AI 影片 / 短视频全流程提示词生产** 的 Claude Code Skill。

把一句话故事，变成角色设定、分镜表，和可直接粘贴的英文生图 / 生视频提示词。

---

## 这个 skill 解决什么问题

AI 影片做不好，几乎从来不是"提示词不够华丽"，而是三件事没做：

1. **没建身份锚点** → 人物变脸，第 3 个镜头和第 30 个镜头不是同一个人
2. **没锁空间** → 同一个房间每个镜头家具位置都在变，剪不到一起
3. **没写硬锁和负面清单** → 模型自由发挥，慢动作、自动配乐、烧死字幕

本 skill 把这三件事拆成了新手可执行的步骤。

## 适用场景

当你要做 AI 视频 / AI 短片 / AI 电影、写分镜或故事板、设计运镜，
或要为 Sora / Seedance / 可灵 / Runway / 即梦 / Veo / Nano Banana / Midjourney
写文生图、图生视频、文生视频提示词时。

也适用于这些情况：
- "我不懂镜头语言"
- "我不会写提示词"
- "人物老是变脸"
- "画面不连戏"

## 安装

放进你的 Claude Code skills 目录：

```bash
git clone https://github.com/aliliior/aigc-film.git ~/.claude/skills/aigc-film
```

或放在项目级目录 `<你的项目>/.claude/skills/aigc-film`。

之后在 Claude Code 里说"我想做个 AI 短片"，或直接 `/aigc-film`，即可触发。

## 目录结构

```
SKILL.md                          主流程：从一句话到完整制作包的 5 个步骤
references/
  screenwriting.md                一句话 → Logline → 八节拍 → 人物弧光 → 场景剧本
  identity-anchors.md             ★ 最关键：让同一个人在 100 个镜头里长得一样
  storyboard-method.md            拆场次与分镜的机械执行顺序
  camera-language.md              镜头语言中英对照速查（景别/焦段/运镜/灯光）
  video-prompts.md                生视频提示词八段式模板 + 全片复用总纲
  image-prompts.md                生图提示词：设定稿 / 关键帧 / 精修三种写法
  exemplars.md                    真实成片提示词原文照录
templates/
  screenplay.md                   剧本骨架
  project.md                      完整制作包骨架
```

## 核心方法：八段式视频提示词

```
[1 影像质量总纲]      全片复用，一字不改
[2 身份锚点]          本镜出现的角色和场景
[3 场景上下文]        这一刻在发生什么、角色在想什么
[4 空间布局]          谁在哪、朝向、距离
[5 表演与台词]        身体指令 + 台词
[6 镜头与灯光]        景别焦段运镜 + 光锚点
[7 硬锁 HARD LOCK]    禁止模型自由发挥
[8 负面清单 NEGATIVES] 明确不要什么
```

前 6 段决定"生成什么"，第 7、8 段决定"**不许**生成什么"。
新手 90% 的失败都是漏掉 7、8 段——这也是本方法与普通提示词的根本差别。

## 来源与致谢

方法论蒸馏自 [Hell Grind](https://higgsfield.ai/@higgsfield.studio/projects/hell-grind)
——一部 90 分钟、全流程开源的 AI 长片，共 14,553 条真实生成记录。

`references/exemplars.md` 中的英文提示词为该项目公开原文照录，版权归原作者所有。
本 skill 的贡献在于把这些实践拆解、归纳成新手可执行的流程与模板。
