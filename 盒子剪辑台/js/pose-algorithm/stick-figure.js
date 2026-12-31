/**
 * Stick Figure — 火柴人线条绘制模块
 * 
 * 职责：在上传图片Canvas上绘制躯干/头部/四肢火柴人线条
 * 包含：身体主轴、脖子段、头部垂线、四肢8色线条、脚部线条
 * 
 * 特点：
 * - 纯Canvas 2D绘制，不依赖THREE
 * - 不依赖全局状态，所有数据通过参数传入
 * - 与3D灰度图侧的火柴人颜色完全对应
 */

/**
 * 在上传图片上绘制火柴人线条（躯干+头部+四肢）
 * 
 * @param {Object} params - 参数对象
 * @param {HTMLCanvasElement} params.canvas - 目标canvas元素
 * @param {HTMLImageElement} params.img - 参考图片元素（用于获取原始分辨率）
 * @param {Object} params.kp_norm - 归一化关键点 {head:{x,y}, neck:{x,y}, ...}
 * @param {Object} [params.options] - 可选配置
 * @param {boolean} [params.options.showLimb=true] - 是否显示四肢线条
 * @param {number} [params.options.headLineMultiplier=8] - 头部线条加长倍数
 * @param {number} [params.options.neckCenterRatio=0.75] - 脖子中心点位置（肩膀→头部的比例）
 * @param {function} [params.options.onRatio] - 头身比回调函数 (ratio, torsoAngle) => void
 * @returns {boolean} 是否成功绘制
 */
