# vendor/ 第三方依赖目录

> **目录定位**：项目第三方依赖的本地存放目录。当前目录内只有一个文件——本地化的 Three.js。

---

## 文件清单

| 文件 | 版本 | 大小 | 说明 |
|------|------|------|------|
| `three.module.js` | **Three.js r160**（文件头 `REVISION = '160'`，Copyright 2010-2023 Three.js Authors，MIT 许可） | 约 **1.27 MB**（1,272,972 B） | 自包含 ESM/UMD bundle，零外部依赖 |

## 被谁引用

- **唯一引用方式是 `index.html` 的 importmap**（第 8–14 行）：把裸说明符 `"three"` 映射到 `./vendor/three.module.js`。
- 之后 8 个存活业务模块以 `import * as THREE from 'three'` 引用它：`game.js`、`voxel.js`、`characters.js`、`cinematic.js`、`particles.js`、`studio.js`、`animals.js`（孤岛）、`playback-test.js`（孤岛测试）。
- 项目 `package.json` **零 npm 依赖**——Three.js 不走 node_modules，完全靠这个本地副本。

---

## ⚠️ 重要部署警告

**此目录被 `.gitignore` 忽略**（`.gitignore` 第 11 行 `/vendor`）。

这意味着：**1.27 MB 的 `three.module.js` 不进 Git 版本库。** 任何新环境 clone 本仓库后，如果不手动放置 `vendor/three.module.js`（r160），浏览器加载时 importmap 解析失败，**整个页面将白屏**（不只是 3D，而是 `game.js` 整条模块链都起不来）。

首次部署/换机时必须：

1. 获取 Three.js **r160** 的 `three.module.js`；
2. 放到本目录，路径为 `vendor/three.module.js`；
3. 确认 `index.html` 的 importmap 指向该文件，再启动 `node server.mjs`。

> 替代方案（本次未实施）：改为 npm 依赖 + lockfile，并在 `package.json` 补 scripts。当前项目刻意保持零依赖，故采用 vendor 本地化。
