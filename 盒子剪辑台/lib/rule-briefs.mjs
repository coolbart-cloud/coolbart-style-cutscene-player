/**
 * lib/rule-briefs.mjs — 规则表 → system prompt 段落派生（第83轮 E1 从 server.mjs 抽出）
 *
 * 职责边界（与 lib/contract-brief.mjs 同型）：
 *   · 只做「prompt-kb/*.json → 紧凑文本」，不读文件、不调 LLM、零副作用，可离线单测。
 *   · 规则表唯一真源是 js/prompt-kb/rules.json / templates.json / scenes.json /
 *     errorcases.json / transitions.json；本模块不手抄第二份规则数值。
 *   · rules.json 的 turnTaking、actionClassification 段归 E2（W83-8），本模块不读、不注入。
 *
 * 覆盖工单：
 *   W83-1 节奏规则 → buildRhythmBrief（A 链 shot_planning 背景）
 *   W83-2 连贯与过渡 → buildCoherenceTransitionsBrief（C 链 extract_fields 背景）
 *   W83-3 节拍骨架与动作链 → buildTemplateBrief（A 链）
 *   W83-4 场景白名单与错误案例 → buildWhitelistBrief / buildErrorBrief（A、C）
 *   W83-10 强度档位与缺省参数 → buildIntensityDefaultsBrief（C 链）
 */

/**
 * 场景识别口径复用动态提示词引擎的 detectScene 返回值。
 * 置信度 ≤0.3（兜底 narrative）视为未识别；白名单/骨架段不注入（零回归）。
 * @param {{sceneType?:string, confidence?:number}|null|undefined} detect
 * @returns {boolean}
 */
export function sceneRecognized(detect) {
  return !!detect && typeof detect.confidence === 'number' && detect.confidence >= 0.5;
}

/**
 * W83-1 节奏规则段（A 链）。值域全部派生自 rules.rhythm。
 * IR 镜头 dur 只引用规则区间值；规则未覆盖的情况不造时长。
 * @param {object|null} rules rules.json 内容
 * @returns {string} 段落文本；无 rhythm 段时返回空串
 */
export function buildRhythmBrief(rules) {
  const r = rules && rules.rhythm;
  if (!r) return '';
  const lines = ['【节奏规则 · 镜长与停顿（值取自 rules.json rhythm 段）】'];
  if (r.minShotDuration != null && r.maxShotDuration != null) {
    lines.push(`- 单镜头镜长区间：${r.minShotDuration}–${r.maxShotDuration}s；IR 镜头 dur 只在该区间取值，规则未覆盖的情况不造时长。`);
  }
  if (Array.isArray(r.breathingPause) && r.breathingPause.length === 2) {
    lines.push(`- 常规呼吸停顿：${r.breathingPause[0]}–${r.breathingPause[1]}s`);
  }
  if (Array.isArray(r.combatBreathingPause) && r.combatBreathingPause.length === 2) {
    lines.push(`- 战斗停顿：${r.combatBreathingPause[0]}–${r.combatBreathingPause[1]}s`);
  }
  if (r.comboInterval != null) lines.push(`- 连招间隔：约 ${r.comboInterval}s`);
  if (r.highIntensityRecoveryRequired) {
    lines.push(`- 高强度动作后必须跟恢复拍：${(r.recoveryActions || []).join('/')}`);
  }
  if (r.forbidden) lines.push(`- 禁止：${r.forbidden}`);
  return lines.join('\n');
}

/**
 * W83-3 节拍骨架与动作链段（A 链）。
 * 拍号与 beats 数组顺序对齐；骨架仅作参考——文本明确偏离骨架时以文本为准，不强行套用拍名；
 * actionChains 作为动作编排顺序参考，不强制逐拍复刻。
 * @param {object|null} scenes scenes.json 内容
 * @param {object|null} templates templates.json 内容
 * @param {string} sceneType detectScene 识别出的场景键
 * @returns {string} 段落文本；场景/模板缺失时返回空串
 */
