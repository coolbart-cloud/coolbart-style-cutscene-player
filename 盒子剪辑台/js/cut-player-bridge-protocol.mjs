/**
 * cut-player-bridge-protocol.mjs — W8UI-01 主页 → 剪辑台播放桥消息构造。
 *
 * 兼容边界：
 * - 旧协议只有 `{type,text,play,defaultSkin}`；text 始终保留，旧接收端忽略新增字段。
 * - 新协议额外携带完整 `projectDocument`，使 speakerMaps/format/sidecar 与宏文本进入同一工程生命周期。
 * - 主页当前没有 SRT/sidecar 编辑态时，只生成空 state/sidecar 的最小合法工程，不伪造字幕或调度记录。
 */

import { serializeProjectDocument } from './interchange/project-document.mjs?v=202612292140';

export const CUT_PLAYER_IMPORT_MESSAGE = 'cut-player:import-macro';
export const CUT_PLAYER_IMPORT_ACK = 'cut-player:import-macro:ack';

/**
 * 构造主页投递给剪辑台 iframe 的消息。
 *
 * @param {object} input
 * @param {string} input.text 经过主页投递侧管线处理后的最终宏文本。
 * @param {object|string} [input.projectDocument] 可选完整工程文档；缺省时生成最小文档。
 * @param {boolean} [input.play=true] 导入成功后是否自动播放。
 * @param {string} [input.defaultSkin] 主页当前皮肤。
 * @param {string} [input.origin] 仅用于调用方 postMessage targetOrigin，不进入消息体。
 * @returns {{message:object, targetOrigin:(string|undefined)}}
 */
export function buildCutPlayerImportMessage(input = {}) {
  const { text, projectDocument = null, play = true, defaultSkin, origin, combatRelations = null } = input;

  if (typeof text !== 'string' || !text.trim()) {
    const error = new Error('宏语言为空');
    error.code = 'EMPTY_MACRO';
    throw error;
  }

  let documentPayload;
  if (projectDocument != null) {
    if (typeof projectDocument === 'string') {
      // 字符串合法性交给剪辑台 importProjectDocument 统一校验并回结构化错误；
      // 这里不提前吞掉解析错误，避免两处 schema 门漂移。
      documentPayload = projectDocument;
    } else if (typeof projectDocument === 'object') {
      // 主页投递侧的 annotate/inject/normalize 可能在最后一步补齐 nid/copy。
      // 宏文本仍是作者时间线真源；显式工程容器的 state/format/sidecar 保留，
      // 但 macroText 必须与本次实际投递文本一致。sidecar 若因此失配，由剪辑台
      // 既有指纹匹配逻辑跳过并产生 warning，不创建幽灵节点。
      documentPayload = { ...projectDocument, macroText: text };
    } else {
      const error = new Error('projectDocument 必须是对象、JSON 字符串或 null');
      error.code = 'INVALID_PROJECT_DOCUMENT';
      throw error;
    }
  } else {
    documentPayload = serializeProjectDocument({ macroText: text, state: {} });
  }

  const message = {
    type: CUT_PLAYER_IMPORT_MESSAGE,
    text,
    projectDocument: documentPayload,
    play: play !== false,
  };
  // WP21-W10-4：上游显式攻守关系随导入消息/工程文档透传给播放器（播放器按节点匹配后落 W10 edge）。
  // 保持旧消费端兼容：无 combatRelations（null/undefined）时消息体逐字段不变。
  // WP39-A1：显式空数组 [] 代表“上游/打开工程有意声明没有任何攻守关系”，必须原样透传；
  //   旧实现用 length > 0 吞掉空数组 ⇒ 接收端误判为“未声明”，对换入的小宏再跑 autoBind 留下幽灵边。
  //   只在调用方声明了数组（含空）时写字段；null/undefined 仍完全不写，保留旧协议形状。
  if (Array.isArray(combatRelations)) {
    message.combatRelations = combatRelations;
    if (documentPayload && typeof documentPayload === 'object') {
      message.projectDocument = { ...documentPayload, combatRelations };
    }
  }
  if (typeof defaultSkin === 'string' && defaultSkin) message.defaultSkin = defaultSkin;

  return { message, targetOrigin: origin };
}
