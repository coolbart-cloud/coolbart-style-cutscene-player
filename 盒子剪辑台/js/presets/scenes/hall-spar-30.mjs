// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const hallSpar30 = {
  "id": "hall_spar_30",
  "name": "夜厅比剑",
  "description": "夜厅比剑：深夜室内厅堂的双人剑对剑，含固定防守包络与侧后斜出的移动防守、过肩正反打与反应特写，34 秒双人武器攻防。",
  "duration": 34,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "深夜厅堂比剑",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "interior",
    "time": "night",
    "duration": 34
  },
  "characters": [
    {
      "id": "A",
      "name": "Arthur",
      "role": "剑士",
      "skin": "hero",
      "body": "female",
      "position": [
        -0.81,
        0,
        0
      ],
      "actions": [
        {
          "time": 0.2,
          "type": "draw_sword",
          "duration": 1.8,
          "facing": 1.5708
        },
        {
          "time": 2.37,
          "type": "deflect_side",
          "duration": 1.2,
          "target": "B",
          "nodeId": "t01d"
        },
        {
          "time": 3.67,
          "type": "walk",
          "path": [
            [
              -0.81,
              15,
              0
            ],
            [
              -0.64,
              15,
              -0.189
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.2939,
          "endFacing": 1.1524
        },
        {
          "time": 4.6475,
          "type": "feint_lash",
          "duration": 1.75,
          "target": "B",
          "nodeId": "t02a"
        },
        {
          "time": 6.4975,
          "type": "walk",
          "path": [
            [
              -0.64,
              15,
              -0.189
            ],
            [
              -0.532,
              15,
              0.052
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.2421,
          "endFacing": 1.3618
        },
        {
          "time": 8.05,
          "type": "dodge_weapon",
          "nodeId": "t03d",
          "path": [
            [
              -0.532,
              15,
              0.052
            ],
            [
              -2.513,
              15,
              1.493
            ]
          ],
          "duration": 1,
          "target": "B",
          "startFacing": 1.3618,
          "endFacing": 1.8714
        },
        {
          "time": 9.15,
          "type": "walk",
          "path": [
            [
              -2.513,
              15,
              1.493
            ],
            [
              -1.277,
              15,
              0.611
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.5796,
          "endFacing": 1.0117
        },
        {
          "time": 10.59,
          "type": "rising_swing",
          "duration": 2,
          "target": "B",
          "nodeId": "t04a"
        },
        {
          "time": 12.69,
          "type": "walk",
          "path": [
            [
              -1.277,
              15,
              0.611
            ],
            [
              -1.256,
              15,
              0.925
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.1539,
          "endFacing": 1.3269
        },
        {
          "time": 13.7,
          "type": "sword_parry",
          "duration": 2.5,
          "target": "B",
          "nodeId": "t05d"
        },
        {
          "time": 16.3,
          "type": "walk",
          "path": [
            [
              -1.256,
              15,
              0.925
            ],
            [
              -1.128,
              15,
              1.161
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.5969,
          "endFacing": 1.7452
        },
        {
          "time": 17.154,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "B",
          "nodeId": "t06a"
        },
        {
          "time": 18.654,
          "type": "walk",
          "path": [
            [
              -1.128,
              15,
              1.161
            ],
            [
              -0.959,
              15,
              1.276
            ]
          ],
          "speed": 1.28,
          "startFacing": 1.9221,
          "endFacing": 2.0248
        },
        {
          "time": 20.45,
          "type": "retreat_dodge",
          "nodeId": "t07d",
          "path": [
            [
              -0.959,
              15,
              1.276
            ],
            [
              -3.039,
              15,
              0.56
            ]
          ],
          "duration": 1,
          "target": "B",
          "startFacing": 2.0248,
          "endFacing": 1.5694
        },
        {
          "time": 21.55,
          "type": "walk",
          "path": [
            [
              -3.039,
              15,
              0.56
            ],
            [
              -1.948,
              15,
              0.763
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.5998,
          "endFacing": 1.7452
        },
        {
          "time": 23.954,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "B",
          "nodeId": "t08a"
        },
        {
          "time": 25.466,
          "type": "walk",
          "path": [
            [
              -1.948,
              15,
              0.763
            ],
            [
              -1.187,
              15,
              -0.512
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.933,
          "endFacing": 1.327
        },
        {
          "time": 26.53,
          "type": "roll_out",
          "nodeId": "t09d",
          "path": [
            [
              -1.187,
              15,
              -0.512
            ],
            [
              -2.174,
              15,
              -2.534
            ]
          ],
          "duration": 1.6,
          "target": "B",
          "startFacing": 1.327,
          "endFacing": 0.8148
        },
        {
          "time": 28.17,
          "type": "walk",
          "path": [
            [
              -2.174,
              15,
              -2.534
            ],
            [
              -1.51,
              15,
              -1.608
            ]
          ],
          "speed": 1.5,
          "startFacing": 0.8929,
          "endFacing": 1.082
        },
        {
          "time": 28.962,
          "type": "spin_parry_thrust",
          "duration": 2.4,
          "target": "B",
          "nodeId": "t10a"
        },
        {
          "time": 31.452,
          "type": "sheathe_sword",
          "duration": 2,
          "facing": 1.082
        }
      ],
      "garment": "mc",
      "outfitState": 0
    },
    {
      "id": "B",
      "name": "Edward",
      "role": "对手",
      "skin": "villager",
      "position": [
        0.81,
        0,
        0
      ],
      "actions": [
        {
          "time": 0.4,
          "type": "draw_sword",
          "duration": 1.8,
          "facing": -1.5708
        },
        {
          "time": 2.334,
          "type": "wrist_flick",
          "duration": 1.2,
          "target": "A",
          "nodeId": "t01a"
        },
        {
          "time": 3.634,
          "type": "walk",
          "path": [
            [
              0.81,
              15,
              0
            ],
            [
              0.84,
              15,
              0.469
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.7004,
          "endFacing": -1.9891
        },
        {
          "time": 4.934,
          "type": "near_miss_wrap",
          "duration": 1.2,
          "target": "A",
          "nodeId": "t02d"
        },
        {
          "time": 6.234,
          "type": "walk",
          "path": [
            [
              0.84,
              15,
              0.469
            ],
            [
              1.052,
              15,
              0.388
            ]
          ],
          "speed": 1.42,
          "startFacing": -1.8659,
          "endFacing": -1.7798
        },
        {
          "time": 7.654,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "A",
          "nodeId": "t03a"
        },
        {
          "time": 9.154,
          "type": "walk",
          "path": [
            [
              1.052,
              15,
              0.388
            ],
            [
              0.096,
              15,
              1.47
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.4753,
          "endFacing": -2.1299
        },
        {
          "time": 11.082,
          "type": "brush_up",
          "duration": 1.2,
          "target": "A",
          "nodeId": "t04d"
        },
        {
          "time": 12.382,
          "type": "walk",
          "path": [
            [
              0.096,
              15,
              1.47
            ],
            [
              0.315,
              15,
              1.316
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.954,
          "endFacing": -1.8147
        },
        {
          "time": 13.338,
          "type": "cloud_hew",
          "duration": 2.6,
          "target": "A",
          "nodeId": "t05a"
        },
        {
          "time": 16.038,
          "type": "walk",
          "path": [
            [
              0.315,
              15,
              1.316
            ],
            [
              0.467,
              15,
              0.88
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.6778,
          "endFacing": -1.3964
        },
        {
          "time": 17.35,
          "type": "parry_kick",
          "duration": 1.4,
          "target": "A",
          "nodeId": "t06d"
        },
        {
          "time": 18.85,
          "type": "walk",
          "path": [
            [
              0.467,
              15,
              0.88
            ],
            [
              0.498,
              15,
              0.565
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.2999,
          "endFacing": -1.1168
        },
        {
          "time": 19.662,
          "type": "spin_parry_thrust",
          "duration": 2.4,
          "target": "A",
          "nodeId": "t07a"
        },
        {
          "time": 22.162,
          "type": "walk",
          "path": [
            [
              0.498,
              15,
              0.565
            ],
            [
              -0.353,
              15,
              0.482
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.49,
          "endFacing": -1.3964
        },
        {
          "time": 24.35,
          "type": "dodge_weapon",
          "nodeId": "t08d",
          "path": [
            [
              -0.353,
              15,
              0.482
            ],
            [
              0.946,
              15,
              -1.596
            ]
          ],
          "duration": 1,
          "target": "A",
          "startFacing": -1.3964,
          "endFacing": -0.8869
        },
        {
          "time": 25.3877,
          "type": "walk",
          "path": [
            [
              0.946,
              15,
              -1.596
            ],
            [
              0.385,
              15,
              -0.121
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.1006,
          "endFacing": -1.8146
        },
        {
          "time": 26.516,
          "type": "sweep_cut",
          "duration": 1.8,
          "target": "A",
          "nodeId": "t09a"
        },
        {
          "time": 28.416,
          "type": "walk",
          "path": [
            [
              0.385,
              15,
              -0.121
            ],
            [
              -0.079,
              15,
              -0.847
            ]
          ],
          "speed": 1.45,
          "startFacing": -2.2361,
          "endFacing": -2.0596
        },
        {
          "time": 29.41,
          "type": "pin_press",
          "duration": 1.6,
          "target": "A",
          "nodeId": "t10d"
        },
        {
          "time": 31.09,
          "type": "walk",
          "path": [
            [
              -0.079,
              15,
              -0.847
            ],
            [
              0.716,
              15,
              -0.424
            ]
          ],
          "speed": 1.45,
          "startFacing": -2.0596,
          "endFacing": -2.0596
        },
        {
          "time": 31.7711,
          "type": "sheathe_sword",
          "duration": 2,
          "facing": -2.0596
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
      "azimuth": 0.18,
      "distance": 15,
      "fov": 50,
      "support": "locked_off"
    },
    {
      "time": 1.1,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.22,
      "distance": 8.6,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 2.05,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "handheld"
    },
    {
      "time": 2.62,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.9,
      "support": "handheld"
    },
    {
      "time": 3.12,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "handheld",
      "anchor": "right_hand",
      "relation": "follows"
    },
    {
      "time": 3.85,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 7.6,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 4.55,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": -0.3,
      "distance": 5.6,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 5.15,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.18,
      "distance": 7.2,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 5.62,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.3,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 6,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.24,
      "distance": 7.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 7.35,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.26,
      "distance": 3.9,
      "fov": 38,
      "support": "handheld"
    },
    {
      "time": 7.95,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 3.9,
      "support": "locked_off"
    },
    {
      "time": 8.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.16,
      "distance": 8.4,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 9.35,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.28,
      "distance": 10.2,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 10.68,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.2,
      "distance": 6.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 11.42,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 11.92,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 7.4,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 12.78,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.14,
      "distance": 7.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 13.56,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.26,
      "distance": 6.2,
      "fov": 45,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.16,
      "distanceEnd": 5.6,
      "duration": 1.5
    },
    {
      "time": 14.34,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 3.9,
      "support": "handheld"
    },
    {
      "time": 14.98,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.4,
      "support": "locked_off",
      "anchor": "right_hand"
    },
    {
      "time": 15.78,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.2,
      "distance": 8,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 16.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.26,
      "distance": 7.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 17.22,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.3,
      "support": "handheld"
    },
    {
      "time": 18.03,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.04,
      "distance": 7.6,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 18.72,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 3.8,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 19.45,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.24,
      "distance": 10,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 20.22,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 3.9,
      "support": "handheld"
    },
    {
      "time": 21.13,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.1,
      "distance": 8.2,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 21.85,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.22,
      "distance": 10.2,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 22.55,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.2,
      "distance": 3.9,
      "fov": 38,
      "support": "locked_off"
    },
    {
      "time": 23.3,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "B",
      "azimuth": -0.28,
      "distance": 3.5,
      "fov": 36,
      "support": "handheld",
      "anchor": "head"
    },
    {
      "time": 23.98,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.18,
      "distance": 7,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 24.82,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.2,
      "support": "handheld"
    },
    {
      "time": 25.6,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.2,
      "distance": 8.6,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 26.32,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": -0.32,
      "distance": 5.6,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 27.02,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.3,
      "support": "handheld"
    },
    {
      "time": 27.68,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.24,
      "distance": 8.4,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 28.4,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": 0.34,
      "distance": 5.8,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 29.02,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.18,
      "distance": 6.8,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 29.78,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.9,
      "support": "handheld"
    },
    {
      "time": 30.48,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "locked_off",
      "anchor": "right_hand"
    },
    {
      "time": 31.15,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.24,
      "distance": 3.8,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 31.88,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": -0.22,
      "distance": 3.8,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 32.62,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "B",
      "azimuth": 0.26,
      "distance": 3.6,
      "fov": 36,
      "support": "handheld",
      "anchor": "head"
    },
    {
      "time": 33.15,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.2,
      "distance": 8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 33.62,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.24,
      "distance": 10.6,
      "fov": 46,
      "support": "locked_off"
    }
  ],
  "subtitles": [
    {
      "time": 0.55,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "Arthur，请赐教。",
      "duration": 1.25
    },
    {
      "time": 1.98,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "点到为止。",
      "duration": 0.85
    },
    {
      "time": 22.1,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "好剑法。",
      "duration": 0.9
    },
    {
      "time": 23.25,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "再来！",
      "duration": 0.75
    },
    {
      "time": 31.75,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "承让了。",
      "duration": 1
    }
  ],
  "dependencies": [],
  "effects": [
    {
      "time": 3.15,
      "type": "spark",
      "position": [
        0.01,
        17.05,
        0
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
      "time": 5.75,
      "type": "spark",
      "position": [
        0.1,
        17.05,
        0.14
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
      "time": 11.85,
      "type": "spark",
      "position": [
        -0.59,
        17.05,
        1.04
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
      "time": 14.95,
      "type": "spark",
      "position": [
        -0.47,
        17.05,
        1.12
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
      "time": 18.05,
      "type": "spark",
      "position": [
        -0.34,
        17.05,
        1.02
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
      "time": 30.45,
      "type": "spark",
      "position": [
        -0.8,
        17.05,
        -1.23
      ],
      "id": "fx_spark_6",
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
      "id": "tiger_rel_01",
      "attacker": "B",
      "defender": "A",
      "attackAction": "wrist_flick",
      "defenseAction": "deflect_side",
      "attackTime": 2.334,
      "defenseTime": 2.37,
      "contactDistance": 1.6,
      "defenseShare": 0.76,
      "distanceKeys": [
        {
          "dt": -0.56,
          "distance": 1.6
        },
        {
          "dt": -0.28,
          "distance": 2.575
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
      "attackNid": "t01a",
      "defenseNid": "t01d"
    },
    {
      "id": "tiger_rel_02",
      "attacker": "A",
      "defender": "B",
      "attackAction": "feint_lash",
      "defenseAction": "near_miss_wrap",
      "attackTime": 4.6475,
      "defenseTime": 4.934,
      "contactDistance": 1.6,
      "defenseShare": 0.77,
      "distanceKeys": [
        {
          "dt": -0.62,
          "distance": 1.6
        },
        {
          "dt": -0.31,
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
      "attackNid": "t02a",
      "defenseNid": "t02d"
    },
    {
      "id": "tiger_rel_03",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "dodge_weapon",
      "attackTime": 7.654,
      "defenseTime": 8.05,
      "contactDistance": 1.6,
      "distanceKeys": [
        {
          "dt": -0.896,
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
      "attackNid": "t03a",
      "defenseNid": "t03d"
    },
    {
      "id": "tiger_rel_04",
      "attacker": "A",
      "defender": "B",
      "attackAction": "rising_swing",
      "defenseAction": "brush_up",
      "attackTime": 10.59,
      "defenseTime": 11.082,
      "contactDistance": 1.6,
      "defenseShare": 0.76,
      "distanceKeys": [
        {
          "dt": -0.56,
          "distance": 1.6
        },
        {
          "dt": -0.28,
          "distance": 2.56
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.432,
          "distance": 2.896
        }
      ],
      "attackNid": "t04a",
      "defenseNid": "t04d"
    },
    {
      "id": "tiger_rel_05",
      "attacker": "B",
      "defender": "A",
      "attackAction": "cloud_hew",
      "defenseAction": "sword_parry",
      "attackTime": 13.338,
      "defenseTime": 13.7,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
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
          "dt": 0.988,
          "distance": 2.9
        }
      ],
      "attackNid": "t05a",
      "defenseNid": "t05d"
    },
    {
      "id": "tiger_rel_06",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "parry_kick",
      "attackTime": 17.154,
      "defenseTime": 17.35,
      "contactDistance": 1.6,
      "defenseShare": 0.77,
      "distanceKeys": [
        {
          "dt": -0.36,
          "distance": 1.6
        },
        {
          "dt": -0.18,
          "distance": 2.475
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
      "attackNid": "t06a",
      "defenseNid": "t06d"
    },
    {
      "id": "tiger_rel_07",
      "attacker": "B",
      "defender": "A",
      "attackAction": "spin_parry_thrust",
      "defenseAction": "retreat_dodge",
      "attackTime": 19.662,
      "defenseTime": 20.45,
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
      "attackNid": "t07a",
      "defenseNid": "t07d"
    },
    {
      "id": "tiger_rel_08",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "dodge_weapon",
      "attackTime": 23.954,
      "defenseTime": 24.35,
      "contactDistance": 1.6,
      "distanceKeys": [
        {
          "dt": -0.896,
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
      "attackNid": "t08a",
      "defenseNid": "t08d"
    },
    {
      "id": "tiger_rel_09",
      "attacker": "B",
      "defender": "A",
      "attackAction": "sweep_cut",
      "defenseAction": "roll_out",
      "attackTime": 26.516,
      "defenseTime": 26.53,
      "contactDistance": 1.6,
      "distanceKeys": [
        {
          "dt": -1.134,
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
      "attackNid": "t09a",
      "defenseNid": "t09d"
    },
    {
      "id": "tiger_rel_10",
      "attacker": "A",
      "defender": "B",
      "attackAction": "spin_parry_thrust",
      "defenseAction": "pin_press",
      "attackTime": 28.962,
      "defenseTime": 29.41,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
      "distanceKeys": [
        {
          "dt": -1.04,
          "distance": 1.67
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
      "attackNid": "t10a",
      "defenseNid": "t10d"
    }
  ],
  "story": "深夜，夜厅的夜厅只余几盏灯。兵器架上的刀枪泛着冷光，Arthur握剑立在厅心；Edward一身夜行衣推门而入，古剑在灯下亮得刺眼。\n\n“Arthur，请赐教。”Edward抱剑一礼。“点到为止。”Arthur还了一礼。\n\n话音未落，Edward抖腕快削试探，Arthur侧剑轻拨，火星一闪即灭；Arthur虚招斜撩，Edward贴腕缠住，两柄剑顺着剑脊滑开。Edward抢步直刺，Arthur侧身滑闪，剑锋擦着肩头落空。她顺势上挑，Edward抬剑格开；不等她站稳，Edward已抡剑过顶重劈，Arthur横剑硬架，被压得后滑半步。Arthur借势一记踏刺，Edward不闪不避，抬腿踢在剑脊上，把来剑踢偏。\n\nEdward旋身绞刺，Arthur后撤半步让过，旋刺落空，两人各自调息喘息，剑尖斜指。“好剑法。”“再来！”\n\nArthur先发一步，踏步刺出，Edward侧身滑开；她沉腰横扫，Arthur贴地向侧后翻滚脱出，起身回步，反手一记绞刺。Edward沉剑扣压，剑脊相抵，仍被那股力道震退半步。\n\n灯影摇动，两人各自收剑，相对而立。",
  "storyboard": "【夜厅 · 剑对剑 · WP46 序列03 镜头分镜（47镜）】\n镜头1（0.00s）：夜厅大远景：夜灯、兵器架与厅心对峙的两人｜锁定机位\n镜头2（1.10s）：两人中全景｜锁定机位\n镜头3（2.05s）：越Edward肩拍Arthur｜手持微晃\n镜头4（2.62s）：过肩近景：越Arthur肩拍Edward｜手持微晃\n镜头5（3.12s）：越Edward肩拍Arthur｜手/剑锚点插入·跟拍｜手持微晃\n镜头6（3.85s）：两人中全景｜手持微晃\n镜头7（4.55s）：Edward中景｜锁定机位\n镜头8（5.15s）：Arthur中全景｜跟拍｜手持微晃\n镜头9（5.62s）：越Arthur肩拍Edward｜跟拍｜手持微晃\n镜头10（6.00s）：两人中全景｜锁定机位\n镜头11（7.35s）：Arthur中近景｜手持微晃\n镜头12（7.95s）：过肩近景：越Edward肩拍Arthur｜锁定机位\n镜头13（8.55s）：Arthur中全景｜跟拍｜手持微晃\n镜头14（9.35s）：两人远景，交代距离与走位｜锁定机位\n镜头15（10.68s）：Arthur中全景｜锁定机位\n镜头16（11.42s）：过肩近景：越Arthur肩拍Edward｜手持微晃\n镜头17（11.92s）：两人中全景｜手持微晃\n镜头18（12.78s）：两人中全景｜锁定机位\n镜头19（13.56s）：Arthur中景｜机位移动｜手持微晃\n镜头20（14.34s）：过肩近景：越Edward肩拍Arthur｜手持微晃\n镜头21（14.98s）：越Arthur肩拍Edward｜手/剑锚点插入｜锁定机位\n镜头22（15.78s）：两人中全景｜手持微晃\n镜头23（16.55s）：两人中全景｜锁定机位\n镜头24（17.22s）：越Arthur肩拍Edward｜手持微晃\n镜头25（18.03s）：Arthur中全景｜跟拍｜手持微晃\n镜头26（18.72s）：Edward中近景｜手持微晃\n镜头27（19.45s）：两人远景，交代距离与走位｜锁定机位\n镜头28（20.22s）：过肩近景：越Edward肩拍Arthur｜手持微晃\n镜头29（21.13s）：Arthur中全景｜跟拍｜手持微晃\n镜头30（21.85s）：两人远景，交代距离与走位｜锁定机位\n镜头31（22.55s）：Arthur中近景｜锁定机位\n镜头32（23.30s）：Edward反应特写｜面部锚点｜手持微晃\n镜头33（23.98s）：两人中全景｜手持微晃\n镜头34（24.82s）：越Arthur肩拍Edward｜手持微晃\n镜头35（25.60s）：Arthur中全景｜跟拍｜手持微晃\n镜头36（26.32s）：Edward中景｜锁定机位\n镜头37（27.02s）：越Edward肩拍Arthur｜手持微晃\n镜头38（27.68s）：Arthur中全景｜跟拍｜手持微晃\n镜头39（28.40s）：Edward中景｜手持微晃\n镜头40（29.02s）：Arthur中全景｜手持微晃\n镜头41（29.78s）：过肩近景：越Arthur肩拍Edward｜手持微晃\n镜头42（30.48s）：越Edward肩拍Arthur｜手/剑锚点插入｜锁定机位\n镜头43（31.15s）：Edward中近景｜手持微晃\n镜头44（31.88s）：Arthur中近景｜锁定机位\n镜头45（32.62s）：Edward反应特写｜面部锚点｜手持微晃\n镜头46（33.15s）：两人中全景｜锁定机位\n镜头47（33.62s）：两人远景，交代距离与走位｜锁定机位",
  "macro": "[场景]\ntype=interior\ntime=night\nduration=34\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.18 dist=15 support=locked_off fov=50\n1.1: cut shot=MEDIUM_WIDE subject=center az=-0.22 dist=8.6 support=locked_off fov=45\n2.05: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=handheld\n2.62: cut shot=OTS_CLOSE subject=B over=A dist=3.9 support=handheld\n3.12: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=handheld relation=follows anchor=right_hand\n3.85: cut shot=MEDIUM_WIDE subject=center az=0.12 dist=7.6 support=handheld fov=45\n4.55: cut shot=MEDIUM subject=B az=-0.3 dist=5.6 support=locked_off fov=45\n5.15: cut shot=MEDIUM_WIDE subject=A az=-0.18 dist=7.2 support=handheld relation=follows fov=45\n5.62: cut shot=OVER_SHOULDER subject=B over=A dist=4.3 support=handheld relation=follows\n6: cut shot=MEDIUM_WIDE subject=center az=0.24 dist=7.8 support=locked_off fov=45\n7.35: cut shot=MEDIUM_CLOSE_UP subject=A az=0.26 dist=3.9 support=handheld fov=38\n7.95: cut shot=OTS_CLOSE subject=A over=B dist=3.9 support=locked_off\n8.55: cut shot=MEDIUM_WIDE subject=A az=0.16 dist=8.4 support=handheld relation=follows fov=45\n9.35: cut shot=WIDE subject=center az=0.28 dist=10.2 support=locked_off fov=46\n10.68: cut shot=MEDIUM_WIDE subject=A az=-0.2 dist=6.4 support=locked_off fov=45\n11.42: cut shot=OTS_CLOSE subject=B over=A dist=3.8 support=handheld\n11.92: cut shot=MEDIUM_WIDE subject=center az=0.1 dist=7.4 support=handheld fov=45\n12.78: cut shot=MEDIUM_WIDE subject=center az=-0.14 dist=7.8 support=locked_off fov=45\n13.56: cut shot=MEDIUM subject=A az=-0.26 dist=6.2 support=handheld az_end=-0.16 dist_end=5.6 dur=1.5 fov=45 moves=1\n14.34: cut shot=OTS_CLOSE subject=A over=B dist=3.9 support=handheld\n14.98: cut shot=OVER_SHOULDER subject=B over=A dist=4.4 support=locked_off anchor=right_hand\n15.78: cut shot=MEDIUM_WIDE subject=center az=0.2 dist=8 support=handheld fov=45\n16.55: cut shot=MEDIUM_WIDE subject=center az=0.26 dist=7.4 support=locked_off fov=45\n17.22: cut shot=OVER_SHOULDER subject=B over=A dist=4.3 support=handheld\n18.03: cut shot=MEDIUM_WIDE subject=A az=0.04 dist=7.6 support=handheld relation=follows fov=45\n18.72: cut shot=MEDIUM_CLOSE_UP subject=B az=0.22 dist=3.8 support=handheld fov=40\n19.45: cut shot=WIDE subject=center az=-0.24 dist=10 support=locked_off fov=46\n20.22: cut shot=OTS_CLOSE subject=A over=B dist=3.9 support=handheld\n21.13: cut shot=MEDIUM_WIDE subject=A az=-0.1 dist=8.2 support=handheld relation=follows fov=45\n21.85: cut shot=WIDE subject=center az=0.22 dist=10.2 support=locked_off fov=46\n22.55: cut shot=MEDIUM_CLOSE_UP subject=A az=0.2 dist=3.9 support=locked_off fov=38\n23.3: cut shot=CLOSE_UP subject=B az=-0.28 dist=3.5 support=handheld anchor=head fov=36\n23.98: cut shot=MEDIUM_WIDE subject=center az=0.18 dist=7 support=handheld fov=45\n24.82: cut shot=OVER_SHOULDER subject=B over=A dist=4.2 support=handheld\n25.6: cut shot=MEDIUM_WIDE subject=A az=-0.2 dist=8.6 support=handheld relation=follows fov=45\n26.32: cut shot=MEDIUM subject=B az=-0.32 dist=5.6 support=locked_off fov=45\n27.02: cut shot=OVER_SHOULDER subject=A over=B dist=4.3 support=handheld\n27.68: cut shot=MEDIUM_WIDE subject=A az=0.24 dist=8.4 support=handheld relation=follows fov=45\n28.4: cut shot=MEDIUM subject=B az=0.34 dist=5.8 support=handheld fov=45\n29.02: cut shot=MEDIUM_WIDE subject=A az=-0.18 dist=6.8 support=handheld fov=45\n29.78: cut shot=OTS_CLOSE subject=B over=A dist=3.9 support=handheld\n30.48: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off anchor=right_hand\n31.15: cut shot=MEDIUM_CLOSE_UP subject=B az=0.24 dist=3.8 support=handheld fov=40\n31.88: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.22 dist=3.8 support=locked_off fov=40\n32.62: cut shot=CLOSE_UP subject=B az=0.26 dist=3.6 support=handheld anchor=head fov=36\n33.15: cut shot=MEDIUM_WIDE subject=center az=0.2 dist=8 support=locked_off fov=45\n33.62: cut shot=WIDE subject=center az=0.24 dist=10.6 support=locked_off fov=46\n\n[人物A]\nskin=hero pos=-0.81,0,0 garment=mc outfit=0 body=female\n0.2: draw_sword dur=1.8 face=1.5708\n2.37: deflect_side nid=t01d dur=1.2 target=B\n3.67: walk path=-0.81,15,0;-0.64,15,-0.189 speed=1.45 face_start=1.2939 face_end=1.1524\n4.6475: feint_lash nid=t02a dur=1.75 target=B\n6.4975: walk path=-0.64,15,-0.189;-0.532,15,0.052 speed=1.45 face_start=1.2421 face_end=1.3618\n8.05: dodge_weapon nid=t03d path=-0.532,15,0.052;-2.513,15,1.493 dur=1 target=B face_start=1.3618 face_end=1.8714\n9.15: walk path=-2.513,15,1.493;-1.277,15,0.611 speed=1.45 face_start=1.5796 face_end=1.0117\n10.59: rising_swing nid=t04a dur=2 target=B\n12.69: walk path=-1.277,15,0.611;-1.256,15,0.925 speed=1.45 face_start=1.1539 face_end=1.3269\n13.7: sword_parry nid=t05d dur=2.5 target=B\n16.3: walk path=-1.256,15,0.925;-1.128,15,1.161 speed=1.45 face_start=1.5969 face_end=1.7452\n17.154: thrust_step nid=t06a dur=1.4 target=B\n18.654: walk path=-1.128,15,1.161;-0.959,15,1.276 speed=1.28 face_start=1.9221 face_end=2.0248\n20.45: retreat_dodge nid=t07d path=-0.959,15,1.276;-3.039,15,0.56 dur=1 target=B face_start=2.0248 face_end=1.5694\n21.55: walk path=-3.039,15,0.56;-1.948,15,0.763 speed=1.45 face_start=1.5998 face_end=1.7452\n23.954: thrust_step nid=t08a dur=1.4 target=B\n25.466: walk path=-1.948,15,0.763;-1.187,15,-0.512 speed=1.45 face_start=1.933 face_end=1.327\n26.53: roll_out nid=t09d path=-1.187,15,-0.512;-2.174,15,-2.534 dur=1.6 target=B face_start=1.327 face_end=0.8148\n28.17: walk path=-2.174,15,-2.534;-1.51,15,-1.608 speed=1.5 face_start=0.8929 face_end=1.082\n28.962: spin_parry_thrust nid=t10a dur=2.4 target=B\n31.452: sheathe_sword dur=2 face=1.082\n\n[人物B]\nskin=villager pos=0.81,0,0 garment=mc outfit=0\n0.4: draw_sword dur=1.8 face=-1.5708\n2.334: wrist_flick nid=t01a dur=1.2 target=A\n3.634: walk path=0.81,15,0;0.84,15,0.469 speed=1.45 face_start=-1.7004 face_end=-1.9891\n4.934: near_miss_wrap nid=t02d dur=1.2 target=A\n6.234: walk path=0.84,15,0.469;1.052,15,0.388 speed=1.42 face_start=-1.8659 face_end=-1.7798\n7.654: thrust_step nid=t03a dur=1.4 target=A\n9.154: walk path=1.052,15,0.388;0.096,15,1.47 speed=1.45 face_start=-1.4753 face_end=-2.1299\n11.082: brush_up nid=t04d dur=1.2 target=A\n12.382: walk path=0.096,15,1.47;0.315,15,1.316 speed=1.45 face_start=-1.954 face_end=-1.8147\n13.338: cloud_hew nid=t05a dur=2.6 target=A\n16.038: walk path=0.315,15,1.316;0.467,15,0.88 speed=1.45 face_start=-1.6778 face_end=-1.3964\n17.35: parry_kick nid=t06d dur=1.4 target=A\n18.85: walk path=0.467,15,0.88;0.498,15,0.565 speed=1.45 face_start=-1.2999 face_end=-1.1168\n19.662: spin_parry_thrust nid=t07a dur=2.4 target=A\n22.162: walk path=0.498,15,0.565;-0.353,15,0.482 speed=1.45 face_start=-1.49 face_end=-1.3964\n24.35: dodge_weapon nid=t08d path=-0.353,15,0.482;0.946,15,-1.596 dur=1 target=A face_start=-1.3964 face_end=-0.8869\n25.3877: walk path=0.946,15,-1.596;0.385,15,-0.121 speed=1.45 face_start=-1.1006 face_end=-1.8146\n26.516: sweep_cut nid=t09a dur=1.8 target=A\n28.416: walk path=0.385,15,-0.121;-0.079,15,-0.847 speed=1.45 face_start=-2.2361 face_end=-2.0596\n29.41: pin_press nid=t10d dur=1.6 target=A\n31.09: walk path=-0.079,15,-0.847;0.716,15,-0.424 speed=1.45 face_start=-2.0596 face_end=-2.0596\n31.7711: sheathe_sword dur=2 face=-2.0596\n\n[字幕]\n0.55: Edward \"Arthur，请赐教。\" dur=1.25 speakerId=B\n1.98: Arthur \"点到为止。\" dur=0.85 speakerId=A\n22.1: Arthur \"好剑法。\" dur=0.9 speakerId=A\n23.25: Edward \"再来！\" dur=0.75 speakerId=B\n31.75: Arthur \"承让了。\" dur=1 speakerId=A\n\n[特效]\n3.15: spark pos=0.01,17.05,0 id=fx_spark_1 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n5.75: spark pos=0.1,17.05,0.14 id=fx_spark_2 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n11.85: spark pos=-0.59,17.05,1.04 id=fx_spark_3 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n14.95: spark pos=-0.47,17.05,1.12 id=fx_spark_4 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n18.05: spark pos=-0.34,17.05,1.02 id=fx_spark_5 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n30.45: spark pos=-0.8,17.05,-1.23 id=fx_spark_6 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n"
};

export default hallSpar30;