export function drawTorsoOverlay({ canvas, img, kp_norm, options = {} }) {
  if (!canvas || !img || !img.naturalWidth) return false;
  if (!kp_norm) return false;

  const showLimb = options.showLimb !== false;
  const headMult = options.headLineMultiplier || 8;
  const neckRatio = options.neckCenterRatio || 0.75;

  const draw = () => {
    // canvas内部分辨率 = 图片原始分辨率（保证线条清晰）
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.style.display = 'block';

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // 关键点坐标：归一化[0,1] → 原始像素
    const toPx = (name) => {
      const k = kp_norm[name];
      if (!k) return null;
      return { x: k.x * canvas.width, y: k.y * canvas.height };
    };

    const ls = toPx('leftShoulder');
    const rs = toPx('rightShoulder');
    const lh = toPx('leftLeg');
    const rh = toPx('rightLeg');
    const neck = toPx('neck');
    const head = toPx('head');

    const mid = (a, b) => a && b ? {x: (a.x+b.x)/2, y: (a.y+b.y)/2} : null;
    const shoulderMid = mid(ls, rs);
    const hipMid = mid(lh, rh);

    // 画肩膀连线（细蓝线）
    if (ls && rs) {
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.8)';
      ctx.lineWidth = Math.max(2, canvas.width * 0.008);
      ctx.beginPath(); ctx.moveTo(ls.x, ls.y); ctx.lineTo(rs.x, rs.y); ctx.stroke();
    }
    // 画髋部连线（细蓝线）
    if (lh && rh) {
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.8)';
      ctx.lineWidth = Math.max(2, canvas.width * 0.008);
      ctx.beginPath(); ctx.moveTo(lh.x, lh.y); ctx.lineTo(rh.x, rh.y); ctx.stroke();
    }

    // 【两段标线】身体段（髋部→肩膀）+ 头部段（肩膀→头部）
    let bodyLen = 0, headLen = 0, torsoAngle = 0;
    if (shoulderMid && hipMid) {
      // 身体段（粗红线）
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.95)';
      ctx.lineWidth = Math.max(3, canvas.width * 0.015);
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hipMid.x, hipMid.y); ctx.lineTo(shoulderMid.x, shoulderMid.y); ctx.stroke();

      const dx = shoulderMid.x - hipMid.x;
      const dy = shoulderMid.y - hipMid.y;
      bodyLen = Math.sqrt(dx*dx + dy*dy);
      torsoAngle = Math.atan2(-dy, dx) * 180 / Math.PI;

      // 身体段中点标注
      const bmx = (hipMid.x + shoulderMid.x) / 2;
      const bmy = (hipMid.y + shoulderMid.y) / 2;
      ctx.fillStyle = 'rgba(239, 68, 68, 0.95)';
      ctx.font = 'bold ' + Math.max(10, canvas.width * 0.035) + 'px monospace';
      ctx.fillText('身:' + bodyLen.toFixed(0) + 'px', bmx + 5, bmy);
    }

    // 【三段标线】身体段 + 脖子段 + 头部段（面部垂线）
    let neckPos = null;
    if (shoulderMid && head) {
      neckPos = {
        x: shoulderMid.x + (head.x - shoulderMid.x) * neckRatio,
        y: shoulderMid.y + (head.y - shoulderMid.y) * neckRatio
      };
    }
    // 脖子段（肩膀→脖子，青色粗线）
    if (shoulderMid && neckPos) {
      ctx.strokeStyle = 'rgba(20, 184, 166, 0.95)';
      ctx.lineWidth = Math.max(3, canvas.width * 0.015);
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(shoulderMid.x, shoulderMid.y); ctx.lineTo(neckPos.x, neckPos.y); ctx.stroke();
      ctx.fillStyle = 'rgba(20, 184, 166, 0.9)';
      ctx.beginPath(); ctx.arc(neckPos.x, neckPos.y, Math.max(4, canvas.width * 0.012), 0, Math.PI * 2); ctx.fill();
    }
    // 头部段（脖子→头部，橙黄色粗线，垂直于面部）【加长版：沿着neckPos→head方向延伸】
    if (neckPos && head) {
      const headDirX = head.x - neckPos.x;
      const headDirY = head.y - neckPos.y;
      const headEndX = neckPos.x + headDirX * headMult;
      const headEndY = neckPos.y + headDirY * headMult;
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.95)';
      ctx.lineWidth = Math.max(3, canvas.width * 0.015);
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(neckPos.x, neckPos.y); ctx.lineTo(headEndX, headEndY); ctx.stroke();

      const hdx = headEndX - neckPos.x;
      const hdy = headEndY - neckPos.y;
      headLen = Math.sqrt(hdx*hdx + hdy*hdy);

      ctx.fillStyle = 'rgba(245, 158, 11, 0.9)';
      ctx.beginPath(); ctx.arc(headEndX, headEndY, Math.max(4, canvas.width * 0.015), 0, Math.PI * 2); ctx.fill();

      const hmx = (neckPos.x + head.x) / 2;
      const hmy = (neckPos.y + head.y) / 2;
      ctx.fillStyle = 'rgba(245, 158, 11, 0.95)';
      ctx.font = 'bold ' + Math.max(10, canvas.width * 0.035) + 'px monospace';
      ctx.fillText('头:' + headLen.toFixed(0) + 'px', hmx + 5, hmy);
    }

    // 头身比标注
    if (bodyLen > 0 && headLen > 0) {
      const ratio = headLen / bodyLen;
      ctx.fillStyle = 'rgba(168, 85, 247, 0.95)';
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 3;
      ctx.font = 'bold ' + Math.max(12, canvas.width * 0.04) + 'px monospace';
      const label = '头身比:' + ratio.toFixed(3) + ' 躯干:' + torsoAngle.toFixed(1) + 'deg';
      const lx = Math.min(hipMid ? hipMid.x : 10, canvas.width - 200);
      const ly = Math.max((hipMid ? hipMid.y : 30) + 20, 30);
      ctx.strokeText(label, lx, ly);
      ctx.fillText(label, lx, ly);
      if (options.onRatio) options.onRatio(ratio, torsoAngle);
    }

    // ===== 四肢火柴人（在主干调整完成后显示）=====
    if (showLimb) {
      // 8种颜色，与灰度图完全对应
      const limbPairs = [
        ['leftShoulder','leftArm','左上臂','rgba(239,68,68,0.95)'],
        ['leftArm','leftForearm','左前臂','rgba(249,115,22,0.95)'],
        ['rightShoulder','rightArm','右上臂','rgba(168,85,247,0.95)'],
        ['rightArm','rightForearm','右前臂','rgba(236,72,153,0.95)'],
        ['leftLeg','leftShin','左大腿','rgba(59,130,246,0.95)'],
        ['leftShin','leftAnkle','左小腿','rgba(14,165,233,0.95)'],
        ['rightLeg','rightShin','右大腿','rgba(34,197,94,0.95)'],
        ['rightShin','rightAnkle','右小腿','rgba(20,184,166,0.95)'],
      ];
      limbPairs.forEach(([a,b,label,color]) => {
        const pa = toPx(a), pb = toPx(b);
        if (!pa || !pb) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(2, canvas.width * 0.01);
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(pa.x, pa.y, Math.max(3, canvas.width * 0.01), 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(pb.x, pb.y, Math.max(3, canvas.width * 0.01), 0, Math.PI * 2); ctx.fill();
      });

      // ===== 脚部线条（从ankle沿小腿方向延伸35%）=====
      const footPairs = [
        ['leftShin','leftAnkle','左脚','rgba(14,165,233,0.8)'],
        ['rightShin','rightAnkle','右脚','rgba(20,184,166,0.8)'],
      ];
      footPairs.forEach(([shin,ankle,label,color]) => {
        const ps = toPx(shin), pa = toPx(ankle);
        if (!ps || !pa) return;
        const dx = pa.x - ps.x, dy = pa.y - ps.y;
        const footLen = Math.sqrt(dx*dx+dy*dy) * 0.35;
        const angle = Math.atan2(dy, dx);
        const fx = pa.x + Math.cos(angle) * footLen;
        const fy = pa.y + Math.sin(angle) * footLen;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(3, canvas.width * 0.012);
        ctx.lineCap = 'round';
        ctx.setLineDash([5, 3]);
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(fx, fy); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(fx, fy, Math.max(4, canvas.width * 0.012), 0, Math.PI * 2); ctx.fill();
      });
    }

    // 画关键点圆点
    const drawDot = (pt, color) => {
      if (!pt) return;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, Math.max(3, canvas.width * 0.01), 0, Math.PI * 2); ctx.fill();
    };
    drawDot(ls, 'rgba(59, 130, 246, 0.9)');
    drawDot(rs, 'rgba(59, 130, 246, 0.9)');
    drawDot(lh, 'rgba(59, 130, 246, 0.9)');
    drawDot(rh, 'rgba(59, 130, 246, 0.9)');
  };

  if (img.complete && img.naturalWidth > 0) { draw(); }
  else { img.onload = draw; }
  return true;
}

export default {
  drawTorsoOverlay
};
