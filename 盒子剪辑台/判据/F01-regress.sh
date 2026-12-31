#!/bin/bash
# F01 回归：严格使用任务书给定的 grep 口径（"通过 N / 失败 N"），
# 使数字与基线 832/0 可直接比较。不匹配格式的文件单独列出（不改判据）。
#
# ★ 第217轮新增「守卫段」（在 判据/ 下，独立统计，不并入上方 832/0 基线）：
#   r217-lexicon-guard.mjs   动作词表一致性（在用词表 vs node-registry 真值）
#   r217-contract-guard.mjs  契约文件「生成即一致」（重跑提取脚本比对，零副作用）
# ★ 第218轮新增：四条逆向路径单测（mock LLM，零网络）
#   r218-reverse-test.mjs    宏→分镜 / 分镜→故事 / 故事→宏 / 宏→故事
N="${N:-node}"
# （第218轮）原 export NODE_PATH 指向 .workbuddy 工作区 node_modules；全仓无硬外部依赖（ws/canvas 均注释或降级）⇒ 死配置，已删。
SCRIPTDIR="$(cd "$(dirname "$0")" && pwd)"
TAG="${1:-RUN}"
# ── 【第220轮·兜底】前置清理泄漏型 Edge profile ──────────────────────────
#   第220轮已把 237 个探针的 profile 名固定化（不再新建目录）。此步是兜底闸：
#   若未来有新探针又用 `-${Date.now()}` 命名，本轮回归开跑时即被清掉（判据：13 位毫秒时间戳结尾）。
#   失败不阻断（该脚本退出码恒 0）。
"$N" "$SCRIPTDIR/clean-edge-profiles.cjs" 2>&1 | sed 's/^/  /' || true
cd "$SCRIPTDIR/../镜头算法/03-原型验证" || exit 1
P=0; F=0; NF=""
for f in *.mjs; do
  case "$f" in _*) continue;; esac
  r=$("$N" "$f" 2>&1 | grep -oE "通过 *[0-9]+ */ *失败 *[0-9]+" | head -1)
  if [ -n "$r" ]; then
    p=$(echo "$r" | grep -oE "通过 *[0-9]+" | grep -oE "[0-9]+")
    fl=$(echo "$r" | grep -oE "失败 *[0-9]+" | grep -oE "[0-9]+")
    P=$((P+p)); F=$((F+fl))
    echo "$f: $r"
  else
    NF="$NF $f"
  fi
done
echo "-----"
echo "$TAG TOTAL: 通过 $P / 失败 $F"
[ -n "$NF" ] && echo "（未匹配该格式，未计入）:$NF"

# ── 守卫段（第217轮）：独立统计，不计入上方基线 ──────────────────────
echo "-----"
GV=0; GF=0
for g in r217-lexicon-guard.mjs r217-contract-guard.mjs r218-reverse-test.mjs r221-contract-brief-test.mjs r222-verify-12paths.mjs Q223-verify-macro2sb.mjs Q227-verify-a1-facts.mjs Q227-verify-a4-motion.mjs Q227-verify-a3-macro2sb.mjs Q227-verify-c2-predicate.mjs Q227-verify-a2-extract.mjs Q228-verify-a2-extract2.mjs Q229-verify-a2-extract3.mjs Q227-a2-baseline.cjs Q231-verify-engine-contract.mjs Q231-engine-baseline.mjs Q232-verify-ir-loss.mjs Q233-verify-storyboard-ir.mjs Q235-verify-shot-tolerance.mjs; do
  r=$("$N" "$SCRIPTDIR/$g" 2>&1 | grep -oE "通过 *[0-9]+ */ *失败 *[0-9]+" | head -1)
  if [ -n "$r" ]; then
    p=$(echo "$r" | grep -oE "通过 *[0-9]+" | grep -oE "[0-9]+")
    fl=$(echo "$r" | grep -oE "失败 *[0-9]+" | grep -oE "[0-9]+")
    GV=$((GV+p)); GF=$((GF+fl))
    echo "$g: $r"
  else
    echo "$g: ⚠ 未产出可解析结果（判为失败）"
    GF=$((GF+1))
  fi
done
echo "$TAG GUARD TOTAL: 通过 $GV / 失败 $GF"

# 任一失败即非零退出（基线失败或守卫失败）
if [ "$F" -gt 0 ] || [ "$GF" -gt 0 ]; then exit 1; fi
exit 0
