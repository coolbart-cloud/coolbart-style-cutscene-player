/**
 * translation-engine.js — 三窗口转换推理引擎（v2 多步推理架构）
 * ============================================================
 * 实现「提问 → 参考 → 回答」模式：
 *   提问(Question)  = 用户输入的三窗口文本 + 结构化提示词
 *   参考(Reference) = translation-rules.js 规则文档（词汇+过程性规则）
 *   回答(Answer)    = 多步推理后产出的目标窗口文本
 *
 * 核心改造（v2）：
 *   - 每个转换方向有显式推理过程（ReasoningProcedure）
 *   - 推理过程 = 有序步骤数组，每步执行并产出可解释中间结果
 *   - 引擎逐步执行，构建推理轨迹（trace），供 UI 展示"思考过程"
 *
 * ★ 第231轮修正（原文写「生成阶段受分析结果驱动（而非旁路）」——**这句只在 1/4 个方向成立**）：
 *   死步检测（逐步骤禁用 → 看产物是否变化）实测：21 个步骤里 **8 个影响产物、13 个不影响**。
 *   ⇒ 步骤按契约分三类，`kind` 字段显式声明，执行器在运行时校验声明与实现是否一致：
 *     · `analysis`   —— 只产出给 trace / `analysis` 展示的数据，**不参与产物**（13 个）
 *     · `transform`  —— 产出中间表示，被后续步骤消费、进而影响产物（4 个）
 *     · `generation` —— 产出最终 `output`（4 个，每个方向恰好 1 个）
 *   真正的依赖链只有 `storyboard_to_macro` 一条（transform → generation）；
 *   `story_to_storyboard` 的 8 个分析步骤对产物零贡献 —— 这是现状，不是缺陷，
 *   但**不能**再声称它们"驱动生成"。
 *   ★ 契约三字段：`produces`（产出的 ctx 键）/ `consumes`（依赖的键）/ `kind`。
 *     执行器校验：消费键必须已存在；不得写未声明的键；声明产出必须真的存在。
 *
 * 不依赖任何外部 API，全部为本地确定性推理。
 */

import * as RULES from './translation-rules.js?v=202612292140';
import {
  storyToStoryboard as _storyToStoryboard,
  storyboardToMacro as _storyboardToMacro,
  macroToStoryboard as _macroToStoryboard,
  storyboardToStory as _storyboardToStory,
  filterUnachievableElements as _filterUnachievable,
  _detectSceneType as _agentDetectSceneType,
  _detectSceneParams as _agentDetectSceneParams,
  resolveShotKeyByChinese,
  SHOT_MACRO_SHOT,
  parseStructuredActionCues,
} from './translation-agent.js?v=202612292140';
import { sceneAtmosphereLabels } from './node-registry.js?v=202612292140';
import { matchRigByText } from './shot-lexicon.js?v=202612292140';
import { isStructuredStoryboard, parseBlocks, blockDataToStory } from './converters/reverse-parse.js?v=202612292140';
import { attributeActionOccurrences } from './narrative/actor-attribution.mjs?v=202612292140';

// ============================================================================
// 推理过程定义：每个转换方向的显式思考步骤
// 每步 = { name, desc, execute(ctx) → { result, summary } }
// ctx 是累积上下文，每步结果存入 ctx，后续步骤可引用
// ============================================================================

