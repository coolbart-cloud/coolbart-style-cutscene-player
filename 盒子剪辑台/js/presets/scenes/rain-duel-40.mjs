// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const rainDuel40 = {
  "id": "rain_duel_40",
  "duration": 40,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "暮色雨幕厅堂",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "plains",
    "time": "dusk",
    "weather": "rain",
    "fog": 0.35,
    "particles": "rain",
    "duration": 40,
    "notes": "雨厅雨夜意象：底座场景库没有独立雨厅/棋盘模型（dojo/temple 等木构有墙体屋顶，外部机位会被遮挡），宏语言单 [场景] 也不支持中途切换场景/天气；故以 plains+rain+fog 承载雨幕与殿堂留白，用走位、镜头、字幕区分三层叙述"
  },
  "characters": [
    {
      "id": "A",
      "name": "Arthur",
      "role": "剑士",
      "skin": "hero",
      "position": [
        -2.2,
        0,
        0.35
      ],
      "actions": [
        {
          "time": 0.2,
          "type": "draw_sword",
          "duration": 1.8
        },
        {
          "time": 4.25,
          "type": "walk",
          "path": [
            [
              -2.2,
              15,
              0.35
            ],
            [
              -0.82,
              15,
              0.08
            ]
          ],
          "speed": 0.75,
          "startFacing": 1.7286,
          "endFacing": 1.668
        },
        {
          "time": 7.254,
          "type": "thrust_step",
          "target": "B",
          "nodeId": "h01a",
          "duration": 1.4
        },
        {
          "time": 9.97,
          "type": "deflect_side",
          "target": "B",
          "nodeId": "h02d",
          "duration": 1.2
        },
        {
          "time": 12.554,
          "type": "thrust_step",
          "target": "B",
          "nodeId": "h03a",
          "duration": 1.4
        },
        {
          "time": 21.65,
          "type": "retreat_dodge",
          "target": "B",
          "nodeId": "h04d",
          "duration": 1,
          "path": [
            [
              -0.82,
              15,
              0.08
            ],
            [
              -1.76,
              15,
              0.48
            ]
          ],
          "startFacing": 1.668,
          "endFacing": 1.7845
        },
        {
          "time": 22.72,
          "type": "walk",
          "path": [
            [
              -1.76,
              15,
              0.48
            ],
            [
              -0.82,
              15,
              0.08
            ]
          ],
          "speed": 1.8,
          "startFacing": 1.7845,
          "endFacing": 1.668
        },
        {
          "time": 23.654,
          "type": "thrust_step",
          "target": "B",
          "nodeId": "h05a",
          "duration": 1.4
        },
        {
          "time": 31.6,
          "type": "walk",
          "path": [
            [
              -0.82,
              15,
              0.08
            ],
            [
              -0.9,
              15,
              0.48
            ]
          ],
          "speed": 0.35,
          "startFacing": 1.4474,
          "endFacing": 1.4345
        },
        {
          "time": 33.7,
          "type": "walk",
          "path": [
            [
              -0.9,
              15,
              0.48
            ],
            [
              -0.02,
              15,
              0.86
            ]
          ],
          "speed": 1.6,
          "startFacing": 1.4069,
          "endFacing": 1.5467
        },
        {
          "time": 34.354,
          "type": "thrust_step",
          "target": "B",
          "nodeId": "h06a",
          "duration": 1.4
        }
      ],
      "garment": "mc",
      "outfitState": 0
    },
    {
      "id": "B",
      "name": "Edward",
      "role": "对手",
      "skin": "guard",
      "position": [
        2.2,
        0,
        -0.35
      ],
      "actions": [
        {
          "time": 0.25,
          "type": "plant_staff",
          "duration": 2.5
        },
        {
          "time": 4.25,
          "type": "walk",
          "path": [
            [
              2.2,
              15,
              -0.35
            ],
            [
              0.82,
              15,
              -0.08
            ]
          ],
          "speed": 0.75,
          "startFacing": -1.413,
          "endFacing": -1.4735
        },
        {
          "time": 6.9,
          "type": "sword_parry",
          "target": "A",
          "nodeId": "h01d",
          "duration": 2.5
        },
        {
          "time": 9.6475,
          "type": "feint_lash",
          "target": "A",
          "nodeId": "h02a",
          "duration": 1.75
        },
        {
          "time": 12.644,
          "type": "low_stop",
          "target": "A",
          "nodeId": "h03d",
          "duration": 1.3
        },
        {
          "time": 14.42,
          "type": "stagger",
          "duration": 0.8333,
          "facing": -1.1
        },
        {
          "time": 15.3533,
          "type": "lie_down",
          "duration": 3.2,
          "facing": -1.1
        },
        {
          "time": 18.62,
          "type": "stand",
          "duration": 0.25
        },
        {
          "time": 21.454,
          "type": "thrust_step",
          "target": "A",
          "nodeId": "h04a",
          "duration": 1.4
        },
        {
          "time": 23.85,
          "type": "retreat_dodge",
          "target": "A",
          "nodeId": "h05d",
          "duration": 1,
          "path": [
            [
              0.82,
              15,
              -0.08
            ],
            [
              1.76,
              15,
              0.4
            ]
          ],
          "startFacing": -1.4735,
          "endFacing": -1.6942
        },
        {
          "time": 25,
          "type": "stagger",
          "duration": 0.8333,
          "facing": -1.65
        },
        {
          "time": 25.9333,
          "type": "lie_down",
          "duration": 3.2,
          "facing": -1.65
        },
        {
          "time": 30.4,
          "type": "stand",
          "duration": 0.25
        },
        {
          "time": 31.6,
          "type": "walk",
          "path": [
            [
              1.76,
              15,
              0.4
            ],
            [
              1.64,
              15,
              0.9
            ]
          ],
          "speed": 0.38,
          "startFacing": -1.6942,
          "endFacing": -1.7347
        },
        {
          "time": 34.47,
          "type": "deflect_side",
          "target": "A",
          "nodeId": "h06d",
          "duration": 1.2
        },
        {
          "time": 35.67,
          "type": "walk",
          "path": [
            [
              1.64,
              15,
              0.9
            ],
            [
              2.76,
              15,
              0.94
            ]
          ],
          "speed": 4.54,
          "startFacing": -1.5949,
          "endFacing": -1.5996
        }
      ],
      "garment": "mc",
      "outfitState": 0
    }
  ],
  "camera": [
    {
      "time": 0,
      "type": "cut",
      "shotType": "EXTREME_WIDE",
      "subject": "center",
      "azimuth": 0.08,
      "distance": 17.5,
      "fov": 28,
      "support": "locked_off"
    },
    {
      "time": 0.8,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.04,
      "distance": 14.6,
      "fov": 28,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.1,
      "distanceEnd": 8.8,
      "duration": 5.2
    },
    {
      "time": 6.05,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "center",
      "azimuth": -0.1,
      "distance": 7.4,
      "fov": 28,
      "support": "locked_off"
    },
    {
      "time": 7.15,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.6,
      "fov": 30,
      "support": "locked_off"
    },
    {
      "time": 8.42,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "A",
      "azimuth": 0.18,
      "distance": 3.6,
      "fov": 30,
      "support": "locked_off"
    },
    {
      "time": 9.35,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.05,
      "distance": 8.4,
      "fov": 27,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.12,
      "distanceEnd": 8,
      "duration": 1.4
    },
    {
      "time": 10.6,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.22,
      "distance": 6,
      "fov": 28,
      "support": "handheld"
    },
    {
      "time": 11.15,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 4,
      "fov": 30,
      "support": "locked_off"
    },
    {
      "time": 12.35,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.16,
      "distance": 5.4,
      "fov": 28,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.1,
      "distanceEnd": 4.6,
      "duration": 1.1
    },
    {
      "time": 13.28,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "center",
      "azimuth": 0.08,
      "distance": 6.6,
      "fov": 26,
      "support": "locked_off"
    },
    {
      "time": 13.72,
      "type": "cut",
      "shotType": "HIGH_ANGLE",
      "subject": "B",
      "azimuth": 0.14,
      "distance": 6.8,
      "fov": 29,
      "support": "locked_off"
    },
    {
      "time": 14.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.06,
      "distance": 7.6,
      "fov": 29,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.08,
      "distanceEnd": 8.8,
      "duration": 1.4
    },
    {
      "time": 16.35,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.05,
      "distance": 10.6,
      "fov": 26,
      "support": "locked_off"
    },
    {
      "time": 17.55,
      "type": "cut",
      "shotType": "HIGH_ANGLE",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 9.6,
      "fov": 30,
      "support": "locked_off"
    },
    {
      "time": 18.6,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.06,
      "distance": 10.2,
      "fov": 29,
      "support": "locked_off"
    },
    {
      "time": 19.6,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.32,
      "distance": 4.5,
      "fov": 31,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.18,
      "distanceEnd": 4,
      "duration": 1.2
    },
    {
      "time": 20.95,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "A",
      "azimuth": 0.28,
      "distance": 4.2,
      "fov": 30,
      "support": "locked_off"
    },
    {
      "time": 21.85,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "center",
      "azimuth": 0.06,
      "distance": 7.2,
      "fov": 27,
      "support": "locked_off"
    },
    {
      "time": 22.22,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.24,
      "distance": 6.4,
      "fov": 29,
      "support": "handheld"
    },
    {
      "time": 23.05,
      "type": "cut",
      "shotType": "HIGH_ANGLE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 8.2,
      "fov": 29,
      "support": "locked_off"
    },
    {
      "time": 23.55,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": 0.18,
      "distance": 5.2,
      "fov": 29,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.02,
      "distanceEnd": 4.6,
      "duration": 1
    },
    {
      "time": 24.38,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.08,
      "distance": 7,
      "fov": 27,
      "support": "handheld"
    },
    {
      "time": 25.18,
      "type": "cut",
      "shotType": "HIGH_ANGLE",
      "subject": "B",
      "azimuth": 0.1,
      "distance": 6.8,
      "fov": 29,
      "support": "locked_off"
    },
    {
      "time": 26.45,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.04,
      "distance": 10.8,
      "fov": 26,
      "support": "locked_off"
    },
    {
      "time": 28.55,
      "type": "cut",
      "shotType": "HIGH_ANGLE",
      "subject": "center",
      "azimuth": -0.12,
      "distance": 9.2,
      "fov": 31,
      "support": "locked_off"
    },
    {
      "time": 29.85,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "A",
      "azimuth": 0.18,
      "distance": 5.6,
      "fov": 29,
      "support": "locked_off"
    },
    {
      "time": 30.8,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.06,
      "distance": 11.4,
      "fov": 27,
      "support": "locked_off"
    },
    {
      "time": 31.85,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": -0.2,
      "distance": 5.4,
      "fov": 29,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.06,
      "distanceEnd": 6.4,
      "duration": 2.3
    },
    {
      "time": 34.2,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.02,
      "distance": 8.2,
      "fov": 27,
      "support": "locked_off"
    },
    {
      "time": 34.95,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.16,
      "distance": 5.8,
      "fov": 28,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.1,
      "distanceEnd": 5,
      "duration": 0.9
    },
    {
      "time": 35.55,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "B",
      "azimuth": 0.26,
      "distance": 4,
      "fov": 30,
      "support": "handheld"
    },
    {
      "time": 36.25,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.04,
      "distance": 11.8,
      "fov": 26,
      "support": "locked_off"
    }
  ],
  "subtitles": [
    {
      "time": 0.35,
      "duration": 2.55,
      "speaker": "第一版",
      "text": "第一版：我的讲述——六月初五，雨厅，雨。Edward坐在棋盘前。"
    },
    {
      "time": 3.15,
      "duration": 2.2,
      "speaker": "旁白",
      "text": "Arthur对王上说：雨声很轻，轻得能听见银枪尖上的水滴。"
    },
    {
      "time": 14.75,
      "duration": 1.35,
      "speaker": "王上",
      "text": "王上问：你一剑就胜了Edward？"
    },
    {
      "time": 18.75,
      "duration": 1.8,
      "speaker": "第二版",
      "text": "第二版：王上的猜疑——这一场雨，也许只是你们合演的一局棋。"
    },
    {
      "time": 27.55,
      "duration": 1.65,
      "speaker": "王上",
      "text": "王上说：他倒下得太慢了，像是故意把枪递给你。"
    },
    {
      "time": 30.95,
      "duration": 1.7,
      "speaker": "第三版",
      "text": "第三版：没有说出口的答案——雨一直下，我们谁也没有先倒下。"
    },
    {
      "time": 36.75,
      "duration": 1.9,
      "speaker": "旁白",
      "text": "雨还在下。雨厅里只有落子声；这一剑有没有刺出，没人知道。"
    }
  ],
  "effects": [
    {
      "time": 8.15,
      "type": "spark",
      "id": "fx_spark_1",
      "position": [
        -0.013,
        17.05,
        0.001
      ],
      "count": 36,
      "size": 0.06,
      "speed": 6,
      "spread": 2.2,
      "life": 0.45,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 10.75,
      "type": "spark",
      "id": "fx_spark_2",
      "position": [
        0.012,
        17.05,
        -0.001
      ],
      "count": 36,
      "size": 0.06,
      "speed": 6,
      "spread": 2.2,
      "life": 0.45,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 13.45,
      "type": "spark",
      "id": "fx_spark_3",
      "position": [
        -0.013,
        17.05,
        0.001
      ],
      "count": 36,
      "size": 0.06,
      "speed": 6,
      "spread": 2.2,
      "life": 0.45,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 35.25,
      "type": "spark",
      "id": "fx_spark_4",
      "position": [
        0.794,
        17.05,
        0.88
      ],
      "count": 36,
      "size": 0.06,
      "speed": 6,
      "spread": 2.2,
      "life": 0.45,
      "gravity": -4,
      "burst": true
    }
  ],
  "dependencies": [
    {
      "fromChar": "B",
      "fromTime": 14.42,
      "toChar": "B",
      "toTime": 15.3533,
      "on": "onComplete",
      "delay": 0.1
    },
    {
      "fromChar": "B",
      "fromTime": 25,
      "toChar": "B",
      "toTime": 25.9333,
      "on": "onComplete",
      "delay": 0.1
    }
  ],
  "story": "里，六月初五，雨厅下雨。Arthur对王上讲述自己如何杀死Edward：雨水顺着青黑屋檐落下，Edward坐在棋盘前听雨，Arthur按住剑柄站在门外。第一版“我的讲述”把这场决斗拍成一局静—动—静的棋：前六秒极慢对峙，两人从相距四米缓慢压步靠近，长焦把两道人影压在同一片雨幕里；随后突然贴身，Arthur先突刺、Edward银枪反撩、Arthur再一记追距突刺，Edward低位截停晚了一线，踉跄倒向侧后。镜头用低机位贴雨地、过肩长焦、突然推近与高俯拍，把他拍成赢家；Edward倒地后画面静止两秒余。\n王上却起了疑心：Edward倒得太慢，像是故意把枪递过去。第二版“王上的猜疑”把同一场雨重新摆成一盘约定好的棋：Arthur先垂剑，Edward一枪刺空，Arthur斜后撤步让开；Arthur追回原位再刺，Edward也斜后撤步让开，然后慢慢倒向右后。这里没有第一版的连击，只有两拍错身和更长、更冷的倒地静止；高俯拍与侧逆光特写让两人的“让招”显形，镜头在静默里停得比第一版更久。\n第三版“没有说出口的答案”不再给出胜负：Edward重新站起，两人在雨幕里错身缓移半步保持两米六；Arthur忽然压步追近近一米，刺出与前两版同样的一剑，Edward只是侧拨，剑刃与枪尖停在雨中，Edward受推力向后滑退半步，两人重新拉开约二点七八米对立。最后三秒七五，镜头留白定格不动，只有雨丝和水珠在动——谁也没有倒下，棋局没有答案。",
  "storyboard": "【雨厅雨中对决 · WP46 镜头分镜（32镜 / 40s / 2轨 / 6对攻防 / 三段叙事层）】\n叙事结构：第一版“我的讲述”（0–18.6s，静0–6.05→动6.05–14.55→静14.55–18.60）→第二版“王上的猜疑”（18.6–30.8s，三镜对峙→两拍错身→长静止）→第三版“没有说出口的答案”（30.8–40.0s，错身缓移→追距一刺→3.75s留白定格）。\n镜头1（0.00s，EXTREME_WIDE/locked_off）：极慢对峙：雨厅雨幕极远景，低照度雨丝成竖线，两道人影相距4.4m、几乎不动（长焦28°压缩）。\n镜头2（0.80s，WIDE/handheld）：一镜极慢推近5.2s：两人像棋盘上两枚未落定的黑白子，雨滴在脚边成涟漪，镜头推到将即。\n镜头3（6.05s，LOW_ANGLE/locked_off）：低机位贴雨地：脚底水花与衣摆入画，长焦压缩约1.65m接触距，剑鞘与枪尖同时前指。\n镜头4（7.15s，OVER_SHOULDER/locked_off）：过肩长焦看Arthur先出剑：突刺追距，Edward横剑硬架（接触8.15，固定四键包络）。\n镜头5（8.42s，CLOSE_UP/locked_off）：接触后冷峻特写：雨珠沿剑脊滑落，Arthur呼吸不乱。\n镜头6（9.35s，WIDE/handheld）：横向跟拍Edward银枪反撩，Arthur侧拨（接触10.75），长焦压缩雨幕与两人间距。\n镜头7（10.60s，MEDIUM_WIDE/handheld）：Edward反撩被侧拨：枪尖擦过雨幕，守方Arthur不后退（接触10.75）。\n镜头8（11.15s，MEDIUM_CLOSE_UP/locked_off）：Edward收枪一顿，雨水顺枪杆滴落。\n镜头9（12.35s，MEDIUM/handheld）：镜头突然贴近Arthur：他沉肩换步、剑尖压低，画面几乎只剩两道黑影。\n镜头10（13.28s，LOW_ANGLE/locked_off）：低机位仰拍决出胜负的一刺（接触13.45）：剑光劈开雨帘，Edward低位截停晚了一线。\n镜头11（13.72s，HIGH_ANGLE/locked_off）：俯拍Edward向侧后踉跄（stagger14.42），雨水在脚边炸开，像一枚黑子被提起。\n镜头12（14.55s，MEDIUM_WIDE/handheld）：镜头慢慢后撤：Edward倒地（lie_down15.35），Arthur独立雨中不动。\n镜头13（16.35s，WIDE/locked_off）：留白定格一：长焦远观，Edward平躺雨地、Arthur持剑垂立，静止约2秒余，只有雨在动。\n镜头14（17.55s，HIGH_ANGLE/locked_off）：高俯拍收束第一版：一立一卧、相距约1.65m，像棋局落子后的空盘。\n镜头15（18.60s，WIDE/locked_off）：王上的猜疑：同一场雨被重新摆成一盘棋；Edward从地上缓缓撑起（stand18.62）。\n镜头16（19.60s，MEDIUM_CLOSE_UP/handheld）：侧逆光看Edward的眼睛：没有败者惊恐，只有平静，暗示这是约定好的让招。\n镜头17（20.95s，CLOSE_UP/locked_off）：Arthur侧脸特写：他也在等，手掌始终没有握紧剑柄。\n镜头18（21.85s，LOW_ANGLE/locked_off）：低机位第二次对峙：两人相距约1.65m，Arthur反而先把剑垂下，雨滴在中间积成一线。\n镜头19（22.22s，MEDIUM_WIDE/handheld）：Edward银枪先动：突刺越过Arthur肩侧，Arthur斜后撤步让开（接触22.35，移动防守三键）。\n镜头20（23.05s，HIGH_ANGLE/locked_off）：俯拍错身：枪尖扎进雨地，Arthur退到左后1m，两人之间空出一段不自然的距离。\n镜头21（23.55s，MEDIUM/handheld）：Arthur不急不缓追回原位（walk22.72–23.27），像棋子被放回格点。\n镜头22（24.38s，MEDIUM_WIDE/handheld）：Arthur突进一刺（接触24.55）：守方Edward斜后撤步1m，枪杆没有真正封住剑路（移动防守三键）。\n镜头23（25.18s，HIGH_ANGLE/locked_off）：俯拍Edward一软（stagger25.00）再倒向右后（lie_down25.93）：这一次倒得更慢、更久。\n镜头24（26.45s，WIDE/locked_off）：留白定格二：Arthur收剑退半步，Edward仰躺雨地；比第一版多出近一秒静止，像在等对方先起身。\n镜头25（28.55s，HIGH_ANGLE/locked_off）：高俯拍静默：雨落在两人之间，Edward一动不动，Arthur也没有补上最后一剑。\n镜头26（29.85s，LOW_ANGLE/locked_off）：低机位看Arthur：他垂下眼，像是听见了雨厅外更远的雨声。\n镜头27（30.80s，WIDE/locked_off）：没有说出口的答案：Edward已经站起（stand30.40），两人重新隔雨相望；镜头拉远，雨幕像未落子的棋盘。\n镜头28（31.85s，MEDIUM/handheld）：极慢横向移镜2.3s：两人错身缓移半步，Arthur-0.82→-0.90、Edward1.76→1.64，在雨幕里保持约2.6m。\n镜头29（34.20s，WIDE/locked_off）：长焦中景：Arthur忽然压步追近（walk33.70–34.30，追距0.96m），Edward把枪横在身前不再退。\n镜头30（34.95s，MEDIUM/handheld）：贴身推近Arthur最后一刺（接触35.25）：同样的突刺，这一次守方只是侧拨，没有倒下。\n镜头31（35.55s，CLOSE_UP/handheld）：Edward侧拨后受推力向后退半步（walk35.67–35.92），剑刃与枪尖停在雨中，间距从接触1.6m重新打开并稳定在约2.78m。\n镜头32（36.25s，WIDE/locked_off）：最后留白定格3.75s：Arthur与Edward相隔约2.78m对立，谁也没有倒下；雨一直下，棋局没有答案。",
  "macro": "[场景]\ntype=plains\nweather=rain\ntime=dusk\nfog=0.35\nparticles=rain\nduration=40\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.08 dist=17.5 support=locked_off fov=28\n0.8: cut shot=WIDE subject=center az=0.04 dist=14.6 support=handheld az_end=-0.1 dist_end=8.8 dur=5.2 fov=28 moves=1\n6.05: cut shot=LOW_ANGLE subject=center az=-0.1 dist=7.4 support=locked_off fov=28\n7.15: cut shot=OVER_SHOULDER subject=A over=B dist=4.6 support=locked_off fov=30\n8.42: cut shot=CLOSE_UP subject=A az=0.18 dist=3.6 support=locked_off fov=30\n9.35: cut shot=WIDE subject=center az=-0.05 dist=8.4 support=handheld az_end=0.12 dist_end=8 dur=1.4 fov=27 moves=1\n10.6: cut shot=MEDIUM_WIDE subject=B az=-0.22 dist=6 support=handheld fov=28\n11.15: cut shot=MEDIUM_CLOSE_UP subject=B az=0.22 dist=4 support=locked_off fov=30\n12.35: cut shot=MEDIUM subject=A az=-0.16 dist=5.4 support=handheld az_end=0.1 dist_end=4.6 dur=1.1 fov=28 moves=1\n13.28: cut shot=LOW_ANGLE subject=center az=0.08 dist=6.6 support=locked_off fov=26\n13.72: cut shot=HIGH_ANGLE subject=B az=0.14 dist=6.8 support=locked_off fov=29\n14.55: cut shot=MEDIUM_WIDE subject=center az=-0.06 dist=7.6 support=handheld az_end=0.08 dist_end=8.8 dur=1.4 fov=29 moves=1\n16.35: cut shot=WIDE subject=center az=0.05 dist=10.6 support=locked_off fov=26\n17.55: cut shot=HIGH_ANGLE subject=center az=0.1 dist=9.6 support=locked_off fov=30\n18.6: cut shot=WIDE subject=center az=-0.06 dist=10.2 support=locked_off fov=29\n19.6: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.32 dist=4.5 support=handheld az_end=-0.18 dist_end=4 dur=1.2 fov=31 moves=1\n20.95: cut shot=CLOSE_UP subject=A az=0.28 dist=4.2 support=locked_off fov=30\n21.85: cut shot=LOW_ANGLE subject=center az=0.06 dist=7.2 support=locked_off fov=27\n22.22: cut shot=MEDIUM_WIDE subject=B az=-0.24 dist=6.4 support=handheld fov=29\n23.05: cut shot=HIGH_ANGLE subject=center az=0.12 dist=8.2 support=locked_off fov=29\n23.55: cut shot=MEDIUM subject=A az=0.18 dist=5.2 support=handheld az_end=0.02 dist_end=4.6 dur=1 fov=29 moves=1\n24.38: cut shot=MEDIUM_WIDE subject=center az=-0.08 dist=7 support=handheld fov=27\n25.18: cut shot=HIGH_ANGLE subject=B az=0.1 dist=6.8 support=locked_off fov=29\n26.45: cut shot=WIDE subject=center az=0.04 dist=10.8 support=locked_off fov=26\n28.55: cut shot=HIGH_ANGLE subject=center az=-0.12 dist=9.2 support=locked_off fov=31\n29.85: cut shot=LOW_ANGLE subject=A az=0.18 dist=5.6 support=locked_off fov=29\n30.8: cut shot=WIDE subject=center az=0.06 dist=11.4 support=locked_off fov=27\n31.85: cut shot=MEDIUM subject=B az=-0.2 dist=5.4 support=handheld az_end=0.06 dist_end=6.4 dur=2.3 fov=29 moves=1\n34.2: cut shot=WIDE subject=center az=0.02 dist=8.2 support=locked_off fov=27\n34.95: cut shot=MEDIUM subject=A az=-0.16 dist=5.8 support=handheld az_end=0.1 dist_end=5 dur=0.9 fov=28 moves=1\n35.55: cut shot=CLOSE_UP subject=B az=0.26 dist=4 support=handheld fov=30\n36.25: cut shot=WIDE subject=center az=0.04 dist=11.8 support=locked_off fov=26\n\n[人物A]\nskin=hero pos=-2.2,0,0.35 garment=mc outfit=0\n0.2: draw_sword dur=1.8\n4.25: walk path=-2.2,15,0.35;-0.82,15,0.08 speed=0.75 face_start=1.7286 face_end=1.668\n7.254: thrust_step nid=h01a dur=1.4 target=B\n9.97: deflect_side nid=h02d dur=1.2 target=B\n12.554: thrust_step nid=h03a dur=1.4 target=B\n21.65: retreat_dodge nid=h04d path=-0.82,15,0.08;-1.76,15,0.48 dur=1 target=B face_start=1.668 face_end=1.7845\n22.72: walk path=-1.76,15,0.48;-0.82,15,0.08 speed=1.8 face_start=1.7845 face_end=1.668\n23.654: thrust_step nid=h05a dur=1.4 target=B\n31.6: walk path=-0.82,15,0.08;-0.9,15,0.48 speed=0.35 face_start=1.4474 face_end=1.4345\n33.7: walk path=-0.9,15,0.48;-0.02,15,0.86 speed=1.6 face_start=1.4069 face_end=1.5467\n34.354: thrust_step nid=h06a dur=1.4 target=B\n\n[人物B]\nskin=guard pos=2.2,0,-0.35 garment=mc outfit=0\n0.25: plant_staff dur=2.5\n4.25: walk path=2.2,15,-0.35;0.82,15,-0.08 speed=0.75 face_start=-1.413 face_end=-1.4735\n6.9: sword_parry nid=h01d dur=2.5 target=A\n9.6475: feint_lash nid=h02a dur=1.75 target=A\n12.644: low_stop nid=h03d dur=1.3 target=A\n14.42: stagger dur=0.8333 face=-1.1\n15.3533: lie_down dur=3.2 face=-1.1\n18.62: stand dur=0.25\n21.454: thrust_step nid=h04a dur=1.4 target=A\n23.85: retreat_dodge nid=h05d path=0.82,15,-0.08;1.76,15,0.4 dur=1 target=A face_start=-1.4735 face_end=-1.6942\n25: stagger dur=0.8333 face=-1.65\n25.9333: lie_down dur=3.2 face=-1.65\n30.4: stand dur=0.25\n31.6: walk path=1.76,15,0.4;1.64,15,0.9 speed=0.38 face_start=-1.6942 face_end=-1.7347\n34.47: deflect_side nid=h06d dur=1.2 target=A\n35.67: walk path=1.64,15,0.9;2.76,15,0.94 speed=4.54 face_start=-1.5949 face_end=-1.5996\n\n[字幕]\n0.35: 第一版 \"第一版：我的讲述——六月初五，雨厅，雨。Edward坐在棋盘前。\" dur=2.55\n3.15: 旁白 \"Arthur对王上说：雨声很轻，轻得能听见银枪尖上的水滴。\" dur=2.2\n14.75: 王上 \"王上问：你一剑就胜了Edward？\" dur=1.35\n18.75: 第二版 \"第二版：王上的猜疑——这一场雨，也许只是你们合演的一局棋。\" dur=1.8\n27.55: 王上 \"王上说：他倒下得太慢了，像是故意把枪递给你。\" dur=1.65\n30.95: 第三版 \"第三版：没有说出口的答案——雨一直下，我们谁也没有先倒下。\" dur=1.7\n36.75: 旁白 \"雨还在下。雨厅里只有落子声；这一剑有没有刺出，没人知道。\" dur=1.9\n\n[依赖]\nfrom=B@14.42 to=B@15.3533 on=onComplete delay=0.1\nfrom=B@25 to=B@25.9333 on=onComplete delay=0.1\n\n[特效]\n8.15: spark pos=-0.013,17.05,0.001 id=fx_spark_1 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n10.75: spark pos=0.012,17.05,-0.001 id=fx_spark_2 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n13.45: spark pos=-0.013,17.05,0.001 id=fx_spark_3 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n35.25: spark pos=0.794,17.05,0.88 id=fx_spark_4 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n",
  "combatRelations": [
    {
      "id": "h01",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "sword_parry",
      "attackNid": "h01a",
      "defenseNid": "h01d",
      "distanceKeys": [
        {
          "dt": -0.896,
          "distance": 1.6
        },
        {
          "dt": -0.448,
          "distance": 2.7
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.504,
          "distance": 2.95
        }
      ],
      "defenseShare": 0.77
    },
    {
      "id": "h02",
      "attacker": "B",
      "defender": "A",
      "attackAction": "feint_lash",
      "defenseAction": "deflect_side",
      "attackNid": "h02a",
      "defenseNid": "h02d",
      "distanceKeys": [
        {
          "dt": -0.78,
          "distance": 1.6
        },
        {
          "dt": -0.39,
          "distance": 2.575
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.42,
          "distance": 2.776
        }
      ],
      "defenseShare": 0.76
    },
    {
      "id": "h03",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "low_stop",
      "attackNid": "h03a",
      "defenseNid": "h03d",
      "distanceKeys": [
        {
          "dt": -0.806,
          "distance": 1.6
        },
        {
          "dt": -0.403,
          "distance": 2.608
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.494,
          "distance": 2.95
        }
      ],
      "defenseShare": 0.78
    },
    {
      "id": "h04",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "retreat_dodge",
      "attackNid": "h04a",
      "defenseNid": "h04d",
      "distanceKeys": [
        {
          "dt": -0.7,
          "distance": 1.6
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.3,
          "distance": 2.5
        }
      ]
    },
    {
      "id": "h05",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "retreat_dodge",
      "attackNid": "h05a",
      "defenseNid": "h05d",
      "distanceKeys": [
        {
          "dt": -0.7,
          "distance": 1.6
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.3,
          "distance": 2.5
        }
      ]
    },
    {
      "id": "h06",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "deflect_side",
      "attackNid": "h06a",
      "defenseNid": "h06d",
      "distanceKeys": [
        {
          "dt": -0.78,
          "distance": 1.6
        },
        {
          "dt": -0.39,
          "distance": 2.575
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.42,
          "distance": 2.776
        }
      ],
      "defenseShare": 0.77
    }
  ],
  "name": "雨中静斗",
  "description": "雨中静斗：雨幕厅堂中的双人决斗，同一招突刺分三段重述（静—动—静），追距、撤步与静止时长各不相同，40 秒双人武器攻防。"
};

export default rainDuel40;
