// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const snowRidge40 = {
  "id": "snow_ridge_40",
  "name": "雪岭飞刃",
  "description": "雪岭飞刃：雪原山脊上的三人三轨对决，含剑斗与同刻夹击、接刀/侧闪/反掷与弃械迎击、悬刀对峙与退身收束，40 秒三人武器攻防。",
  "duration": 40,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "雪后山脊雪原",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "mountain",
    "time": "dawn",
    "duration": 40
  },
  "characters": [
    {
      "id": "A",
      "name": "Arthur",
      "skin": "hero",
      "position": [
        -4.4,
        0,
        1
      ],
      "actions": [
        {
          "time": 4.12,
          "type": "walk",
          "path": [
            [
              -4.4,
              15,
              1
            ],
            [
              -0.82,
              15,
              0.3
            ]
          ],
          "speed": 2.084,
          "startFacing": 1.7272,
          "endFacing": 1.7272
        },
        {
          "time": 5.904,
          "type": "thrust_step",
          "nodeId": "dag01a",
          "duration": 1.4,
          "target": "B"
        },
        {
          "time": 8.8146,
          "type": "overhead_block",
          "nodeId": "dag02d",
          "duration": 1.2083,
          "target": "B"
        },
        {
          "time": 14.3,
          "type": "walk",
          "path": [
            [
              -0.82,
              15,
              0.3
            ],
            [
              -0.673,
              15,
              -0.301
            ]
          ],
          "speed": 1.547,
          "startFacing": 1.6007,
          "endFacing": 1.6007
        },
        {
          "time": 15.036,
          "type": "overhead_swing",
          "nodeId": "dag05a",
          "duration": 2.2,
          "target": "B"
        },
        {
          "time": 17.7,
          "type": "walk",
          "path": [
            [
              -0.673,
              15,
              -0.301
            ],
            [
              -1.25,
              15,
              -0.55
            ]
          ],
          "speed": 1.496,
          "startFacing": 1.8096,
          "endFacing": 1.8096
        },
        {
          "time": 18.48,
          "type": "roll_out",
          "nodeId": "dag07d",
          "path": [
            [
              -1.25,
              15,
              -0.55
            ],
            [
              -2.27,
              15,
              -2.887
            ]
          ],
          "duration": 1.6,
          "target": "B",
          "startFacing": 1.5622,
          "endFacing": 1.5622
        },
        {
          "time": 20.12,
          "type": "walk",
          "path": [
            [
              -2.27,
              15,
              -2.887
            ],
            [
              -4.2,
              15,
              0.2
            ]
          ],
          "speed": 2.511,
          "startFacing": 0.721,
          "endFacing": 0.721
        },
        {
          "time": 21.664,
          "type": "catch_return",
          "nodeId": "dag08d",
          "duration": 2.2,
          "target": "B"
        },
        {
          "time": 24.35,
          "type": "walk",
          "path": [
            [
              -4.2,
              15,
              0.2
            ],
            [
              -3.4,
              15,
              1.5
            ]
          ],
          "speed": 1.221,
          "startFacing": 0.9705,
          "endFacing": 0.9705
        },
        {
          "time": 29.295,
          "type": "hover_parley",
          "nodeId": "dag11d",
          "duration": 2.2,
          "target": "B"
        },
        {
          "time": 31.6,
          "type": "walk",
          "path": [
            [
              -3.4,
              15,
              1.5
            ],
            [
              -7.4,
              15,
              -0.2
            ]
          ],
          "speed": 2.557,
          "startFacing": 1.2211,
          "endFacing": 1.2211
        },
        {
          "time": 34.2,
          "type": "throw_light",
          "nodeId": "dag12a",
          "duration": 1.2,
          "target": "B"
        },
        {
          "time": 36.4,
          "type": "walk",
          "path": [
            [
              -7.4,
              15,
              -0.2
            ],
            [
              -4.6,
              15,
              0.9
            ]
          ],
          "speed": 1.543,
          "startFacing": 1.188,
          "endFacing": 1.188
        }
      ],
      "garment": "mc",
      "outfitState": 0
    },
    {
      "id": "B",
      "name": "Edward",
      "skin": "wizard",
      "position": [
        4.6,
        0,
        -0.5
      ],
      "actions": [
        {
          "time": 3.67,
          "type": "walk",
          "path": [
            [
              4.6,
              15,
              -0.5
            ],
            [
              0.8,
              15,
              0.18
            ]
          ],
          "speed": 2.087,
          "startFacing": -1.4243,
          "endFacing": -1.4243
        },
        {
          "time": 5.55,
          "type": "sword_parry",
          "nodeId": "dag01d",
          "duration": 2.5,
          "target": "A"
        },
        {
          "time": 8.236,
          "type": "overhead_swing",
          "nodeId": "dag02a",
          "duration": 2.2,
          "target": "A"
        },
        {
          "time": 10.5,
          "type": "retreat_dodge",
          "nodeId": "dag03d",
          "path": [
            [
              0.8,
              15,
              0.18
            ],
            [
              2.949,
              15,
              -0.29
            ]
          ],
          "duration": 1,
          "target": "C",
          "startFacing": -1.7045,
          "endFacing": -1.7045
        },
        {
          "time": 11.55,
          "type": "walk",
          "path": [
            [
              2.949,
              15,
              -0.29
            ],
            [
              0.38,
              15,
              -0.49
            ]
          ],
          "speed": 2.454,
          "startFacing": -1.0542,
          "endFacing": -1.0542
        },
        {
          "time": 12.704,
          "type": "thrust_step",
          "nodeId": "dag04a",
          "duration": 1.4,
          "target": "C"
        },
        {
          "time": 14.15,
          "type": "walk",
          "path": [
            [
              0.38,
              15,
              -0.49
            ],
            [
              0.85,
              15,
              0.25
            ]
          ],
          "speed": 1.594,
          "startFacing": -1.3932,
          "endFacing": -1.3932
        },
        {
          "time": 15.15,
          "type": "sword_parry",
          "nodeId": "dag05d",
          "duration": 2.5,
          "target": "A"
        },
        {
          "time": 17.75,
          "type": "walk",
          "path": [
            [
              0.85,
              15,
              0.25
            ],
            [
              0.35,
              15,
              -0.55
            ]
          ],
          "speed": 1.572,
          "startFacing": -1.9348,
          "endFacing": -1.9348
        },
        {
          "time": 18.4,
          "type": "whip_lash",
          "nodeId": "dag07a",
          "duration": 2,
          "target": "A"
        },
        {
          "time": 20.45,
          "type": "walk",
          "path": [
            [
              0.35,
              15,
              -0.55
            ],
            [
              0.75,
              15,
              0.55
            ]
          ],
          "speed": 1.672,
          "startFacing": -1.4074,
          "endFacing": -1.4074
        },
        {
          "time": 22.1,
          "type": "throw_light",
          "nodeId": "dag08a",
          "duration": 1.2,
          "target": "A"
        },
        {
          "time": 25.15,
          "type": "dodge_weapon",
          "nodeId": "dag09d",
          "path": [
            [
              0.75,
              15,
              0.55
            ],
            [
              -1.049,
              15,
              2.357
            ]
          ],
          "duration": 1,
          "target": "C",
          "startFacing": -1.7682,
          "endFacing": -1.7682
        },
        {
          "time": 26.55,
          "type": "throw_light",
          "nodeId": "dag10a",
          "duration": 1.2,
          "target": "C"
        },
        {
          "time": 29.6,
          "type": "hover_threat",
          "nodeId": "dag11a",
          "duration": 2.2,
          "target": "A"
        },
        {
          "time": 34.126,
          "type": "turn_deflect",
          "nodeId": "dag12d",
          "duration": 1.6,
          "target": "A"
        },
        {
          "time": 35.83,
          "type": "stagger",
          "duration": 0.833
        },
        {
          "time": 36.763,
          "type": "lie_down",
          "duration": 3.2
        }
      ],
      "garment": "mc",
      "outfitState": 0
    },
    {
      "id": "C",
      "name": "Henry",
      "skin": "villager",
      "body": "female",
      "position": [
        -5,
        0,
        -0.6
      ],
      "actions": [
        {
          "time": 7.6,
          "type": "walk",
          "path": [
            [
              -5,
              15,
              -0.6
            ],
            [
              -0.37,
              15,
              -0.99
            ]
          ],
          "speed": 2.512,
          "startFacing": 1.4371,
          "endFacing": 1.4371
        },
        {
          "time": 10.066,
          "type": "sweep_cut",
          "nodeId": "dag03a",
          "duration": 1.8,
          "target": "B"
        },
        {
          "time": 11.9,
          "type": "walk",
          "path": [
            [
              -0.37,
              15,
              -0.99
            ],
            [
              0.45,
              15,
              1.13
            ]
          ],
          "speed": 2.526,
          "startFacing": 0.9828,
          "endFacing": 0.9828
        },
        {
          "time": 12.82,
          "type": "deflect_side",
          "nodeId": "dag04d",
          "duration": 1.2,
          "target": "B"
        },
        {
          "time": 14.06,
          "type": "walk",
          "path": [
            [
              0.45,
              15,
              1.13
            ],
            [
              0.429,
              15,
              1.815
            ]
          ],
          "speed": 1.269,
          "startFacing": 2.715,
          "endFacing": 2.715
        },
        {
          "time": 15.504,
          "type": "thrust_step",
          "nodeId": "dag06a",
          "duration": 1.4,
          "target": "B"
        },
        {
          "time": 17,
          "type": "walk",
          "path": [
            [
              0.429,
              15,
              1.815
            ],
            [
              2.6,
              15,
              1.9
            ]
          ],
          "speed": 1.242,
          "startFacing": 2.8931,
          "endFacing": 2.8931
        },
        {
          "time": 24.7,
          "type": "throw_light",
          "nodeId": "dag09a",
          "duration": 1.2,
          "target": "B"
        },
        {
          "time": 26.366,
          "type": "cast_counter",
          "nodeId": "dag10d",
          "duration": 1.8,
          "target": "B"
        },
        {
          "time": 29.2,
          "type": "walk",
          "path": [
            [
              2.6,
              15,
              1.9
            ],
            [
              4.3,
              15,
              4.55
            ]
          ],
          "speed": 2.249,
          "startFacing": -1.4461,
          "endFacing": -1.4461
        },
        {
          "time": 36.3,
          "type": "sheathe_sword",
          "duration": 2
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
      "azimuth": 0.12,
      "distance": 18,
      "fov": 50,
      "support": "locked_off"
    },
    {
      "time": 1.3,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.1,
      "distance": 11,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 2.3,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 5,
      "support": "locked_off"
    },
    {
      "time": 2.95,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.25,
      "distance": 3.6,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 3.55,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "C",
      "azimuth": -0.28,
      "distance": 3.5,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 4.15,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.2,
      "distance": 3.7,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 4.85,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.15,
      "distance": 9.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 5.9,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.8,
      "support": "locked_off"
    },
    {
      "time": 6.6,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 6.2,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 7.3,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.22,
      "distance": 4.2,
      "fov": 42,
      "support": "locked_off"
    },
    {
      "time": 7.95,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.6,
      "support": "locked_off"
    },
    {
      "time": 9.2,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.12,
      "distance": 6,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 10.05,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": 0.3,
      "distance": 4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 10.9,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.08,
      "distance": 7.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 11.75,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.18,
      "distance": 5.4,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 12.6,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": 0.24,
      "distance": 4.2,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 13.95,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.1,
      "distance": 7.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 14.6,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": 0.15,
      "distance": 5,
      "fov": 44,
      "support": "locked_off"
    },
    {
      "time": 15.35,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.05,
      "distance": 6.4,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 16.1,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.14,
      "distance": 7.2,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 16.75,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.6,
      "support": "handheld"
    },
    {
      "time": 17.5,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 6.6,
      "fov": 44,
      "support": "locked_off"
    },
    {
      "time": 18.15,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.2,
      "distance": 4.4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 18.9,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.1,
      "distance": 7.6,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 19.75,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.22,
      "distance": 5.2,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 20.55,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": -0.26,
      "distance": 4.6,
      "fov": 42,
      "support": "locked_off"
    },
    {
      "time": 21.35,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.16,
      "distance": 5.6,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 22.15,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.5,
      "support": "locked_off"
    },
    {
      "time": 22.85,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.18,
      "distance": 5.8,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 24,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 4.8,
      "fov": 42,
      "support": "locked_off"
    },
    {
      "time": 25.05,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 8.2,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 25.95,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "C",
      "azimuth": -0.22,
      "distance": 5.4,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 26.85,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.18,
      "distance": 5.2,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 27.45,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.08,
      "distance": 8.2,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 29.05,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.2,
      "distance": 4.6,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 29.6,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": -0.28,
      "distance": 4.4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 30.25,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.24,
      "distance": 5.2,
      "fov": 44,
      "support": "locked_off"
    },
    {
      "time": 30.75,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "B",
      "azimuth": 0.15,
      "distance": 4,
      "fov": 42,
      "support": "locked_off"
    },
    {
      "time": 31.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.2,
      "distance": 5,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 32.6,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.16,
      "distance": 4.8,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 33.45,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": 0.26,
      "distance": 4.8,
      "fov": 42,
      "support": "locked_off"
    },
    {
      "time": 34.15,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.1,
      "distance": 9,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 34.95,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.18,
      "distance": 5.4,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 35.55,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.06,
      "distance": 8.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 35.95,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.2,
      "distance": 5,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 36.95,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.08,
      "distance": 10,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 37.95,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "C",
      "azimuth": -0.18,
      "distance": 5.2,
      "fov": 44,
      "support": "locked_off"
    },
    {
      "time": 38.85,
      "type": "cut",
      "shotType": "EXTREME_WIDE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 17,
      "fov": 50,
      "support": "locked_off"
    },
    {
      "time": 39.55,
      "type": "cut",
      "shotType": "EXTREME_WIDE",
      "subject": "center",
      "azimuth": 0.15,
      "distance": 18,
      "fov": 50,
      "support": "locked_off"
    }
  ],
  "subtitles": [
    {
      "time": 0.9,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "Arthur，把她交出来。",
      "duration": 1.8
    },
    {
      "time": 3,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "她不想走，谁也别想拦。",
      "duration": 1.7
    },
    {
      "time": 4.9,
      "speaker": "Henry",
      "speakerId": "C",
      "text": "都住手！要打，冲我来。",
      "duration": 1.6
    },
    {
      "time": 6.95,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "晚了。",
      "duration": 0.8
    },
    {
      "time": 9.65,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "那就先拿下你。",
      "duration": 0.9
    },
    {
      "time": 10.65,
      "speaker": "Henry",
      "speakerId": "C",
      "text": "你的对手，还有我。",
      "duration": 1.3
    },
    {
      "time": 15.35,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "两个一起上？好。",
      "duration": 1.2
    },
    {
      "time": 18.15,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "那就都别留手！",
      "duration": 1
    },
    {
      "time": 20.6,
      "speaker": "Henry",
      "speakerId": "C",
      "text": "Arthur，退后——刀我来。",
      "duration": 1.6
    },
    {
      "time": 23.3,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "这一刀，我替你挡了。",
      "duration": 1.4
    },
    {
      "time": 29.7,
      "speaker": "Henry",
      "speakerId": "C",
      "text": "他悬刀不落，咱们别停。",
      "duration": 1.5
    },
    {
      "time": 34.05,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "还你的刀！",
      "duration": 1
    },
    {
      "time": 36.9,
      "speaker": "Henry",
      "speakerId": "C",
      "text": "够了，Edward。",
      "duration": 1.3
    }
  ],
  "dependencies": [
    {
      "fromChar": "B",
      "fromTime": 35.83,
      "toChar": "B",
      "toTime": 36.763,
      "on": "onComplete",
      "delay": 0.1
    }
  ],
  "effects": [
    {
      "time": 6.8,
      "type": "spark",
      "position": [
        -0.01,
        17.05,
        0.24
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
      "time": 9.6,
      "type": "spark",
      "position": [
        -0.01,
        17.05,
        0.24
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
      "time": 13.6,
      "type": "spark",
      "position": [
        0.415,
        17.05,
        0.32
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
      "time": 16.4,
      "type": "spark",
      "position": [
        0.088,
        17.05,
        -0.025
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
      "time": 19.6,
      "type": "spark",
      "position": [
        -1.311,
        17.05,
        -1.724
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
      "time": 27.5,
      "type": "spark",
      "position": [
        0.776,
        17.05,
        2.129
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
      "time": 35.15,
      "type": "spark",
      "position": [
        -4.224,
        17.05,
        1.079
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
      "id": "dag_rel_01",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "sword_parry",
      "attackTime": 5.904,
      "defenseTime": 5.55,
      "contactDistance": 1.6,
      "defenseShare": 0.77,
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
      "attackNid": "dag01a",
      "defenseNid": "dag01d"
    },
    {
      "id": "dag_rel_02",
      "attacker": "B",
      "defender": "A",
      "attackAction": "overhead_swing",
      "defenseAction": "overhead_block",
      "attackTime": 8.236,
      "defenseTime": 8.8146,
      "contactDistance": 1.6,
      "defenseShare": 0.77,
      "distanceKeys": [
        {
          "dt": -0.7854,
          "distance": 1.6
        },
        {
          "dt": -0.3927,
          "distance": 2.5818
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.4229,
          "distance": 2.8687
        }
      ],
      "attackNid": "dag02a",
      "defenseNid": "dag02d"
    },
    {
      "id": "dag_rel_03",
      "attacker": "C",
      "defender": "B",
      "attackAction": "sweep_cut",
      "defenseAction": "retreat_dodge",
      "attackTime": 10.066,
      "defenseTime": 10.5,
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
      "attackNid": "dag03a",
      "defenseNid": "dag03d"
    },
    {
      "id": "dag_rel_04",
      "attacker": "B",
      "defender": "C",
      "attackAction": "thrust_step",
      "defenseAction": "deflect_side",
      "attackTime": 12.704,
      "defenseTime": 12.82,
      "contactDistance": 1.6,
      "defenseShare": 0.77,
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
      "attackNid": "dag04a",
      "defenseNid": "dag04d"
    },
    {
      "id": "dag_rel_05",
      "attacker": "A",
      "defender": "B",
      "attackAction": "overhead_swing",
      "defenseAction": "sword_parry",
      "attackTime": 15.036,
      "defenseTime": 15.15,
      "contactDistance": 1.6,
      "defenseShare": 0.58,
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
      "attackNid": "dag05a",
      "defenseNid": "dag05d"
    },
    {
      "id": "dag_rel_06",
      "attacker": "C",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "sword_parry",
      "attackTime": 15.504,
      "defenseTime": 15.15,
      "contactDistance": 1.6,
      "defenseShare": 0.58,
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
      "attackNid": "dag06a",
      "defenseNid": "dag05d"
    },
    {
      "id": "dag_rel_07",
      "attacker": "B",
      "defender": "A",
      "attackAction": "whip_lash",
      "defenseAction": "roll_out",
      "attackTime": 18.4,
      "defenseTime": 18.48,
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
      "attackNid": "dag07a",
      "defenseNid": "dag07d"
    },
    {
      "id": "dag_rel_08",
      "attacker": "B",
      "defender": "A",
      "attackAction": "throw_light",
      "defenseAction": "catch_return",
      "attackTime": 22.1,
      "defenseTime": 21.664,
      "contactDistance": 4.962,
      "attackNid": "dag08a",
      "defenseNid": "dag08d"
    },
    {
      "id": "dag_rel_09",
      "attacker": "C",
      "defender": "B",
      "attackAction": "throw_light",
      "defenseAction": "dodge_weapon",
      "attackTime": 24.7,
      "defenseTime": 25.15,
      "contactDistance": 2.786,
      "attackNid": "dag09a",
      "defenseNid": "dag09d"
    },
    {
      "id": "dag_rel_10",
      "attacker": "B",
      "defender": "C",
      "attackAction": "throw_light",
      "defenseAction": "cast_counter",
      "attackTime": 26.55,
      "defenseTime": 26.366,
      "contactDistance": 3.678,
      "attackNid": "dag10a",
      "defenseNid": "dag10d"
    },
    {
      "id": "dag_rel_11",
      "attacker": "B",
      "defender": "A",
      "attackAction": "hover_threat",
      "defenseAction": "hover_parley",
      "attackTime": 29.6,
      "defenseTime": 29.295,
      "contactDistance": 2.502,
      "attackNid": "dag11a",
      "defenseNid": "dag11d"
    },
    {
      "id": "dag_rel_12",
      "attacker": "A",
      "defender": "B",
      "attackAction": "throw_light",
      "defenseAction": "turn_deflect",
      "attackTime": 34.2,
      "defenseTime": 34.126,
      "contactDistance": 6.846,
      "attackNid": "dag12a",
      "defenseNid": "dag12d"
    }
  ],
  "story": "雪后初晴，山脊被厚雪压成一道白线。Arthur独自立在坡左，Henry落后半步，手按刀柄却迟迟未拔；Edward自坡右踏雪而来，佩刀斜指地面，隔着七八步停住。风卷起碎雪，三人之间只剩呼吸声。\n\n“Arthur，把她交出来。”Edward的声音压得很低。“她不想走，谁也别想拦。”Arthur横跨半步，把Henry挡在身后。“都住手！要打，冲我来。”Henry抢上前，却被Arthur抬手拦回。Edward不再多言，靴底一蹬，率先冲入雪地。\n\n两柄刀在坡心相撞。Arthur踏步直刺，Edward横剑硬架，被震得肩头一沉；Edward顺势反手过顶劈落，Arthur横剑上架，借力旋身。就在此时，Henry已从侧翼绕到近前，低身横扫，Edward连退两步，靴底在雪面犁出两道沟痕；他退势未收，反手一记直刺逼向Henry，Henry侧剑卸开，刀光贴着衣袖掠过。\n\nArthur与Henry一左一右合围上来。Arthur过顶重劈，Henry同刻踏步直刺，两柄刀同时压向Edward；Edward横剑同架，被两人合力震得连退，虎口发麻。Edward咬牙反扑，一记鞭剑横扫，Arthur就势翻滚避开，在雪里拉出一段距离。\n\n“Arthur，退后——刀我来。”\n\nHenry沉腕拔刀，指间寒光一闪；Edward抢先扬手，飞刃破空而出。Arthur不闪不避，探手接住来刀，却按住刀背不退反横：“这一刀，我替你挡了。”Edward盯着他手中刀，马步不移；Henry第一刀紧随而至，Edward脚尖点雪斜斜滑开半步，刀锋擦着肩头掠过。Edward退势未收，反手又掷一刀直取Henry；Henry手腕一翻，弃械迎击，两刃在半空撞出一点火星，雪雾炸成一团。\n\nEdward喘息未定，沉肩抬手，把最后一柄刀悬在自己身前。刀锋离手不落，缓缓推向Arthur，停在脸前三尺。Arthur横移立定，竖剑相迎，刃尖与悬刀遥遥相对，雪片落在刃前竟像停住。Henry低声提醒：“他悬刀不落，咱们别停。”自己压低身形从前景绕向侧后。Arthur忽然抽身疾退，掠向坡左拉开距离，扬手把接来的那柄刀掷了回去：“还你的刀！”Edward回身转腕卸掷，剑刃与来刀在半空相撞，火星在雪地上空炸亮。\n\n刀光落定，Edward力竭踉跄，双膝一软跪倒在雪地里。Henry收剑入鞘，走到他身前停住：“够了，Edward。”Arthur收步立于坡左，雪原重新安静下来，只有风还在山脊上走。",
  "storyboard": "【雪岭对决 2v1 飞刃对决 · WP46 镜头分镜（49镜）】\n镜头1（0s）：雪山雪原大远景，三人遥立对峙｜锁定机位\n镜头2（1.3s）：三人雪原站位：金居左、刘居右、Henry在左后侧｜锁定机位\n镜头3（2.3s）：越Arthur肩拍Edward｜锁定机位\n镜头4（2.95s）：Arthur按住刀柄｜手持微晃｜手持机位\n镜头5（3.55s）：Henry旁观反应，前景落雪｜手持微晃｜手持机位\n镜头6（4.15s）：Edward亮刀逼近｜手持微晃｜手持机位\n镜头7（4.85s）：三人同时起步，雪地拉出距离｜锁定机位\n镜头8（5.9s）：Arthur先手踏步直刺｜锁定机位\n镜头9（6.6s）：金刘首次交锋中景｜手持微晃｜手持机位\n镜头10（7.3s）：Edward横剑硬架余势｜锁定机位\n镜头11（7.95s）：Edward反扑，过顶劈落｜锁定机位\n镜头12（9.2s）：两人错步换位｜手持微晃｜手持机位\n镜头13（10.05s）：Henry侧翼沉身蓄势｜手持微晃｜手持机位\n镜头14（10.9s）：Henry横扫，Edward撤步闪开｜锁定机位\n镜头15（11.75s）：Edward退势未收又起直刺｜手持微晃｜手持机位\n镜头16（12.6s）：Henry侧剑拨开来势｜手持微晃｜手持机位\n镜头17（13.95s）：雪地贴身过后分开，气息未定｜锁定机位\n镜头18（14.6s）：Arthur与Henry两翼合围｜锁定机位\n镜头19（15.35s）：夹击将发，风雪压近｜手持微晃｜手持机位\n镜头20（16.1s）：同刻夹击：金过顶重劈、Henry直刺，刘横剑同架｜锁定机位\n镜头21（16.75s）：夹击近景：两刃同压一剑｜手持微晃｜手持机位\n镜头22（17.5s）：Edward被合力震退半步｜锁定机位\n镜头23（18.15s）：Edward咬牙反扑｜手持微晃｜手持机位\n镜头24（18.9s）：Arthur翻滚避开鞭剑｜锁定机位\n镜头25（19.75s）：Arthur顺势拉开距离｜手持微晃｜手持机位\n镜头26（20.55s）：Henry沉腕拔刀｜锁定机位\n镜头27（21.35s）：Edward扬手亮刀｜手持微晃｜手持机位\n镜头28（22.15s）：Edward飞刃出手｜锁定机位\n镜头29（22.85s）：Arthur伸手接刀，反手还掷｜手持微晃｜手持机位\n镜头30（24s）：Edward侧身盯着来刀｜锁定机位\n镜头31（25.05s）：Henry飞刃出手，Edward侧闪｜锁定机位\n镜头32（25.95s）：Henry再扣一刀在指间｜手持微晃｜手持机位\n镜头33（26.85s）：Edward退势未收，反手掷刀直取Henry｜手持微晃｜手持机位\n镜头34（27.45s）：Henry弃械迎击，两刃凌空相撞，火星四散｜锁定机位\n镜头35（29.05s）：Edward喘息，沉肩抬手悬刀｜手持微晃｜手持机位\n镜头36（29.6s）：Henry自前景压低身形，斜绕向侧后｜手持微晃｜手持机位\n镜头37（30.25s）：Arthur横移立定，竖剑相迎，刃尖遥指｜锁定机位\n镜头38（30.75s）：悬刀抵达脸前三尺：雪片停在刃前｜锁定机位\n镜头39（31.55s）：Arthur腕间微颤，与悬刀隔空僵持｜手持微晃｜手持机位\n镜头40（32.6s）：Arthur抽身疾退，掠向坡左拉开距离｜手持微晃｜手持机位\n镜头41（33.45s）：Henry停步侧翼，指间寒光暗扣｜锁定机位\n镜头42（34.15s）：Arthur扬手掷出手中剑，剑光破空｜锁定机位\n镜头43（34.95s）：Edward回身转腕卸掷｜手持微晃｜手持机位\n镜头44（35.55s）：剑刃被卸开，火星在雪地上空炸亮｜锁定机位\n镜头45（35.95s）：Edward力竭踉跄｜手持微晃｜手持机位\n镜头46（36.95s）：Edward双膝一软跪倒雪地，Henry收剑｜锁定机位\n镜头47（37.95s）：Henry归剑入鞘｜锁定机位\n镜头48（38.85s）：雪山远景：三人雪地收束｜锁定机位\n镜头49（39.55s）：雪落无声，画面渐定｜锁定机位",
  "macro": "[场景]\ntype=mountain\ntime=dawn\nduration=40\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.12 dist=18 support=locked_off fov=50\n1.3: cut shot=WIDE subject=center az=-0.1 dist=11 support=locked_off fov=46\n2.3: cut shot=OVER_SHOULDER subject=B over=A dist=5 support=locked_off\n2.95: cut shot=MEDIUM_CLOSE_UP subject=A az=0.25 dist=3.6 support=handheld fov=42\n3.55: cut shot=MEDIUM subject=C az=-0.28 dist=3.5 support=handheld fov=42\n4.15: cut shot=MEDIUM_CLOSE_UP subject=B az=0.2 dist=3.7 support=handheld fov=42\n4.85: cut shot=WIDE subject=center az=-0.15 dist=9.5 support=locked_off fov=45\n5.9: cut shot=OVER_SHOULDER subject=B over=A dist=4.8 support=locked_off\n6.6: cut shot=MEDIUM_WIDE subject=center az=0.1 dist=6.2 support=handheld fov=44\n7.3: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.22 dist=4.2 support=locked_off fov=42\n7.95: cut shot=OVER_SHOULDER subject=A over=B dist=4.6 support=locked_off\n9.2: cut shot=MEDIUM_WIDE subject=center az=-0.12 dist=6 support=handheld fov=44\n10.05: cut shot=MEDIUM_CLOSE_UP subject=C az=0.3 dist=4 support=handheld fov=42\n10.9: cut shot=WIDE subject=center az=0.08 dist=7.5 support=locked_off fov=45\n11.75: cut shot=MEDIUM_WIDE subject=B az=-0.18 dist=5.4 support=handheld fov=44\n12.6: cut shot=MEDIUM_CLOSE_UP subject=C az=0.24 dist=4.2 support=handheld fov=42\n13.95: cut shot=WIDE subject=center az=-0.1 dist=7.4 support=locked_off fov=45\n14.6: cut shot=MEDIUM subject=center az=0.15 dist=5 support=locked_off fov=44\n15.35: cut shot=MEDIUM_WIDE subject=center az=0.05 dist=6.4 support=handheld fov=44\n16.1: cut shot=WIDE subject=center az=-0.14 dist=7.2 support=locked_off fov=46\n16.75: cut shot=OVER_SHOULDER subject=A over=B dist=4.6 support=handheld\n17.5: cut shot=MEDIUM_WIDE subject=center az=0.12 dist=6.6 support=locked_off fov=44\n18.15: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.2 dist=4.4 support=handheld fov=42\n18.9: cut shot=WIDE subject=center az=-0.1 dist=7.6 support=locked_off fov=45\n19.75: cut shot=MEDIUM_WIDE subject=A az=0.22 dist=5.2 support=handheld fov=44\n20.55: cut shot=MEDIUM_CLOSE_UP subject=C az=-0.26 dist=4.6 support=locked_off fov=42\n21.35: cut shot=MEDIUM_WIDE subject=B az=0.16 dist=5.6 support=handheld fov=44\n22.15: cut shot=OVER_SHOULDER subject=A over=B dist=4.5 support=locked_off\n22.85: cut shot=MEDIUM_WIDE subject=A az=-0.18 dist=5.8 support=handheld fov=44\n24: cut shot=MEDIUM_CLOSE_UP subject=B az=0.22 dist=4.8 support=locked_off fov=42\n25.05: cut shot=WIDE subject=center az=0.1 dist=8.2 support=locked_off fov=45\n25.95: cut shot=MEDIUM_WIDE subject=C az=-0.22 dist=5.4 support=handheld fov=44\n26.85: cut shot=MEDIUM_WIDE subject=B az=0.18 dist=5.2 support=handheld fov=44\n27.45: cut shot=WIDE subject=center az=-0.08 dist=8.2 support=locked_off fov=46\n29.05: cut shot=MEDIUM_CLOSE_UP subject=B az=0.2 dist=4.6 support=handheld fov=42\n29.6: cut shot=MEDIUM_CLOSE_UP subject=C az=-0.28 dist=4.4 support=handheld fov=42\n30.25: cut shot=MEDIUM_WIDE subject=A az=-0.24 dist=5.2 support=locked_off fov=44\n30.75: cut shot=CLOSE_UP subject=B az=0.15 dist=4 support=locked_off fov=42\n31.55: cut shot=MEDIUM_WIDE subject=A az=-0.2 dist=5 support=handheld fov=44\n32.6: cut shot=MEDIUM_WIDE subject=A az=-0.16 dist=4.8 support=handheld fov=44\n33.45: cut shot=MEDIUM_CLOSE_UP subject=C az=0.26 dist=4.8 support=locked_off fov=42\n34.15: cut shot=WIDE subject=center az=-0.1 dist=9 support=locked_off fov=46\n34.95: cut shot=MEDIUM_WIDE subject=B az=0.18 dist=5.4 support=handheld fov=44\n35.55: cut shot=WIDE subject=center az=-0.06 dist=8.4 support=locked_off fov=45\n35.95: cut shot=MEDIUM_WIDE subject=B az=0.2 dist=5 support=handheld fov=44\n36.95: cut shot=WIDE subject=center az=0.08 dist=10 support=locked_off fov=46\n37.95: cut shot=MEDIUM_WIDE subject=C az=-0.18 dist=5.2 support=locked_off fov=44\n38.85: cut shot=EXTREME_WIDE subject=center az=0.12 dist=17 support=locked_off fov=50\n39.55: cut shot=EXTREME_WIDE subject=center az=0.15 dist=18 support=locked_off fov=50\n\n[人物A]\nskin=hero pos=-4.4,0,1 garment=mc outfit=0\n4.12: walk path=-4.4,15,1;-0.82,15,0.3 speed=2.084 face_start=1.7272 face_end=1.7272\n5.904: thrust_step nid=dag01a dur=1.4 target=B\n8.8146: overhead_block nid=dag02d dur=1.2083 target=B\n14.3: walk path=-0.82,15,0.3;-0.673,15,-0.301 speed=1.547 face_start=1.6007 face_end=1.6007\n15.036: overhead_swing nid=dag05a dur=2.2 target=B\n17.7: walk path=-0.673,15,-0.301;-1.25,15,-0.55 speed=1.496 face_start=1.8096 face_end=1.8096\n18.48: roll_out nid=dag07d path=-1.25,15,-0.55;-2.27,15,-2.887 dur=1.6 target=B face_start=1.5622 face_end=1.5622\n20.12: walk path=-2.27,15,-2.887;-4.2,15,0.2 speed=2.511 face_start=0.721 face_end=0.721\n21.664: catch_return nid=dag08d dur=2.2 target=B\n24.35: walk path=-4.2,15,0.2;-3.4,15,1.5 speed=1.221 face_start=0.9705 face_end=0.9705\n29.295: hover_parley nid=dag11d dur=2.2 target=B\n31.6: walk path=-3.4,15,1.5;-7.4,15,-0.2 speed=2.557 face_start=1.2211 face_end=1.2211\n34.2: throw_light nid=dag12a dur=1.2 target=B\n36.4: walk path=-7.4,15,-0.2;-4.6,15,0.9 speed=1.543 face_start=1.188 face_end=1.188\n\n[人物B]\nskin=wizard pos=4.6,0,-0.5 garment=mc outfit=0\n3.67: walk path=4.6,15,-0.5;0.8,15,0.18 speed=2.087 face_start=-1.4243 face_end=-1.4243\n5.55: sword_parry nid=dag01d dur=2.5 target=A\n8.236: overhead_swing nid=dag02a dur=2.2 target=A\n10.5: retreat_dodge nid=dag03d path=0.8,15,0.18;2.949,15,-0.29 dur=1 target=C face_start=-1.7045 face_end=-1.7045\n11.55: walk path=2.949,15,-0.29;0.38,15,-0.49 speed=2.454 face_start=-1.0542 face_end=-1.0542\n12.704: thrust_step nid=dag04a dur=1.4 target=C\n14.15: walk path=0.38,15,-0.49;0.85,15,0.25 speed=1.594 face_start=-1.3932 face_end=-1.3932\n15.15: sword_parry nid=dag05d dur=2.5 target=A\n17.75: walk path=0.85,15,0.25;0.35,15,-0.55 speed=1.572 face_start=-1.9348 face_end=-1.9348\n18.4: whip_lash nid=dag07a dur=2 target=A\n20.45: walk path=0.35,15,-0.55;0.75,15,0.55 speed=1.672 face_start=-1.4074 face_end=-1.4074\n22.1: throw_light nid=dag08a dur=1.2 target=A\n25.15: dodge_weapon nid=dag09d path=0.75,15,0.55;-1.049,15,2.357 dur=1 target=C face_start=-1.7682 face_end=-1.7682\n26.55: throw_light nid=dag10a dur=1.2 target=C\n29.6: hover_threat nid=dag11a dur=2.2 target=A\n34.126: turn_deflect nid=dag12d dur=1.6 target=A\n35.83: stagger dur=0.833\n36.763: lie_down dur=3.2\n\n[人物C]\nskin=villager pos=-5,0,-0.6 garment=mc outfit=0 body=female\n7.6: walk path=-5,15,-0.6;-0.37,15,-0.99 speed=2.512 face_start=1.4371 face_end=1.4371\n10.066: sweep_cut nid=dag03a dur=1.8 target=B\n11.9: walk path=-0.37,15,-0.99;0.45,15,1.13 speed=2.526 face_start=0.9828 face_end=0.9828\n12.82: deflect_side nid=dag04d dur=1.2 target=B\n14.06: walk path=0.45,15,1.13;0.429,15,1.815 speed=1.269 face_start=2.715 face_end=2.715\n15.504: thrust_step nid=dag06a dur=1.4 target=B\n17: walk path=0.429,15,1.815;2.6,15,1.9 speed=1.242 face_start=2.8931 face_end=2.8931\n24.7: throw_light nid=dag09a dur=1.2 target=B\n26.366: cast_counter nid=dag10d dur=1.8 target=B\n29.2: walk path=2.6,15,1.9;4.3,15,4.55 speed=2.249 face_start=-1.4461 face_end=-1.4461\n36.3: sheathe_sword dur=2\n\n[字幕]\n0.9: Edward \"Arthur，把她交出来。\" dur=1.8 speakerId=B\n3: Arthur \"她不想走，谁也别想拦。\" dur=1.7 speakerId=A\n4.9: Henry \"都住手！要打，冲我来。\" dur=1.6 speakerId=C\n6.95: Arthur \"晚了。\" dur=0.8 speakerId=A\n9.65: Edward \"那就先拿下你。\" dur=0.9 speakerId=B\n10.65: Henry \"你的对手，还有我。\" dur=1.3 speakerId=C\n15.35: Edward \"两个一起上？好。\" dur=1.2 speakerId=B\n18.15: Edward \"那就都别留手！\" dur=1 speakerId=B\n20.6: Henry \"Arthur，退后——刀我来。\" dur=1.6 speakerId=C\n23.3: Arthur \"这一刀，我替你挡了。\" dur=1.4 speakerId=A\n29.7: Henry \"他悬刀不落，咱们别停。\" dur=1.5 speakerId=C\n34.05: Arthur \"还你的刀！\" dur=1 speakerId=A\n36.9: Henry \"够了，Edward。\" dur=1.3 speakerId=C\n\n[依赖]\nfrom=B@35.83 to=B@36.763 on=onComplete delay=0.1\n\n[特效]\n6.8: spark pos=-0.01,17.05,0.24 id=fx_spark_1 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n9.6: spark pos=-0.01,17.05,0.24 id=fx_spark_2 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n13.6: spark pos=0.415,17.05,0.32 id=fx_spark_3 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n16.4: spark pos=0.088,17.05,-0.025 id=fx_spark_4 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n19.6: spark pos=-1.311,17.05,-1.724 id=fx_spark_5 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n27.5: spark pos=0.776,17.05,2.129 id=fx_spark_6 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n35.15: spark pos=-4.224,17.05,1.079 id=fx_spark_7 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n"
};

export default snowRidge40;
