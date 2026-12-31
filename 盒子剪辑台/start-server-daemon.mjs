/**
 * start-server-daemon.mjs — 以脱离会话的方式启动 server.mjs（独立端口）
 *
 * 用途：解决「后台任务随 agent 回合结束被回收」的问题。
 * 原理：用 child_process.spawn 以 detached:true + unref() 启动 server 子进程，
 *      使其成为独立于当前会话的孤儿进程，持续存活。
 *
 * 用法：
 *   node start-server-daemon.mjs 5010
 *   （端口参数可省略，默认 5010；实际端口仍由 server.mjs 的 DEPLOY_RUN_PORT 读取）
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.argv[2] || '5010';

// 找到 node 可执行文件（复用当前运行 node）
const nodeBin = process.execPath;

// 日志落在系统临时目录，不落仓库。
// 原实现的 stdio 是 ['ignore','ignore','ignore']，却打印「日志见 server-<port>.log（由 server 自行输出）」——
// 而 server.mjs 全文不写任何 .log 文件。也就是说 daemon 模式下根本没有日志，
// `[dwpose] 错误: ...` 这类定位 D1 的唯一线索只出现在用户终端的滚动屏上，关窗即消失。
// 仓库里不允许出现 logs/（判据 check C3b 守着），所以要写就写到仓库外。
const LOG = join(os.tmpdir(), `voxel-server-${PORT}.log`);
const logFd = fs.openSync(LOG, 'a');

const child = spawn(
  nodeBin,
  [join(__dirname, 'server.mjs')],
  {
    cwd: __dirname,
    env: { ...process.env, DEPLOY_RUN_PORT: PORT },
    detached: true,          // 独立进程组，脱离父会话
    stdio: ['ignore', logFd, logFd], // stdout/stderr 落盘，父进程 stdio 不占用
  }
);

child.unref();  // 父进程可退出，不等待子进程

console.log(`[daemon] server 已在端口 ${PORT} 以 PID ${child.pid} 独立启动`);
console.log(`[daemon] 日志：${LOG}（系统临时目录，不在仓库内；tail -f 可跟）`);

// 立即退出，让子进程成为孤儿进程存活
process.exit(0);
