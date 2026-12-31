// 第106轮 W4：锚点提示按转换方向分流。
// 单一值域仍来自 cinematic-grammar 的 ANCHOR_GROUPS；本模块只负责“在什么链路上说什么”。
import { ANCHOR_GROUPS } from '../js/cinematic-grammar.js?v=202612292140';

/**
 * @param {object} [options]
 * @param {'storyboard'|'macro'|'reverse'} [options.stage='macro']
 *   storyboard=故事→分镜设计期；macro=分镜/故事→宏生成期；reverse=宏反推链。
 * @param {boolean} [options.anchorSlide=false] 是否允许注入镜内 anchorEnd/anchor_end 正向要求。
 *   反向 macro→storyboard/story 默认 false，维持第104轮 P2：散文不保留机器锚点 token。
 * @param {boolean} [options.macroKeys=true] 是否注入宏文本键、copyOf/lane 等生成期通道说明。
 */
export function buildAnchorBrief(options = {}) {
  const {
    stage = 'macro',
    anchorSlide = false,
    macroKeys = true,
  } = options;

  const ids = Object.keys(ANCHOR_GROUPS);
  const lines = [
    '【锚点 anchor · 镜头对准具体部位】',
    `合法值（${ids.length}）：${ids.join('/')}`,
    '语义按镜头类型分：cut/shot＝取景对准该部位；rig＝运镜中心偏移到该部位；follow＝每帧看向 target 的该部位；orbit/move＝环绕中心/终点看向该部位。',
    '硬约束：orbit/move 必须同时写 subject=<角色>（缺主语执行层忽略锚点）；cut/shot/rig 的 subject 缺省 center 时锚点按双人中点解析，通常不是你要的。',
    '什么时候写：只在这几种情况写——①特写族（close_up/extreme_close）要拍脸/手/脚等局部；②文本明确说「对准/看向某部位」；③rig/move 要绕某个部位运动。',
    '什么时候不要写：wide/medium 等整身景别不要硬塞（整身都在画里，锚点无意义）；过肩（over_shoulder/ots）不写（执行层不消费）。',
    '例：0: cut shot=close_up subject=A anchor=head ／ 4: rig rig=dolly_in subject=A anchor=head dur=3',
  ];

  if (anchorSlide) {
    if (stage === 'storyboard') {
      lines.push(
        '【镜内注意力迁移 · anchorEnd】',
        '只有当同一镜头内明确发生“视线/对准部位从一处迁到另一处”时，才在分镜 IR 写 anchorEnd（自由文本渲染为 anchor_end=<锚点id>），例如从脸移到握着信的手；没有明确迁移就省略，不要每镜补终点。',
        'anchorEnd 与 anchor 必须属于同一被摄角色；它是同一静态 cut/shot 内的 lookAt 迁移，不是机位移动，也不是把一个长动作切成多个镜头。',
        '多人对话反打、同刻多机位或一个动作由多个镜头承担，应使用镜头覆盖/副本/lane 等多镜结构表达；不要用多个 anchorEnd 冒充剪辑切换。',
        'follow/rig/orbit/move 的动态中心或机位终点不按静态 anchorEnd 滑动消费；这些通道不要承诺镜内锚点迁移。',
      );
    } else {
      lines.push(
        '【镜内锚点滑动 · anchor_end / IR anchorEnd】',
        '仅静态 cut/shot 在故事明确要求同一镜头内从起点部位迁移到终点部位时输出：宏文本写 anchor_end=<合法锚点id>，结构化宏 IR 写 anchorEnd；起点仍由 anchor 或景别默认锚点承担。',
        '例：0: cut shot=close_up subject=A anchor=head anchor_end=right_hand dur=3',
        'anchor_end 必须与起点同主体且值域相同；非法终点会被 lint/IR 校验拒绝。不要给 follow/rig/orbit/move 承诺该静态滑动语义。',
        '多机位覆盖、对话反打和 copy/lane 是多个镜头/副本结构，不是同一镜头的 anchor_end 滑动；不要用 anchor_end 生成多个机位。',
      );
    }
  }

  if (macroKeys && stage !== 'reverse') {
    lines.push(
      '【copyOf/lane 的通道边界】',
      '宏文本导入与确定性生成通道允许解析、校验和生成 copyOf/lane，并满足组与 lane 范围结构；组窗上界 windowEnd 是确定性后处理从下一主轨切点计算的内部上下文，不是当前宏文本键，不要输出 windowEnd=。LLM 应按汇流组规则生成新组，或交给确定性后处理注入副本。',
      '剪辑台 UI 的交互式 setCameraParam 通道不允许直接改写已有副本的 copyOf 来源 id；更换来源必须走删除副本 + createCopy() 的节点操作。提示词中的宏生成许可不等于 UI 属性面板可写。',
    );
  }

  return lines.join('\n');
}
