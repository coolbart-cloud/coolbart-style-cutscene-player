# 动作捕捉与对齐 — 算法模块说明

## 目录结构

```
js/pose-algorithm/
├── README.md              # 本说明文档
├── dwpose-detector.js     # DWPose关键点检测模块
└── pose-mapper.js         # 2D→3D姿态映射模块
```

## 模块说明

### 1. dwpose-detector.js — DWPose关键点检测模块

**职责**：调用后端DWPose API，获取并处理2D关键点数据。

**特点**：
- 纯数据处理，不依赖THREE或pose-preview
- 不依赖全局状态，所有数据通过参数传入
- 包含PnP相机位姿提取和视角定义修正

**导出函数**：

| 函数名 | 参数 | 返回值 | 说明 |
|--------|------|--------|------|
| `detectDwpose(imageData)` | base64图片数据 | `Promise<Object>` | 调用后端`/api/detect-pose-dwpose`，返回原始API结果 |
| `extractKeypoints(data)` | DWPose结果 | `Object` | 提取归一化关键点 `{head:{x,y}, neck:{x,y}, ...}` |
| `extractFlatJoints(data)` | DWPose结果 | `Object` | 提取并展平关节角度 `{waist:{x,y,z}, body:{x,y,z}, ...}` |
| `extractCameraPose(data)` | DWPose结果 | `Object` | 提取相机位姿（PnP优先），含视角定义修正 `{yaw, pitch, source}` |
| `runDwposeDetection(imageData)` | base64图片数据 | `Promise<Object>` | 完整检测流程，返回 `{raw, keypoints, flatJoints, cameraPose}` |

**视角定义修正说明**：
- DWPose粗略视角(estimate_view_angle)定义与pose-preview相反
- DWPose 90°=只看到左耳=相机在左侧=pose-preview 270°
- DWPose 270°=只看到右耳=相机在右侧=pose-preview 90°
- 转换公式：`pose-preview_angle = (360 - DWPose_angle) % 360`
- PnP视角定义与pose-preview一致，不需要取反

**调用示例**：
```javascript
import { runDwposeDetection, extractCameraPose } from './js/pose-algorithm/dwpose-detector.js';

const detection = await runDwposeDetection(imageData);
console.log(detection.keypoints);      // 14个归一化关键点
console.log(detection.flatJoints);     // 展平的关节角度
console.log(detection.cameraPose);     // {yaw, pitch, source:'pnp'|'rough'}
```

---

### 2. pose-mapper.js — 2D→3D姿态映射模块

**职责**：将DWPose 2D关键点映射为3D骨骼rotation。

**特点**：
- 纯数学函数，不依赖全局状态
- 依赖THREE（Three.js）用于四元数和向量计算
- 所有需要的数据通过参数传入（kp, character, posePreview等）

**导出函数**：

| 函数名 | 参数 | 返回值 | 说明 |
|--------|------|--------|------|
| `convertWorldToBodyAngles(angleX, angleZ, refPivot)` | DWPose前屈角, 外展角, 参考pivot | `{x, z}` | 3D参考系转换：世界坐标系→身体局部坐标系 |
| `analyticLimbDirection(kp, startKey, endKey, startPivot, endPivot, parentPivot, pp, K, cosMin, zSign)` | 关键点, 起点/终点名称, 骨骼pivot, PosePreview, 比例因子, cosθ下限, z符号 | `{cosTheta, zMag, dir}` 或 null | 分析合成核心：从2D关键点+骨骼长度约束反推3D方向 |
| `estimateK(kp, ch, pp)` | 关键点, 角色, PosePreview | `number` | 比例因子估计：通过身体躯干2D/3D长度比估计K |
| `computeHeadRotation(kp, ch)` | 关键点, 角色 | `{roll, pitch, yaw}` 或 null | 头部三维计算：roll取反修正+pitch50%补偿+yaw动态补偿 |
| `applyLimbStage2(pp, kp, fj)` | PosePreview, 关键点, 关节角度 | `{success, applied, trunkIntact}` | 第二阶段：大臂/大腿分析合成（相对body/waist），严格顺序左上臂→右上臂→左大腿→右大腿 |
| `applyLimbStage3(pp, kp, fj)` | PosePreview, 关键点, 关节角度 | `{success, applied, limbIntact}` | 第三阶段：前臂/小腿分析合成（相对大臂/大腿），含踝关节动态旋转 |

