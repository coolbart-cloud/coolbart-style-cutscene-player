/**
 * weather-presets.js — 场景配置天气选项、持久化与播放态环境/粒子参数（主页与剪辑台共用）
 *
 * 20261231 反思后口径：
 *   - 天气是「场景配置」的独立勾选项，不自动写进宏文本；只有「开始播放」和
 *     「使用场景去剪辑台」两个入口在投递前读取并叠加到本次播放。
 *   - 默认什么都不勾 = 禁用天气；另有显式「禁用天气」勾选项，状态只影响面板显示，渲染口径相同。
 *   - 天气按真实世界观感做，不再用大块体素立方体冒充：雨/暴风用 1px 细长雨线（LineSegments）并带风斜，
 *     雪用极小 Points 雪粒缓慢飘落，雾/阴只做天空+雾+环境光，不铺会遮挡人物的粗颗粒。
 */

export const SCENE_WEATHER_KEY = 'voxel_scene_weather_config';

/** 面板可勾选的天气（单选语义，由 UI 保证互斥；首次默认一个都不选） */
export const WEATHER_OPTIONS = [
  { value: 'clear', label: '晴朗', env: '晴朗', tip: '清除降水与雾，回到时间氛围对应的通透天空' },
  { value: 'rain', label: '雨', env: '雨天', tip: '灰天 + 中雾 + 细长雨线（带轻微风斜），不挡人物' },
  { value: 'snow', label: '雪', env: '雪天', tip: '亮灰天空 + 细小雪粒缓慢飘落，颗粒极小' },
  { value: 'fog', label: '雾', env: '雾天', tip: '只加真实空间雾（近浓远淡），不撒会挡视线的雾块' },
  { value: 'overcast', label: '阴', env: '阴天', tip: '压暗天空与光线、薄雾，不下雨不下雪' },
  { value: 'storm', label: '暴风', env: '暴风', tip: '更暗天空 + 斜向急雨线，密度比普通雨略高但不遮人' },
];

const WEATHER_ALIASES = new Map([
  ['clear', 'clear'], ['sunny', 'clear'], ['晴', 'clear'], ['晴朗', 'clear'],
  ['rain', 'rain'], ['雨', 'rain'], ['雨天', 'rain'], ['rainy', 'rain'],
  ['snow', 'snow'], ['雪', 'snow'], ['雪天', 'snow'], ['snowy', 'snow'],
  ['fog', 'fog'], ['雾', 'fog'], ['雾天', 'fog'], ['foggy', 'fog'], ['mist', 'fog'],
  ['overcast', 'overcast'], ['cloudy', 'overcast'], ['阴', 'overcast'], ['阴天', 'overcast'],
  ['storm', 'storm'], ['暴风', 'storm'], ['暴雨', 'storm'], ['雷雨', 'storm'], ['stormy', 'storm'],
]);

/** 把宏/面板里的天气别名归一化为 WEATHER_OPTIONS 的值；空/禁用返回 ''。 */
export function normalizeWeather(value) {
  const s = String(value == null ? '' : value).trim().toLowerCase();
  if (!s || s === 'none' || s === 'disabled' || s === 'off' || s === '禁用' || s === '禁用天气') return '';
  return WEATHER_ALIASES.get(s) || '';
}

/** 面板状态：'' 默认未选，'disabled' 显式禁用，或天气值。 */
export function normalizeWeatherState(value) {
  const s = String(value == null ? '' : value).trim().toLowerCase();
  if (!s) return '';
  if (s === 'disabled' || s === 'none' || s === 'off' || s === '禁用' || s === '禁用天气') return 'disabled';
  return normalizeWeather(s);
}

/** 面板状态 → 真正参与渲染/写宏的天气值（'disabled' 与 '' 都返回 ''）。 */
export function weatherValueFromState(state) {
  const s = normalizeWeatherState(state);
  return s === 'disabled' ? '' : s;
}

