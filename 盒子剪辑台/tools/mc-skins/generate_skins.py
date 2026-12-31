#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
generate_skins.py — 第111轮 W3：程序化生成 200 套 64x64 Minecraft classic 皮肤。

设计约束（与现行 MC 皮肤库规范一致）：
- 只依赖 Pillow；不联网、不打包任何官方/玩家皮肤，全部为本项目原创像素绘制。
- 直接按 64x64 图集的盒面 UV 区域绘制；base 层 10 个盒面（实际 6 盒 ×6 面）
  恰好 1632 个不透明像素；overlay 只使用 alpha 0/255。
- 产出 models/skins/<id>.png 与 manifest.json，并在 tools/mc-skins/out/ 输出联系表。

区域元组 = [u, v, w, h, d]（u/v 为该盒图集左上角，单位 px；w/h/d 为盒宽/高/厚）。
面布局（Minecraft 标准）：
  right=(u,   v+d, d, h)  front=(u+d,   v+d, w, h)
  left =(u+d+w,v+d, d, h) back =(u+d+w+d,v+d, w, h)
  top  =(u+d, v,   w, d)  bottom=(u+d+w, v, w, d)
"""
from __future__ import annotations

import json
import hashlib
import random
from pathlib import Path

from PIL import Image, ImageDraw

TEX = 64
# 盒 key: (u, v, w, h, d)
BASE_REGIONS = {
    "head":  (0,  0,  8, 8, 8),
    "body":  (16, 16, 8, 12, 4),
    "armR":  (40, 16, 4, 12, 4),
    "legR":  (0,  16, 4, 12, 4),
    "armL":  (32, 48, 4, 12, 4),
    "legL":  (16, 48, 4, 12, 4),
}
OVER_REGIONS = {
    "head":  (32, 0,  8, 8, 8),
    "body":  (16, 32, 8, 12, 4),
    "armR":  (40, 32, 4, 12, 4),
    "legR":  (0,  32, 4, 12, 4),
    "armL":  (48, 48, 4, 12, 4),
    "legL":  (0,  48, 4, 12, 4),
}
FACE_ORDER = ("right", "front", "left", "back", "top", "bottom")
# 每个面在区域内的 (x0, y0, w, h)
def face_rects(r):
    u, v, w, h, d = r
    return {
        "right":  (u,         v + d, d, h),
        "front":  (u + d,     v + d, w, h),
        "left":   (u + d + w, v + d, d, h),
        "back":   (u + d + w + d, v + d, w, h),
        "top":    (u + d,     v,     w, d),
        "bottom": (u + d + w, v,     w, d),
    }

# ---------- 颜色工具 ----------
def hx(s):
    s = s.lstrip("#")
    return tuple(int(s[i:i+2], 16) for i in (0, 2, 4))

def shade(c, f):
    return tuple(max(0, min(255, int(round(x * f)))) for x in c[:3])

SKIN_TONES = ["#f2c9a0", "#e0ac7e", "#c68658", "#9c6238", "#6f4326", "#ffd9b8"]
HAIR_COLORS = ["#2b1a12", "#4a2c17", "#7a4a22", "#c98a3a", "#e8d8b0", "#8a8f98",
               "#1f2430", "#7a2f2f", "#3a5a3a", "#5a3a6a"]
SHIRTS = ["#00aaaa", "#3b6fb6", "#7a3fb0", "#b0413e", "#3f8f5a", "#d08a2e",
          "#556070", "#c9c9d4", "#2f6f6a", "#8a5a2b", "#b85c8a", "#4455aa"]
PANTS = ["#3b3b98", "#2c3140", "#4a3526", "#3a4a3a", "#5a4a6a", "#6b6f78",
         "#274060", "#553333"]
SHOES = ["#2a1d16", "#1c1c22", "#3a2a1a", "#111114"]

ROLES = [
    # en, 中文, 职业标签, 修饰器
    ("hero",        "勇者",   "冒险者", "hero"),
    ("guard",       "卫兵",   "守卫",   "guard"),
    ("villager",    "村民",   "平民",   "villager"),
    ("wizard",      "巫师",   "法师",   "wizard"),
    ("king",        "国王",   "贵族",   "king"),
    ("merchant",    "商人",   "商人",   "merchant"),
    ("knight",      "骑士",   "守卫",   "knight"),
    ("doctor",      "医生",   "医疗",   "doctor"),
    ("chef",        "厨师",   "餐饮",   "chef"),
    ("farmer",      "农夫",   "平民",   "farmer"),
    ("student",     "学生",   "平民",   "student"),
    ("detective",   "侦探",   "公职",   "detective"),
    ("pirate",      "海盗",   "冒险者", "pirate"),
    ("ninja",       "忍者",   "冒险者", "ninja"),
    ("ranger",      "游侠",   "冒险者", "ranger"),
    ("bard",        "吟游诗人", "演艺", "bard"),
    ("blacksmith",  "铁匠",   "工匠",   "blacksmith"),
    ("priest",      "牧师",   "神职",   "priest"),
    ("engineer",    "工程师", "工匠",   "engineer"),
    ("bartender",   "酒保",   "餐饮",   "bartender"),
    ("gunslinger",  "枪手",   "冒险者", "gunslinger"),
    ("cowboy",      "牛仔",   "平民",   "cowboy"),
    ("nurse",       "护士",   "医疗",   "doctor"),
    ("scholar",     "学者",   "文职",   "scholar"),
    ("assassin",    "刺客",   "冒险者", "ninja"),
]
GENDERS = ["m", "f"]
AGES = ["adult", "young", "elder"]
AGE_ZH = {"adult": "成年", "young": "青年", "elder": "老年"}
GENDER_ZH = {"m": "男", "f": "女"}

# W5a：职业中文同义词只做“标签/别名”，不新增 UV 绘制器；mod 仍决定像素外观。
ROLE_SYNONYMS = {
    "hero": ["勇者", "英雄", "勇士", "主角"],
    "guard": ["卫兵", "守卫", "士兵", "卫士", "巡逻兵"],
    "villager": ["村民", "百姓", "居民"],
    "wizard": ["巫师", "法师", "魔法师", "术士"],
    "king": ["国王", "王者", "君主", "皇帝"],
    "merchant": ["商人", "行商", "商贩", "掌柜"],
    "knight": ["骑士"],
    "doctor": ["医生", "大夫", "医师", "医疗"],
    "chef": ["厨师", "厨子", "餐饮"],
    "farmer": ["农夫", "农民"],
    "student": ["学生", "学员"],
    "detective": ["侦探", "警探", "探员", "公职"],
    "pirate": ["海盗"],
    "ninja": ["忍者", "刺客"],
    "ranger": ["游侠", "猎人", "弓手"],
    "bard": ["吟游诗人", "诗人", "演艺"],
    "blacksmith": ["铁匠", "锻造师", "工匠"],
    "priest": ["牧师", "神父", "祭司", "神职"],
    "engineer": ["工程师", "技师", "工匠"],
    "bartender": ["酒保", "调酒师", "餐饮"],
    "gunslinger": ["枪手", "神枪手"],
    "cowboy": ["牛仔"],
    "nurse": ["护士", "护理", "医疗"],
    "scholar": ["学者", "书生", "教授", "文职"],
    "assassin": ["刺客", "杀手"],
}

# W5a：生成池 190 套的显式配额。
# 每行六列 = (男青年, 男成年, 男老年, 女青年, 女成年, 女老年)。
# 前 10 个 NAMED 为 7 男 3 女；生成池配成 93 男 97 女，全库合计 100/100。
# 除显式职业年龄常识外，每个 style 至少保留男、女各一套。
QUOTA = {
    "hero":       (1, 3, 1, 1, 3, 1),
    "guard":      (0, 3, 1, 1, 3, 0),
    "villager":   (2, 4, 1, 2, 4, 1),
    "wizard":     (0, 2, 2, 0, 2, 1),
    "king":       (0, 1, 1, 0, 1, 1),
    "merchant":   (1, 3, 1, 1, 3, 1),
    "knight":     (1, 3, 0, 2, 2, 1),
    "doctor":     (1, 3, 1, 1, 3, 1),
    "chef":       (1, 2, 0, 1, 2, 1),
    "farmer":     (1, 3, 1, 1, 3, 1),
    "student":    (2, 3, 0, 2, 3, 0),
    "detective":  (1, 2, 1, 1, 2, 1),
    "pirate":     (1, 2, 0, 1, 1, 0),
    "ninja":      (1, 2, 0, 1, 2, 0),
    "ranger":     (1, 2, 1, 1, 2, 0),
    "bard":       (1, 2, 0, 1, 2, 1),
    "blacksmith": (0, 1, 1, 1, 1, 0),
    "priest":     (0, 2, 1, 0, 2, 1),
    "engineer":   (1, 2, 0, 1, 2, 1),
    "bartender":  (1, 2, 0, 1, 2, 1),
    "gunslinger": (1, 2, 0, 1, 2, 1),
    "cowboy":     (1, 2, 1, 1, 2, 0),
    "nurse":      (0, 2, 0, 1, 3, 0),
    "scholar":    (1, 2, 1, 1, 2, 1),
    "assassin":   (1, 2, 0, 1, 2, 0),
}

NAMED_ALIASES = {
    "hero": ["勇者", "英雄", "勇士"],
    "guard": ["卫兵", "守卫", "士兵"],
    "villager": ["村民", "百姓"],
    "wizard": ["巫师", "法师"],
    "king": ["国王", "王者"],
    "merchant": ["商人", "行商"],
    "bartender": ["酒保", "调酒师"],
    "gunslinger": ["枪手", "神枪手"],
    "jules": ["朱尔斯"],
    "vincent": ["文森特"],
}

# 前 10 个为既有/预设点名 id（顺序即 manifest 前部）
NAMED = [
    ("hero",       "勇者·阿历克斯", "m", "adult", "冒险者", "hero"),
    ("guard",      "卫兵",          "m", "adult", "守卫",   "guard"),
    ("villager",   "村民",          "f", "adult", "平民",   "villager"),
    ("wizard",     "巫师·梅林",     "m", "elder", "法师",   "wizard"),
    ("king",       "国王",          "m", "elder", "贵族",   "king"),
    ("merchant",   "商人",          "f", "adult", "商人",   "merchant"),
    ("bartender",  "酒保",          "m", "adult", "餐饮",   "bartender"),
    ("gunslinger", "枪手",          "f", "adult", "冒险者", "gunslinger"),
    ("jules",      "朱尔斯",        "m", "adult", "故事角色", "detective"),
    ("vincent",    "文森特",        "m", "adult", "故事角色", "gunslinger"),
]

FACE_SHADE = {"front": 1.0, "back": 0.82, "left": 0.90, "right": 0.96,
              "top": 1.08, "bottom": 0.72}

def fill_face(img, fr, color, factor=1.0):
    x0, y0, w, h = fr
    c = shade(color, factor)
    d = ImageDraw.Draw(img)
    d.rectangle([x0, y0, x0 + w - 1, y0 + h - 1], fill=c + (255,))

def px(img, x, y, c, a=255):
    if 0 <= x < TEX and 0 <= y < TEX:
        img.putpixel((x, y), shade(c, 1.0) + (a,) if a == 255 else hx(c) + (a,))

def draw_head(base, over, r, tone, hair, style, seed, elder=False):
    fr = face_rects(r)
    for name, rect in fr.items():
        fill_face(base, rect, tone, FACE_SHADE[name])
    fx, fy, fw, fh = fr["front"]
    # 眼睛（眼白+虹膜），位置相对前脸
    eye_y = fy + 3
    for ex in (fx + 1, fx + 5):
        for dx in (0, 1):
            for dy in (0, 1):
                base.putpixel((ex + dx, eye_y + dy), hx("#f4f4f4") + (255,))
        iris = "#3a6ea5" if seed % 3 else "#5a3a8a"
        base.putpixel((ex + (0 if seed % 2 else 1), eye_y + 1), hx(iris) + (255,))
    # 眉
    brow = hair if not elder else hx("#b8b8b8")
    for bx in (fx + 1, fx + 5):
        base.putpixel((bx, eye_y - 1), brow + (255,))
        base.putpixel((bx + 1, eye_y - 1), brow + (255,))
    # 嘴
    mouth = "#9c5a4a"
    for mx in (fx + 3, fx + 4):
        base.putpixel((mx, fy + 6), hx(mouth) + (255,))
    if style in ("beard", "wizard"):
        beard_c = hx("#d8d8d8") if (elder or style == "wizard") else hair
        for yy in range(fy + 5, fy + 8):
            for xx in range(fx + 2, fx + 6):
                if yy == fy + 5 and xx in (fx + 2, fx + 5):
                    continue
                base.putpixel((xx, yy), beard_c + (255,))
    # 头发 overlay：头顶 + 四周上沿 + 前刘海
    ofr = face_rects(OVER_REGIONS["head"])
    for name in ("top", "left", "right", "back"):
        fill_face(over, ofr[name], hair, FACE_SHADE[name])
    ox, oy, ow, oh = ofr["front"]
    fringe_h = 2 if style not in ("bald", "ninja") else 1
    for xx in range(ow):
        for yy in range(fringe_h):
            if style == "spiky" and yy == 1 and xx % 3 == 0:
                continue
            over.putpixel((ox + xx, oy + yy), shade(hair, FACE_SHADE["front"]) + (255,))
    if style == "long":
        for yy in range(2, 6):
            over.putpixel((ox, oy + yy), hair + (255,))
            over.putpixel((ox + ow - 1, oy + yy), hair + (255,))

def draw_hat(over, kind, seed):
    """在头部 overlay 区追加职业帽饰（覆盖/外扩层）。"""
    ofr = face_rects(OVER_REGIONS["head"])
    tx, ty, tw, td = ofr["top"]
    fx, fy, fw, fh = ofr["front"]
    if kind in ("wizard",):
        col = hx("#4a2a7a")
        # 帽檐（头周一圈在 overlay 盒上沿）
        for x in range(tx - 1, tx + tw + 1):
            for y in range(ty + td - 1, ty + td + 1):
                if 0 <= x < TEX and 0 <= y < TEX:
                    over.putpixel((x, y), col + (255,))
        # 锥帽（前/顶区域向上收窄）
        for i, wdt in enumerate((7, 5, 3, 1)):
            y = ty - 1 - i
            x0 = tx + (tw - wdt) // 2
            for x in range(x0, x0 + wdt):
                if 0 <= y < TEX:
                    over.putpixel((x, y), shade(col, 1.05) + (255,))
    elif kind in ("king", "guard", "knight"):
        gold = hx("#e8c33a") if kind == "king" else hx("#9aa4b0")
        for x in range(fx, fx + fw):
            over.putpixel((x, fy), gold + (255,))
            over.putpixel((x, fy + 1), shade(gold, 0.85) + (255,))
        if kind == "king":
            for x in (fx + 1, fx + 4, fx + 6):
                over.putpixel((x, fy - 1), gold + (255,))
    elif kind in ("chef",):
        col = hx("#f2f2f2")
        for x in range(tx, tx + tw):
            for y in range(ty - 2, ty + 1):
                if 0 <= y < TEX:
                    over.putpixel((x, y), col + (255,))
    elif kind in ("cowboy", "gunslinger"):
        col = hx("#6b4423")
        for x in range(tx - 1, tx + tw + 1):
            over.putpixel((x, ty + td - 1), col + (255,))
        for x in range(tx + 1, tx + tw - 1):
            over.putpixel((x, ty - 1), shade(col, 1.05) + (255,))
    elif kind in ("ninja",):
        col = hx("#22262e")
        for yy in range(fy + 2, fy + 6):
            for xx in range(fx, fx + fw):
                # 留眼缝
                if yy in (fy + 3, fy + 4) and xx in (fx + 1, fx + 2, fx + 5, fx + 6):
                    continue
                over.putpixel((xx, yy), col + (255,))

def draw_body(base, over, r, shirt, pants, role_mod, seed):
    fr = face_rects(r)
    for name, rect in fr.items():
        fill_face(base, rect, shirt, FACE_SHADE[name])
    fx, fy, fw, fh = fr["front"]
    # 衣领
    collar = shade(shirt, 1.25)
    for x in range(fx + 2, fx + fw - 2):
        base.putpixel((x, fy), collar + (255,))
    base.putpixel((fx + 3, fy + 1), collar + (255,))
    base.putpixel((fx + fw - 4, fy + 1), collar + (255,))
    # 职业标识
    if role_mod in ("guard", "knight"):
        steel = hx("#aab4c0")
        for yy in range(fy + 2, fy + 8):
            for xx in range(fx + 1, fx + fw - 1):
                if (xx + yy) % 3 != 0:
                    base.putpixel((xx, yy), steel + (255,))
    elif role_mod == "doctor":
        coat = hx("#eef2f5")
        for xx in range(fx, fx + fw):
            for yy in range(fy + 3, fy + fh):
                if xx < fx + 2 or xx > fx + fw - 3 or yy > fy + 7:
                    base.putpixel((xx, yy), coat + (255,))
        base.putpixel((fx + fw // 2, fy + 4), hx("#2f9e8f") + (255,))
    elif role_mod in ("bartender",):
        vest = hx("#2c2c34")
        for yy in range(fy + 2, fy + fh):
            base.putpixel((fx + 1, yy), vest + (255,))
            base.putpixel((fx + fw - 2, yy), vest + (255,))
        base.putpixel((fx + 3, fy + 2), hx("#111114") + (255,))
        base.putpixel((fx + 4, fy + 2), hx("#111114") + (255,))
    elif role_mod in ("wizard", "priest"):
        trim = hx("#d8c36a")
        for xx in range(fx, fx + fw):
            base.putpixel((xx, fy + fh - 2), trim + (255,))
    elif role_mod == "pirate":
        base.putpixel((fx + fw // 2 - 1, fy + 3), hx("#e8e0c8") + (255,))
        base.putpixel((fx + fw // 2, fy + 3), hx("#e8e0c8") + (255,))
    # 外套/长袍 overlay（body 第二层）
    if role_mod in ("wizard", "king", "priest", "detective", "gunslinger", "cowboy"):
        ofr = face_rects(OVER_REGIONS["body"])
        col = {"wizard": "#3a2368", "king": "#7a2230", "priest": "#33384a",
               "detective": "#5a4632", "gunslinger": "#4a3326",
               "cowboy": "#6b4a2c"}[role_mod]
        ofx, ofy, ofw, ofh = ofr["front"]
        for xx in range(ofw):
            for yy in range(ofh):
                # 开襟长外套：两侧下摆 + 肩
                if xx <= 1 or xx >= ofw - 2 or yy <= 1 or (yy >= ofh - 3 and xx not in (3, 4)):
                    over.putpixel((ofx + xx, ofy + yy), hx(col) + (255,))

def draw_arm(base, r, sleeve, skin, long_sleeve, side):
    fr = face_rects(r)
    for name, (x0, y0, w, h) in fr.items():
        for yy in range(h):
            # 下 4 行：短袖露肤（long_sleeve 时只在最末端留 1 行袖口/手）
            use_skin = (not long_sleeve and yy >= h - 4) or (long_sleeve and yy >= h - 1 and name in ("front", "back", "left", "right"))
            col = skin if use_skin else sleeve
            fill_face_row(base, x0, y0 + yy, w, col, FACE_SHADE[name])

def fill_face_row(img, x, y, w, col, f):
    c = shade(col, f)
    for xx in range(w):
        img.putpixel((x + xx, y), c + (255,))

def draw_leg(base, r, pants, shoes):
    fr = face_rects(r)
    for name, (x0, y0, w, h) in fr.items():
        for yy in range(h):
            col = shoes if yy >= h - 3 else pants
            fill_face_row(base, x0, y0 + yy, w, col, FACE_SHADE[name])

def render_skin(persona, seed):
    tone = hx(persona.get("tone") or SKIN_TONES[seed % len(SKIN_TONES)])
    hair = hx(persona.get("hair") or HAIR_COLORS[(seed * 3 + 1) % len(HAIR_COLORS)])
    shirt = hx(persona.get("shirt") or SHIRTS[(seed * 5 + 2) % len(SHIRTS)])
    pants = hx(persona.get("pants") or PANTS[(seed * 7 + 3) % len(PANTS)])
    shoes = hx(SHOES[seed % len(SHOES)])
    role_mod = persona["mod"]
    img = Image.new("RGBA", (TEX, TEX), (0, 0, 0, 0))
    over = Image.new("RGBA", (TEX, TEX), (0, 0, 0, 0))

    hair_style = persona.get("hairStyle") or ("long" if persona["gender"] == "f" else "short")
    if role_mod == "ninja":
        hair_style = "bald"
    elder = persona.get("age") == "elder"

    draw_head(img, over, BASE_REGIONS["head"], tone, hair, hair_style, seed, elder)
    draw_body(img, over, BASE_REGIONS["body"], shirt, pants, role_mod, seed)
    long_sleeve = role_mod in ("wizard", "king", "priest", "detective", "doctor",
                               "gunslinger", "cowboy", "ninja", "knight")
    draw_arm(img, BASE_REGIONS["armR"], shirt, tone, long_sleeve, "R")
    draw_arm(img, BASE_REGIONS["armL"], shirt, tone, long_sleeve, "L")
    draw_leg(img, BASE_REGIONS["legR"], pants, shoes)
    draw_leg(img, BASE_REGIONS["legL"], pants, shoes)

    # 四肢 overlay 仅在长袍/盔甲等职业加薄薄外层色（保持简单：袖口/裤侧）
    if role_mod in ("wizard", "king", "knight"):
        for key in ("armR", "armL"):
            ofr = face_rects(OVER_REGIONS[key])
            fx, fy, fw, fh = ofr["front"]
            col = hx("#d8c36a") if role_mod in ("wizard", "king") else hx("#c2ccd6")
            for xx in range(fw):
                over.putpixel((fx + xx, fy + fh - 2), col + (255,))

    draw_hat(over, role_mod, seed)
    img.alpha_composite(over)
    return img

def base_opaque_count(img):
    """统计 6 个 base 盒全部面区域内的不透明像素（应为 1632）。"""
    n = 0
    px = img.load()
    for r in BASE_REGIONS.values():
        for (x0, y0, w, h) in face_rects(r).values():
            for y in range(y0, y0 + h):
                for x in range(x0, x0 + w):
                    if px[x, y][3] == 255:
                        n += 1
    return n

def build_personas():
    role_by_style = {en: (zh, category, mod) for en, zh, category, mod in ROLES}
    personas = []
    for pid, name, g, age, role_zh, mod in NAMED:
        style = mod
        zh = role_by_style.get(style, (role_zh, role_zh, mod))[0]
        aliases = sorted(set([pid, name, zh, role_zh, style] + NAMED_ALIASES.get(pid, [])))
        tags = sorted(set([GENDER_ZH[g], AGE_ZH[age], role_zh, zh, style] + ROLE_SYNONYMS.get(style, [])))
        personas.append({"id": pid, "name": name, "gender": g, "age": age,
                         "role": zh, "category": role_zh, "style": style, "mod": mod,
                         "named": True, "aliases": aliases, "tags": tags})

    quota_total = sum(sum(v) for v in QUOTA.values())
    if quota_total != 200 - len(NAMED):
        raise SystemExit(f"QUOTA 总数 {quota_total} != 生成池 {200 - len(NAMED)}")

    for style, counts in QUOTA.items():
        if style not in role_by_style:
            raise SystemExit(f"QUOTA 引用未知 style: {style}")
        zh, category, mod = role_by_style[style]
        # (男青年, 男成年, 男老年, 女青年, 女成年, 女老年)
        plan = [
            ("m", "young", counts[0]), ("m", "adult", counts[1]), ("m", "elder", counts[2]),
            ("f", "young", counts[3]), ("f", "adult", counts[4]), ("f", "elder", counts[5]),
        ]
        seq = {}
        for g, age, n in plan:
            for _ in range(n):
                seq[(g, age)] = seq.get((g, age), 0) + 1
                nn = seq[(g, age)]
                pid = f"{style}_{g}_{age}_{nn:02d}"
                display = f"{zh}·{AGE_ZH[age]}{GENDER_ZH[g]}{nn:02d}"
                aliases = sorted(set([
                    pid, display, zh, category, style,
                    f"{GENDER_ZH[g]}{zh}", f"{AGE_ZH[age]}{GENDER_ZH[g]}{zh}",
                ] + ROLE_SYNONYMS.get(style, [])))
                tags = sorted(set([
                    GENDER_ZH[g], AGE_ZH[age], category, zh, style,
                ] + ROLE_SYNONYMS.get(style, [])))
                personas.append({"id": pid, "name": display, "gender": g, "age": age,
                                 "role": zh, "category": category, "style": style, "mod": mod,
                                 "named": False, "aliases": aliases, "tags": tags})

    if len(personas) != 200:
        raise SystemExit(f"personas 总数 {len(personas)} != 200")
    gender_count = {g: sum(1 for p in personas if p["gender"] == g) for g in GENDERS}
    if gender_count != {"m": 100, "f": 100}:
        raise SystemExit(f"性别配额不是 100/100: {gender_count}")
    return personas

def main():
    root = Path(__file__).resolve().parents[2]
    skin_dir = root / "models" / "skins"
    out_dir = Path(__file__).resolve().parent / "out"
    skin_dir.mkdir(parents=True, exist_ok=True)
    out_dir.mkdir(parents=True, exist_ok=True)

    # W5a：编号规则变化，清理上一代生成 PNG；README 等非 PNG 文件保留。
    # 删除前由工单流程整体备份到 盒子剪辑台/备份/<时间戳>-W5a.../skins-png/。
    for old_png in skin_dir.glob("*.png"):
        old_png.unlink()

    personas = build_personas()
    assert len(personas) == 200
    ids = [p["id"] for p in personas]
    assert len(set(ids)) == 200, "id 重复"
    import re
    assert all(re.fullmatch(r"[a-z0-9_]+", x) for x in ids)

    gender_counts = {g: sum(1 for p in personas if p["gender"] == g) for g in GENDERS}
    age_counts = {a: sum(1 for p in personas if p["age"] == a) for a in AGES}
    manifest = {
        "schema": "mc-skin-manifest/v1.1",
        "updated": "2026-12-18",
        "armType": "classic",
        "source": "generated-original",
        "license": "本项目程序化原创生成，可在本工作台内自由使用与修改；不包含任何 Mojang 官方或第三方玩家皮肤像素。",
        "count": 200,
        "genderCounts": gender_counts,
        "ageCounts": age_counts,
        "skins": [],
    }
    hashes = set()
    sheet_cols, cell, scale = 20, 64, 2
    rows = (len(personas) + sheet_cols - 1) // sheet_cols
    sheet = Image.new("RGBA", (sheet_cols * cell * scale, rows * cell * scale), (30, 30, 38, 255))

    for idx, p in enumerate(personas):
        seed = idx * 131 + 17
        # 让配色随 id 稳定且分散
        rnd = random.Random(p["id"])
        p["tone"] = SKIN_TONES[rnd.randrange(len(SKIN_TONES))]
        p["hair"] = HAIR_COLORS[rnd.randrange(len(HAIR_COLORS))]
        p["shirt"] = SHIRTS[rnd.randrange(len(SHIRTS))]
        p["pants"] = PANTS[rnd.randrange(len(PANTS))]
        img = render_skin(p, seed)
        assert img.size == (64, 64)
        opaque = base_opaque_count(img)
        if opaque != 1632:
            raise SystemExit(f"{p['id']} base 不透明像素 {opaque} != 1632")
        # overlay alpha 仅 0/255（合成后无法区分；改为校验 over 层——这里 img 已合成，
        # 生成过程本身只写 0/255，故仅校验全图 alpha 集合为 0/255）。
        alphas = {a for *_, a in img.getdata()}
        assert alphas <= {0, 255}, f"{p['id']} 出现半透明 alpha: {alphas - {0,255}}"
        raw = img.tobytes()
        h = hashlib.sha256(raw).hexdigest()
        if h in hashes:
            raise SystemExit(f"皮肤字节哈希重复: {p['id']}")
        hashes.add(h)
        fn = f"{p['id']}.png"
        img.save(skin_dir / fn)
        manifest["skins"].append({
            "id": p["id"], "name": p["name"], "gender": p["gender"],
            "age": p["age"], "role": p["role"], "category": p.get("category", p["role"]),
            "profession": p["role"], "style": p["style"],
            "armType": "classic", "file": fn, "sha256": h,
            "source": "generated-original",
            "aliases": p.get("aliases", [p["id"]]),
            "tags": p.get("tags", []),
        })
        thumb = img.resize((cell * scale, cell * scale), Image.NEAREST)
        cx = (idx % sheet_cols) * cell * scale
        cy = (idx // sheet_cols) * cell * scale
        sheet.alpha_composite(thumb, (cx, cy))

    (skin_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    # W5a：同步生成浏览器/Node 共用的精简 JS 索引，供同步 validateMacro 与本地转换器使用。
    js_dir = root / "js"
    js_dir.mkdir(parents=True, exist_ok=True)
    catalog_fields = ("id", "name", "gender", "age", "role", "category",
                      "profession", "style", "aliases", "tags")
    catalog = [{k: s.get(k) for k in catalog_fields} for s in manifest["skins"]]
    js_text = (
        "// 本文件由 tools/mc-skins/generate_skins.py 自动生成，禁止手工修改。\n"
        f"// schema={manifest['schema']} count={manifest['count']} updated={manifest['updated']}\n"
        "export const MC_SKIN_SCHEMA = " + json.dumps(manifest["schema"], ensure_ascii=False) + ";\n"
        "export const MC_SKIN_GENDER_COUNTS = " + json.dumps(gender_counts, ensure_ascii=False) + ";\n"
        "export const MC_SKIN_IDS = Object.freeze(" + json.dumps([s["id"] for s in manifest["skins"]], ensure_ascii=False) + ");\n"
        "export const MC_SKIN_INDEX = Object.freeze(" + json.dumps(catalog, ensure_ascii=False, indent=2) + ");\n"
    )
    (js_dir / "mc-skin-catalog.generated.mjs").write_text(js_text, encoding="utf-8")

    sheet.save(out_dir / "contact-sheet.png")
    print(f"OK: 200 skins -> {skin_dir}")
    print(f"gender: {gender_counts} age: {age_counts}")
    print(f"manifest: {skin_dir / 'manifest.json'}")
    print(f"js index: {js_dir / 'mc-skin-catalog.generated.mjs'}")
    print(f"contact sheet: {out_dir / 'contact-sheet.png'}")

if __name__ == "__main__":
    main()
