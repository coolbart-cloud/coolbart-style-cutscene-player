// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const duskPressure30 = {
  "id": "dusk_pressure_30",
  "duration": 30,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "暮色雾中大厅",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "interior",
    "time": "dusk",
    "weather": "clouds",
    "notes": "旧城暮色大厅：橙色暮光、金属格栅平台"
  },
  "characters": [
    {
      "id": "A",
      "name": "Arthur",
      "role": "剑士",
      "skin": "hero",
      "position": [
        -0.85,
        0,
        0.05
      ],
      "actions": [
        {
          "time": 0.2,
          "type": "draw_sword",
          "duration": 1.8
        },
        {
          "time": 2.7146,
          "type": "overhead_block",
          "target": "B",
          "nodeId": "e01d",
          "duration": 1.2083
        },
        {
          "time": 5.15,
          "type": "retreat_dodge",
          "target": "B",
          "nodeId": "e02d",
          "duration": 1,
          "path": [
            [
              -0.85,
              15,
              0.05
            ],
            [
              -2.5,
              15,
              1.2
            ]
          ],
          "startFacing": 1.6313,
          "endFacing": 1.9329
        },
        {
          "time": 6.36,
          "type": "walk",
          "path": [
            [
              -2.5,
              15,
              1.2
            ],
            [
              -1.94,
              15,
              0.23
            ]
          ],
          "speed": 1.4,
          "startFacing": 1.9337,
          "endFacing": 1.6524
        },
        {
          "time": 7.344,
          "type": "low_stop",
          "target": "B",
          "nodeId": "e03d",
          "duration": 1.3
        },
        {
          "time": 8.83,
          "type": "walk",
          "path": [
            [
              -1.94,
              15,
              0.23
            ],
            [
              -1.05,
              15,
              0.05
            ]
          ],
          "speed": 1.35,
          "startFacing": 1.6521,
          "endFacing": 1.577
        },
        {
          "time": 9.654,
          "type": "thrust_step",
          "target": "B",
          "nodeId": "e04a",
          "duration": 1.4
        },
        {
          "time": 12.48,
          "type": "roll_out",
          "target": "B",
          "nodeId": "e05d",
          "duration": 1.6,
          "path": [
            [
              -1.05,
              15,
              0.05
            ],
            [
              -2.55,
              15,
              1.5
            ]
          ],
          "startFacing": 1.577,
          "endFacing": 2.0109
        },
        {
          "time": 14.6,
          "type": "walk",
          "path": [
            [
              -2.55,
              15,
              1.5
            ],
            [
              -1.74,
              15,
              0.49
            ]
          ],
          "speed": 1.7,
          "startFacing": 2.0121,
          "endFacing": 1.7206
        },
        {
          "time": 15.432,
          "type": "brush_up",
          "target": "B",
          "nodeId": "e06d",
          "duration": 1.2
        },
        {
          "time": 16.99,
          "type": "rising_swing",
          "target": "B",
          "nodeId": "e07a",
          "duration": 2
        },
        {
          "time": 19.55,
          "type": "retreat_dodge",
          "target": "B",
          "nodeId": "e08d",
          "duration": 1,
          "path": [
            [
              -1.74,
              15,
              0.49
            ],
            [
              -3.26,
              15,
              1.82
            ]
          ],
          "startFacing": 1.7206,
          "endFacing": 2.0383
        },
        {
          "time": 20.9075,
          "type": "walk",
          "path": [
            [
              -3.26,
              15,
              1.82
            ],
            [
              -1.95,
              15,
              1.05
            ]
          ],
          "speed": 2.6,
          "startFacing": 2.0383,
          "endFacing": 1.9043
        },
        {
          "time": 21.554,
          "type": "thrust_step",
          "target": "B",
          "nodeId": "e09a",
          "duration": 1.4
        },
        {
          "time": 22.964,
          "type": "walk",
          "path": [
            [
              -1.95,
              15,
              1.05
            ],
            [
              -0.379,
              15,
              1.411
            ]
          ],
          "speed": 2.3,
          "startFacing": 1.3447,
          "endFacing": 1.3445
        },
        {
          "time": 23.75,
          "type": "blade_shatter",
          "target": "B",
          "nodeId": "e10d",
          "duration": 2
        },
        {
          "time": 25.845,
          "type": "stagger",
          "duration": 0.8333
        },
        {
          "time": 26.8,
          "type": "lie_down",
          "duration": 3.2
        }
      ],
      "garment": "mc",
      "outfitState": 0
    },
    {
      "id": "B",
      "name": "Edward",
      "role": "对手",
      "skin": "wizard",
      "position": [
        0.8,
        0,
        -0.05
      ],
      "actions": [
        {
          "time": 0.15,
          "type": "draw_sword",
          "duration": 1.8
        },
        {
          "time": 2.136,
          "type": "overhead_swing",
          "target": "A",
          "nodeId": "e01a",
          "duration": 2.2
        },
        {
          "time": 4.954,
          "type": "thrust_step",
          "target": "A",
          "nodeId": "e02a",
          "duration": 1.4
        },
        {
          "time": 6.354,
          "type": "walk",
          "path": [
            [
              0.8,
              15,
              -0.05
            ],
            [
              -0.35,
              15,
              0.1
            ]
          ],
          "speed": 2,
          "startFacing": -1.2087,
          "endFacing": -1.3436
        },
        {
          "time": 7.016,
          "type": "sweep_cut",
          "target": "A",
          "nodeId": "e03a",
          "duration": 1.8
        },
        {
          "time": 8.816,
          "type": "walk",
          "path": [
            [
              -0.35,
              15,
              0.1
            ],
            [
              0.55,
              15,
              0.04
            ]
          ],
          "speed": 2.3,
          "startFacing": -1.4892,
          "endFacing": -1.5262
        },
        {
          "time": 9.3,
          "type": "sword_parry",
          "target": "A",
          "nodeId": "e04d",
          "duration": 2.5
        },
        {
          "time": 11.988,
          "type": "cloud_hew",
          "target": "A",
          "nodeId": "e05a",
          "duration": 2.6
        },
        {
          "time": 14.588,
          "type": "walk",
          "path": [
            [
              0.55,
              15,
              0.04
            ],
            [
              -0.15,
              15,
              0.25
            ]
          ],
          "speed": 2.2,
          "startFacing": -1.1306,
          "endFacing": -1.1896
        },
        {
          "time": 14.94,
          "type": "rising_swing",
          "target": "A",
          "nodeId": "e06a",
          "duration": 2
        },
        {
          "time": 17.47,
          "type": "deflect_side",
          "target": "A",
          "nodeId": "e07d",
          "duration": 1.2
        },
        {
          "time": 19.1475,
          "type": "feint_lash",
          "target": "A",
          "nodeId": "e08a",
          "duration": 1.75
        },
        {
          "time": 20.9075,
          "type": "walk",
          "path": [
            [
              -0.15,
              15,
              0.25
            ],
            [
              -0.42,
              15,
              0.52
            ]
          ],
          "speed": 1.35,
          "startFacing": -1.1033,
          "endFacing": -1.1728
        },
        {
          "time": 21.95,
          "type": "dodge_weapon",
          "target": "A",
          "nodeId": "e09d",
          "duration": 1,
          "path": [
            [
              -0.42,
              15,
              0.52
            ],
            [
              1.18,
              15,
              1.77
            ]
          ],
          "startFacing": -1.2373,
          "endFacing": -1.7969
        },
        {
          "time": 23.0168,
          "type": "flower_thrust",
          "target": "A",
          "nodeId": "e10a",
          "duration": 2.8
        },
        {
          "time": 25.95,
          "type": "walk",
          "path": [
            [
              1.18,
              15,
              1.77
            ],
            [
              1.95,
              15,
              1.52
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.7971,
          "endFacing": -1.6176
        },
        {
          "time": 26.55,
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
      "distance": 16,
      "fov": 50,
      "support": "locked_off"
    },
    {
      "time": 0.75,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.18,
      "distance": 6.4,
      "fov": 42,
      "support": "locked_off"
    },
    {
      "time": 1.55,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.25,
      "distance": 6,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 2.1,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "A",
      "azimuth": 0.2,
      "distance": 3.6,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 2.55,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.5,
      "support": "locked_off"
    },
    {
      "time": 3.42,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.1,
      "support": "locked_off"
    },
    {
      "time": 4.05,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.15,
      "distance": 7.2,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 4.55,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 5.2,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 5.1,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 5.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.3,
      "distance": 7.6,
      "fov": 45,
      "support": "handheld",
      "isMovement": {},
      "azimuthEnd": 0.25,
      "distanceEnd": 6.4,
      "duration": 1.1
    },
    {
      "time": 6.5,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.18,
      "distance": 9.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 7.1,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": -0.18,
      "distance": 5.4,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 7.8,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "locked_off"
    },
    {
      "time": 8.55,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.22,
      "distance": 3.9,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 9.2,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 7.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 9.62,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": 0.25,
      "distance": 5.8,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 10.1,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.15,
      "distance": 4.9,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 10.46,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4,
      "support": "locked_off"
    },
    {
      "time": 11.12,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.22,
      "distance": 4.1,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 11.65,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "A",
      "azimuth": 0.18,
      "distance": 3.6,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 12.25,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.15,
      "distance": 7,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 12.8,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.2,
      "distance": 5.8,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 13.32,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.3,
      "distance": 7.4,
      "fov": 45,
      "support": "handheld",
      "isMovement": {},
      "azimuthEnd": 0.2,
      "distanceEnd": 6.2,
      "duration": 1.2
    },
    {
      "time": 13.68,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.2,
      "distance": 9.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 14.35,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": 0.28,
      "distance": 6.2,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 14.85,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.25,
      "distance": 4.2,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 15.35,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.3,
      "support": "locked_off"
    },
    {
      "time": 15.8,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.2,
      "distance": 5,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 16.16,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4,
      "support": "handheld"
    },
    {
      "time": 16.8,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": -0.2,
      "distance": 4,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 17.6,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": 0.25,
      "distance": 6,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 18.22,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 3.9,
      "support": "locked_off"
    },
    {
      "time": 18.6,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.22,
      "distance": 4,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 19.05,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 7.2,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 19.52,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.18,
      "distance": 5.6,
      "fov": 40,
      "support": "handheld",
      "isMovement": {},
      "azimuthEnd": -0.22,
      "distanceEnd": 4.6,
      "duration": 1.4
    },
    {
      "time": 20.22,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.2,
      "support": "locked_off"
    },
    {
      "time": 20.7,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.32,
      "distance": 7.8,
      "fov": 45,
      "support": "handheld",
      "isMovement": {},
      "azimuthEnd": 0.25,
      "distanceEnd": 6.6,
      "duration": 1.1
    },
    {
      "time": 21.2,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.15,
      "distance": 9.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 21.74,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": 0.22,
      "distance": 5.8,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 22.42,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4,
      "support": "locked_off"
    },
    {
      "time": 23.04,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.3,
      "distance": 7.4,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 23.48,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.2,
      "distance": 5.2,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 23.9,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": -0.24,
      "distance": 4,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 24.34,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.2,
      "support": "locked_off"
    },
    {
      "time": 24.73,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": -0.2,
      "distance": 4.9,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 25.25,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.28,
      "distance": 7.2,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 25.86,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.22,
      "distance": 3.8,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 26.34,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.16,
      "distance": 5.4,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 26.92,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 7.6,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 27.55,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "locked_off"
    },
    {
      "time": 28.2,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": -0.18,
      "distance": 5.8,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 28.9,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.2,
      "distance": 10.5,
      "fov": 46,
      "support": "locked_off"
    }
  ],
  "subtitles": [
    {
      "time": 0.75,
      "duration": 1.3,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "云上旧城……旧城？"
    },
    {
      "time": 4.25,
      "duration": 1.2,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "你学得太慢了。"
    },
    {
      "time": 11.9,
      "duration": 1.1,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "我不会屈服。"
    },
    {
      "time": 14.8,
      "duration": 1.1,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "放弃吧，Arthur。"
    },
    {
      "time": 18.6,
      "duration": 1,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "意念……与我同在。"
    },
    {
      "time": 26.9,
      "duration": 1.35,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "你已被击败。"
    }
  ],
  "effects": [
    {
      "time": 3.5,
      "type": "spark",
      "id": "fx_spark_1",
      "position": [
        -0.011,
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
      "time": 8.15,
      "type": "spark",
      "id": "fx_spark_2",
      "position": [
        -1.146,
        17.05,
        0.165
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
      "time": 10.55,
      "type": "spark",
      "id": "fx_spark_3",
      "position": [
        -0.25,
        17.05,
        0.045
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
      "time": 16.2,
      "type": "spark",
      "id": "fx_spark_4",
      "position": [
        -0.943,
        17.05,
        0.37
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
      "time": 18.25,
      "type": "spark",
      "id": "fx_spark_5",
      "position": [
        -0.947,
        17.05,
        0.37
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
      "time": 24.75,
      "type": "spark",
      "id": "fx_spark_6",
      "position": [
        0.4,
        17.05,
        1.59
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
      "fromChar": "A",
      "fromTime": 25.845,
      "toChar": "A",
      "toTime": 26.8,
      "on": "onComplete",
      "delay": 0.1
    }
  ],
  "story": "云上旧城的暮色大厅悬在云海之上，橙色暮光从高窗斜切进来，金属格栅与升降平台在雾气里泛着冷光。Arthur握紧光刃面对Edward，空旷的大厅、悬空的走道和不断后退的地面把这场决斗变成一场单向的围猎。\n第一回合，Edward双手把光刃举过头顶，低角度下他的黑色轮廓像一块压下来的铁幕。重劈落下，Arthur横剑硬架，双臂被震得下沉，剑刃碰撞迸出火星；Edward不等他喘息，踏步突刺，Arthur只能向斜后方撤步滑出剑圈。紧接着Edward追上一步横斩，Arthur压低剑身用低位截挡把剑势截住，仍被巨大的力量推得后退。\nArthur抓住一次空隙主动前刺，Edward只是横剑一拨，火星轻溅，突刺便被卸到一旁；Edward面具毫无波动，Arthur却在喘息中说出“我不会屈服”。Edward再次双手举剑重劈，Arthur不再硬接，矮身向侧后翻滚脱身，重劈砸在平台格栅上，震起一片尘雾。\nArthur撑地起身，Edward已逼到面前反手上撩。Arthur挑剑格开，却被震得后仰；他旋腕反撩试图夺回节奏，Edward低位侧拨，把剑势卸向一侧。Edward佯刺变撩，Arthur第三次斜后长距离后撤，保持长剑指向对手；Edward收势，两人隔着几步距离对峙。\nArthur重整架势突然前刺，Edward几乎未动，侧身闪过，Arthur刺空冲过。Edward转身以花式突刺直取中路，Arthur回身已迟，剑刃相交的一刻，Arthur的长剑被震得脱手飞出。他踉跄后退，Edward低垂剑尖俯视；Arthur脚下一软仰倒在地，Edward转身收剑，退入大厅尽头的暮光里。镜头以低机位仰拍Edward、压迫式过肩、手持推进和反应特写为主，所有动作都在平台地面上完成，不伪造断手或悬空挂边。",
  "storyboard": "【云上旧城决斗 · WP46 镜头分镜（52镜）】\n镜头1（0.00s）：暮色大厅极远景：橙色暮光穿过旧城舷窗，两人隔着下沉平台对峙。\n镜头2（0.75s）：低角度仰拍Edward，黑色轮廓压住画面上半部。\n镜头3（1.55s）：Arthur拔剑，手持轻晃制造不安。\n镜头4（2.10s）：Arthur反应特写，台词“云上旧城……旧城？”。\n镜头5（2.55s）：过Edward肩压迫式过肩，Arthur显得渺小。\n镜头6（3.42s）：第一记重劈落下，护剑相撞（接触 3.50）。\n镜头7（4.05s）：Arthur双臂架剑被压得下沉。\n镜头8（4.55s）：仰拍Edward踏步突进，压迫推进。\n镜头9（5.10s）：越肩近景：红色剑光逼近。\n镜头10（5.55s）：手持横移跟拍Arthur斜后撤步（闪避接触 5.85）。\n镜头11（6.50s）：全景：两人重新拉开距离，呼吸与对峙。\n镜头12（7.10s）：低角度手持：Edward追上，横斩起手。\n镜头13（7.80s）：横斩被低截（接触 8.15）。\n镜头14（8.55s）：Arthur咬牙承受的近距离反应。\n镜头15（9.20s）：两人绕步，Edward步步紧逼。\n镜头16（9.62s）：Arthur抓住空隙主动突刺。\n镜头17（10.10s）：低角度仰拍Edward横剑待拨。\n镜头18（10.46s）：突刺被轻描淡写拨开（接触 10.55）。\n镜头19（11.12s）：Edward面具反应特写，几乎不动。\n镜头20（11.65s）：Arthur喘息特写，台词“我不会屈服。”。\n镜头21（12.25s）：Edward双手举剑，重劈蓄势。\n镜头22（12.80s）：低机位仰拍重压劈落的起手。\n镜头23（13.32s）：手持跟拍Arthur翻滚脱身（接触 13.60）。\n镜头24（13.68s）：重劈落空砸在平台，Arthur滚出剑圈。\n镜头25（14.35s）：Arthur撑地起身，重新举剑。\n镜头26（14.85s）：Edward侧身逼近，台词“放弃吧，Arthur。”。\n镜头27（15.35s）：过Edward肩看Arthur：反手上撩起手。\n镜头28（15.80s）：低角度：Edward上撩剑势压满画面。\n镜头29（16.16s）：上撩被挑剑格开（接触 16.20）。\n镜头30（16.80s）：Arthur被震得后仰，呼吸急促。\n镜头31（17.60s）：Arthur旋腕反撩，试图夺回节奏。\n镜头32（18.22s）：反撩被侧拨卸力（接触 18.25）。\n镜头33（18.60s）：Arthur面部反应特写，台词“意念……与我同在。”。\n镜头34（19.05s）：Edward佯刺变撩，虚招蓄势。\n镜头35（19.52s）：低机位手持推进：Edward虚点转撩，剑势压近。\n镜头36（20.22s）：旋刺逼近，Arthur再次斜后撤步（接触 20.25）。\n镜头37（20.70s）：手持跟拍Arthur撤步落地，喘息中剑尖仍指着Edward。\n镜头38（21.20s）：全景：Edward收势，Arthur重新稳住重心。\n镜头39（21.74s）：Arthur重整架势，突然前刺。\n镜头40（22.42s）：Arthur突刺，Edward侧身闪开（接触 22.45）。\n镜头41（23.04s）：Edward几乎未动，Arthur刺空冲过。\n镜头42（23.48s）：低角度：Edward转身，花式突刺蓄势。\n镜头43（23.90s）：Arthur收不住脚，勉强回身。\n镜头44（24.34s）：花式突刺直取中路（接触 24.75）。\n镜头45（24.73s）：接触瞬间：低角度Edward前压，长剑被震脱手（接触 24.75）。\n镜头46（25.25s）：Arthur长剑脱手飞出，人向侧后踉跄。\n镜头47（25.86s）：Arthur踉跄特写，掩不住喘息。\n镜头48（26.34s）：低角度仰拍Edward俯视，剑尖低垂。\n镜头49（26.92s）：Arthur仰倒，台词“你已被击败。”。\n镜头50（27.55s）：越过Edward肩俯瞰倒地的Arthur。\n镜头51（28.20s）：Edward转身收剑，退入暮光。\n镜头52（28.90s）：大厅余景：胜者退场，败者伏地。",
  "macro": "[场景]\ntype=interior\nweather=clouds\ntime=dusk\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.12 dist=16 support=locked_off fov=50\n0.75: cut shot=LOW_ANGLE subject=B az=0.18 dist=6.4 support=locked_off fov=42\n1.55: cut shot=MEDIUM subject=A az=-0.25 dist=6 support=handheld fov=45\n2.1: cut shot=CLOSE_UP subject=A az=0.2 dist=3.6 support=locked_off fov=40\n2.55: cut shot=OVER_SHOULDER subject=A over=B dist=4.5 support=locked_off\n3.42: cut shot=OVER_SHOULDER subject=A over=B dist=4.1 support=locked_off\n4.05: cut shot=MEDIUM_WIDE subject=center az=0.15 dist=7.2 support=handheld fov=45\n4.55: cut shot=LOW_ANGLE subject=B az=0.22 dist=5.2 support=handheld fov=40\n5.1: cut shot=OTS_CLOSE subject=A over=B dist=3.8 support=handheld\n5.55: cut shot=MEDIUM_WIDE subject=A az=-0.3 dist=7.6 support=handheld az_end=0.25 dist_end=6.4 dur=1.1 fov=45 moves=1\n6.5: cut shot=WIDE subject=center az=0.18 dist=9.8 support=locked_off fov=45\n7.1: cut shot=LOW_ANGLE subject=B az=-0.18 dist=5.4 support=handheld fov=40\n7.8: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off\n8.55: cut shot=MEDIUM_CLOSE_UP subject=A az=0.22 dist=3.9 support=handheld fov=40\n9.2: cut shot=MEDIUM_WIDE subject=center az=0.1 dist=7.4 support=locked_off fov=45\n9.62: cut shot=MEDIUM subject=A az=0.25 dist=5.8 support=handheld fov=45\n10.1: cut shot=LOW_ANGLE subject=B az=0.15 dist=4.9 support=locked_off fov=40\n10.46: cut shot=OVER_SHOULDER subject=A over=B dist=4 support=locked_off\n11.12: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.22 dist=4.1 support=handheld fov=42\n11.65: cut shot=CLOSE_UP subject=A az=0.18 dist=3.6 support=locked_off fov=40\n12.25: cut shot=MEDIUM_WIDE subject=center az=-0.15 dist=7 support=handheld fov=45\n12.8: cut shot=LOW_ANGLE subject=B az=0.2 dist=5.8 support=handheld fov=40\n13.32: cut shot=MEDIUM_WIDE subject=A az=-0.3 dist=7.4 support=handheld az_end=0.2 dist_end=6.2 dur=1.2 fov=45 moves=1\n13.68: cut shot=WIDE subject=center az=0.2 dist=9.5 support=locked_off fov=45\n14.35: cut shot=MEDIUM subject=A az=0.28 dist=6.2 support=handheld fov=45\n14.85: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.25 dist=4.2 support=handheld fov=42\n15.35: cut shot=OVER_SHOULDER subject=A over=B dist=4.3 support=locked_off\n15.8: cut shot=LOW_ANGLE subject=B az=0.2 dist=5 support=locked_off fov=40\n16.16: cut shot=OVER_SHOULDER subject=A over=B dist=4 support=handheld\n16.8: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.2 dist=4 support=handheld fov=40\n17.6: cut shot=MEDIUM subject=A az=0.25 dist=6 support=handheld fov=45\n18.22: cut shot=OTS_CLOSE subject=A over=B dist=3.9 support=locked_off\n18.6: cut shot=MEDIUM_CLOSE_UP subject=A az=0.22 dist=4 support=handheld fov=40\n19.05: cut shot=MEDIUM_WIDE subject=center az=0.12 dist=7.2 support=handheld fov=45\n19.52: cut shot=LOW_ANGLE subject=B az=0.18 dist=5.6 support=handheld az_end=-0.22 dist_end=4.6 dur=1.4 fov=40 moves=1\n20.22: cut shot=OVER_SHOULDER subject=A over=B dist=4.2 support=locked_off\n20.7: cut shot=MEDIUM_WIDE subject=A az=-0.32 dist=7.8 support=handheld az_end=0.25 dist_end=6.6 dur=1.1 fov=45 moves=1\n21.2: cut shot=WIDE subject=center az=0.15 dist=9.8 support=locked_off fov=45\n21.74: cut shot=MEDIUM subject=A az=0.22 dist=5.8 support=handheld fov=45\n22.42: cut shot=OVER_SHOULDER subject=A over=B dist=4 support=locked_off\n23.04: cut shot=MEDIUM_WIDE subject=B az=-0.3 dist=7.4 support=handheld fov=45\n23.48: cut shot=LOW_ANGLE subject=B az=0.2 dist=5.2 support=locked_off fov=40\n23.9: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.24 dist=4 support=handheld fov=40\n24.34: cut shot=OVER_SHOULDER subject=A over=B dist=4.2 support=locked_off\n24.73: cut shot=LOW_ANGLE subject=B az=-0.2 dist=4.9 support=handheld fov=40\n25.25: cut shot=MEDIUM_WIDE subject=A az=-0.28 dist=7.2 support=handheld fov=45\n25.86: cut shot=MEDIUM_CLOSE_UP subject=A az=0.22 dist=3.8 support=locked_off fov=40\n26.34: cut shot=LOW_ANGLE subject=B az=0.16 dist=5.4 support=locked_off fov=40\n26.92: cut shot=MEDIUM_WIDE subject=center az=0.1 dist=7.6 support=locked_off fov=45\n27.55: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off\n28.2: cut shot=LOW_ANGLE subject=B az=-0.18 dist=5.8 support=locked_off fov=40\n28.9: cut shot=WIDE subject=center az=0.2 dist=10.5 support=locked_off fov=46\n\n[人物A]\nskin=hero pos=-0.85,0,0.05 garment=mc outfit=0\n0.2: draw_sword dur=1.8\n2.7146: overhead_block nid=e01d dur=1.2083 target=B\n5.15: retreat_dodge nid=e02d path=-0.85,15,0.05;-2.5,15,1.2 dur=1 target=B face_start=1.6313 face_end=1.9329\n6.36: walk path=-2.5,15,1.2;-1.94,15,0.23 speed=1.4 face_start=1.9337 face_end=1.6524\n7.344: low_stop nid=e03d dur=1.3 target=B\n8.83: walk path=-1.94,15,0.23;-1.05,15,0.05 speed=1.35 face_start=1.6521 face_end=1.577\n9.654: thrust_step nid=e04a dur=1.4 target=B\n12.48: roll_out nid=e05d path=-1.05,15,0.05;-2.55,15,1.5 dur=1.6 target=B face_start=1.577 face_end=2.0109\n14.6: walk path=-2.55,15,1.5;-1.74,15,0.49 speed=1.7 face_start=2.0121 face_end=1.7206\n15.432: brush_up nid=e06d dur=1.2 target=B\n16.99: rising_swing nid=e07a dur=2 target=B\n19.55: retreat_dodge nid=e08d path=-1.74,15,0.49;-3.26,15,1.82 dur=1 target=B face_start=1.7206 face_end=2.0383\n20.9075: walk path=-3.26,15,1.82;-1.95,15,1.05 speed=2.6 face_start=2.0383 face_end=1.9043\n21.554: thrust_step nid=e09a dur=1.4 target=B\n22.964: walk path=-1.95,15,1.05;-0.379,15,1.411 speed=2.3 face_start=1.3447 face_end=1.3445\n23.75: blade_shatter nid=e10d dur=2 target=B\n25.845: stagger dur=0.8333\n26.8: lie_down dur=3.2\n\n[人物B]\nskin=wizard pos=0.8,0,-0.05 garment=mc outfit=0\n0.15: draw_sword dur=1.8\n2.136: overhead_swing nid=e01a dur=2.2 target=A\n4.954: thrust_step nid=e02a dur=1.4 target=A\n6.354: walk path=0.8,15,-0.05;-0.35,15,0.1 speed=2 face_start=-1.2087 face_end=-1.3436\n7.016: sweep_cut nid=e03a dur=1.8 target=A\n8.816: walk path=-0.35,15,0.1;0.55,15,0.04 speed=2.3 face_start=-1.4892 face_end=-1.5262\n9.3: sword_parry nid=e04d dur=2.5 target=A\n11.988: cloud_hew nid=e05a dur=2.6 target=A\n14.588: walk path=0.55,15,0.04;-0.15,15,0.25 speed=2.2 face_start=-1.1306 face_end=-1.1896\n14.94: rising_swing nid=e06a dur=2 target=A\n17.47: deflect_side nid=e07d dur=1.2 target=A\n19.1475: feint_lash nid=e08a dur=1.75 target=A\n20.9075: walk path=-0.15,15,0.25;-0.42,15,0.52 speed=1.35 face_start=-1.1033 face_end=-1.1728\n21.95: dodge_weapon nid=e09d path=-0.42,15,0.52;1.18,15,1.77 dur=1 target=A face_start=-1.2373 face_end=-1.7969\n23.0168: flower_thrust nid=e10a dur=2.8 target=A\n25.95: walk path=1.18,15,1.77;1.95,15,1.52 speed=1.45 face_start=-1.7971 face_end=-1.6176\n26.55: sheathe_sword dur=2\n\n[字幕]\n0.75: Arthur \"云上旧城……旧城？\" dur=1.3 speakerId=A\n4.25: Edward \"你学得太慢了。\" dur=1.2 speakerId=B\n11.9: Arthur \"我不会屈服。\" dur=1.1 speakerId=A\n14.8: Edward \"放弃吧，Arthur。\" dur=1.1 speakerId=B\n18.6: Arthur \"意念……与我同在。\" dur=1 speakerId=A\n26.9: Edward \"你已被击败。\" dur=1.35 speakerId=B\n\n[依赖]\nfrom=A@25.845 to=A@26.8 on=onComplete delay=0.1\n\n[特效]\n3.5: spark pos=-0.011,17.05,-0.001 id=fx_spark_1 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n8.15: spark pos=-1.146,17.05,0.165 id=fx_spark_2 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n10.55: spark pos=-0.25,17.05,0.045 id=fx_spark_3 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n16.2: spark pos=-0.943,17.05,0.37 id=fx_spark_4 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n18.25: spark pos=-0.947,17.05,0.37 id=fx_spark_5 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n24.75: spark pos=0.4,17.05,1.59 id=fx_spark_6 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n",
  "combatRelations": [
    {
      "id": "e01",
      "attacker": "B",
      "defender": "A",
      "attackAction": "overhead_swing",
      "defenseAction": "overhead_block",
      "attackNid": "e01a",
      "defenseNid": "e01d",
      "distanceKeys": [
        {
          "dt": -0.7854,
          "distance": 1.6
        },
        {
          "dt": -0.3927,
          "distance": 2.582
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.4229,
          "distance": 2.784
        }
      ],
      "defenseShare": 0.76
    },
    {
      "id": "e02",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "retreat_dodge",
      "attackNid": "e02a",
      "defenseNid": "e02d",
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
      "id": "e03",
      "attacker": "B",
      "defender": "A",
      "attackAction": "sweep_cut",
      "defenseAction": "low_stop",
      "attackNid": "e03a",
      "defenseNid": "e03d",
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
      "defenseShare": 0.77
    },
    {
      "id": "e04",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "sword_parry",
      "attackNid": "e04a",
      "defenseNid": "e04d",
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
      "defenseShare": 0.76
    },
    {
      "id": "e05",
      "attacker": "B",
      "defender": "A",
      "attackAction": "cloud_hew",
      "defenseAction": "roll_out",
      "attackNid": "e05a",
      "defenseNid": "e05d",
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
      ]
    },
    {
      "id": "e06",
      "attacker": "B",
      "defender": "A",
      "attackAction": "rising_swing",
      "defenseAction": "brush_up",
      "attackNid": "e06a",
      "defenseNid": "e06d",
      "distanceKeys": [
        {
          "dt": -0.768,
          "distance": 1.6
        },
        {
          "dt": -0.384,
          "distance": 2.56
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.432,
          "distance": 2.81
        }
      ],
      "defenseShare": 0.78
    },
    {
      "id": "e07",
      "attacker": "A",
      "defender": "B",
      "attackAction": "rising_swing",
      "defenseAction": "deflect_side",
      "attackNid": "e07a",
      "defenseNid": "e07d",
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
      "id": "e08",
      "attacker": "B",
      "defender": "A",
      "attackAction": "feint_lash",
      "defenseAction": "retreat_dodge",
      "attackNid": "e08a",
      "defenseNid": "e08d",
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
      "id": "e09",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "dodge_weapon",
      "attackNid": "e09a",
      "defenseNid": "e09d",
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
      ]
    },
    {
      "id": "e10",
      "attacker": "B",
      "defender": "A",
      "attackAction": "flower_thrust",
      "defenseAction": "blade_shatter",
      "attackNid": "e10a",
      "defenseNid": "e10d",
      "distanceKeys": [
        {
          "dt": -1,
          "distance": 1.6
        },
        {
          "dt": -0.5,
          "distance": 2.7
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 1,
          "distance": 2.95
        }
      ],
      "defenseShare": 0.78
    }
  ],
  "name": "暮色压迫",
  "description": "暮色压迫：暮色云中大厅的双人攻防，压迫式重压推进、斜后撤步与翻滚脱身，长剑脱手仰倒收束，30 秒双人武器攻防。"
};

export default duskPressure30;