**核心算法说明**：

#### analyticLimbDirection — 分析合成算法
1. 从2D关键点计算肢体2D方向和长度
2. 通过比例因子K将2D长度转换为世界单位
3. 用`cosθ = l2dWorld/l3d`限制前后倾斜程度（避免肢体过度向前/向后）
4. 构造3D目标方向向量（xy平面来自2D方向，z分量由cosθ约束）
5. 用四元数将restDir(0,-1,0)旋转到targetDir
6. 转换为父骨骼局部坐标系的四元数

#### computeHeadRotation — 头部三维计算
- **roll取反修正**：DWPose正=向右倾斜(观众视角)，Three.js正=向左倾斜，取反
- **pitch 50%补偿**：身体后仰时头部补偿性向上抬，`headPitch = -bodyPitch * 0.5`
- **yaw动态补偿**：`headYaw = -headRollBody * 0.2`
- 所有角度都有范围钳制（roll±45°, pitch±30°, yaw±8°）

**调用示例**：
```javascript
import { analyticLimbDirection, estimateK, convertWorldToBodyAngles } from './js/pose-algorithm/pose-mapper.js';

// 估计比例因子
const K = estimateK(kp, character, posePreview);

// 分析合成：左大臂
const result = analyticLimbDirection(
  kp, 'leftShoulder', 'leftArm',
  character.leftShoulderPivot, character.leftArmPivot,
  character.bodyPivot, posePreview,
  K, 0.92, 1
);
```

---

## 调用流程（整体架构）

```
用户上传图片
    │
    ▼
dwpose-detector.js
    ├─ detectDwpose(imageData) → 后端API调用
    ├─ extractKeypoints(data) → 14个2D关键点
    ├─ extractFlatJoints(data) → 关节角度
    └─ extractCameraPose(data) → PnP相机位姿
    │
    ▼
pose-mapper.js
    ├─ 第一阶段：身体轴定位 + 土字形基准
    │   └─ computeHeadRotation(kp, ch) → 头部roll/pitch/yaw
    ├─ 第二阶段：大臂/大腿分析合成
    │   ├─ estimateK(kp, ch, pp) → 比例因子K
    │   └─ analyticLimbDirection(...) → 3D方向四元数
    ├─ 第三阶段：前臂/小腿分析合成
    │   └─ analyticLimbDirection(...) → 3D方向四元数
    └─ 坐标系转换
        └─ convertWorldToBodyAngles(...) → 世界→身体局部
    │
    ▼
3D角色预览（pose-preview.js）
    └─ 应用骨骼rotation + 相机视角
```

## 依赖关系

- **dwpose-detector.js**：无外部依赖（纯fetch API调用）
- **pose-mapper.js**：依赖 `THREE`（Three.js），路径 `../../vendor/three.module.js`
- **HTML调用方**：需要导入两个模块，并提供 `imageData`、`character`、`posePreview` 等数据

## 移植说明

移植到其他页面时：
1. 复制整个 `js/pose-algorithm/` 文件夹
2. 确保 `vendor/three.module.js` 路径正确（相对于pose-mapper.js的位置）
3. 在HTML中用 `<script type="module">` 导入模块
4. 提供后端API路由 `/api/detect-pose-dwpose`（参考 `server.mjs` 和 `dwpose_detector.py`）
5. 提供3D角色对象（含各个骨骼pivot）和PosePreview实例（含`getJointWorldPos`方法）
