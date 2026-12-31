/**
 * sixway-lib-gl.cjs — WebGL 探针库（第220轮起 = 主库的薄包装）
 *
 * ★ 历史与缺陷（第220轮实测）：
 *   本文件原为 sixway-lib.cjs 的**拷贝**，只把 spawn 参数换成软件渲染
 *   （headless Edge 默认无 WebGL，需 `--use-angle=swiftshader` 等）。
 *   拷贝造成的漂移（diff 实测：主库独有 142 行，本文件独有 3 行）：
 *     - 缺 `purgeStaleProfiles` / `rmrfShallow`（主库第176轮的泄漏治本）
 *     - 缺 `reload()`（主库第153轮新增，用于「改完代码后强制重载页面」）
 *   ⇒ 21 个引用本文件的探针既无清理兜底，也无法强制重载。
 *
 * ★ 第220轮·治本：改为**转发主库**，只传 `{ webgl:true }`：
 *   - 只有一份 boot 实现，不再漂移；
 *   - WebGL 探针同样获得 purgeStaleProfiles 兜底与 reload()；
 *   - profile 名由主库统一固定为 `edge-libgl-<port>`（不累积，见主库 boot 注释）。
 *
 * 用法不变：`const L = require('./sixway-lib-gl.cjs'); const cx = await L.boot(9401);`
 */
const L = require('./sixway-lib.cjs');

module.exports = {
  boot: (cdpPort) => L.boot(cdpPort, { webgl: true, profileTag: 'libgl' }),
  SANDBOX: L.SANDBOX,
  EDGE: L.EDGE,
  URL: L.URL,
  sleep: L.sleep,
  purgeStaleProfiles: L.purgeStaleProfiles,
  rmrfShallow: L.rmrfShallow,
};
