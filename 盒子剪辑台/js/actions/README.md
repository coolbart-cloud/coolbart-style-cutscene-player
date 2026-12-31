# 动作库模块化说明

> 本轮将 22 个角色动作从 `characters.js` 的巨型 switch-case 中拆解为**独立动作模块文件**，并建立统一调用接口（动作注册表）。

## 一、现状（改造前）

动作库原本**硬编码**在两个文件里：
- `animation-engine.js`：动作分类表（5 大类 + 22 动作映射）
- `characters.js`：22 个动作的**姿态数据**（约 710 行的 `switch-case`，每个 `case` 里的关节旋转计算）

## 二、改造后（动作模块化）

新增 `js/actions/` 目录，**22 个动作各一个独立文件**：

```
js/actions/
├── action-registry.js    # 动作注册表（统一调用接口）
├── _context.js           # 共享辅助（elerp/ease/finishToIdle/jumpBaseY）
├── idle.js               # 待机（移动类）
├── walking.js            # 行走（移动类）
├── running.js            # 跑步（移动类）
├── sitting.js            # 坐下（姿态类）
├── standing.js           # 站起（姿态类）
├── waving.js             # 挥手（社交类）
├── pointing.js           # 指向（社交类）
├── bowing.js             # 鞠躬（社交类）
├── nodding.js            # 点头（社交类）
├── shaking_head.js       # 摇头（社交类）
├── looking_around.js     # 环顾（社交类）
├── shrugging.js          # 耸肩（社交类）
├── cheering.js           # 欢呼（情绪类）
├── stretching.js         # 拉伸（情绪类）
├── attacking.js          # 攻击（战斗类）
├── kicking.js            # 踢腿（战斗类）
├── uppercutting.js       # 上勾拳（战斗类）
├── casting.js            # 施法（战斗类）
├── jumping.js            # 跳跃（战斗类）
├── hit.js                # 受击（战斗类）
├── dodge.js              # 闪避（战斗类）
└── backstepping.js       # 后撤步（战斗类）
```

## 三、统一调用接口（动作注册表）

每个动作模块导出统一结构：

```js
export const id = 'waving';            // 动作唯一标识（与 this.state 完全一致）
export const category = 'social';      // 所属分类
export function update(ctx, dt) { ... } // 每帧姿态更新，直接读写 ctx 的关节 pivot
```

注册表提供：

| 接口 | 说明 |
|---|---|
| `getAction(id)` | 按名取动作模块 |
| `dispatch(state, ctx, dt)` | 按 state 分派一帧动作（characters.js 原 switch-case 精简为此一行） |
| `list(category?)` | 枚举动作模块（可分类筛选） |
| `ids()` | 全部动作 id 列表 |
| `categories()` | 全部分类列表 |
| `stats()` | 规模统计 |

## 四、接入方式（符合现有架构，零破坏）

`characters.js` 的 `update()` 里，原来的 710 行 switch-case 替换为一行：

```js
// 原：switch (this.state) { case 'idle': ... 22 个 case }
// 现：
dispatchAction(this.state, this, dt);
```

关键设计保证**行为完全等价、可重入**：
1. `update(ctx, dt)` 是纯副作用函数，直接写 `ctx.*Pivot`，无模块级状态
2. 所有时间进度（walkPhase/attackElapsed 等）仍在 `ctx` 上，`_backupAnimationState` 无需改动
3. crossfade 临时切 state、混合空间跑 idle 通道，都通过同一个 `applyCurrentPose()` 间接分派，机制不变

## 五、为什么这样拆（而非 JSON 数据）

22 个动作是**程序化每帧计算**的（相位累加、分阶段 `_elerp` 插值、条件分支、位移、状态切换），不是可序列化的静态姿态数据。因此正确的拆法是「每个动作一个 `.js` 模块」，而非「JSON 数据文件」。

## 六、意义（为后续扩展铺路）

1. **动作库成为可独立增删的资产**：新增动作 = 新增一个 `js/actions/xxx.js` + 在注册表 import 一行，无需改动 characters.js 主体
2. **为外部动作导入转换器提供落地格式**：BVH/FBX/MMD/图片识别的动作，转换后输出为 `{ id, category, update(ctx, dt) }` 模块即可接入
3. **与镜头标签体系（shot-tag-system.js）形成一致的"独立数据模块"架构**

## 七、验证结果

- 语法检查：全部文件通过
- 注册表一致性：22 动作 id 与动画引擎分类映射 100% 一致（9/9）
- 端到端实测（headless 浏览器）：页面加载、动作驱动、一次性动作回 idle、战斗动作（20/20）
- 回归：镜头标签唯一性 18/18、集成 22/22 未受影响
