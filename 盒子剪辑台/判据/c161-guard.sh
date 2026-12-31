#!/usr/bin/env bash
# c161-guard.sh — 认知库一致性守卫
#
# 第 3 轮迁移重写（2026-10-21）。旧版守的是 `../六方对比认知库/现行-规格书` 那套骨架，
# 本库已改为 `00-权威认知/`，旧版跑必红。重写原则：
#   1. 每关只做一件事，且**只调用一个独立脚本**，不内联 node -e
#      —— 内联会被 shell 吃掉反引号与正则，产生假绿（Q163-line-anchors.cjs 头部记过这次事故）。
#   2. 不写 .out。旧版每关都落 .out 再从 .out 里读数，等于把「过程产物」变成判据的输入；
#      现改为 shell 捕获输出，判据层因此可以做到零产物。
#   3. 只守「现在真实存在的文件」。守不存在的目录会让守卫常红，常红等于没有守卫。
#
# 六关：
#   G1 目录与索引一致        —— 索引里声明的子库必须真实存在，磁盘上的子库不许漏登
#   G2 符号底档 vs 代码      —— Q161-symbols.json 的指纹必须在当前代码里仍命中
#   G3 字段快照 vs 代码      —— 基准/Q162-snapshot.json 必须由当前代码可复现
#   G4 认知文件写入完整性    —— 首行标题 + 章节数 + 无外来标题（防静默覆盖）
#   G5 关键行号锚点          —— Q163-line-anchors.cjs（只改行号不改正则）
#   G6 判据层自检            —— check.mjs（脚本↔manifest↔基准↔文档引用）
#
# 用法：bash 判据/c161-guard.sh [--rebuild]
# 退出码：0 全绿 / 1 有失败 / 2 环境不全
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE/.." || exit 2          # 盒子剪辑台/
N="${N:-node}"
SITE=".."                        # 方块世界/
KB="$SITE/00-权威认知"
FAIL=0
REBUILD=0
[ "${1:-}" = "--rebuild" ] && REBUILD=1

run_capture() {                  # run_capture <脚本> → 设置 RC / OUT，不落盘
  OUT=$("$N" "$@" 2>&1); RC=$?
}

echo "===== G1 目录与索引一致 ====="
SUBDIRS="01-对照表 04-程序文件卡 07-Node手册 09-参考实现"
g1=0
for d in $SUBDIRS; do
  if [ ! -d "$KB/$d" ]; then echo "  x 子库不存在：$d"; g1=1; continue; fi
  if ! grep -q "$d" "$KB/00-索引与边界.md"; then
    echo "  x 索引未登记子库：$d"; g1=1
  fi
done
for f in "00-索引与边界.md" "08-工作台层次总图.md"; do
  [ -f "$KB/$f" ] || { echo "  x 缺核心文件：$f"; g1=1; }
done
[ -f "$SITE/多镜头汇流图-权威手册.md" ] || { echo "  x 缺根级汇流图手册"; g1=1; }
if [ "$g1" -eq 0 ]; then
  echo "  ✓ $(echo $SUBDIRS | wc -w) 个子库与 2 份核心文件齐备，索引均已登记"
else FAIL=1; fi

echo ""
echo "===== G2 符号底档 vs 代码 ====="
if [ "$REBUILD" -eq 1 ]; then
  echo "  (--rebuild：重建 Q161 底档)"
  run_capture 判据/Q161-symbols.mjs
  printf '%s\n' "$OUT" | tail -3 | sed 's/^/      /'
fi
if [ ! -f "判据/基准/Q161-symbols.json" ]; then
  echo "  x 底档不存在（首次请跑：bash 判据/c161-guard.sh --rebuild）"; FAIL=1
else
  run_capture 判据/Q161-verify-symbols.cjs
  printf '%s\n' "$OUT" | sed 's/^/  /'
  if [ "$RC" -ne 0 ]; then
    echo "  x 符号底档与代码不一致 ⇒ 底档过期，跑 --rebuild 重建"; FAIL=1
  else echo "  ✓ 符号底档与代码一致"; fi
fi

echo ""
echo "===== G3 字段快照 vs 代码 ====="
if [ ! -f "判据/基准/Q162-snapshot.json" ]; then
  echo "  x 快照不存在，请跑 node 判据/Q162-snapshot.cjs"; FAIL=1
else
  run_capture 判据/Q162-verify-snapshot.cjs
  printf '%s\n' "$OUT" | sed 's/^/  /'
  if [ "$RC" -ne 0 ]; then echo "  x 快照与代码不一致（改了字段须重建快照并复跑 check.mjs）"; FAIL=1
  else echo "  ✓ 快照与代码一致"; fi
fi

echo ""
echo "===== G4 认知文件写入完整性 ====="
# 每份核心文件：路径|首行必须包含|最少二级标题数
# 这张表是「内容有没有被覆盖/截断」的哨兵，不是冻结标题。
# 2026-10-27 汇流图手册的头衔由「权威手册」降为「工程索引」（同一产品不许三套说法），
# 故本条期望值同步改指新首行；判据的鉴别对象仍是「首行是否还是那份文档」。
DOCS="
$KB/00-索引与边界.md|00-权威认知 · 索引与边界|6
$KB/08-工作台层次总图.md|工作台层次总图|6
$KB/01-对照表/node字段×12算法-对照表.md|权威对照表|6
$SITE/CLI手册/00-总览.md|00 · 总览|4
$KB/07-Node手册/README.md|07-Node手册|4
$SITE/多镜头汇流图-权威手册.md|多镜头汇流图 · 工程索引|8
"
g4=0
while IFS='|' read -r f title minsec; do
  [ -z "${f:-}" ] && continue
  if [ ! -f "$f" ]; then echo "  x 文件不存在：$f"; g4=1; continue; fi
  first=$(head -1 "$f")
  case "$first" in
    *"$title"*) : ;;
    *) echo "  x 首行不是「$title」（实际：$first）—— 内容可能被覆盖"; g4=1; continue ;;
  esac
  n=$(grep -cE "^## " "$f")
  if [ "$n" -lt "$minsec" ]; then
    echo "  x 章节数 $n < $minsec（$f）—— 可能被截断"; g4=1
  fi
done <<EOF
$(printf '%s' "$DOCS" | sed '/^$/d')
EOF
[ "$g4" -eq 0 ] && echo "  ✓ 6 份核心文件首行与章节结构完整，无覆盖迹象"
[ "$g4" -ne 0 ] && FAIL=1

echo ""
echo "===== G5 关键行号锚点 ====="
run_capture 判据/Q163-line-anchors.cjs
printf '%s\n' "$OUT" | sed 's/^/  /'
if [ "$RC" -ne 0 ]; then echo "  x 关键行号已漂移（改代码后须同步文档；不要改正则迁就行号）"; FAIL=1
else echo "  ✓ 关键行号锚点未漂移"; fi

echo ""
echo "===== G6 判据层自检 ====="
run_capture 判据/check.mjs --quiet
printf '%s\n' "$OUT" | tail -12 | sed 's/^/  /'
if [ "$RC" -ne 0 ]; then echo "  x 判据层与 manifest 不一致"; FAIL=1
else echo "  ✓ 判据层自检通过"; fi

echo ""
if [ "$FAIL" -eq 0 ]; then echo "  通过：G1~G6 全绿"; exit 0
else echo "  失败：见上方 x 项"; exit 1; fi