export function weatherLabel(value) {
  const v = normalizeWeather(value);
  const hit = WEATHER_OPTIONS.find((o) => o.value === v);
  return hit ? hit.label : '禁用天气';
}

export function readSceneWeatherState() {
  try { return normalizeWeatherState(localStorage.getItem(SCENE_WEATHER_KEY) || ''); } catch (e) { return ''; }
}

export function writeSceneWeatherState(state) {
  try { localStorage.setItem(SCENE_WEATHER_KEY, normalizeWeatherState(state)); } catch (e) { /* 隐私模式忽略 */ }
}

/**
 * 每种天气的环境与粒子配置。
 * 粒子参数只描述尺度：雨线长度 0.5~0.8 格、雪粒 0.05 级、区域 30~38 格，确保不遮人。
 */
export const WEATHER_VISUALS = {
  clear: {
    background: null, fogColor: null, fogNear: 50, fogFar: 120, ambientIntensity: null,
    emitter: null,
  },
  rain: {
    background: 0x5b6270, fogColor: 0x5b6270, fogNear: 24, fogFar: 70, ambientIntensity: 0.6,
    emitter: { type: 'rain', count: 430, spread: 34, topY: 12, fallSpeed: 15, windX: -0.9, windZ: 0.25, length: 0.55, opacity: 0.46, color: 0xb9d2ff },
  },
  snow: {
    background: 0xcfd6e0, fogColor: 0xcfd6e0, fogNear: 30, fogFar: 85, ambientIntensity: 0.76,
    emitter: { type: 'snow', count: 330, spread: 32, topY: 14, fallSpeed: 1.15, windX: 0.35, windZ: 0.15, drift: 0.28, size: 0.055, opacity: 0.85, color: 0xffffff },
  },
  fog: {
    background: 0xb8c0c4, fogColor: 0xb8c0c4, fogNear: 12, fogFar: 46, ambientIntensity: 0.84,
    emitter: null,
  },
  overcast: {
    background: 0x8e98a6, fogColor: 0x8e98a6, fogNear: 35, fogFar: 95, ambientIntensity: 0.68,
    emitter: null,
  },
  storm: {
    background: 0x3f4654, fogColor: 0x3f4654, fogNear: 18, fogFar: 55, ambientIntensity: 0.46,
    emitter: { type: 'storm', count: 660, spread: 38, topY: 14, fallSpeed: 19, windX: -3.4, windZ: 0.65, length: 0.78, opacity: 0.42, color: 0xb6c8e8 },
  },
};

/** 把天气环境（天空/雾/环境光）应用到 THREE 场景；返回归一化天气值。 */
export function applyWeatherEnvironment(THREE, scene, ambientLight, weather) {
  const w = normalizeWeather(weather);
  const vis = WEATHER_VISUALS[w];
  if (!vis) return '';
  if (vis.background != null) scene.background = new THREE.Color(vis.background);
  if (vis.fogColor != null) scene.fog = new THREE.Fog(vis.fogColor, vis.fogNear, vis.fogFar);
  if (ambientLight && vis.ambientIntensity != null) ambientLight.intensity = vis.ambientIntensity;
  return w;
}

/** 在粒子系统里创建当前天气的持久发射器（sceneWeather）；返回创建的 emitter 或 null。 */
export function spawnWeatherParticles(particleSystem, weather, surfaceY, THREE) {
  if (!particleSystem) return null;
  const w = normalizeWeather(weather);
  const vis = WEATHER_VISUALS[w];
  if (!vis || !vis.emitter) {
    // 切到晴朗/雾/阴或禁用天气时，必须清掉上一场残留的雨雪发射器
    try { if (particleSystem.remove) particleSystem.remove('sceneWeather'); } catch (e2) { /* 忽略 */ }
    return null;
  }
  const e = vis.emitter;
  const pos = new THREE.Vector3(0, surfaceY + e.topY, 0);
  return particleSystem.create('sceneWeather', e.type, pos, { ...e });
}
