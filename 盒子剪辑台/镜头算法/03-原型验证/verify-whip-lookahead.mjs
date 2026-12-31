// 【第109轮·whip_pan 阶段B】离线验证：macroToTimeline 向前看下一镜头主体
import { macroToTimeline } from '../../js/macro-system.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (n, c, d='') => { if(c){pass++;console.log('  ✓ '+n+(d?'  '+d:''));}else{fail++;console.log('  ✗ '+n+'  '+d);} };

console.log('=== 验证：whip_pan 向前看下一镜头主体（whipToSubject 接线）===\n');

// 场景1：whip_pan 后紧跟 camera_cut（主体 B）
{
  const macro = {
    camera: [
      { time: 2.0, type: 'rig', rig: 'whip_pan', subject: 'A', duration: 0.8 },
      { time: 2.8, type: 'cut', shotType: 'wide', subject: 'B' },
    ],
    characters: [],
  };
  const events = macroToTimeline(macro);
  const rigEvt = events.find(e => e.action.type === 'camera_rig');
  ok('场景1：whip_pan 事件存在', !!rigEvt);
  ok('场景1：whipToSubject = B（下一镜头主体）',
    rigEvt && rigEvt.action.whipToSubject === 'B',
    'whipToSubject=' + (rigEvt && rigEvt.action.whipToSubject));
}

// 场景2：whip_pan 后紧跟 camera_setup（主体 center，缺省）
{
  const macro = {
    camera: [
      { time: 1.0, type: 'rig', rig: 'whip_pan', subject: 'A' },
      { time: 1.8, type: 'shot', shotType: 'closeup' },  // 无 subject → 下一镜头主体应回退 center/null
    ],
    characters: [],
  };
  const events = macroToTimeline(macro);
  const rigEvt = events.find(e => e.action.type === 'camera_rig');
  ok('场景2：无 subject 的下一镜头 → whipToSubject 为 null 或 center',
    rigEvt && (rigEvt.action.whipToSubject == null),
    'whipToSubject=' + (rigEvt && rigEvt.action.whipToSubject));
}

// 场景3：whip_pan 在末尾（无下一镜头）→ whipToSubject = null
{
  const macro = {
    camera: [
      { time: 0.5, type: 'rig', rig: 'whip_pan', subject: 'A' },
    ],
    characters: [],
  };
  const events = macroToTimeline(macro);
  const rigEvt = events.find(e => e.action.type === 'camera_rig');
  ok('场景3：whip_pan 末尾 → whipToSubject = null',
    rigEvt && rigEvt.action.whipToSubject === null,
    'whipToSubject=' + (rigEvt && rigEvt.action.whipToSubject));
}

// 场景4：非 whip_pan 的 rig（如 dolly_in）→ 不生成 whipToSubject 字段（或 null）
{
  const macro = {
    camera: [
      { time: 0.5, type: 'rig', rig: 'dolly_in', subject: 'A' },
      { time: 1.5, type: 'cut', shotType: 'wide', subject: 'B' },
    ],
    characters: [],
  };
  const events = macroToTimeline(macro);
  const rigEvt = events.find(e => e.action.type === 'camera_rig');
  ok('场景4：非 whip_pan 不受影响（dolly_in 不生成 whipToSubject）',
    rigEvt && rigEvt.action.whipToSubject === null,
    'whipToSubject=' + (rigEvt && rigEvt.action.whipToSubject));
}

// 场景5：whip_pan 后紧跟另一个 rig（运镜接运镜）
{
  const macro = {
    camera: [
      { time: 1.0, type: 'rig', rig: 'whip_pan', subject: 'A' },
      { time: 1.8, type: 'rig', rig: 'arc', subject: 'A' },
    ],
    characters: [],
  };
  const events = macroToTimeline(macro);
  const rigEvt = events.find(e => e.action.type === 'camera_rig' && e.action.rig === 'whip_pan');
  ok('场景5：whip_pan 接 rig → whipToSubject = 下一 rig 的 subject',
    rigEvt && rigEvt.action.whipToSubject === 'A',
    'whipToSubject=' + (rigEvt && rigEvt.action.whipToSubject));
}

console.log('\n=== 结果：通过 ' + pass + ' / 失败 ' + fail + ' ===');
process.exit(fail > 0 ? 1 : 0);
