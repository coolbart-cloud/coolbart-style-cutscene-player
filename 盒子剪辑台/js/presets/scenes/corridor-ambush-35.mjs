// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const corridorAmbush35 = {
  "id": "corridor_ambush_35",
  "name": "暗廊夹击",
  "description": "暗廊夹击：夜间室内三轨剑斗，含同刻夹击、高分担格挡、斜向移动防守追击与力竭仰面躺地收束，41 秒三人武器攻防。",
  "duration": 41,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "夜间暗廊与闸门大厅",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "interior",
    "time": "night",
    "duration": 41
  },
  "characters": [
    {
      "id": "A",
      "name": "Arthur",
      "skin": "hero",
      "position": [
        -1.65,
        0,
        0.35
      ],
      "actions": [
        {
          "time": 1.236,
          "type": "overhead_swing",
          "duration": 2.2,
          "target": "C",
          "nodeId": "g01a"
        },
        {
          "time": 6.0925,
          "type": "walk",
          "path": [
            [
              -1.65,
              15,
              0.35
            ],
            [
              -0.972,
              15,
              -0.004
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.4801,
          "endFacing": 1.2217
        },
        {
          "time": 6.74,
          "type": "rising_swing",
          "duration": 2,
          "target": "C",
          "nodeId": "g03a"
        },
        {
          "time": 9.7554,
          "type": "walk",
          "path": [
            [
              -0.972,
              15,
              -0.004
            ],
            [
              -0.553,
              15,
              0.04
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.1325,
          "endFacing": 1.0472
        },
        {
          "time": 10.166,
          "type": "sweep_cut",
          "duration": 1.8,
          "target": "C",
          "nodeId": "g04a"
        },
        {
          "time": 13.8,
          "type": "dodge_weapon",
          "nodeId": "g05d",
          "path": [
            [
              -0.553,
              15,
              0.04
            ],
            [
              -2.617,
              15,
              1.215
            ]
          ],
          "duration": 1,
          "target": "C",
          "startFacing": 1.0472,
          "endFacing": 1.6757
        },
        {
          "time": 16.4972,
          "type": "walk",
          "path": [
            [
              -2.617,
              15,
              1.215
            ],
            [
              -0.715,
              15,
              0.431
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.6757,
          "endFacing": 1.3092
        },
        {
          "time": 18.036,
          "type": "overhead_swing",
          "duration": 2.2,
          "target": "C",
          "nodeId": "p06a"
        },
        {
          "time": 21.8001,
          "type": "walk",
          "path": [
            [
              -0.715,
              15,
              0.431
            ],
            [
              -0.318,
              15,
              0.515
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.1797,
          "endFacing": 1.1342
        },
        {
          "time": 22.2,
          "type": "retreat_dodge",
          "nodeId": "g08d",
          "path": [
            [
              -0.318,
              15,
              0.515
            ],
            [
              -0.539,
              15,
              -1.85
            ]
          ],
          "duration": 1,
          "target": "C",
          "startFacing": 1.1342,
          "endFacing": 0.5057
        },
        {
          "time": 25.7194,
          "type": "walk",
          "path": [
            [
              -0.539,
              15,
              -1.85
            ],
            [
              0.304,
              15,
              0.354
            ]
          ],
          "speed": 1.45,
          "startFacing": 0.5358,
          "endFacing": 0.7854
        },
        {
          "time": 27.4668,
          "type": "flower_thrust",
          "duration": 2.8,
          "target": "C",
          "nodeId": "g10a"
        },
        {
          "time": 32.4126,
          "type": "walk",
          "path": [
            [
              0.304,
              15,
              0.354
            ],
            [
              0.809,
              15,
              1.159
            ]
          ],
          "speed": 1.45,
          "startFacing": 0.7576,
          "endFacing": 0.8728
        },
        {
          "time": 33.188,
          "type": "cloud_hew",
          "duration": 2.6,
          "target": "C",
          "nodeId": "g12a"
        },
        {
          "time": 35.95,
          "type": "sheathe_sword",
          "duration": 2
        }
      ],
      "garment": "mc",
      "outfitState": 0
    },
    {
      "id": "B",
      "name": "Edward",
      "skin": "villager",
      "position": [
        1.65,
        0,
        -0.35
      ],
      "actions": [
        {
          "time": 4.0034,
          "type": "walk",
          "path": [
            [
              1.65,
              15,
              -0.35
            ],
            [
              1.541,
              15,
              -0.891
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.2161,
          "endFacing": -0.8728
        },
        {
          "time": 4.504,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "C",
          "nodeId": "g02a"
        },
        {
          "time": 9.3,
          "type": "walk",
          "path": [
            [
              1.541,
              15,
              -0.891
            ],
            [
              3.4,
              15,
              -1
            ]
          ],
          "speed": 1.77,
          "startFacing": -0.6024,
          "endFacing": -1.0727
        },
        {
          "time": 17.145,
          "type": "walk",
          "path": [
            [
              3.4,
              15,
              -1
            ],
            [
              1.66,
              15,
              -0.553
            ]
          ],
          "speed": 1.45,
          "startFacing": -0.9432,
          "endFacing": -0.5236
        },
        {
          "time": 18.504,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "C",
          "nodeId": "p07a"
        },
        {
          "time": 23.8597,
          "type": "walk",
          "path": [
            [
              1.66,
              15,
              -0.553
            ],
            [
              2.477,
              15,
              0.271
            ]
          ],
          "speed": 1.45,
          "startFacing": -0.2831,
          "endFacing": -0.96
        },
        {
          "time": 24.78,
          "type": "roll_out",
          "nodeId": "g09d",
          "path": [
            [
              2.477,
              15,
              0.271
            ],
            [
              2.284,
              15,
              -2.097
            ]
          ],
          "duration": 1.6,
          "target": "C",
          "startFacing": -0.96,
          "endFacing": -0.3313
        },
        {
          "time": 29.28,
          "type": "walk",
          "path": [
            [
              2.284,
              15,
              -2.097
            ],
            [
              3.218,
              15,
              2.535
            ]
          ],
          "speed": 2.49,
          "startFacing": -0.1345,
          "endFacing": -2.0074
        },
        {
          "time": 31.3,
          "type": "retreat_dodge",
          "nodeId": "g11d",
          "path": [
            [
              3.218,
              15,
              2.535
            ],
            [
              3.439,
              15,
              4.9
            ]
          ],
          "duration": 1,
          "target": "C",
          "startFacing": -2.0074,
          "endFacing": -2.6359
        },
        {
          "time": 34,
          "type": "walk",
          "path": [
            [
              3.439,
              15,
              4.9
            ],
            [
              2.5,
              15,
              0.8
            ]
          ],
          "speed": 2.21,
          "startFacing": -2.6359,
          "endFacing": -0.6202
        },
        {
          "time": 36.25,
          "type": "sheathe_sword",
          "duration": 2
        }
      ],
      "garment": "mc",
      "outfitState": 0
    },
    {
      "id": "C",
      "name": "Henry",
      "skin": "wizard",
      "position": [
        0,
        0,
        0
      ],
      "actions": [
        {
          "time": 1.8148,
          "type": "overhead_block",
          "duration": 1.208,
          "target": "A",
          "nodeId": "g01d"
        },
        {
          "time": 4.2427,
          "type": "walk",
          "path": [
            [
              0,
              15,
              0
            ],
            [
              0.3,
              15,
              0.15
            ]
          ],
          "speed": 1.45
        },
        {
          "time": 4.594,
          "type": "sweep_block",
          "duration": 1.3,
          "target": "B",
          "nodeId": "g02d"
        },
        {
          "time": 6.7747,
          "type": "walk",
          "path": [
            [
              0.3,
              15,
              0.15
            ],
            [
              0.55,
              15,
              0.55
            ]
          ],
          "speed": 1.45
        },
        {
          "time": 7.22,
          "type": "deflect_side",
          "duration": 1.2,
          "target": "A",
          "nodeId": "g03d"
        },
        {
          "time": 9.9074,
          "type": "walk",
          "path": [
            [
              0.55,
              15,
              0.55
            ],
            [
              0.85,
              15,
              0.85
            ]
          ],
          "speed": 1.45
        },
        {
          "time": 10.32,
          "type": "spiral_unload",
          "duration": 1.4,
          "target": "A",
          "nodeId": "g04d"
        },
        {
          "time": 13.404,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "A",
          "nodeId": "g05a"
        },
        {
          "time": 18.15,
          "type": "sword_parry",
          "duration": 2.5,
          "target": "A",
          "nodeId": "p06d"
        },
        {
          "time": 20.9741,
          "type": "walk",
          "path": [
            [
              0.85,
              15,
              0.85
            ],
            [
              1.15,
              15,
              1.2
            ]
          ],
          "speed": 1.45
        },
        {
          "time": 21.412,
          "type": "spin_parry_thrust",
          "duration": 2.4,
          "target": "A",
          "nodeId": "g08a"
        },
        {
          "time": 24.7,
          "type": "whip_lash",
          "duration": 2,
          "target": "B",
          "nodeId": "g09a"
        },
        {
          "time": 27.9714,
          "type": "walk",
          "path": [
            [
              1.15,
              15,
              1.2
            ],
            [
              1.45,
              15,
              1.5
            ]
          ],
          "speed": 1.45
        },
        {
          "time": 28.384,
          "type": "near_miss_wrap",
          "duration": 1.2,
          "target": "A",
          "nodeId": "g10d"
        },
        {
          "time": 30.4281,
          "type": "walk",
          "path": [
            [
              1.45,
              15,
              1.5
            ],
            [
              1.75,
              15,
              1.85
            ]
          ],
          "speed": 1.45
        },
        {
          "time": 30.866,
          "type": "sweep_cut",
          "duration": 1.8,
          "target": "B",
          "nodeId": "g11a"
        },
        {
          "time": 33.3221,
          "type": "walk",
          "path": [
            [
              1.75,
              15,
              1.85
            ],
            [
              2.05,
              15,
              2.2
            ]
          ],
          "speed": 1.45
        },
        {
          "time": 33.76,
          "type": "pin_press",
          "duration": 1.6,
          "target": "A",
          "nodeId": "g12d"
        },
        {
          "time": 35.65,
          "type": "stagger",
          "duration": 0.85
        },
        {
          "time": 36.65,
          "type": "lie_down",
          "duration": 3.4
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
      "azimuth": 0.15,
      "distance": 17,
      "fov": 50,
      "support": "locked_off"
    },
    {
      "time": 1,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.3,
      "distance": 8.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 1.9,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "C",
      "over": "A",
      "distance": 5,
      "support": "locked_off"
    },
    {
      "time": 2.25,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "C",
      "distance": 4,
      "support": "handheld"
    },
    {
      "time": 2.6,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "C",
      "over": "A",
      "distance": 4.3,
      "support": "locked_off"
    },
    {
      "time": 3.3,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": 0.26,
      "distance": 3.4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 4.1,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": -0.2,
      "distance": 6.6,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 4.55,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "C",
      "distance": 4.7,
      "support": "locked_off"
    },
    {
      "time": 5.4,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "C",
      "over": "B",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 6.1,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.3,
      "distance": 3.4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 6.9,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.16,
      "distance": 9.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 7.3,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "C",
      "distance": 4.6,
      "support": "locked_off"
    },
    {
      "time": 8,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "C",
      "over": "A",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 8.7,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "C",
      "azimuth": 0.3,
      "distance": 4.6,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 9.5,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.42,
      "distance": 8.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 9.95,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.2,
      "distance": 10.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 10.3,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "C",
      "distance": 4.7,
      "support": "locked_off"
    },
    {
      "time": 11.3,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "C",
      "over": "A",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 12.05,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": -0.28,
      "distance": 3.4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 12.8,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.18,
      "distance": 9.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 13.5,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "C",
      "over": "A",
      "distance": 3.9,
      "support": "handheld"
    },
    {
      "time": 14.4,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.5,
      "distance": 7.2,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 15.2,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": 0.3,
      "distance": 6.2,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 15.9,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 6.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 16.6,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "C",
      "distance": 5.4,
      "support": "locked_off"
    },
    {
      "time": 17.4,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "C",
      "distance": 3.9,
      "support": "handheld"
    },
    {
      "time": 18.1,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.22,
      "distance": 10,
      "fov": 48,
      "support": "locked_off"
    },
    {
      "time": 18.6,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "C",
      "over": "A",
      "distance": 4.4,
      "support": "locked_off"
    },
    {
      "time": 19.4,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "C",
      "over": "B",
      "distance": 3.7,
      "support": "handheld"
    },
    {
      "time": 20.1,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": 0.2,
      "distance": 3.6,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 20.8,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.25,
      "distance": 7.6,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 21.6,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "C",
      "distance": 4.5,
      "support": "locked_off"
    },
    {
      "time": 22.4,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "C",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 23.2,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.46,
      "distance": 7,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 24.05,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 6.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 24.75,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "C",
      "distance": 3.9,
      "support": "handheld"
    },
    {
      "time": 25.9,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "C",
      "over": "B",
      "distance": 4.5,
      "support": "locked_off"
    },
    {
      "time": 26.6,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.24,
      "distance": 3.5,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 27.4,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.15,
      "distance": 9.6,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 28.5,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "C",
      "over": "A",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 29.3,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": 0.3,
      "distance": 3.4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 30,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.18,
      "distance": 10.2,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 30.8,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "C",
      "over": "B",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 31.7,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.5,
      "distance": 7,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 32.5,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": -0.1,
      "distance": 6.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 33.2,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "C",
      "distance": 4.6,
      "support": "locked_off"
    },
    {
      "time": 34.8,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "C",
      "over": "A",
      "distance": 3.7,
      "support": "handheld"
    },
    {
      "time": 35.6,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": 0.28,
      "distance": 3.4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 36.5,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": -0.26,
      "distance": 3.6,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 37,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.2,
      "distance": 7.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 37.6,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.25,
      "distance": 11.5,
      "fov": 48,
      "support": "locked_off"
    },
    {
      "time": 38.3,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.22,
      "distance": 7.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 39.6,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.28,
      "distance": 11.5,
      "fov": 48,
      "support": "locked_off"
    }
  ],
  "subtitles": [
    {
      "time": 0.55,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "别散开，一起上。",
      "duration": 1.5
    },
    {
      "time": 9.7,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "Arthur——门落下来了！",
      "duration": 1.5
    },
    {
      "time": 17.7,
      "speaker": "Henry",
      "speakerId": "C",
      "text": "两个一起上，也好。",
      "duration": 1.4
    },
    {
      "time": 24.6,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "换我！",
      "duration": 0.9
    },
    {
      "time": 36.9,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "到此为止。",
      "duration": 1
    }
  ],
  "dependencies": [
    {
      "fromChar": "C",
      "fromTime": 35.65,
      "toChar": "C",
      "toTime": 36.65,
      "on": "onComplete",
      "delay": 0.1
    }
  ],
  "effects": [
    {
      "time": 2.6,
      "type": "spark",
      "position": [
        -0.85,
        17.05,
        0.18
      ],
      "id": "fx_spark_1",
      "count": 36,
      "size": 0.06,
      "speed": 6,
      "spread": 2.2,
      "life": 0.45,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 5.4,
      "type": "spark",
      "position": [
        0.92,
        17.05,
        -0.37
      ],
      "id": "fx_spark_2",
      "count": 36,
      "size": 0.06,
      "speed": 6,
      "spread": 2.2,
      "life": 0.45,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 8,
      "type": "spark",
      "position": [
        -0.22,
        17.05,
        0.27
      ],
      "id": "fx_spark_3",
      "count": 36,
      "size": 0.06,
      "speed": 6,
      "spread": 2.2,
      "life": 0.45,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 11.3,
      "type": "spark",
      "position": [
        0.14,
        17.05,
        0.44
      ],
      "id": "fx_spark_4",
      "count": 36,
      "size": 0.06,
      "speed": 6,
      "spread": 2.2,
      "life": 0.45,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 19.4,
      "type": "spark",
      "position": [
        0.07,
        17.05,
        0.64
      ],
      "id": "fx_spark_5",
      "count": 36,
      "size": 0.06,
      "speed": 6,
      "spread": 2.2,
      "life": 0.45,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 29.2,
      "type": "spark",
      "position": [
        0.87,
        17.05,
        0.92
      ],
      "id": "fx_spark_6",
      "count": 36,
      "size": 0.06,
      "speed": 6,
      "spread": 2.2,
      "life": 0.45,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 34.8,
      "type": "spark",
      "position": [
        1.42,
        17.05,
        1.68
      ],
      "id": "fx_spark_7",
      "count": 36,
      "size": 0.06,
      "speed": 6,
      "spread": 2.2,
      "life": 0.45,
      "gravity": -4,
      "burst": true
    }
  ],
  "combatRelations": [
    {
      "id": "phan_rel_01",
      "attacker": "A",
      "defender": "C",
      "attackAction": "overhead_swing",
      "defenseAction": "overhead_block",
      "attackTime": 1.236,
      "defenseTime": 1.8148,
      "contactDistance": 1.6,
      "defenseShare": 0.76,
      "distanceKeys": [
        {
          "dt": -0.785,
          "distance": 1.6
        },
        {
          "dt": -0.393,
          "distance": 2.582
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.423,
          "distance": 2.868
        }
      ],
      "attackNid": "g01a",
      "defenseNid": "g01d"
    },
    {
      "id": "phan_rel_02",
      "attacker": "B",
      "defender": "C",
      "attackAction": "thrust_step",
      "defenseAction": "sweep_block",
      "attackTime": 4.504,
      "defenseTime": 4.594,
      "contactDistance": 1.6,
      "defenseShare": 0.76,
      "distanceKeys": [
        {
          "dt": -0.806,
          "distance": 1.6
        },
        {
          "dt": -0.403,
          "distance": 2.607
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.494,
          "distance": 2.9
        }
      ],
      "attackNid": "g02a",
      "defenseNid": "g02d"
    },
    {
      "id": "phan_rel_03",
      "attacker": "A",
      "defender": "C",
      "attackAction": "rising_swing",
      "defenseAction": "deflect_side",
      "attackTime": 6.74,
      "defenseTime": 7.22,
      "contactDistance": 1.6,
      "defenseShare": 0.74,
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
          "distance": 2.86
        }
      ],
      "attackNid": "g03a",
      "defenseNid": "g03d"
    },
    {
      "id": "phan_rel_04",
      "attacker": "A",
      "defender": "C",
      "attackAction": "sweep_cut",
      "defenseAction": "spiral_unload",
      "attackTime": 10.166,
      "defenseTime": 10.32,
      "contactDistance": 1.6,
      "defenseShare": 0.76,
      "distanceKeys": [
        {
          "dt": -0.98,
          "distance": 1.6
        },
        {
          "dt": -0.49,
          "distance": 2.7
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.42,
          "distance": 2.86
        }
      ],
      "attackNid": "g04a",
      "defenseNid": "g04d"
    },
    {
      "id": "phan_rel_05",
      "attacker": "C",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "dodge_weapon",
      "attackTime": 13.404,
      "defenseTime": 13.8,
      "contactDistance": 1.6,
      "distanceKeys": [
        {
          "dt": -0.5,
          "distance": 1.6
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.5,
          "distance": 2.75
        }
      ],
      "attackNid": "g05a",
      "defenseNid": "g05d"
    },
    {
      "id": "phan_rel_06",
      "attacker": "A",
      "defender": "C",
      "attackAction": "overhead_swing",
      "defenseAction": "sword_parry",
      "attackTime": 18.036,
      "defenseTime": 18.15,
      "contactDistance": 1.6,
      "defenseShare": 0.62,
      "distanceKeys": [
        {
          "dt": -1.25,
          "distance": 1.6
        },
        {
          "dt": -0.625,
          "distance": 2.7
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.836,
          "distance": 2.9
        }
      ],
      "attackNid": "p06a",
      "defenseNid": "p06d"
    },
    {
      "id": "phan_rel_07",
      "attacker": "B",
      "defender": "C",
      "attackAction": "thrust_step",
      "defenseAction": "sword_parry",
      "attackTime": 18.504,
      "defenseTime": 18.15,
      "contactDistance": 1.6,
      "defenseShare": 0.62,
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
          "distance": 2.9
        }
      ],
      "attackNid": "p07a",
      "defenseNid": "p06d"
    },
    {
      "id": "phan_rel_08",
      "attacker": "C",
      "defender": "A",
      "attackAction": "spin_parry_thrust",
      "defenseAction": "retreat_dodge",
      "attackTime": 21.412,
      "defenseTime": 22.2,
      "contactDistance": 1.6,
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
      ],
      "attackNid": "g08a",
      "defenseNid": "g08d"
    },
    {
      "id": "phan_rel_09",
      "attacker": "C",
      "defender": "B",
      "attackAction": "whip_lash",
      "defenseAction": "roll_out",
      "attackTime": 24.7,
      "defenseTime": 24.78,
      "contactDistance": 1.6,
      "distanceKeys": [
        {
          "dt": -1.12,
          "distance": 1.6
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.48,
          "distance": 2.75
        }
      ],
      "attackNid": "g09a",
      "defenseNid": "g09d"
    },
    {
      "id": "phan_rel_10",
      "attacker": "A",
      "defender": "C",
      "attackAction": "flower_thrust",
      "defenseAction": "near_miss_wrap",
      "attackTime": 27.4668,
      "defenseTime": 28.384,
      "contactDistance": 1.6,
      "defenseShare": 0.76,
      "distanceKeys": [
        {
          "dt": -0.816,
          "distance": 1.6
        },
        {
          "dt": -0.408,
          "distance": 2.62
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.384,
          "distance": 2.752
        }
      ],
      "attackNid": "g10a",
      "defenseNid": "g10d"
    },
    {
      "id": "phan_rel_11",
      "attacker": "C",
      "defender": "B",
      "attackAction": "sweep_cut",
      "defenseAction": "retreat_dodge",
      "attackTime": 30.866,
      "defenseTime": 31.3,
      "contactDistance": 1.6,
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
      ],
      "attackNid": "g11a",
      "defenseNid": "g11d"
    },
    {
      "id": "phan_rel_12",
      "attacker": "A",
      "defender": "C",
      "attackAction": "cloud_hew",
      "defenseAction": "pin_press",
      "attackTime": 33.188,
      "defenseTime": 33.76,
      "contactDistance": 1.6,
      "defenseShare": 0.8,
      "distanceKeys": [
        {
          "dt": -1.04,
          "distance": 1.6
        },
        {
          "dt": -0.52,
          "distance": 2.7
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.56,
          "distance": 2.9
        }
      ],
      "attackNid": "g12a",
      "defenseNid": "g12d"
    }
  ],
  "story": "暗廊大厅深处，暗廊闸门一重又一重。Henry站在通道尽头，双刃长兵缓缓亮起；Arthur与Edward一左一右封住两侧。\n\n\"别散开，一起上。\"Arthur踏步上前，长兵过顶劈落——Henry横剑硬架，被那股力道震得连退半步。Edward从侧翼直刺补位，Henry顺势低位截扫，把来势卸开，自己也被推得滑开一步。Arthur再上一步挑剑，Henry侧剑拨开，脚下一连退了两步。\n\n就在此时，一重暗廊闸门轰然落下，把Edward隔在通道另一侧。\"Arthur——门落下来了！\"Henry趁势反扑，直刺Arthur；Arthur侧身滑开，随即收势回中。Henry紧追，旋身反刺，Arthur撤步后跃，两人之间一下拉开两米多。\"两个一起上，也好。\"Henry横剑冷笑。\n\n\"换我！\"Edward从侧翼绕回，与Arthur同时出手：一记过顶重劈、一记踏步直刺，Henry横剑同架两剑，被两人合力推得连退一步，两柄长兵同时被弹开。Henry旋身反刺逼退Arthur，又抖腕横扫，被Edward低剑截住、滑退半步。Arthur回身一记穿心刺，Henry贴腕缠住，仍被带得侧退；他扫向Edward下盘，Edward贴地翻滚脱出。\n\nArthur深吸一口气，双手举剑过顶重劈。Henry死死压住剑身，还是被那股力道推得踉跄后退，终于单膝跪地。\"到此为止。\"Arthur收剑。\n\nHenry被最后一记云剑劈得倒退，脚下一软，仰面倒在闸门内的金属地板上，红色兵刃滚落一旁。Arthur与Edward同时收剑，站在倒地的对手两侧。\"到此为止。\"",
  "storyboard": "【暗廊闸门 2v1 · WP40 镜头分镜（53镜）】\n镜头1（0s）：暗廊闸门大厅大远景，三人对峙｜锁定机位\n镜头2（1s）：三人中远景｜锁定机位\n镜头3（1.9s）：越Arthur肩拍Henry｜锁定机位\n镜头4（2.25s）：过肩近景：越Henry肩拍Arthur｜手持微晃｜手持机位\n镜头5（2.6s）：越Arthur肩拍Henry｜锁定机位\n镜头6（3.3s）：Henry中近景｜手持微晃｜手持机位\n镜头7（4.1s）：三人中景｜锁定机位\n镜头8（4.55s）：越Henry肩拍Edward｜锁定机位\n镜头9（5.4s）：过肩近景：越Edward肩拍Henry｜手持微晃｜手持机位\n镜头10（6.1s）：Edward中近景｜手持微晃｜手持机位\n镜头11（6.9s）：三人远景，交代距离与走位｜锁定机位\n镜头12（7.3s）：越Henry肩拍Arthur｜锁定机位\n镜头13（8s）：过肩近景：越Arthur肩拍Henry｜手持微晃｜手持机位\n镜头14（8.7s）：Henry中景｜手持微晃｜手持机位\n镜头15（9.5s）：Edward中远景｜锁定机位\n镜头16（9.95s）：三人远景，交代距离与走位｜锁定机位\n镜头17（10.3s）：越Henry肩拍Arthur｜锁定机位\n镜头18（11.3s）：过肩近景：越Arthur肩拍Henry｜手持微晃｜手持机位\n镜头19（12.05s）：Henry中近景｜手持微晃｜手持机位\n镜头20（12.8s）：三人远景，交代距离与走位｜锁定机位\n镜头21（13.5s）：过肩近景：越Arthur肩拍Henry｜手持微晃｜手持机位\n镜头22（14.4s）：Arthur中远景｜手持微晃｜手持机位\n镜头23（15.2s）：Edward中景｜锁定机位\n镜头24（15.9s）：三人中景｜锁定机位\n镜头25（16.6s）：越Henry肩拍Edward｜锁定机位\n镜头26（17.4s）：过肩近景：越Henry肩拍Arthur｜手持微晃｜手持机位\n镜头27（18.1s）：三人远景，交代距离与走位｜锁定机位\n镜头28（18.6s）：越Arthur肩拍Henry｜锁定机位\n镜头29（19.4s）：过肩近景：越Edward肩拍Henry｜手持微晃｜手持机位\n镜头30（20.1s）：Henry中近景｜手持微晃｜手持机位\n镜头31（20.8s）：三人中远景｜手持微晃｜手持机位\n镜头32（21.6s）：越Henry肩拍Arthur｜锁定机位\n镜头33（22.4s）：过肩近景：越Henry肩拍Arthur｜手持微晃｜手持机位\n镜头34（23.2s）：Arthur中远景｜手持微晃｜手持机位\n镜头35（24.05s）：三人中景｜锁定机位\n镜头36（24.75s）：过肩近景：越Henry肩拍Edward｜手持微晃｜手持机位\n镜头37（25.9s）：越Edward肩拍Henry｜锁定机位\n镜头38（26.6s）：Edward中近景｜手持微晃｜手持机位\n镜头39（27.4s）：三人远景，交代距离与走位｜锁定机位\n镜头40（28.5s）：过肩近景：越Arthur肩拍Henry｜手持微晃｜手持机位\n镜头41（29.3s）：Henry中近景｜手持微晃｜手持机位\n镜头42（30s）：三人远景，交代距离与走位｜锁定机位\n镜头43（30.8s）：过肩近景：越Edward肩拍Henry｜手持微晃｜手持机位\n镜头44（31.7s）：Edward中远景｜手持微晃｜手持机位\n镜头45（32.5s）：三人中景｜锁定机位\n镜头46（33.2s）：越Henry肩拍Arthur｜锁定机位\n镜头47（34.8s）：过肩近景：越Arthur肩拍Henry｜手持微晃｜手持机位\n镜头48（35.6s）：Henry中近景｜手持微晃｜手持机位\n镜头49（36.5s）：Arthur中近景｜锁定机位\n镜头50（37s）：三人中远景｜锁定机位\n镜头51（37.6s）：三人远景，交代距离与走位｜锁定机位\n镜头52（38.3s）：收束镜头｜锁定机位\n镜头53（39.6s）：收束镜头｜锁定机位",
  "macro": "[场景]\ntype=interior\ntime=night\nduration=41\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.15 dist=17 support=locked_off fov=50\n1: cut shot=MEDIUM_WIDE subject=center az=-0.3 dist=8.5 support=locked_off fov=45\n1.9: cut shot=OVER_SHOULDER subject=C over=A dist=5 support=locked_off\n2.25: cut shot=OTS_CLOSE subject=A over=C dist=4 support=handheld\n2.6: cut shot=OVER_SHOULDER subject=C over=A dist=4.3 support=locked_off\n3.3: cut shot=MEDIUM_CLOSE_UP subject=C az=0.26 dist=3.4 support=handheld fov=42\n4.1: cut shot=MEDIUM subject=center az=-0.2 dist=6.6 support=locked_off fov=45\n4.55: cut shot=OVER_SHOULDER subject=B over=C dist=4.7 support=locked_off\n5.4: cut shot=OTS_CLOSE subject=C over=B dist=3.8 support=handheld\n6.1: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.3 dist=3.4 support=handheld fov=42\n6.9: cut shot=WIDE subject=center az=0.16 dist=9.5 support=locked_off fov=45\n7.3: cut shot=OVER_SHOULDER subject=A over=C dist=4.6 support=locked_off\n8: cut shot=OTS_CLOSE subject=C over=A dist=3.8 support=handheld\n8.7: cut shot=MEDIUM subject=C az=0.3 dist=4.6 support=handheld fov=45\n9.5: cut shot=MEDIUM_WIDE subject=B az=0.42 dist=8.8 support=locked_off fov=45\n9.95: cut shot=WIDE subject=center az=0.2 dist=10.5 support=locked_off fov=45\n10.3: cut shot=OVER_SHOULDER subject=A over=C dist=4.7 support=locked_off\n11.3: cut shot=OTS_CLOSE subject=C over=A dist=3.8 support=handheld\n12.05: cut shot=MEDIUM_CLOSE_UP subject=C az=-0.28 dist=3.4 support=handheld fov=42\n12.8: cut shot=WIDE subject=center az=-0.18 dist=9.8 support=locked_off fov=45\n13.5: cut shot=OTS_CLOSE subject=C over=A dist=3.9 support=handheld\n14.4: cut shot=MEDIUM_WIDE subject=A az=0.5 dist=7.2 support=handheld fov=45\n15.2: cut shot=MEDIUM subject=B az=0.3 dist=6.2 support=locked_off fov=45\n15.9: cut shot=MEDIUM subject=center az=0.1 dist=6.8 support=locked_off fov=45\n16.6: cut shot=OVER_SHOULDER subject=B over=C dist=5.4 support=locked_off\n17.4: cut shot=OTS_CLOSE subject=A over=C dist=3.9 support=handheld\n18.1: cut shot=WIDE subject=center az=0.22 dist=10 support=locked_off fov=48\n18.6: cut shot=OVER_SHOULDER subject=C over=A dist=4.4 support=locked_off\n19.4: cut shot=OTS_CLOSE subject=C over=B dist=3.7 support=handheld\n20.1: cut shot=MEDIUM_CLOSE_UP subject=C az=0.2 dist=3.6 support=handheld fov=42\n20.8: cut shot=MEDIUM_WIDE subject=center az=-0.25 dist=7.6 support=handheld fov=45\n21.6: cut shot=OVER_SHOULDER subject=A over=C dist=4.5 support=locked_off\n22.4: cut shot=OTS_CLOSE subject=A over=C dist=3.8 support=handheld\n23.2: cut shot=MEDIUM_WIDE subject=A az=0.46 dist=7 support=handheld fov=45\n24.05: cut shot=MEDIUM subject=center az=0.12 dist=6.8 support=locked_off fov=45\n24.75: cut shot=OTS_CLOSE subject=B over=C dist=3.9 support=handheld\n25.9: cut shot=OVER_SHOULDER subject=C over=B dist=4.5 support=locked_off\n26.6: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.24 dist=3.5 support=handheld fov=42\n27.4: cut shot=WIDE subject=center az=-0.15 dist=9.6 support=locked_off fov=45\n28.5: cut shot=OTS_CLOSE subject=C over=A dist=3.8 support=handheld\n29.3: cut shot=MEDIUM_CLOSE_UP subject=C az=0.3 dist=3.4 support=handheld fov=42\n30: cut shot=WIDE subject=center az=0.18 dist=10.2 support=locked_off fov=45\n30.8: cut shot=OTS_CLOSE subject=C over=B dist=3.8 support=handheld\n31.7: cut shot=MEDIUM_WIDE subject=B az=0.5 dist=7 support=handheld fov=45\n32.5: cut shot=MEDIUM subject=center az=-0.1 dist=6.8 support=locked_off fov=45\n33.2: cut shot=OVER_SHOULDER subject=A over=C dist=4.6 support=locked_off\n34.8: cut shot=OTS_CLOSE subject=C over=A dist=3.7 support=handheld\n35.6: cut shot=MEDIUM_CLOSE_UP subject=C az=0.28 dist=3.4 support=handheld fov=42\n36.5: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.26 dist=3.6 support=locked_off fov=40\n37: cut shot=MEDIUM_WIDE subject=center az=0.2 dist=7.8 support=locked_off fov=45\n37.6: cut shot=WIDE subject=center az=0.25 dist=11.5 support=locked_off fov=48\n38.3: cut shot=MEDIUM_WIDE subject=center az=0.22 dist=7.4 support=locked_off fov=45\n39.6: cut shot=WIDE subject=center az=0.28 dist=11.5 support=locked_off fov=48\n\n[人物A]\nskin=hero pos=-1.65,0,0.35 garment=mc outfit=0\n1.236: overhead_swing nid=g01a dur=2.2 target=C\n6.0925: walk path=-1.65,15,0.35;-0.972,15,-0.004 speed=1.45 face_start=1.4801 face_end=1.2217\n6.74: rising_swing nid=g03a dur=2 target=C\n9.7554: walk path=-0.972,15,-0.004;-0.553,15,0.04 speed=1.45 face_start=1.1325 face_end=1.0472\n10.166: sweep_cut nid=g04a dur=1.8 target=C\n13.8: dodge_weapon nid=g05d path=-0.553,15,0.04;-2.617,15,1.215 dur=1 target=C face_start=1.0472 face_end=1.6757\n16.4972: walk path=-2.617,15,1.215;-0.715,15,0.431 speed=1.45 face_start=1.6757 face_end=1.3092\n18.036: overhead_swing nid=p06a dur=2.2 target=C\n21.8001: walk path=-0.715,15,0.431;-0.318,15,0.515 speed=1.45 face_start=1.1797 face_end=1.1342\n22.2: retreat_dodge nid=g08d path=-0.318,15,0.515;-0.539,15,-1.85 dur=1 target=C face_start=1.1342 face_end=0.5057\n25.7194: walk path=-0.539,15,-1.85;0.304,15,0.354 speed=1.45 face_start=0.5358 face_end=0.7854\n27.4668: flower_thrust nid=g10a dur=2.8 target=C\n32.4126: walk path=0.304,15,0.354;0.809,15,1.159 speed=1.45 face_start=0.7576 face_end=0.8728\n33.188: cloud_hew nid=g12a dur=2.6 target=C\n35.95: sheathe_sword dur=2\n\n[人物B]\nskin=villager pos=1.65,0,-0.35 garment=mc outfit=0\n4.0034: walk path=1.65,15,-0.35;1.541,15,-0.891 speed=1.45 face_start=-1.2161 face_end=-0.8728\n4.504: thrust_step nid=g02a dur=1.4 target=C\n9.3: walk path=1.541,15,-0.891;3.4,15,-1 speed=1.77 face_start=-0.6024 face_end=-1.0727\n17.145: walk path=3.4,15,-1;1.66,15,-0.553 speed=1.45 face_start=-0.9432 face_end=-0.5236\n18.504: thrust_step nid=p07a dur=1.4 target=C\n23.8597: walk path=1.66,15,-0.553;2.477,15,0.271 speed=1.45 face_start=-0.2831 face_end=-0.96\n24.78: roll_out nid=g09d path=2.477,15,0.271;2.284,15,-2.097 dur=1.6 target=C face_start=-0.96 face_end=-0.3313\n29.28: walk path=2.284,15,-2.097;3.218,15,2.535 speed=2.49 face_start=-0.1345 face_end=-2.0074\n31.3: retreat_dodge nid=g11d path=3.218,15,2.535;3.439,15,4.9 dur=1 target=C face_start=-2.0074 face_end=-2.6359\n34: walk path=3.439,15,4.9;2.5,15,0.8 speed=2.21 face_start=-2.6359 face_end=-0.6202\n36.25: sheathe_sword dur=2\n\n[人物C]\nskin=wizard pos=0,0,0 garment=mc outfit=0\n1.8148: overhead_block nid=g01d dur=1.208 target=A\n4.2427: walk path=0,15,0;0.3,15,0.15 speed=1.45\n4.594: sweep_block nid=g02d dur=1.3 target=B\n6.7747: walk path=0.3,15,0.15;0.55,15,0.55 speed=1.45\n7.22: deflect_side nid=g03d dur=1.2 target=A\n9.9074: walk path=0.55,15,0.55;0.85,15,0.85 speed=1.45\n10.32: spiral_unload nid=g04d dur=1.4 target=A\n13.404: thrust_step nid=g05a dur=1.4 target=A\n18.15: sword_parry nid=p06d dur=2.5 target=A\n20.9741: walk path=0.85,15,0.85;1.15,15,1.2 speed=1.45\n21.412: spin_parry_thrust nid=g08a dur=2.4 target=A\n24.7: whip_lash nid=g09a dur=2 target=B\n27.9714: walk path=1.15,15,1.2;1.45,15,1.5 speed=1.45\n28.384: near_miss_wrap nid=g10d dur=1.2 target=A\n30.4281: walk path=1.45,15,1.5;1.75,15,1.85 speed=1.45\n30.866: sweep_cut nid=g11a dur=1.8 target=B\n33.3221: walk path=1.75,15,1.85;2.05,15,2.2 speed=1.45\n33.76: pin_press nid=g12d dur=1.6 target=A\n35.65: stagger dur=0.85\n36.65: lie_down dur=3.4\n\n[字幕]\n0.55: Arthur \"别散开，一起上。\" dur=1.5 speakerId=A\n9.7: Edward \"Arthur——门落下来了！\" dur=1.5 speakerId=B\n17.7: Henry \"两个一起上，也好。\" dur=1.4 speakerId=C\n24.6: Edward \"换我！\" dur=0.9 speakerId=B\n36.9: Arthur \"到此为止。\" dur=1 speakerId=A\n\n[依赖]\nfrom=C@35.65 to=C@36.65 on=onComplete delay=0.1\n\n[特效]\n2.6: spark pos=-0.85,17.05,0.18 id=fx_spark_1 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n5.4: spark pos=0.92,17.05,-0.37 id=fx_spark_2 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n8: spark pos=-0.22,17.05,0.27 id=fx_spark_3 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n11.3: spark pos=0.14,17.05,0.44 id=fx_spark_4 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n19.4: spark pos=0.07,17.05,0.64 id=fx_spark_5 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n29.2: spark pos=0.87,17.05,0.92 id=fx_spark_6 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n34.8: spark pos=1.42,17.05,1.68 id=fx_spark_7 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n"
};

export default corridorAmbush35;
