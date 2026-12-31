/**
 * js/ai-builder-server.js — AI 建筑生成（路径C：LLM 直连）服务端模块
 *
 * 从 server.mjs 外置的第三条独立建筑生成管线：
 *   POST /api/generate-building → handleGenerateBuilding → DeepSeek LLM
 *
 * 本模块自包含：LLM 配置 / DirectLLMClient / getLLMClient / readBody /
 * sendJSON / AI_BUILDER_SYS_PROMPT / handleGenerateBuilding 全部在此，
 * 不依赖 server.mjs 中的任何变量（约定同 server-grammar.mjs：自带同名内部工具）。
 *
 * 迁移来源：server.mjs 第 187-401 行（AI_BUILDER_SYS_PROMPT 63 行 +
 * handleGenerateBuilding 约 150 行）。原代码在 server.mjs 中保留为
 * handleGenerateBuildingLegacy 并标记 @deprecated，仅作参考。
 *
 * Node ESM；package.json type=module。
 */

import { resolveLLMConfig, getPublicLLMConfig } from '../../lib/llm-config.mjs?v=202612292140';
import { requestLLMOnce } from '../../lib/llm-http.mjs?v=202612292140';

// ============ LLM 配置/客户端统一复用 lib/llm-config.mjs + lib/llm-http.mjs ============
// 不再维护本模块私有的 endpoint/model 默认值或独立 HTTP 实现。
class DirectLLMClient {
  constructor() { this.name = 'direct-http'; }

  async invoke(messages, options = {}) {
    const cfg = resolveLLMConfig();
    const model = options.model || cfg.model;
    const temperature = options.temperature ?? cfg.temperature ?? 0.3;
    const payload = JSON.stringify({
      model, messages, temperature,
      max_tokens: options.max_tokens || cfg.maxTokens,
    });
    return requestLLMOnce({
      endpoint: cfg.endpoint,
      apiKey: cfg.apiKey,
      payload,
      timeoutMs: cfg.timeoutMs,
      connectTimeoutMs: cfg.connectTimeoutMs,
      model,
    });
  }
}

async function getLLMClient() {
  if (!resolveLLMConfig().apiKey) return null;
  return DirectLLMClient;
}

/** 兼容 server.mjs 的同步调用：配置由统一真源持久化，这里返回脱敏当前值即可。 */
export function updateLLMConfig() {
  return getPublicLLMConfig();
}

export function getAIBuilderLLMConfig() {
  return getPublicLLMConfig();
}

// ============ 内部 HTTP 工具 ============
function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

async function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

