/**
 * api/index.js — API（LLM）转换器聚合入口
 * 6 条路径各一个独立文件（★ 第218轮起**均为真实实现**：fetch 后端 LLM + 本地降级，
 * 不再是占位骨架；第222轮实测 12/12 路径可跑通），统一从此导出，供 registry 路由。
 *
 * ★ 第227轮（C 项）：删除了 6 个 `WORKFLOW as *_workflow` 再导出。
 *   原常量全项目零导入（实测仅 server.mjs 两处注释提到名字）= 死数据，
 *   且其声明的"节点序列"与 pipeline 内手写 push 产生的真实 trace 已实测漂移 ⇒ 假节点声明。
 *   节点真相源 = pipeline 自身的 trace；机器可读节点声明留待「节点注册表」方案重建。
 */
export { story_to_storyboard } from './story_to_storyboard.js?v=202612292140';
export { story_to_macro } from './story_to_macro.js?v=202612292140';
export { storyboard_to_story } from './storyboard_to_story.js?v=202612292140';
export { storyboard_to_macro } from './storyboard_to_macro.js?v=202612292140';
export { macro_to_storyboard } from './macro_to_storyboard.js?v=202612292140';
export { macro_to_story } from './macro_to_story.js?v=202612292140';
// S3（17 §4.5）：剧本项两键。api 线现状声明见各文件头（后端工作流未注册，当前降级确定性核）。
export { storyboard_to_script } from './storyboard_to_script.js?v=202612292140';
export { macro_to_script } from './macro_to_script.js?v=202612292140';
