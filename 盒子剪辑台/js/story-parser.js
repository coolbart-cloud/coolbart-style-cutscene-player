/**
 * [文件状态: 孤岛/已过时] 标识日期:2026-09-17
 * 实际内容: 早期关键词驱动的中文故事→表单解析器
 * 孤岛原因: 全项目零import引用；其依赖的旧表单UI已不存在；功能已被translation-engine.js+dynamic-prompt-engine.js的LLM驱动方案完全取代
 * 历史背景: 项目早期无LLM时的规则驱动解析方案，通过关键词匹配提取角色/动作/场景
 * 建议处理: 保留备查；不建议继续维护，新功能应基于translation-engine
 * 风险: 无（不影响现有功能）
 *
 * ★ 第217轮·补充警告（不改内容，只标事实）：
 *   本文件的 ACTION_KEYWORDS（下方 ~:34）使用**旧动作 schema**，其中 4 个动作名
 *   在当前 31 个合法动作中**不存在**：`defend` / `talk_to` / `trade` / `fight`（实测确认）。
 *   这是旧设计的遗留，**不是笔误**——当前 schema 里 `trade` 等并无对应动作，
 *   强行映射会伪造语义（表面修正），故按「保留备查」决策**保持原样**。
 *   ★ 纪律：禁止从本文件复制动作词表；合法动作以 js/node-registry.js 的 ACTION_TYPE_KEYS 为准。
 *   ★ 守卫：`._verify/r217-lexicon-guard.mjs` 断言本文件保持零引用（被引用即报警）。
 */
/**
 * Story Parser - 故事解析器
 * 从故事文本中提取元素并生成动画时间线
 */

// 关键词映射
const CHARACTER_KEYWORDS = {
  hero: ['英雄', '勇士', '战士', '骑士', '主角'],
  villager: ['村民', '农夫', '居民', '百姓'],
  guard: ['守卫', '士兵', '卫士', '巡逻兵'],
  merchant: ['商人', '旅人', '行商', '贩子'],
  wizard: ['法师', '巫师', '魔法师', '术士'],
  king: ['国王', '君主', '王者', '皇帝'],
};

const STRUCTURE_KEYWORDS = {
  castle: ['城堡', '要塞', '城池', '王城'],
  house: ['房屋', '小屋', '房子', '民居'],
  village: ['村庄', '村落', '村子', '部落'],
  forest: ['森林', '树林', '林地', '丛林'],
  bridge: ['桥梁', '桥', '大桥'],
  tower: ['塔楼', '高塔', '塔', '瞭望塔'],
  camp: ['营地', '营帐', '帐篷', '露营'],
};

const ACTION_KEYWORDS = {
  walk: ['走', '行走', '前进', '移动', '前往', '走向'],
  wave: ['挥手', '招手', '打招呼'],
  attack: ['攻击', '战斗', '砍', '刺', '打击'],
  defend: ['防御', '防守', '抵挡', '格挡'],
  cast: ['施法', '魔法', '施展', '释放'],
  sit: ['坐下', '休息', '坐'],
  jump: ['跳跃', '跳', '跃起'],
  look_at: ['看', '注视', '观察', '凝视'],
  talk_to: ['对话', '交谈', '说话', '聊天'],
  trade: ['交易', '买卖', '交换'],
  fight: ['战斗', '打架', '搏斗', '决斗'],
};

const WEATHER_KEYWORDS = {
  day: ['白天', '晴天', '清晨', '早晨', '上午'],
  sunset: ['黄昏', '傍晚', '日落', '夕阳'],
  night: ['夜晚', '晚上', '黑夜', '深夜', '午夜'],
  fog: ['雾', '迷雾', '大雾', '雾气'],
};

/**
 * 从故事文本中提取角色
 */
function extractCharacters(text) {
  const characters = [];
  const foundNames = new Set();

  // 提取带"角色名"模式的名称
  const namePatterns = [
    /([^\s，。！？]{2,4})(?:英雄|勇士|战士|骑士|村民|守卫|商人|法师|国王)/g,
    /(?:英雄|勇士|战士|骑士|村民|守卫|商人|法师|国王)(?:叫做|名为|叫)\s*([^\s，。！？]{2,4})/g,
  ];

  for (const pattern of namePatterns) {
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const name = match[1];
      if (name && !foundNames.has(name)) {
        foundNames.add(name);
        // 确定角色类型
        let skin = 'hero';
        for (const [type, keywords] of Object.entries(CHARACTER_KEYWORDS)) {
          if (keywords.some(k => text.includes(name + k) || text.includes(k + name))) {
            skin = type;
            break;
          }
        }
        characters.push({ id: name, skin, name });
      }
    }
  }

  // 如果没有找到具体名称，根据关键词生成默认角色
  if (characters.length === 0) {
    for (const [skin, keywords] of Object.entries(CHARACTER_KEYWORDS)) {
      for (const keyword of keywords) {
        if (text.includes(keyword)) {
          const id = `${skin}_${characters.length}`;
          characters.push({ id, skin, name: keyword });
          break;
        }
      }
    }
  }

  return characters.slice(0, 5); // 最多5个角色
}