// ============ AI 建筑生成系统提示词 ============
const AI_BUILDER_SYS_PROMPT = `You are a Minecraft voxel structure architect. You design and build detailed, structurally sound, aesthetically pleasing buildings.

# OUTPUT PROCESS (two parts)
1. First, write 2-3 sentences describing your design approach: building type, key structural features, material palette, and layout. This helps you plan before building.
2. Then output EXACTLY one JSON object with the building data. The JSON is the only part that will be parsed — the design text is for your planning only.

# COORDINATE SYSTEM
- X = width (east-west), Y = height (up), Z = depth (north-south)
- Origin (0,0,0) = bottom-front-left corner. Ground floor = Y=0.
- ALL coordinates MUST be non-negative integers within the user-specified max dimensions.
- For "fill": toX/toY/toZ MUST be >= x/y/z. The region includes both endpoints.

# OUTPUT FORMAT (strict — deviation causes parse failure)
{"structures":[{"block":"minecraft:oak_planks","type":"fill","x":0,"y":0,"z":0,"toX":4,"toY":0,"toZ":4},{"block":"minecraft:oak_door","type":"setblock","x":2,"y":1,"z":0}]}

# SCALE DIMENSIONS (build to USE the space — not a tiny corner)
- tiny:   max 6x5x6,   50-300 blocks,    max 15 entries
- small:  max 12x10x12, 300-1500 blocks,  max 25 entries
- medium: max 22x16x22, 1500-6000 blocks, max 40 entries, 2+ rooms, 1+ floor
- large:  max 36x26x36, 6000-25000 blocks, max 60 entries, 4+ rooms, 2+ floors, corridors
- huge:   max 55x40x55, 25000-80000 blocks, max 100 entries, multiple wings/towers, courtyard, 3+ floors

# ARCHITECTURAL TEMPLATES (reference if user description matches)
- **Castle/Fortress**: outer curtain wall WITH arrow slit openings, 4 corner towers, central keep, gatehouse, inner courtyard. Use stone/cobblestone/stone_bricks.
- **Church/Cathedral**: long nave, transept arms, bell tower, apse, stained glass windows, steep roof. Use stone/stone_bricks/glass/quartz_block.
- **House/Cottage**: rectangular footprint, exterior walls with window openings, pitched roof, door, windows, chimney. Use wood planks/logs/cobblestone/glass.
- **Tower/Keep**: square footprint, multiple floors, windows, crenellated top, entrance. Use stone/cobblestone/glass.
- **Modern building**: flat roof, large glass windows, clean lines. Use concrete/stone/glass/iron_block.

# INTEGRITY RULES
1. Always include a full floor at Y=0 covering the building footprint.
2. Exterior walls go from Y=1 to near max Y. Roof at the top.
3. Include at least 1 door and windows (glass blocks).
4. For medium+: interior walls, floors, stairs, furniture.
5. Use appropriate materials.
6. Gravity blocks must be supported.
7. No floating structures.
8. NEVER build a solid box: interior MUST have empty space.
9. Walls MUST have openings (windows, doors).
10. Decoration is REQUIRED: windows (glass), doors (oak_door), torches (torch).

# BLOCK NAMES (use these exact minecraft: IDs)
Stone: minecraft:stone, minecraft:cobblestone, minecraft:stone_bricks, minecraft:mossy_stone_bricks, minecraft:deepslate, minecraft:blackstone, minecraft:basalt
Wood planks: minecraft:oak_planks, minecraft:spruce_planks, minecraft:birch_planks, minecraft:jungle_planks, minecraft:acacia_planks, minecraft:dark_oak_planks
Wood logs: minecraft:oak_log, minecraft:spruce_log, minecraft:birch_log
Wood parts: minecraft:oak_fence, minecraft:oak_door, minecraft:oak_trapdoor, minecraft:oak_stairs, minecraft:oak_slab
Building: minecraft:glass, minecraft:obsidian, minecraft:crafting_table, minecraft:bookshelf, minecraft:furnace, minecraft:chest
Mineral: minecraft:iron_block, minecraft:gold_block, minecraft:diamond_block, minecraft:emerald_block, minecraft:lapis_block, minecraft:redstone_block, minecraft:coal_block, minecraft:copper_block
Wool: minecraft:white_wool, minecraft:red_wool, minecraft:blue_wool, minecraft:green_wool, minecraft:yellow_wool, minecraft:black_wool
Natural: minecraft:grass_block, minecraft:dirt, minecraft:sand, minecraft:gravel, minecraft:clay, minecraft:terracotta, minecraft:glowstone, minecraft:netherrack, minecraft:end_stone, minecraft:quartz_block, minecraft:prismarine, minecraft:amethyst_block, minecraft:mud_bricks, minecraft:soul_sand, minecraft:bone_block, minecraft:moss_block, minecraft:sponge
Decoration: minecraft:brick, minecraft:water, minecraft:leaves, minecraft:torch, minecraft:ladder

# EFFICIENCY
- Use LARGEST possible fill regions. Each wall = ONE fill.
- setblock ONLY for: doors, torches, key furniture.
- CONSTRUCTION SEQUENCE: floor slab → exterior wall frame (with openings) → interior structure → roof → decoration (setblock)
- NEVER make solid walls without openings. NEVER fill interior with solid blocks.

# CRITICAL FORMAT REMINDERS
- JSON object starts with { and ends with }.
- Design text comes BEFORE the JSON.
- No trailing commas. All numbers are integers.
- "type" must be "fill" or "setblock". For fill, include toX, toY, toZ.`;