export function buildTemplateBrief(scenes, templates, sceneType) {
  const scene = scenes && scenes[sceneType];
  if (!scene || !templates) return '';
  const tplName = scene.defaultTemplate;
  const tpl = tplName && templates[tplName];
  if (!tpl) return '';
  const lines = [`【节拍骨架 · ${tplName}（参考依据；文本明确偏离骨架时以文本为准，不强行套用拍名）】`];
  if (tpl.description) lines.push(`说明：${tpl.description}`);
  if (Array.isArray(tpl.beats)) {
    tpl.beats.forEach((b, i) => {
      const pool = Array.isArray(b.allowedActions) && b.allowedActions.length
        ? ` | 动作池[${b.allowedActions.join('/')}]` : '';
      const sug = (b.suggestedDuration != null || b.suggestedIntensity != null)
        ? ` | 建议(时长${b.suggestedDuration ?? '-'}, 强度${b.suggestedIntensity ?? '-'})` : '';
      lines.push(`  拍${i + 1} [${b.time ?? ''}] ${b.action ?? ''} — ${b.function ?? ''}${pool}${sug}`);
    });
  }
  if (templates.actionChains) {
    const matched = Object.entries(templates.actionChains).filter(([, c]) =>
      Array.isArray(c.triggerScenes) && c.triggerScenes.includes(sceneType));
    if (matched.length) {
      lines.push('动作链（编排顺序参考，不强制逐拍复刻；链内动作须服从场景白名单）：');
      for (const [chainKey, c] of matched) {
        lines.push(`  - ${chainKey}（${c.name || ''}）：${c.sequence.join(' → ')}（${c.description || ''}）`);
      }
    }
  }
  if (tpl.turnPairs) lines.push(`回合制配对：${tpl.turnPairs}`);
  if (Array.isArray(tpl.forbiddenInBeats) && tpl.forbiddenInBeats.length) {
    lines.push(`节拍内禁止：${tpl.forbiddenInBeats.join('；')}`);
  }
  if (tpl.recoveryRule) lines.push(`恢复规则：${tpl.recoveryRule}`);
  return lines.join('\n');
}

/**
 * W83-4 场景白名单段（A、C）。动作名以注册表为终审白名单；
 * 场景未识别（sceneRecognized=false）时调用方应跳过本函数，不注入空段。
 * @param {object|null} scenes scenes.json 内容
 * @param {string} sceneType 场景键
 * @returns {string} 段落文本；场景缺失或白名单为空时返回空串
 */
export function buildWhitelistBrief(scenes, sceneType) {
  const scene = scenes && scenes[sceneType];
  if (!scene) return '';
  const allowed = scene.allowedActions || [];
  const forbidden = scene.forbiddenActions || [];
  if (!allowed.length && !forbidden.length) return '';
  const lines = [`【场景约束 · ${sceneType}】`];
  if (scene.description) lines.push(`描述：${scene.description}`);
  if (allowed.length) lines.push(`允许动作：${allowed.join('/')}`);
  if (forbidden.length) lines.push(`禁止动作：${forbidden.join('/')}`);
  if (scene.forbiddenExceptions) {
    lines.push(`例外：${Object.entries(scene.forbiddenExceptions).map(([k, v]) => `${k}(${v})`).join('；')}`);
  }
  lines.push('动作名以动作注册表为终审白名单；注册表外动作名一律不得产出。');
  return lines.join('\n');
}

/**
 * W83-4 错误案例预防段（A、C）。条目全量，按 severity/frequency 排序，每条带 fixMethod 口径。
 * @param {object|null} errorcases errorcases.json 内容
 * @returns {string} 段落文本；无条目时返回空串
 */
export function buildErrorBrief(errorcases) {
  const all = errorcases && errorcases.errors;
  if (!Array.isArray(all) || !all.length) return '';
  const sevRank = { high: 3, medium: 2, low: 1 };
  const freqRank = { high: 3, medium: 2, low: 1 };
  const ordered = all.slice().sort((a, b) =>
    ((sevRank[b.severity] || 0) * 10 + (freqRank[b.frequency] || 0)) -
    ((sevRank[a.severity] || 0) * 10 + (freqRank[a.frequency] || 0)));
  const lines = [`【高频错误预防 · ${ordered.length} 类（规避口径与修复方法）】`];
  for (const e of ordered) {
    lines.push(`- ${e.errorType}：预防 ${e.preventionRule || ''}；修复口径 ${e.fixMethod || ''}`);
  }
  return lines.join('\n');
}

/**
 * W83-2 连贯与过渡规则段（C 链 extract_fields 背景）。
 * 派生自 rules.coherence + transitions.json；表内无该类别/该对状态时保留默认过渡值并记 note。
 * @param {object|null} rules rules.json 内容
 * @param {object|null} transitions transitions.json 内容
 * @returns {string} 段落文本；两者皆缺时返回空串
 */