/**
 * 从故事文本中提取建筑/场景
 */
function extractStructures(text) {
  const structures = [];
  const found = new Set();

  for (const [type, keywords] of Object.entries(STRUCTURE_KEYWORDS)) {
    for (const keyword of keywords) {
      if (text.includes(keyword) && !found.has(type)) {
        found.add(type);
        structures.push({
          type,
          position: `${structures.length * 30 - 30},0,0`,
          time: structures.length * 2,
        });
        break;
      }
    }
  }

  return structures.slice(0, 4); // 最多4个建筑
}

/**
 * 从故事文本中提取动作
 */
function extractActions(text, characters) {
  const actions = [];
  let time = 3; // 从3秒开始

  for (const char of characters) {
    for (const [actionType, keywords] of Object.entries(ACTION_KEYWORDS)) {
      for (const keyword of keywords) {
        const pattern = new RegExp(`${char.name}[^。！？]*${keyword}|${keyword}[^。！？]*${char.name}`);
        if (pattern.test(text)) {
          actions.push({
            characterId: char.id,
            actionType,
            time,
            params: actionType === 'walk' ? '10,0,0' : (actionType === 'look_at' || actionType === 'talk_to' ? characters[0].id : ''),
          });
          time += 2;
          break;
        }
      }
    }
  }

  return actions.slice(0, 8); // 最多8个动作
}

/**
 * 从故事文本中提取对话
 */
function extractDialogue(text) {
  const subtitles = [];
  
  // 提取引号内的对话
  const dialoguePatterns = [
    /["""]([^"""]+)["""]\s*([^，。！？]*?)说/g,
    /([^，。！？]*?)说\s*["""]([^"""]+)["""]/g,
    /["""]([^"""]+)["""]/g,
  ];

  let time = 5;
  for (const pattern of dialoguePatterns) {
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const dialogue = match[1] || match[2];
      const speaker = match[2] || match[1] || '旁白';
      if (dialogue && dialogue.length > 2) {
        subtitles.push({
          speaker: speaker.trim() || '旁白',
          text: dialogue.trim(),
          time,
          duration: Math.max(2, Math.min(5, dialogue.length / 5)),
        });
        time += 3;
      }
    }
  }

  return subtitles.slice(0, 6); // 最多6条对话
}

/**
 * 从故事文本中提取天气/时间
 */
function extractWeather(text) {
  for (const [weather, keywords] of Object.entries(WEATHER_KEYWORDS)) {
    for (const keyword of keywords) {
      if (text.includes(keyword)) {
        return weather;
      }
    }
  }
  return 'day';
}

/**
 * 解析故事文本并生成表单数据
 */
export function parseStory(text) {
  if (!text || typeof text !== 'string') {
    return null;
  }

  const characters = extractCharacters(text);
  const structures = extractStructures(text);
  const actions = extractActions(text, characters);
  const subtitles = extractDialogue(text);
  const weather = extractWeather(text);

  // 生成场景名称
  let sceneName = '我的故事';
  const namePatterns = [/《([^》]+)》/, /故事[：:]\s*([^\n]+)/, /^(.{2,10})/];
  for (const pattern of namePatterns) {
    const match = text.match(pattern);
    if (match) {
      sceneName = match[1] || match[0];
      break;
    }
  }

  return {
    sceneName: sceneName.slice(0, 20),
    weatherType: weather,
    characters,
    structures,
    actions,
    subtitles,
  };
}

/**
 * 将解析结果填充到表单
 */
export function fillFormFromStory(parsedData) {
  if (!parsedData) return;

  // 设置场景名称
  const sceneNameInput = document.getElementById('sceneName');
  if (sceneNameInput) {
    sceneNameInput.value = parsedData.sceneName;
  }

  // 设置天气
  const weatherSelect = document.getElementById('weatherType');
  if (weatherSelect) {
    weatherSelect.value = parsedData.weatherType;
  }

  // 清空现有项目
  document.getElementById('structureList').innerHTML = '';
  document.getElementById('characterList').innerHTML = '';
  document.getElementById('subtitleList').innerHTML = '';

  // 填充建筑
  for (const struct of parsedData.structures) {
    addStructureItem({
      type: struct.type,
      position: struct.position,
      time: struct.time,
    });
  }

  // 填充角色
  for (const char of parsedData.characters) {
    addCharacterItem({
      id: char.id,
      skin: char.skin,
      position: '0,0,0',
      time: 2,
    });
  }

  // 填充字幕
  for (const sub of parsedData.subtitles) {
    addSubtitleItem({
      speaker: sub.speaker,
      text: sub.text,
      time: sub.time,
      duration: sub.duration,
    });
  }
}