const PROCEDURES = {

  // ─── 故事 → 分镜 ────────────────────────────────────────────────
  story_to_storyboard: {
    label: '故事 → 分镜',
    steps: [
      {
        name: '叙事节拍解析',
        desc: '将故事文本切分为独立叙事单元（句子/分句）',
        kind: 'analysis',
        produces: ["beats"],
        consumes: ["input"],
        execute(ctx) {
          const sentences = ctx.input
            .replace(/([。！？；\n])/g, '$1|')
            .split('|')
            .map(s => s.trim())
            .filter(s => s.length > 1);
          ctx.beats = sentences;
          return { summary: `${sentences.length}个叙事节拍` };
        },
      },
      {
        name: '场景类型识别',
        desc: '从环境描写和动作推断场景地形与叙事类型',
        kind: 'analysis',
        produces: ["sceneCategory","terrain"],
        consumes: ["input"],
        execute(ctx) {
          // 先用 SCENE_TYPE_RULES（扩展版）识别叙事类型
          let sceneCategory = 'narrative';
          for (const rule of RULES.SCENE_TYPE_RULES) {
            if (rule.keywords.some(k => ctx.input.includes(k))) {
              sceneCategory = rule.type;
              break;
            }
          }
          // 再用 SCENE_DETECTION_RULES 识别地形
          const terrain = _agentDetectSceneType(ctx.input);
          ctx.sceneCategory = sceneCategory;
          ctx.terrain = terrain;
          const cat = RULES.SCENE_TYPE_RULES.find(r => r.type === sceneCategory);
          return {
            summary: `${cat ? cat.emotion : ''} ${sceneCategory} / 地形:${terrain}`,
            result: { sceneCategory, terrain },
          };
        },
      },
      {
        name: '场景氛围检测',
        desc: '提取时间/天气/雾/粒子等氛围参数',
        kind: 'analysis',
        produces: ["sceneParams"],
        consumes: ["input"],
        execute(ctx) {
          const params = _agentDetectSceneParams(ctx.input);
          ctx.sceneParams = params;
          // ★ 第227轮：氛围标签改从 node-registry.js 的 sceneAtmosphereLabels 派生
          //   （原为内联 TIME_MAP / PART_MAP 字面量，逆向路径要同样信息时只能再抄一份）。
          //   行为差异仅两处且均为修正：`day` 原回落英文现为「日间」；未知 weather 原一律「雪」现回落原值。
          const labels = sceneAtmosphereLabels(params);
          return { summary: labels.join('、') || '日间默认', result: params };
        },
      },
      {
        name: '角色识别',
        desc: '从称谓/身份词识别角色及皮肤',
        kind: 'analysis',
        produces: ["characters"],
        consumes: ["input"],
        execute(ctx) {
          const chars = [];
          const rolePatterns = [
            ['英雄', 'hero'], ['村民', 'villager'], ['守卫', 'guard'],
            ['商人', 'merchant'], ['法师', 'wizard'], ['国王', 'king'],
            ['老友', 'villager'], ['同伴', 'hero'], ['甲', 'hero'], ['乙', 'villager'],
          ];
          for (const [label, skin] of rolePatterns) {
            if (ctx.input.includes(label) && !chars.find(c => c.skin === skin)) {
              chars.push({ label, skin });
            }
          }
          if (chars.length === 0) chars.push({ label: '英雄', skin: 'hero' });
          if (chars.length === 1) chars.push({ label: '伙伴', skin: 'villager' });
          ctx.characters = chars.slice(0, 2);
          return { summary: ctx.characters.map(c => c.label).join('、') };
        },
      },
      {
        name: '动作词汇匹配',
        desc: '从文本提取可实现的动作列表',
        kind: 'analysis',
        produces: ["detectedActions"],
        consumes: ["input"],
        execute(ctx) {
          // L36-E：改走 matchActionOccurrences（跨度级最长匹配仲裁）。
          // 旧口径逐动作 includes 无仲裁：「闪避武器」双命中 dodge/dodge_weapon、
          // 「不同意」同时命中 nod[同意] 与 shake_head[不同意]、「打招呼」误命中 attack[打]。
          const seen = new Set();
          const found = [];
          for (const o of RULES.matchActionOccurrences(ctx.input)) {
            if (seen.has(o.id)) continue;
            seen.add(o.id);
            found.push({ id: o.id, name: o.name, category: o.category });
          }
          ctx.detectedActions = found;
          const cats = {};
          found.forEach(a => { cats[a.category] = (cats[a.category] || 0) + 1; });
          const catStr = Object.entries(cats).map(([k, v]) => `${k}×${v}`).join(' ');
          return { summary: `${found.length}种动作（${catStr}）`, result: found };
        },
      },
      {
        name: '情感弧线推断',
        desc: '推断故事的情感阶段序列',
        kind: 'analysis',
        produces: ["emotionArc"],
        consumes: ["input"],
        execute(ctx) {
          const arc = [];
          if (/走|来|出现|登场|走近/.test(ctx.input)) arc.push('登场');
          if (/问候|寒暄|致意|打招呼|挥手|鞠躬/.test(ctx.input)) arc.push('建立');
          if (/交谈|对话|讨论|询问|告诉/.test(ctx.input)) arc.push('维系');
          if (/攻击|战|斗|冲突|紧张|试探/.test(ctx.input)) arc.push('升级');
          if (/欢呼|庆祝|胜利|高潮|爆发|猛攻/.test(ctx.input)) arc.push('高潮');
          if (/告别|离去|结束|平静|和好|告别/.test(ctx.input)) arc.push('释放');
          if (arc.length === 0) arc.push('平静');
          ctx.emotionArc = arc;
          return { summary: arc.join(' → ') };
        },
      },
      {
        name: '镜头编排规划',
        desc: '基于场景类型选择专业镜头序列',
        kind: 'analysis',
        produces: ["shotPlan"],
        consumes: ["sceneCategory"],
        execute(ctx) {
          const cat = ctx.sceneCategory || 'narrative';
          // 映射：sceneCategory → SHOT_SEQUENCING_RULES 的 key
          const seqMap = { greeting: 'greeting', conversation: 'conversation', celebration: 'celebration', fight: 'fight', narrative: 'narrative', explore: 'explore', farewell: 'greeting', suspense: 'narrative' };
          const seqKey = seqMap[cat] || 'narrative';
          const seqRule = RULES.SHOT_SEQUENCING_RULES[seqKey];
          ctx.shotPlan = seqRule;
          const shotTypes = seqRule.sequence.map(s => s.shotType).join('→');
          return { summary: `${seqRule.sequence.length}镜: ${shotTypes}`, result: seqRule };
        },
      },
      {
        name: '回合制推理',
        desc: '为每个主动动作推导配角的反应动作',
        kind: 'analysis',
        produces: ["turnPairs"],
        consumes: ["detectedActions"],
        execute(ctx) {
          const pairs = [];
          for (const action of (ctx.detectedActions || [])) {
            const rule = RULES.TURN_TAKING_RULES.find(r => r.trigger === action.id);
            if (rule) {
              pairs.push({ trigger: action.id, response: rule.response, note: rule.note });
            }
          }
          ctx.turnPairs = pairs;
          if (pairs.length === 0) return { summary: '无回合制配对' };
          return { summary: pairs.map(p => p.note).join('；') };
        },
      },
      {
        name: '分镜脚本合成',
        desc: '结构化输入逐字透传；自由文本委托给高质量生成器，注入氛围锚点',
        kind: 'generation',
        // ★ 第69轮：trajectorySources 是本步骤的真实产出（逐镜轨迹来源），必须声明。
        //   契约校验②会抓「写入未声明的键」——Q231 R1 首跑即红，红得对：新增产出键
        //   不登记 = 步骤偷偷改上下文，与第231轮「声明 vs 实测」纪律冲突。
        produces: ["output", "trajectorySources"],
        consumes: ["input"],
        execute(ctx) {
          // ★ 第94轮·第一段词汇面升级（结构化透传分支）：
          //   输入已含结构化方言（[场景]+[人物A]，识别用 reverse-parse.js 单一真值源
          //   isStructuredStoryboard，与下方 storyboard→macro 快速路径、storyboard→story
          //   事实层分支同一判据）⇒ 逐字透传，不再当自由故事重写。
          //   根因（第93轮 o=32 三通道分类实测）：本步骤原路径把结构化输入整体送入
          //   自由文本分析器，[镜头] 的 move/follow/pose/converge 结构化行被全部丢弃，
          //   03（故事→宏）端到端的 21 个结构化键因此不可达。
          //   透传零改写：接地过滤已在 convert() 入口生效（与既有先例同一口径）；
          //   下游 injectCinematicVocab / annotateStoryboardWithNids 只处理「镜头N (…」行，
          //   对结构化 DSL 行逐字节原样（第94轮探针实证）。
          if (isStructuredStoryboard(ctx.input)) {
            const output = ctx.input.replace(/\s+$/, '') + '\n';
            ctx.output = output;
            const blocks = (ctx.input.match(/^\s*\[[^\]]+\]\s*$/gm) || []).length;
            return { summary: `结构化输入（${blocks}个区块头）→ 逐字透传，不重写` };
          }
          // ★ 第69轮（02号工单遗留症状·第二层）：轨迹来源登记 sink。
          //   问题：用户没写运镜，规划器按节拍给了一个，产物里看不出差别（Protobuf 的
          //   field presence 缺失是同一类病）。做法：值不动，来源另存，页面推理面板可查。
          const rigSink = { trace: [] };
          const output = _storyToStoryboard(ctx.input, rigSink);
          ctx.output = output;
          ctx.trajectorySources = rigSink.trace;
          // ★ 第69轮：镜数按**镜头行**计数（行首「镜头N」）。原口径数的是全文「镜头」二字，
          //   描述里的「过肩镜头」「镜头特写」也被计入 ⇒ 摘要说 7 个镜头、实际 3 行，
          //   与来源登记条数并列时自相矛盾。展示层口径错，不是产物错。
          const shotCount = (output.match(/^镜头\d+/gm) || []).length;
          return { summary: `${shotCount}个镜头已生成（轨迹来源已登记 ${rigSink.trace.length} 条）` };
        },
      },
    ],
  },

  // ─── 分镜 → 宏 ────────────────────────────────────────────────
  storyboard_to_macro: {
    label: '分镜 → 宏',
    steps: [
      {
        name: '分镜镜头解析',
        desc: '将分镜文本解析为结构化镜头数据（诊断面板用；产物链不经此步）',
        kind: 'analysis',
        produces: ["parsedShots"],
        consumes: ["input"],
        execute(ctx) {
          const shots = [];
          const lines = ctx.input.split('\n').filter(l => l.trim().startsWith('镜头'));
          for (const line of lines) {
            // 兼容两种格式：
            // 新：镜头1 (0-5s)：远景·俯视 | 描述 → 轨迹
            // 旧：镜头1 (0-5s)：远景 | 俯视 | 距离18 | 描述 → 轨迹
            const m = line.match(/镜头(\d+)\s*[（(]\s*([\d.]+)\s*[-~—]\s*([\d.]+)\s*s?\s*[)）]\s*[:：]\s*(.+)/);
            if (!m) continue;
            const content = m[4].trim();
            const trajMatch = content.match(/(.*?)\s*→\s*(.+)$/);
            const body = trajMatch ? trajMatch[1].trim() : content;
            const trajectory = trajMatch ? trajMatch[2].trim() : '';
            const pipeIdx = body.indexOf('|');
            let shotPart, desc;
            if (pipeIdx >= 0) {
              shotPart = body.slice(0, pipeIdx).trim();
              desc = body.slice(pipeIdx + 1).trim();
            } else {
              shotPart = body;
              desc = '';
            }
            // 景别·视角 拆分（新格式），或景别（旧格式第 1 段）
            const dotIdx = shotPart.search(/[·•]/);
            const shotType = dotIdx >= 0 ? shotPart.slice(0, dotIdx).trim() : shotPart.trim();
            const angle = dotIdx >= 0 ? shotPart.slice(dotIdx + 1).trim() : '';
            shots.push({
              id: m[1], start: parseFloat(m[2]), end: parseFloat(m[3]),
              shotType, angle, distance: '', description: desc, trajectory,
            });
          }
          ctx.parsedShots = shots;
          return { summary: `${shots.length}个镜头段落` };
        },
      },
      {
        name: '场景配置提取',
        desc: '从分镜文本提取场景类型与氛围参数（诊断面板用；产物链不经此步）',
        kind: 'analysis',
        produces: ["terrain","sceneParams"],
        consumes: ["input"],
        execute(ctx) {
          const terrain = _agentDetectSceneType(ctx.input);
          const params = _agentDetectSceneParams(ctx.input);
          ctx.terrain = terrain;
          ctx.sceneParams = params;
          const parts = [terrain];
          if (params.time) parts.push(`time=${params.time}`);
          if (params.fog) parts.push(`fog=${params.fog}`);
          if (params.particles) parts.push(`particles=${params.particles}`);
          return { summary: parts.join(' ') };
        },
      },
      {
        name: '角色动作识别',
        desc: '按分句主语/显式标签识别谁做什么；无法确认施事则留 warning（诊断面板用）',
        kind: 'analysis',
        produces: ["charActions", "actionOccurrences", "actionAttribution", "actionAttributionWarnings"],
        consumes: ["input"],
        execute(ctx) {
          // WP18-5：动作归属按分句主语/显式 A/B 标签判断，不再按动作词下标奇偶轮转。
          // 无法确认施事的命中进入 unknown，不硬塞给 A/B，避免制造“B 点头”等幻觉反应。
          // WP18-5-8：若分镜带 1→2 结构化动作清单（A指向 / B点头 / A注视>B），按清单归属（与产物同源）；
          // 自由文本分镜无可解析清单时才回退全文动作词表 + 分句归因。
          const cues = [];
          for (const sh of (ctx.parsedShots || [])) {
            const parsed = parseStructuredActionCues(sh.description || '');
            if (parsed) cues.push(...parsed.cues);
          }
          let attributed;
          if (cues.length > 0) {
            attributed = cues.map((c) => ({ id: c.actionId, actor: c.actor, target: c.target || null, actorSource: 'structured-cue', kw: c.cn }));
          } else {
            const occurrences = RULES.matchActionOccurrences(ctx.input);
            attributed = attributeActionOccurrences(ctx.input, occurrences, {
              roleAliases: ctx.roleAliases || undefined,
              allowSingleRoleFallback: true,
            });
          }
          const uniq = (list) => [...new Set(list.filter(Boolean))];
          const actionsA = uniq(attributed.filter((o) => o.actor === 'A').map((o) => o.id));
          const actionsB = uniq(attributed.filter((o) => o.actor === 'B').map((o) => o.id));
          const unknown = uniq(attributed.filter((o) => !o.actor).map((o) => o.id));
          ctx.charActions = { A: actionsA, B: actionsB };
          // R5：按次保留 occurrence（重复动作不丢次数）；charActions 仅作兼容去重视图
          ctx.actionOccurrences = attributed.map((o) => ({ ...o }));
          ctx.actionAttribution = attributed;
          ctx.actionAttributionWarnings = unknown.map((id) => ({
            code: 'actor-unknown',
            actionId: id,
            message: `动作 ${id} 无法从句子主语确认施事，未自动分配给 A/B`,
          }));
          return {
            summary: `A:${actionsA.length}个动作, B:${actionsB.length}个动作`
              + (unknown.length ? `, 施事待确认:${unknown.length}个` : ''),
          };
        },
      },
      {
        name: '回合反应证据核对',
        desc: '只核对原文是否已有规则反应，不凭空向角色动作表补动作',
        kind: 'analysis',
        produces: ["turnTakingEvidence"],
        consumes: ["charActions"],
        execute(ctx) {
          // WP18-5：回合规则只能解释原文已归属到 B 的反应，不能因 A 有动作就凭空补 B 动作。
          // 旧实现无条件 push response，是“村民指向 → B 点头”类幻觉的直接来源之一。
          const existingB = new Set(ctx.charActions?.B || []);
          const inferred = [];
          for (const aId of (ctx.charActions?.A || [])) {
            const rule = RULES.TURN_TAKING_RULES.find((r) => r.trigger === aId);
            if (rule && existingB.has(rule.response)) inferred.push(rule.note);
          }
          ctx.turnTakingEvidence = inferred;
          return {
            summary: inferred.length
              ? `原文已含对应反应：${inferred.join('；')}`
              : '不凭空补反应；仅保留句子级归属到角色的动作',
          };
        },
      },
      {
        name: '镜头运动规划',
        desc: '将分镜镜头映射为电影取景(shot/cut)与运动事件',
        kind: 'analysis',
        produces: ["cameraEvents"],
        consumes: ["parsedShots"],
        execute(ctx) {
          const shots = ctx.parsedShots || [];
          const cutCount = shots.length;
          const motionCount = shots.filter((s) => /推|拉|环绕|摇|升降|跟/.test(s.trajectory || '')).length;
          ctx.cameraEvents = { cut: cutCount, motion: motionCount, fade: 2 };
          return { summary: `电影取景×${cutCount} 镜头运动×${motionCount} 淡入淡出×2` };
        },
      },
      {
        name: '场景氛围注入',
        desc: '将时间/雾/粒子写入宏场景配置',
        kind: 'analysis',
        produces: [],
        consumes: ["sceneParams"],
        execute(ctx) {
          const params = ctx.sceneParams || {};
          const parts = [];
          if (params.time) parts.push(`time=${params.time}`);
          if (params.fog) parts.push(`fog=${params.fog}`);
          if (params.particles) parts.push(`particles=${params.particles}`);
          if (params.weather) parts.push(`weather=${params.weather}`);
          return { summary: parts.join(' ') || '默认日间' };
        },
      },
      {
        name: '宏语言合成',
        desc: '委托给高质量生成器，产出完整宏文本',
        kind: 'generation',
        produces: ["output"],
        // R5：只消费分镜原文；前三步输出是诊断面板数据，不进入产物链（S6 合同）
        consumes: ["input"],
        execute(ctx) {
          // FIX-P1-14: 利用前面步骤已解析的结构化数据，避免最后一步重新解析
          // 如果输入已经是结构化格式（含[场景]+[人物A]块），直接传（走快速路径）
          // 如果是自由文本格式，将ctx中已解析的数据构造成结构化格式再传
          // ★ 第227轮（C-2）：判据改从 `reverse-parse.js` 的单一真值源 import
          //   （原为本文件内联正则，与 local/storyboard_to_macro.js:17-18 /
          //     translation-agent.js:1242 三份口径不一致 —— 变体 `[scene]`/`[角色A]` 在此前两处不被认）。
          // WP18-5-8：2→3 收口 —— 不再用全文 charActions + 本地 defaultDur 表从 0.5s 重建假 [人物A]/[人物B] 块
          // （那条路径丢归属/次数/镜窗，并会把「B指向」重建成 A）。直接委托规范 storyboardToMacro：
          // 它消费 1→2 的结构化动作清单（A/B 前缀、>目标、持续N秒、covering i/k），自由文本分镜仍走原规划器。
          // 前面各 analysis 步骤（镜头解析/角色核对/氛围提取）保留为诊断轨迹，不改产物字节。
          const output = _storyboardToMacro(ctx.input);
          ctx.output = output;
          // 统计事件数
          const actionLines = output.split('\n').filter(l => /^\d+\.\d+:/.test(l.trim()));
          return { summary: `${actionLines.length}条时间线事件` };
        },
      },
    ],
  },

  // ─── 宏 → 分镜 ────────────────────────────────────────────────
  macro_to_storyboard: {
    label: '宏 → 分镜',
    steps: [
      {
        name: '宏区块解析',
        desc: '解析宏的场景/人物/镜头/字幕区块',
        kind: 'analysis',
        produces: ["macroSections"],
        consumes: ["input"],
        execute(ctx) {
          const sections = {};
          const sectionNames = ['场景', '人物A', '人物B', '镜头', '字幕'];
          for (const name of sectionNames) {
            const regex = new RegExp(`\\[${name}\\]([\\s\\S]*?)(?=\\[|$)`);
            const m = ctx.input.match(regex);
            sections[name] = m ? m[1].trim() : '';
          }
          ctx.macroSections = sections;
          const nonEmpty = Object.values(sections).filter(v => v.length > 0).length;
          return { summary: `${nonEmpty}个非空区块` };
        },
      },
      {
        name: '镜头事件还原',
        desc: '将摄像机事件反推为景别与运动描述',
        kind: 'analysis',
        produces: [],
        consumes: ["macroSections"],
        execute(ctx) {
          const camLines = (ctx.macroSections?.['镜头'] || '').split('\n').filter(l => l.trim());
          const shotCount = camLines.filter(l => /(?:cut|shot)\s+shot=/.test(l)).length;
          const motionCount = camLines.filter(l => /move|orbit/.test(l)).length;
          const fadeCount = camLines.filter(l => /fade/.test(l)).length;
          return { summary: `${camLines.length}条镜头事件（取景:${shotCount}, 运动:${motionCount}, fade:${fadeCount}）` };
        },
      },
      {
        name: '分镜脚本合成',
        desc: '委托给生成器，还原为分镜脚本文本',
        kind: 'generation',
        produces: ["output"],
        consumes: ["input"],
        execute(ctx) {
          const output = _macroToStoryboard(ctx.input);
          ctx.output = output;
          const shotCount = (output.match(/镜头/g) || []).length;
          return { summary: `${shotCount}个镜头` };
        },
      },
    ],
  },

  // ─── 分镜 → 故事 ────────────────────────────────────────────────
  storyboard_to_story: {
    label: '分镜 → 故事',
    steps: [
      {
        name: '镜头内容合并',
        desc: '合并镜头描述为叙事段落',
        kind: 'analysis',
        produces: [],
        consumes: ["input"],
        execute(ctx) {
          const shots = ctx.input.split('\n').filter(l => l.startsWith('镜头'));
          return { summary: `${shots.length}个镜头合并为叙事` };
        },
      },
      {
        name: '故事描述合成',
        desc: '区块头输入走事实层渲染；自由文本走文本抽取',
        kind: 'generation',
        produces: ["output"],
        consumes: ["input"],
        execute(ctx) {
          // ★ 第231轮 P3：结构化五区块输入此前直接交给 `_storyboardToStory`
          //   （其契约只认「全角冒号自由文本分镜」）⇒ 逐行跳过、返回空串，
          //   再由末尾兜底重算一遍空串。**契约校验把它暴露成「生成步骤未产出 output」**
          //   （此前是静默的：调用方只看到 output 为空，不知道是哪一步、为什么）。
          //   现在与 local 侧同源：结构化走 `parseBlocks → blockDataToStory`（事实层 + 确定性渲染），
          //   自由文本保持原路径不变。
          const structured = isStructuredStoryboard(ctx.input);
          let output;
          if (structured) {
            const pr = parseBlocks(ctx.input);
            output = (pr.ok && pr.blockData) ? blockDataToStory(pr.blockData) : '';
          } else {
            output = _storyboardToStory(ctx.input);
          }
          ctx.output = output;
          return { summary: `${output.length}字${structured ? '（区块头 → 事实层渲染）' : ''}` };
        },
      },
    ],
  },
};