export function buildCoherenceTransitionsBrief(rules, transitions) {
  const c = rules && rules.coherence;
  if (!c && !transitions) return '';
  const lines = ['【连贯与过渡规则】'];
  if (c) {
    if (c.walkToActionRequiresStop) {
      lines.push(`- walk/run 后接非 locomotion 动作前必须先 stop（stop 过渡 ${c.stopDuration ?? ''}s）`);
    }
    if (c.runToActionRequiresStop) lines.push('- run 后接动作同样必须先 stop');
    if (c.sitToNonPoseRequiresStand) {
      lines.push(`- sit 后接非 pose 动作必须先 stand（stand 过渡 ${c.standDuration ?? ''}s）`);
    }
    if (Array.isArray(c.oneShotActions) && c.oneShotActions.length) {
      lines.push(`- 一次性动作必须演完再切：${c.oneShotActions.join('/')}`);
    }
    if (c.minIntervalBetweenActions != null) lines.push(`- 相邻动作最小间隔 ${c.minIntervalBetweenActions}s`);
    if (c.hitCanInterrupt) lines.push('- 唯一可抢拍：hit（受击反应可中断前序动作）');
    if (c.defaultTransitionDuration != null) {
      lines.push(`- 默认过渡时长 ${c.defaultTransitionDuration}s；默认缓动 ${c.defaultEasing || ''}`);
    }
  }
  if (transitions) {
    const explicit = Array.isArray(transitions.explicitTransitions) ? transitions.explicitTransitions : [];
    if (explicit.length) {
      lines.push('过渡时长表（状态名 from→to；动作宏名须先映射到状态名再查表）：');
      for (const t of explicit) {
        lines.push(`  ${t.from}→${t.to}: ${t.duration}s / ${t.curve || ''} / ${t.mode || ''}`);
      }
    }
    const fb = transitions.categoryFallback || {};
    if (Object.keys(fb).length) {
      lines.push('类别回退：' + Object.entries(fb).map(([k, v]) => `${k}=${v}s`).join('；'));
    }
    if (transitions._meta && transitions._meta.note) lines.push(`口径备注：${transitions._meta.note}`);
    const defaultDur = (transitions._meta && transitions._meta.defaultDuration)
      || (c && c.defaultTransitionDuration);
    lines.push(`表内无该类别/该对状态时，保留默认过渡值${defaultDur != null ? ` ${defaultDur}s` : '（默认值见 rules.coherence / transitions._meta）'} 并在产物 note 记一笔，禁止猜过渡时长。`);
  }
  return lines.join('\n');
}

/**
 * W83-10 强度档位与缺省参数参照段（C 链）。
 * 派生自 rules.intensityRules + parameterDefaults；越界值进 conformance 报项。
 * @param {object|null} rules rules.json 内容
 * @returns {string} 段落文本；两段皆缺时返回空串
 */
export function buildIntensityDefaultsBrief(rules) {
  const i = rules && rules.intensityRules;
  const d = rules && rules.parameterDefaults;
  if (!i && !d) return '';
  const lines = ['【强度档位与缺省参数参照】'];
  if (i) {
    if (Array.isArray(i.globalRange) && i.globalRange.length === 2) {
      lines.push(`- 全局 intensity clamp 区间：${i.globalRange[0]}–${i.globalRange[1]}`);
    }
    if (i.defaultIntensity != null) lines.push(`- intensity 缺省：${i.defaultIntensity}`);
    if (i.categoryMaxIntensity) {
      lines.push('- 分类 intensity 上限：' + Object.entries(i.categoryMaxIntensity)
        .map(([k, v]) => `${k}≤${v}`).join('；')
        + '（表内无该分类上限时不猜值，留空进 conformance 报项）');
    }
    if (Array.isArray(i.emotionPeakIntensity) && i.emotionPeakIntensity.length === 2) {
      lines.push(`- emotion 峰值 intensity 区间：${i.emotionPeakIntensity[0]}–${i.emotionPeakIntensity[1]}`);
    }
    if (Array.isArray(i.idleIntensity) && i.idleIntensity.length === 2) {
      lines.push(`- idle intensity 区间：${i.idleIntensity[0]}–${i.idleIntensity[1]}`);
    }
    if (i.combatMinIntensity != null) lines.push(`- combat intensity 下限：${i.combatMinIntensity}`);
  }
  if (d) {
    if (d.duration) lines.push('- duration 缺省参照：' + Object.entries(d.duration)
      .map(([k, v]) => `${k}=${v}`).join('；'));
    if (d.intensity) lines.push('- intensity 缺省参照：' + Object.entries(d.intensity)
      .map(([k, v]) => `${k}=${v}`).join('；'));
    if (d.speed) lines.push('- speed 缺省参照：' + Object.entries(d.speed)
      .map(([k, v]) => `${k}=${v}`).join('；'));
    if (d.blend != null) lines.push(`- blend 缺省：${d.blend}`);
  }
  lines.push('取值越出上表区间的 intensity/参数进 conformance 报项；缺省补全执行侧不在本段实现。');
  return lines.join('\n');
}

