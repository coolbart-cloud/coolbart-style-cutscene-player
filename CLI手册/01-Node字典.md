# 01 · Node 字典

> 读者：AI + 人类。
> 本文是 8 种节点的字段清单。
> 单一事实源指向：`js/node-registry.js`。

---

## 1. character_track

一条人物轨道。
每个角色一条轨。

| 字段 | 类型 | 说明 |
|---|---|---|
| id | string | 轨道 id（A/B/C…） |
| color | string | 轨头色块颜色 |
| position | {x, z} | 角色出生点（Y 固定 15） |

---

## 2. action

一个动作节点。
拖进时间线就产生一条。

| 字段 | 类型 | 说明 |
|---|---|---|
| type | string | 动作类型（walk/run/jump/idle…） |
| startTime | number | 开始时间（秒） |
| duration | number | 持续时长（秒） |
| position | {x, z} | 发生位置 |
| facing | number | 朝向角度（度） |
| endPosition | {x, z} | 移动终点（仅移动动作） |
| endFacing | number | 终点朝向（仅移动动作） |

---

## 3. camera_cut

硬切镜头。
瞬切到指定构图，无过渡。

| 字段 | 类型 | 说明 |
|---|---|---|
| time | number | 镜头开始时间（秒） |
| shotType | string | 景别（见 10-镜头字段速查） |
| subject | string | 拍谁：center / A / B |
| anchor | string | 锚点部位 |
| lens | string | 焦段 |
| support | string | 器械 |
| relation | string | 角色关系 |
| azimuth | number | 方位角（度） |
| distance | number | 距离（格） |
| elevation | number | 俯仰角（度） |

---

## 4. camera_rig

运镜轨迹。
相机做一条运动路径。

| 字段 | 类型 | 说明 |
|---|---|---|
| time | number | 开始时间（秒） |
| duration | number | 持续时长（秒） |
| rig | string | 运镜类型（见 10-镜头字段速查） |
| subject | string | 围绕谁 |
| anchor | string | 锚点 |
| lens | string | 焦段 |
| support | string | 器械 |
| amp | number | 幅度（-1 ~ 1） |

---

## 5. camera_converge

汇流镜头。
多人物靠近时拍同框全景。

| 字段 | 类型 | 说明 |
|---|---|---|
| time | number | 开始时间（秒） |
| group | string[] | 框进哪些角色 |
| radius | number | 汇流半径（格，默认 8） |
| heightBias | number | 群体中心高度偏置（格） |
| lens | string | 焦段 |
| support | string | 器械 |

---

## 6. camera_move

相机空间运动。
相机从 A 点开到 B 点。

| 字段 | 类型 | 说明 |
|---|---|---|
| time | number | 开始时间（秒） |
| duration | number | 持续时长（秒） |
| moveType | string | move / orbit / follow |
| target | string | 跟随谁 |
| lens | string | 焦段 |
| support | string | 器械 |

---

## 7. subtitle

一句对白。

| 字段 | 类型 | 说明 |
|---|---|---|
| time | number | 出现时间（秒） |
| speaker | string | 说话人 |
| text | string | 对白内容 |

---

## 8. dependency_edge

依赖边。
A 完成后延迟 N 秒触发 B。

| 字段 | 类型 | 说明 |
|---|---|---|
| from | string | 源节点 id |
| to | string | 目标节点 id |
| delay | number | 延迟秒数 |
| mode | string | onStart / onComplete |

---

## 9. 节点 × 模块可见性

| 节点 | ① 左边栏 | ② 拼接视图 | ③ 主画面 | ④ A框 | ⑤ B框 | ⑥ 小地图 | +1 汇流图 |
|---|---|---|---|---|---|---|---|
| character_track | ✏️ | 👁 | 👁 | 👁 | 👁 | 👁 | 👁 |
| action | 👁 | ✏️ | 👁 | 👁 | 👁 | ✏️ | ✏️ |
| camera_cut | ✏️ | ✏️ | 👁 | 👁 | 👁 | — | ✏️ |
| camera_rig | ✏️ | ✏️ | 👁 | 👁 | 👁 | — | ✏️ |
| camera_converge | ✏️ | ✏️ | 👁 | 👁 | 👁 | — | ✏️ |
| camera_move | ✏️ | ✏️ | 👁 | 👁 | 👁 | — | — |
| subtitle | ✏️ | ✏️ | 👁 | 👁 | — | — | ✏️ |
| dependency_edge | — | — | — | — | — | — | ✏️ |

图例：✏️ = 可改，👁 = 只读可见，— = 不可见。
