/**
 * action-keyword-bounds.mjs — WP18-5-2 单字/高歧义动作词条的构词边界约束表
 *
 * 背景（实测误命中，不是猜测）：
 *   stand 关键词 `起` 命中「拿起锤子」；attack 关键词 `打` 命中「敲打」；
 *   dodge 关键词 `反击` 把「反击」误标成闪避；point 关键词 `指` 命中「指节发白」；
 *   stand 关键词 `立` 命中「建立/独立」；stop 关键词 `停` 命中「停车场」。
 *
 * 机制（不是逐句黑名单）：
 *   1. 多字完整词（length >= 2）走原跨度最长匹配，不做边界裁剪（长词覆盖短字）；
 *   2. 单字词条必须通过 `SINGLE_CHAR_BOUNDS` 声明的左右邻接禁配表：
 *      · forbidLeft  : 左侧紧邻字命中 ⇒ 该字是前一个动词的补语/构词成分（拿起/敲打/拍打），不是本动作；
 *      · forbidRight : 右侧紧邻字命中 ⇒ 该字是名词/固定词的前语素（指节/汽车站/立刻），不是本动作；
 *   3. `KEYWORD_SKIP` 显式废弃错误映射（如 `dodge:反击`）——约束匹配下不产生该动作，进 unmapped 诊断。
 *
 * 表按「构词类别」成组声明，新增同类词条只需进对应组，不针对单句打补丁。
 */

/** 单字词条左右禁配表（kw → { forbidLeft?, forbidRight? }） */
export const SINGLE_CHAR_BOUNDS = Object.freeze({
  // —— 位移类（run/walk） ——
  奔: { forbidLeft: '投', forbidRight: '忙' },                 // 投奔（投靠）不是奔跑；奔忙另算
  跑: { forbidLeft: '', forbidRight: '道' },                  // 跑道（名词）
  走: { forbidLeft: '拿', forbidRight: '神私廊样光漏调兽卒板马场' }, // 走神/走样/走漏/走卒/走廊
  // —— 站姿/位姿类（stand/sit） ——
  站: { forbidLeft: '车网驿', forbidRight: '台牌点姿岗长在于到' },   // 车站/站台/站岗/站在/站到（状态叙述不是节拍）
  起: {
    forbidLeft: '拿提抬抱捡拾唤引开兴掀抓举捞皱翘想燃升鼓奏一说发收',
    forbidRight: '来初点床飞码草伏彼源因航居程诉义誓哄劲早夜风'
  }, // 拿起/抬起/掀起/一起/想起/起因/起草/起飞/起源/收起（动词+补语，不是站起）
  立: { forbidLeft: '建设成独树位确锁', forbidRight: '即刻场方项法体功柱案' }, // 建立/独立/立刻/立场/立方/立项
  坐: { forbidLeft: '连', forbidRight: '标落' },              // 坐标/坐落（名词）
  // —— 肢体动作类（jump/bow/stretch/point/kick/dodge） ——
  跳: { forbidLeft: '心眼上', forbidRight: '板台' },           // 心跳/眼跳/跳板/跳台
  拜: { forbidLeft: '', forbidRight: '访师托见' },             // 拜访/拜师/拜托（寒暄，不是鞠躬）
  伸: { forbidLeft: '延', forbidRight: '请冤展' },             // 延伸/申请/伸冤
  指: { forbidLeft: '手拇食', forbidRight: '节甲纹尖责南标数令明挥望控' }, // 指节/指甲/指南/指标/指挥
  踢: { forbidLeft: '', forbidRight: '球' },                       // 踢球（体育，不是战斗踢）
  踹: { forbidLeft: '', forbidRight: '' },
  躲: { forbidLeft: '闪', forbidRight: '藏避' },               // 闪躲/躲避（避让）；躲藏（隐藏，非动作节拍）
  // —— 打击类（attack） ——
  打: {
    forbidLeft: '敲拍撕挨抽鞭殴',
    forbidRight: '听探量包扮折扫通算字电哈喷手招架'
  }, // 敲打/拍打/撕打/挨打；打听/打扮/打算/打招呼/打架另算（打架=冲突可留）
  战: { forbidLeft: '', forbidRight: '友机场所术略士史' },     // 战友/战机/战场/战术/战士
  砍: { forbidLeft: '价', forbidRight: '价柴' },               // 砍价/砍柴（讨价/家务）
  // —— 状态类（stop） ——
  停: { forbidLeft: '不', forbidRight: '车留顿靠' },           // 不停/停车/停留/停顿/停靠
});

/** 显式废弃的错误词条映射（constrained 模式下跳过；进 unmappedAction 诊断） */
export const KEYWORD_SKIP = Object.freeze({
  dodge: Object.freeze(['反击']),
  // 「致意」可指点头/鞠躬/挥手任一种，单独出现会与同子句「点头」冲突产生多余挥手节拍；明确动词（挥手/打招呼）仍命中
  wave: Object.freeze(['致意']),
});

/**
 * 判断某个词条命中是否通过构词边界约束。
 * @param {string} kw 命中的关键词
 * @param {string} text 被匹配文本（原文或等长掩码文本，长度一致）
 * @param {number} start 命中起点
 * @param {number} end 命中终点（exclusive）
 * @returns {boolean}
 */
export function passesKeywordBounds(kw, text, start, end) {
  if (!kw || kw.length !== 1) return true;
  const rule = SINGLE_CHAR_BOUNDS[kw];
  if (!rule) return true;
  const left = start > 0 ? text[start - 1] : '';
  const right = end < text.length ? text[end] : '';
  if (rule.forbidLeft && left && rule.forbidLeft.includes(left)) return false;
  if (rule.forbidRight && right && rule.forbidRight.includes(right)) return false;
  return true;
}

export default { SINGLE_CHAR_BOUNDS, KEYWORD_SKIP, passesKeywordBounds };