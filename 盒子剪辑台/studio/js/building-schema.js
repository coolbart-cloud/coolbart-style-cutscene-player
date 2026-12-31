// @deprecated 过期：被空间规划输出（grammar引擎terminals+trace）替代，仅作参考，将于未来版本移除
/**
 * building-schema.js — 建筑方案（Programme）类型定义与校验
 *
 * 纯数据 / 纯函数模块：不依赖浏览器、不依赖 voxel.js，无副作用。
 * Programme 是一份"建筑施工图数据"，由 building-programmer.js 生成，
 * 再由渲染层调用 building-components.js 的函数把数据落到体素方块上。
 */

/* ================ Schema 类型描述 ================ */

export const ProgrammeSchema = {
  type: 'object',
  required: ['type', 'footprint', 'floors', 'roof'],
  properties: {
    type: { enum: ['house', 'castle', 'tower', 'church', 'modern', 'custom'] },
    style: { type: 'string' },
    footprint: { type: 'object', required: ['x1', 'z1', 'x2', 'z2'] },
    floors: {
      type: 'array',
      items: {
        type: 'object',
        required: ['level', 'y_base', 'height', 'rooms', 'openings'],
        properties: {
          level: { type: 'number' },
          y_base: { type: 'number' },
          height: { type: 'number', minimum: 3, maximum: 6 },
          rooms: { type: 'array' },
          interior_walls: { type: 'array' },
          openings: { type: 'array' },
          stairs: { type: ['object', 'null'] },
        },
      },
    },
    roof: { type: 'object', required: ['type', 'height', 'material'] },
    foundation: { type: 'object' },
    materials: { type: 'object' },
    decorations: { type: 'array' },
  },
};

const ROOF_TYPES = ['flat', 'gabled', 'hip', 'pyramid', 'spire'];
const BUILDING_TYPES = ProgrammeSchema.properties.type.enum;
const DIRECTIONS = ['x+', 'x-', 'z+', 'z-'];

/* ================ 工具函数 ================ */

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/** 两个轴对齐矩形 [x,x+w)×[z,z+d) 是否相交（边界相切不算重叠） */
function roomsOverlap(a, b) {
  const ax2 = a.x + a.w, az2 = a.z + a.d;
  const bx2 = b.x + b.w, bz2 = b.z + b.d;
  return !(ax2 <= b.x || bx2 <= a.x || az2 <= b.z || bz2 <= a.z);
}

/** 开口（x,z,w,direction）所在的墙面是否为 footprint 某条边界，以及是否越界。
 * 返回 { onBoundary:boolean, outside:boolean } */
function openingLocate(o, fp) {
  const ox2 = o.x + (o.w || 1) - 1;
  const oz2 = o.z + (o.w || 1) - 1;
  // 越界检查（开口整体落在 footprint 外接矩形之外）
  const outside =
    ox2 < fp.x1 || o.x > fp.x2 || oz2 < fp.z1 || o.z > fp.z2;

  let onBoundary = false;
  if (o.direction === 'z-') {
    onBoundary = o.z === fp.z1 && ox2 >= fp.x1 && o.x <= fp.x2;
  } else if (o.direction === 'z+') {
    onBoundary = o.z === fp.z2 && ox2 >= fp.x1 && o.x <= fp.x2;
  } else if (o.direction === 'x-') {
    onBoundary = o.x === fp.x1 && oz2 >= fp.z1 && o.z <= fp.z2;
  } else if (o.direction === 'x+') {
    onBoundary = o.x === fp.x2 && oz2 >= fp.z1 && o.z <= fp.z2;
  }
  return { onBoundary, outside };
}

/* ================ validateProgramme ================ */

/**
 * 校验一份建筑方案。
 * @param {object} programme
 * @returns {{valid:boolean, errors:string[], warnings:string[]}}
 */