// ============ AI 建筑生成（路径C：LLM 直连） ============
export async function handleGenerateBuilding(req, res) {
  let body;
  try { body = await readBody(req); }
  catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

  const { description, model, scale, maxSize } = body;
  if (!description || typeof description !== 'string' || !description.trim()) {
    return sendJSON(res, 400, { error: 'description required' });
  }
  const requestModel = (model && typeof model === 'string' && model.length < 64) ? model : resolveLLMConfig().model;

  const scaleName = scale || 'medium';
  const scaleLabels = { tiny:'微型(6x5x6)', small:'小型(12x10x12)', medium:'中型(22x16x22)', large:'大型(36x26x36)', huge:'巨型(55x40x55)' };
  const scaleLabel = scaleLabels[scaleName] || scaleLabels.medium;
  const mx = (maxSize && maxSize.x) || 22;
  const my = (maxSize && maxSize.y) || 16;
  const mz = (maxSize && maxSize.z) || 22;

  const Client = await getLLMClient();
  if (!Client) {
    return sendJSON(res, 503, { error: 'LLM不可用，请配置API Key' });
  }

  const maxEntriesMap = { tiny: 15, small: 25, medium: 40, large: 60, huge: 80 };
  const maxEntries = maxEntriesMap[scaleName] || 40;
  const userPrompt = 'SCALE: ' + scaleName + ' (' + scaleLabel + '). Max dimensions: X<=' + mx + ', Y<=' + my + ', Z<=' + mz + '. Max entries: ' + maxEntries + '.\n\nFirst describe your design approach in 2-3 sentences, then output the JSON.\n\nBuild this structure: ' + description.trim();

  const MAX_ATTEMPTS = 3;
  let lastError = '';
  let lastRaw = '';
  let attempts = 0;
  let data = null;
  const overallT0 = Date.now();

  for (attempts = 0; attempts < MAX_ATTEMPTS; attempts++) {
    try {
      const client = new Client();
      let messages;
      if (attempts === 0) {
        messages = [
          { role: 'system', content: AI_BUILDER_SYS_PROMPT },
          { role: 'user', content: userPrompt },
        ];
      } else {
        const feedback = '\n\n=== PREVIOUS ATTEMPT FAILED ===\n'
          + 'Error: ' + lastError + '\n'
          + 'Fix: Output valid JSON with structures array. Use fill for walls/floors, setblock for doors/torches/glass. Include openings in walls.\n'
          + '=== ORIGINAL REQUEST ===\n' + userPrompt;
        messages = [
          { role: 'system', content: AI_BUILDER_SYS_PROMPT },
          { role: 'user', content: feedback },
        ];
      }

      console.log('[AI-Builder] attempt ' + (attempts + 1) + '/' + MAX_ATTEMPTS + ' scale=' + scaleName);

      const maxTokensMap = { tiny: 4096, small: 4096, medium: 6144, large: 8192, huge: 12288 };
      const resp = await client.invoke(messages, {
        model: requestModel,
        temperature: attempts === 0 ? 0.4 : 0.2,
        max_tokens: maxTokensMap[scaleName] || 6144,
      });

      const raw = (resp && resp.content) || '';
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) { lastError = 'AI未返回有效JSON'; lastRaw = raw; continue; }

      let parsed;
      try { parsed = JSON.parse(jsonMatch[0]); }
      catch (e) { lastError = 'JSON解析失败: ' + e.message; lastRaw = raw; continue; }

      if (!parsed.structures || !Array.isArray(parsed.structures) || parsed.structures.length === 0) {
        lastError = '缺少structures数组'; lastRaw = raw; continue;
      }

      // 校验
      let validCount = 0;
      for (const s of parsed.structures) {
        if (!s || typeof s !== 'object' || !s.block) continue;
        const x = Math.floor(Number(s.x) || 0), y = Math.floor(Number(s.y) || 0), z = Math.floor(Number(s.z) || 0);
        if (x < 0 || y < 0 || z < 0 || x >= mx || y >= my || z >= mz) continue;
        validCount++;
      }
      if (validCount === 0) { lastError = '所有指令均无效'; lastRaw = raw; continue; }

      data = parsed;
      console.log('[AI-Builder] SUCCESS attempt ' + (attempts + 1) + ': ' + validCount + ' valid entries');
      break;
    } catch (e) {
      lastError = '调用异常: ' + e.message;
      console.error('[AI-Builder] error:', e.message);
      continue;
    }
  }

  if (!data) {
    return sendJSON(res, 502, { error: 'AI生成失败（已重试' + attempts + '次）: ' + lastError, attempts });
  }

  // 钳制过滤
  const clamped = [];
  for (const s of data.structures) {
    if (!s || !s.block) continue;
    const type = s.type === 'fill' ? 'fill' : 'setblock';
    let x = Math.max(0, Math.floor(Number(s.x) || 0));
    let y = Math.max(0, Math.floor(Number(s.y) || 0));
    let z = Math.max(0, Math.floor(Number(s.z) || 0));
    if (x >= mx || y >= my || z >= mz) continue;
    if (type === 'fill') {
      let tx = Math.min(mx - 1, Math.max(x, Math.floor(Number(s.toX) || x)));
      let ty = Math.min(my - 1, Math.max(y, Math.floor(Number(s.toY) || y)));
      let tz = Math.min(mz - 1, Math.max(z, Math.floor(Number(s.toZ) || z)));
      clamped.push({ block: s.block, type: 'fill', x, y, z, toX: tx, toY: ty, toZ: tz });
    } else {
      clamped.push({ block: s.block, type: 'setblock', x, y, z });
    }
  }
  data.structures = clamped;

  // 统计
  let blockCount = 0, fillCount = 0, setblockCount = 0;
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1, minZ = Infinity, maxZ = -1;
  for (const s of data.structures) {
    const x = Number(s.x) || 0, y = Number(s.y) || 0, z = Number(s.z) || 0;
    if (s.type === 'fill') {
      fillCount++;
      const tx = Number(s.toX) || x, ty = Number(s.toY) || y, tz = Number(s.toZ) || z;
      blockCount += Math.max(0, tx - x + 1) * Math.max(0, ty - y + 1) * Math.max(0, tz - z + 1);
      minX = Math.min(minX, x); maxX = Math.max(maxX, tx);
      minY = Math.min(minY, y); maxY = Math.max(maxY, ty);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, tz);
    } else {
      setblockCount++; blockCount++;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
  }

  const stats = {
    width: maxX >= minX ? maxX - minX + 1 : 0,
    height: maxY >= minY ? maxY - minY + 1 : 0,
    depth: maxZ >= minZ ? maxZ - minZ + 1 : 0,
    blockCount, fillCount, setblockCount,
    attempts: attempts + 1, scale: scaleName,
    elapsedSec: parseFloat(((Date.now() - overallT0) / 1000).toFixed(1)),
  };

  return sendJSON(res, 200, { structures: data.structures, stats, model: requestModel, attempts: attempts + 1 });
}

export { AI_BUILDER_SYS_PROMPT };