// ============================================================================
// TranslationEngine 类（v2 多步推理架构）
// ============================================================================

/** 合并两段转换的契约信息（跨级路径 story↔macro 用；任一段有问题都要向上透传） */
function _mergeContract(a, b) {
  const A = a || {};
  const B = b || {};
  return {
    errors: [...(A.errors || []), ...(B.errors || [])],
    stepErrors: [...(A.stepErrors || []), ...(B.stepErrors || [])],
    fallbackUsed: !!(A.fallbackUsed || B.fallbackUsed),
  };
}

class TranslationEngine {
  constructor() {
    this.rules = RULES;
    this.lastReasoning = null;
    this.reasoningLog = [];
  }

  /**
   * 统一转换入口：提问 → 参考 → 回答
   * 核心改造：执行显式多步推理过程，每步产出可解释中间结果
   * @param {string} fromType 源类型：story | storyboard | macro
   * @param {string} toType 目标类型：story | storyboard | macro
   * @param {string} input 源文本
   * @returns {{ output: string, reasoning: object }}
   */
  convert(fromType, toType, input) {
    // 1. 提问落地：接地过滤
    const grounded = _filterUnachievable(input);

    // 2. 选择推理过程
    const procKey = `${fromType}_to_${toType}`;

    // 跨级转换（story↔macro）拆为两段相邻转换
    if (procKey === 'story_to_macro') {
      const r1 = this.convert('story', 'storyboard', grounded);
      const r2 = this.convert('storyboard', 'macro', r1.output);
      this.lastReasoning = {
        fromType, toType,
        procedure: { label: '故事 → 宏（经分镜中转）', steps: [...r1.reasoning.trace, ...r2.reasoning.trace] },
        trace: [...r1.reasoning.trace, ...r2.reasoning.trace],
        analysis: { ...r1.reasoning.analysis, ...r2.reasoning.analysis },
        contract: _mergeContract(r1.reasoning.contract, r2.reasoning.contract),
      };
      this.reasoningLog.push(this.lastReasoning);
      return { output: r2.output, reasoning: this.lastReasoning };
    }
    if (procKey === 'macro_to_story') {
      const r1 = this.convert('macro', 'storyboard', grounded);
      const r2 = this.convert('storyboard', 'story', r1.output);
      this.lastReasoning = {
        fromType, toType,
        procedure: { label: '宏 → 故事（经分镜中转）', steps: [...r1.reasoning.trace, ...r2.reasoning.trace] },
        trace: [...r1.reasoning.trace, ...r2.reasoning.trace],
        analysis: { ...r1.reasoning.analysis, ...r2.reasoning.analysis },
        contract: _mergeContract(r1.reasoning.contract, r2.reasoning.contract),
      };
      this.reasoningLog.push(this.lastReasoning);
      return { output: r2.output, reasoning: this.lastReasoning };
    }

    // 直接转换：执行推理过程
    const procedure = PROCEDURES[procKey];
    if (!procedure) {
      // 兜底：无显式过程的方向，直接调生成器
      const output = this._directGenerate(fromType, toType, grounded);
      this.lastReasoning = { fromType, toType, trace: [], analysis: {} };
      return { output, reasoning: this.lastReasoning };
    }

    // 3. 逐步执行推理过程
    const ctx = { input: grounded, rules: RULES };
    const trace = [];
    // ★ 第231轮：契约校验与失败可见化（此前 stepResult.result 从不入 ctx、异常被吞后静默兜底）
    const contractErrors = [];
    const stepErrors = [];

    for (let i = 0; i < procedure.steps.length; i++) {
      const step = procedure.steps[i];
      const produces = step.produces || [];
      const consumes = step.consumes || [];

      // 校验①：声明的消费键必须已被前面的步骤产出（input / rules 是引擎自备）
      for (const k of consumes) {
        if (k !== 'input' && k !== 'rules' && ctx[k] === undefined) {
          contractErrors.push(`#${i + 1} ${step.name}：声明消费「${k}」，但此前无步骤产出该键`);
        }
      }

      const keysBefore = new Set(Object.keys(ctx));
      let stepResult = null;
      let stepError = null;
      try {
        stepResult = step.execute(ctx) || {};
      } catch (e) {
        stepError = e;
      }

      // 校验②：私自写入未声明的 ctx 键
      for (const k of Object.keys(ctx)) {
        if (!keysBefore.has(k) && !produces.includes(k)) {
          contractErrors.push(`#${i + 1} ${step.name}：写入未声明的键「${k}」`);
        }
      }
      // 校验③：声明产出但跑完仍不存在（不校验「值是否变化」——就地改写是合法形态）
      if (!stepError) {
        for (const k of produces) {
          if (k === 'output') continue; // output 由末尾统一判定
          if (ctx[k] === undefined) contractErrors.push(`#${i + 1} ${step.name}：声明产出「${k}」，但执行后不存在`);
        }
      }

      if (stepError) {
        // ★ 生成步骤失败 = 整体失败（不再静默落兜底）；分析/转换步骤失败 = 降级但继续
        const status = step.kind === 'generation' ? 'failed' : 'degraded';
        stepErrors.push({ index: i + 1, name: step.name, kind: step.kind, message: stepError.message });
        trace.push({
          index: i + 1, name: step.name, desc: step.desc, kind: step.kind,
          status, summary: `⚠ 执行异常: ${stepError.message}`,
        });
      } else {
        trace.push({
          index: i + 1, name: step.name, desc: step.desc, kind: step.kind,
          status: 'ok', summary: stepResult.summary || '',
        });
      }
    }

    // 4. 提取分析中间表示（供 UI 展示）
    const analysis = {
      sceneType: ctx.terrain || ctx.sceneCategory || 'plains',
      sceneCategory: ctx.sceneCategory || '',
      sceneParams: ctx.sceneParams || {},
      characters: ctx.characters || [],
      actions: (ctx.detectedActions || ctx.charActions?.A || []).map(a => typeof a === 'string' ? a : a.id),
      emotionArc: ctx.emotionArc || [],
      shotPlan: ctx.shotPlan?.principle || '',
      turnPairs: (ctx.turnPairs || []).map(p => p.note),
      cameraEvents: ctx.cameraEvents || {},
      // ★ 第69轮：逐镜轨迹来源（user / user-no-move / planner）。空数组=本次转换没有该信息，
      //   不许用别的字段冒充（缺登记就该是空的，不是猜一个）。
      trajectorySources: ctx.trajectorySources || [],
    };

    // 5. 产出回答
    // ★ 第231轮：把「静默兜底」拆成三种可区分情况 —— 生成失败绝不伪装成成功。
    const hasOutput = typeof ctx.output === 'string' && ctx.output.length > 0;
    const genFailed = stepErrors.some(e => e.kind === 'generation');
    let output;
    let fallbackUsed = false;
    if (hasOutput) {
      output = ctx.output;
    } else if (genFailed) {
      output = ''; // 生成步骤已抛异常：不兜底、不伪造产物，交由调用方显式判失败
    } else {
      output = this._directGenerate(fromType, toType, grounded);
      fallbackUsed = true;
      contractErrors.push(`生成步骤未产出 output（${fromType}→${toType}），本次由兜底生成器接管`);
    }

    this.lastReasoning = {
      fromType,
      toType,
      procedure: { label: procedure.label, steps: procedure.steps.map(s => s.name) },
      trace,
      analysis,
      // 契约与失败：调用方/守卫据此判断「产物是怎么来的」，而不是只看 output 是否为空
      contract: { errors: contractErrors, stepErrors, fallbackUsed },
    };
    this.reasoningLog.push(this.lastReasoning);

    return { output, reasoning: this.lastReasoning };
  }

  /**
   * 兜底生成器：无显式推理过程时直接调旧函数
   */
  _directGenerate(fromType, toType, input) {
    const key = `${fromType}_to_${toType}`;
    switch (key) {
      case 'story_to_storyboard': return _storyToStoryboard(input);
      case 'storyboard_to_macro': return _storyboardToMacro(input);
      case 'macro_to_storyboard': return _macroToStoryboard(input);
      case 'storyboard_to_story': return _storyboardToStory(input);
      default: throw new Error(`不支持的转换方向: ${key}`);
    }
  }

  /** 获取最近一次推理记录 */
  getLastReasoning() {
    return this.lastReasoning;
  }
}

// 单例
export const translationEngine = new TranslationEngine();

export { TranslationEngine, PROCEDURES };
export default translationEngine;
