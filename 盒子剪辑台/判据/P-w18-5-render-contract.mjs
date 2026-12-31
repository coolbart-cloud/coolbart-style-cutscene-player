#!/usr/bin/env node
/**
 * P-w18-5-render-contract.mjs — WP18-5-7 分镜渲染契约与 sink 诊断侧信道
 *
 * R1 动作清单文本带角色与目标：`A注视>B`；无名目标不写 `>`；
 * R2 显式策略透传：storyToStoryboard(text, sink, {reactionPolicy:'planner-augmented'}) 渲染出 B 反应，默认不渲染；
 * R3 sink 诊断侧信道：rigSink.diagnostics.story 含 reactionPolicy / storyEvents / unmappedActions / actorWarnings / roleRegistry 摘要；
 * R4 诊断不挂共享单例：再次调用不带 sink 的 storyToStoryboard 不残留上次诊断；
 * R5 单角色故事渲染不凭空出现 B 的表演动作（分镜层）。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612251125';
const imp = (p) => import(pathToFileURL(path.join(ROOT, p)).href + V);

let pass = 0, fail = 0;
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};

const ag = await imp('js/translation-agent.js');
const shots = (sb) => sb.split('\n').filter(l => /^镜头\d+/.test(l));

// R1
{
  const sb = ag.storyToStoryboard('英雄注视村民。');
  ok(/A注视>B/.test(sb), 'R1a 注视目标渲染为 A注视>B', shots(sb).join(' || '));
  const sb2 = ag.storyToStoryboard('村民点头。');
  ok(/B点头/.test(sb2) && !/B点头>/.test(sb2), 'R1b 无目标动作不虚构 >target', shots(sb2).join(' || '));
}

// R2 / R3
{
  const sink = {};
  const sb = ag.storyToStoryboard('英雄向守卫挥手打招呼。', sink, { reactionPolicy: 'planner-augmented' });
  ok(/A挥手、B挥手/.test(sb), 'R2a planner-augmented 渲染出 B 挥手反应', shots(sb).join(' || '));
  ok(sink.diagnostics?.story?.reactionPolicy === 'planner-augmented', 'R2b sink 诊断记录 policy=planner-augmented');
  const d = sink.diagnostics?.story || {};
  ok(Array.isArray(d.storyEvents) && d.storyEvents.length >= 1, 'R3a sink.story.storyEvents 为事件数组');
  ok(Array.isArray(d.unmappedActions) && Array.isArray(d.actorWarnings), 'R3b unmappedActions/actorWarnings 数组存在');
  ok(d.roleRegistry && typeof d.roleRegistry === 'object', 'R3c roleRegistry 摘要存在');
  const sbDef = ag.storyToStoryboard('英雄向守卫挥手打招呼。');
  ok(!/B挥手/.test(sbDef), 'R2c 默认 explicit-only 不渲染 B 挥手', shots(sbDef).join(' || '));
}

// R4
{
  const sb = ag.storyToStoryboard('英雄拥抱村民。');
  ok(typeof sb === 'string' && sb.length > 0, 'R4 不带 sink 调用正常返回，不报错');
  const mod = await import(pathToFileURL(path.join(ROOT, 'js/translation-agent.js')).href + V);
  ok(!/this\._last(Story|Diag|Events)/.test(String(mod.storyToStoryboard)), 'R4b storyToStoryboard 不挂 this._lastXxx');
}

// R5
{
  const sb = ag.storyToStoryboard('英雄点头。');
  const actText = shots(sb).join(' ');
  ok(/点头（A点头）/.test(actText) && !/B点头/.test(actText), 'R5 单角色故事分镜无 B 表演动作', actText);
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);