/**
 * W83-8 回合编排段（A 链 / 1→3 舞台①）
 * 真源：rules.json turnTaking 段；配对表/错位窗口不手抄第二份。
 * opts.dual=false（单角色输入）时返回空串，零回归。
 *
 * @param {object} rules 宏知识库 rules 段
 * @param {{dual?: boolean}} opts dual 为输入是否含双人角色
 * @returns {string} 段落文本；单角色或规则缺失时返回空串
 */
export function buildTurnTakingBrief(rules, { dual = false } = {}) {
  const t = rules && rules.turnTaking;
  if (!t || !dual) return '';
  const lines = ['【回合编排 · A行动→B反应（取值自 rules.json turnTaking）】'];
  if (Array.isArray(t.offsetRange) && t.offsetRange.length === 2) {
    const def = t.defaultOffset != null ? `；默认 ${t.defaultOffset}s` : '';
    lines.push(`- 双人动作错位窗口：${t.offsetRange[0]}–${t.offsetRange[1]}s${def}，不要两人同一秒做同一动作。`);
  }
  if (t.responseMap && typeof t.responseMap === 'object') {
    lines.push('- 配对表（A 行动 → B 反应）：');
    for (const [k, v] of Object.entries(t.responseMap)) lines.push(`  ${k} → ${v}`);
    lines.push('- responseMap 缺该动作时不硬配，取默认层。');
  }
  if (t.celebrationException) lines.push(`- 高潮同步例外：${t.celebrationException}`);
  return lines.join('\n');
}

/**
 * W83-8 句子归类裁决段（A 链 / 1→3 舞台①）
 * 真源：rules.json actionClassification 段。归类只作选镜/选动作依据，不新增宏字段。
 *
 * @param {object} rules 宏知识库 rules 段
 * @returns {string} 段落文本；规则缺失时返回空串
 */
export function buildClassificationBrief(rules) {
  const c = rules && rules.actionClassification;
  if (!c) return '';
  const lines = ['【动作归类裁决顺序（取值自 rules.json actionClassification）】'];
  if (Array.isArray(c.priority) && c.priority.length) {
    lines.push(`- 裁决顺序（命中即停）：${c.priority.join(' → ')}`);
  }
  if (Array.isArray(c.rules)) {
    for (const r of c.rules) {
      const cond = r.condition || '';
      lines.push(`  ${r.order || ''}. ${r.category || ''}：${cond}`.trim());
    }
  }
  lines.push('- 场景锁定覆盖分类裁决；归类只作选镜/选动作依据，不新增宏字段。');
  return lines.join('\n');
}

/**
 * W83-9 能力边界段（A / C / 1→3 两舞台）
 * 真源：rules.json renderingBoundaries 段（单一真源；translation-rules.js 的
 * GROUNDED_FILTER_RULES 由该段派生，不在代码手抄第二份清单）。
 *
 * @param {object} rules 宏知识库 rules 段
 * @returns {string} 段落文本；边界段缺失时返回空串
 */
export function buildBoundaryBrief(rules) {
  const b = rules && rules.renderingBoundaries;
  if (!b) return '';
  const lines = ['【渲染能力边界 · 不可实现元素与替代表达（取值自 rules.json renderingBoundaries）】'];
  const remove = (Array.isArray(b.remove) ? b.remove : [])
    .map((x) => (typeof x === 'string' ? x : x.term)).filter(Boolean);
  const effects = Array.isArray(b.noCameraEffects) ? b.noCameraEffects : [];
  const impossible = [...new Set([...remove, ...effects])];
  if (impossible.length) lines.push('- 不可实现元素：' + impossible.join('、') + '（表内无替代的标移除）');
  const alt = [];
  const face = b.facialAlternatives || {};
  const contact = b.contactAlternatives || {};
  for (const [k, v] of Object.entries(face)) alt.push(`${k}→${v}`);
  for (const [k, v] of Object.entries(contact)) alt.push(`${k}→${v}`);
  for (const r of Array.isArray(b.replace) ? b.replace : []) alt.push(`${r.from}→${r.to}`);
  const altUnique = [...new Set(alt)];
  if (altUnique.length) lines.push('- 可实现替代表达：' + altUnique.join('；'));
  lines.push('- 替换映射只引用表内条目；表内无替代的元素标为移除，不向宏文本写镜头特效/面部表情/肢体接触。');
  return lines.join('\n');
}