export function validateProgramme(programme) {
  const errors = [];
  const warnings = [];

  if (!programme || typeof programme !== 'object') {
    return { valid: false, errors: ['programme 不是对象'], warnings };
  }

  // 1. 必填顶层字段
  for (const key of ProgrammeSchema.required) {
    if (!(key in programme)) errors.push(`缺少必填字段: ${key}`);
  }
  if (errors.length) return { valid: false, errors, warnings };

  // 2. type 枚举
  if (!BUILDING_TYPES.includes(programme.type)) {
    errors.push(`type="${programme.type}" 不在枚举 ${BUILDING_TYPES.join('/')} 内`);
  }

  // 3. footprint
  const fp = programme.footprint;
  if (!fp || !isNum(fp.x1) || !isNum(fp.z1) || !isNum(fp.x2) || !isNum(fp.z2)) {
    errors.push('footprint 必须包含数值 x1/z1/x2/z2');
  } else {
    if (fp.x1 >= fp.x2) errors.push(`footprint.x1(${fp.x1}) 必须 < x2(${fp.x2})`);
    if (fp.z1 >= fp.z2) errors.push(`footprint.z1(${fp.z1}) 必须 < z2(${fp.z2})`);
  }

  // 4. floors 非空数组
  if (!Array.isArray(programme.floors) || programme.floors.length === 0) {
    errors.push('floors 必须是非空数组');
  } else {
    // 5. 每层字段
    programme.floors.forEach((fl, i) => {
      const tag = `floors[${i}]`;
      if (!isNum(fl.level)) errors.push(`${tag}.level 缺失或非数字`);
      if (!isNum(fl.y_base)) errors.push(`${tag}.y_base 缺失或非数字`);
      if (!isNum(fl.height)) {
        errors.push(`${tag}.height 缺失或非数字`);
      } else if (fl.height < 3 || fl.height > 6) {
        errors.push(`${tag}.height=${fl.height} 超出 [3,6] 范围`);
      }
      if (!Array.isArray(fl.rooms)) errors.push(`${tag}.rooms 必须是数组`);
      if (!Array.isArray(fl.openings)) errors.push(`${tag}.openings 必须是数组`);
    });

    // 楼层 y_base 不重叠（按 y_base 排序后检查）
    const sorted = [...programme.floors].sort((a, b) => a.y_base - b.y_base);
    for (let i = 1; i < sorted.length; i++) {
      const lower = sorted[i - 1];
      const upper = sorted[i];
      if (upper.y_base < lower.y_base + lower.height) {
        errors.push(
          `楼层 y_base 重叠: level=${upper.level} 的 y_base=${upper.y_base} ` +
          `早于下层 y_base+height=${lower.y_base + lower.height}`
        );
      }
    }

    // 房间不重叠（每层内两两检查）
    programme.floors.forEach((fl, i) => {
      if (!Array.isArray(fl.rooms)) return;
      for (let a = 0; a < fl.rooms.length; a++) {
        for (let b = a + 1; b < fl.rooms.length; b++) {
          if (roomsOverlap(fl.rooms[a], fl.rooms[b])) {
            errors.push(
              `floors[${i}] 房间重叠: "${fl.rooms[a].name || a}" 与 "${fl.rooms[b].name || b}"`
            );
          }
        }
      }
    });

    // 开口：越界为致命，不在边界上为警告（可能是室内开口）
    programme.floors.forEach((fl, i) => {
      if (!Array.isArray(fl.openings)) return;
      fl.openings.forEach((o, j) => {
        if (!DIRECTIONS.includes(o.direction)) {
          warnings.push(`floors[${i}].openings[${j}].direction="${o.direction}" 未知`);
        }
        if (!isNum(o.x) || !isNum(o.z)) {
          errors.push(`floors[${i}].openings[${j}] 缺少 x/z 坐标`);
          return;
        }
        if (isNum(fp.x1)) {
          const { onBoundary, outside } = openingLocate(o, fp);
          if (outside) {
            errors.push(`floors[${i}].openings[${j}] 落在 footprint 之外`);
          } else if (!onBoundary) {
            warnings.push(`floors[${i}].openings[${j}] 不在 footprint 边界墙上`);
          }
        }
      });
    });
  }

  // 6. roof
  const roof = programme.roof;
  if (!roof || typeof roof !== 'object') {
    errors.push('roof 必须是对象');
  } else {
    if (!roof.type) errors.push('roof.type 缺失');
    else if (!ROOF_TYPES.includes(roof.type)) {
      errors.push(`roof.type="${roof.type}" 不在 ${ROOF_TYPES.join('/')} 内`);
    }
    if (!isNum(roof.height)) errors.push('roof.height 缺失或非数字');
    if (roof.material === undefined || roof.material === null) {
      errors.push('roof.material 缺失');
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

/* ================ getProgrammeStats ================ */

/**
 * 估算方案规模。
 * @returns {{totalRooms:number, totalOpenings:number, totalFloors:number, estimatedBlocks:number}}
 */
export function getProgrammeStats(programme) {
  const fp = programme.footprint || { x1: 0, z1: 0, x2: 0, z2: 0 };
  const w = Math.abs(fp.x2 - fp.x1) + 1;
  const d = Math.abs(fp.z2 - fp.z1) + 1;
  const perimeter = 2 * (w + d);

  let totalRooms = 0;
  let totalOpenings = 0;
  let wallBlocks = 0;
  let floorBlocks = 0;

  for (const fl of programme.floors || []) {
    totalRooms += (fl.rooms || []).length;
    totalOpenings += (fl.openings || []).length;
    wallBlocks += perimeter * (fl.height || 0);
    floorBlocks += w * d; // 每层一块楼板
  }

  const overhang = (programme.roof && programme.roof.overhang) || 1;
  const roofW = w + 2 * overhang;
  const roofD = d + 2 * overhang;
  const roofArea = roofW * roofD;
  const roofH = (programme.roof && programme.roof.height) || 1;
  const isFlat = !programme.roof || programme.roof.type === 'flat';
  const roofVolume = isFlat ? roofArea * roofH : Math.round((roofArea * roofH) / 2);

  const estimatedBlocks = wallBlocks + floorBlocks + roofVolume;
  return {
    totalRooms,
    totalOpenings,
    totalFloors: (programme.floors || []).length,
    estimatedBlocks,
  };
}

/* ================ cloneProgramme ================ */

/** 深拷贝方案（修改副本不影响原方案）。 */
export function cloneProgramme(programme) {
  if (typeof structuredClone === 'function') return structuredClone(programme);
  return JSON.parse(JSON.stringify(programme));
}
