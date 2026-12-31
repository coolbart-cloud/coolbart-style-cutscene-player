// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const arenaFinale30 = {
  "id": "arena_finale_30",
  "name": "沙场终局",
  "description": "沙场终局：黄昏竞技场上的双人剑斗，含高分担格挡、斜向移动防守追击与压剑决胜后仰面躺地收束，36 秒双人武器攻防。",
  "duration": 36,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "黄昏古国竞技场",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "plains",
    "time": "dusk",
    "duration": 36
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
        0
      ],
      "actions": [
        {
          "time": 2.9,
          "type": "parry_kick",
          "duration": 1.4,
          "target": "B",
          "nodeId": "g01d"
        },
        {
          "time": 4.8603,
          "type": "walk",
          "path": [
            [
              -0.85,
              15,
              0
            ],
            [
              -0.678,
              15,
              -0.335
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.3444,
          "endFacing": 1.117
        },
        {
          "time": 5.24,
          "type": "rising_swing",
          "duration": 2,
          "target": "B",
          "nodeId": "g02a"
        },
        {
          "time": 8.4239,
          "type": "walk",
          "path": [
            [
              -0.678,
              15,
              -0.335
            ],
            [
              -0.608,
              15,
              0.177
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.3387,
          "endFacing": 1.641
        },
        {
          "time": 8.9,
          "type": "dodge_weapon",
          "nodeId": "g03d",
          "path": [
            [
              -0.608,
              15,
              0.177
            ],
            [
              -1.661,
              15,
              2.306
            ]
          ],
          "duration": 1,
          "target": "B",
          "startFacing": 1.6412,
          "endFacing": 2.2697
        },
        {
          "time": 10.7802,
          "type": "walk",
          "path": [
            [
              -1.661,
              15,
              2.306
            ],
            [
              -0.919,
              15,
              1.294
            ]
          ],
          "speed": 1.45,
          "startFacing": 2.0967,
          "endFacing": 1.7812
        },
        {
          "time": 11.766,
          "type": "sweep_cut",
          "duration": 1.8,
          "target": "B",
          "nodeId": "g04a"
        },
        {
          "time": 13.666,
          "type": "walk",
          "path": [
            [
              -0.919,
              15,
              1.294
            ],
            [
              0.015,
              15,
              2.122
            ]
          ],
          "speed": 2.21,
          "startFacing": 1.2577,
          "endFacing": 1.5716
        },
        {
          "time": 14.35,
          "type": "sword_parry",
          "duration": 2.5,
          "target": "B",
          "nodeId": "g05d"
        },
        {
          "time": 16.9781,
          "type": "walk",
          "path": [
            [
              0.015,
              15,
              2.122
            ],
            [
              0.303,
              15,
              1.797
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.292,
          "endFacing": 1.0478
        },
        {
          "time": 17.3975,
          "type": "feint_lash",
          "duration": 1.75,
          "target": "B",
          "nodeId": "g06a"
        },
        {
          "time": 20.1256,
          "type": "walk",
          "path": [
            [
              0.303,
              15,
              1.797
            ],
            [
              1.51,
              15,
              1.943
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.8405,
          "endFacing": 2.1299
        },
        {
          "time": 21.084,
          "type": "near_miss_wrap",
          "duration": 1.2,
          "target": "B",
          "nodeId": "g07d"
        },
        {
          "time": 22.3945,
          "type": "walk",
          "path": [
            [
              1.51,
              15,
              1.943
            ],
            [
              1.554,
              15,
              1.727
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.8331,
          "endFacing": 1.7111
        },
        {
          "time": 22.6668,
          "type": "flower_thrust",
          "duration": 2.8,
          "target": "B",
          "nodeId": "g08a"
        },
        {
          "time": 26.0803,
          "type": "walk",
          "path": [
            [
              1.554,
              15,
              1.727
            ],
            [
              1.842,
              15,
              2.23
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.8455,
          "endFacing": 2.2
        },
        {
          "time": 26.6,
          "type": "retreat_dodge",
          "nodeId": "g09d",
          "path": [
            [
              1.842,
              15,
              2.23
            ],
            [
              -0.335,
              15,
              1.279
            ]
          ],
          "duration": 1,
          "target": "B",
          "startFacing": 2.2001,
          "endFacing": 1.5714
        },
        {
          "time": 27.779,
          "type": "walk",
          "path": [
            [
              -0.335,
              15,
              1.279
            ],
            [
              0.786,
              15,
              1.051
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.3759,
          "endFacing": 1.1003
        },
        {
          "time": 28.688,
          "type": "cloud_hew",
          "duration": 2.6,
          "target": "B",
          "nodeId": "g10a"
        },
        {
          "time": 31.45,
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
      "role": "对手",
      "skin": "guard",
      "position": [
        0.85,
        0,
        0
      ],
      "actions": [
        {
          "time": 2.704,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "A",
          "nodeId": "g01a"
        },
        {
          "time": 5.3486,
          "type": "walk",
          "path": [
            [
              0.85,
              15,
              0
            ],
            [
              0.778,
              15,
              0.375
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.7867,
          "endFacing": -2.0245
        },
        {
          "time": 5.732,
          "type": "brush_up",
          "duration": 1.2,
          "target": "A",
          "nodeId": "g02d"
        },
        {
          "time": 8.1169,
          "type": "walk",
          "path": [
            [
              0.778,
              15,
              0.375
            ],
            [
              1.008,
              15,
              0.063
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.713,
          "endFacing": -1.5006
        },
        {
          "time": 8.504,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "A",
          "nodeId": "g03a"
        },
        {
          "time": 11.0008,
          "type": "walk",
          "path": [
            [
              1.008,
              15,
              0.063
            ],
            [
              0.666,
              15,
              0.955
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.0024,
          "endFacing": -1.3603
        },
        {
          "time": 11.78,
          "type": "roll_out",
          "nodeId": "g04d",
          "path": [
            [
              0.666,
              15,
              0.955
            ],
            [
              2.268,
              15,
              2.709
            ]
          ],
          "duration": 1.6,
          "target": "A",
          "startFacing": -1.3601,
          "endFacing": -1.9886
        },
        {
          "time": 13.5198,
          "type": "walk",
          "path": [
            [
              2.268,
              15,
              2.709
            ],
            [
              1.634,
              15,
              2.121
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.8255,
          "endFacing": -1.57
        },
        {
          "time": 14.236,
          "type": "overhead_swing",
          "duration": 2.2,
          "target": "A",
          "nodeId": "g05a"
        },
        {
          "time": 17.3418,
          "type": "walk",
          "path": [
            [
              1.634,
              15,
              2.121
            ],
            [
              1.706,
              15,
              2.606
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.8096,
          "endFacing": -2.0938
        },
        {
          "time": 17.8,
          "type": "retreat_dodge",
          "nodeId": "g06d",
          "path": [
            [
              1.706,
              15,
              2.606
            ],
            [
              3.77,
              15,
              1.43
            ]
          ],
          "duration": 1,
          "target": "A",
          "startFacing": -2.0938,
          "endFacing": -1.4653
        },
        {
          "time": 19.9234,
          "type": "walk",
          "path": [
            [
              3.77,
              15,
              1.43
            ],
            [
              2.883,
              15,
              1.084
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.3475,
          "endFacing": -1.0116
        },
        {
          "time": 20.7,
          "type": "whip_lash",
          "duration": 2,
          "target": "A",
          "nodeId": "g07a"
        },
        {
          "time": 23.1557,
          "type": "walk",
          "path": [
            [
              2.883,
              15,
              1.084
            ],
            [
              3.159,
              15,
              1.5
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.1202,
          "endFacing": -1.4305
        },
        {
          "time": 23.62,
          "type": "deflect_side",
          "duration": 1.2,
          "target": "A",
          "nodeId": "g08d"
        },
        {
          "time": 25.538,
          "type": "walk",
          "path": [
            [
              3.159,
              15,
              1.5
            ],
            [
              3.151,
              15,
              1.277
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.0647,
          "endFacing": -0.9416
        },
        {
          "time": 25.812,
          "type": "spin_parry_thrust",
          "duration": 2.4,
          "target": "A",
          "nodeId": "g09a"
        },
        {
          "time": 28.4145,
          "type": "walk",
          "path": [
            [
              3.151,
              15,
              1.277
            ],
            [
              2.23,
              15,
              1.785
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.6662,
          "endFacing": -2.0413
        },
        {
          "time": 29.26,
          "type": "pin_press",
          "duration": 1.6,
          "target": "A",
          "nodeId": "g10d"
        },
        {
          "time": 31.05,
          "type": "stagger",
          "duration": 0.85
        },
        {
          "time": 32,
          "type": "lie_down",
          "duration": 3.2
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
      "azimuth": 0.2,
      "distance": 16,
      "fov": 50,
      "support": "locked_off"
    },
    {
      "time": 1.2,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.35,
      "distance": 8.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 2.2,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.6,
      "support": "locked_off"
    },
    {
      "time": 2.85,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 6.6,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 3.22,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 3.6,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "locked_off"
    },
    {
      "time": 4.3,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.28,
      "distance": 3.4,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 5,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.15,
      "distance": 9.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 5.45,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.8,
      "support": "locked_off"
    },
    {
      "time": 6.5,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 7.3,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": 0.32,
      "distance": 4.4,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 8.15,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.18,
      "distance": 10,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 8.85,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.9,
      "support": "handheld"
    },
    {
      "time": 9.95,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.4,
      "distance": 7,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 10.9,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": -0.12,
      "distance": 6.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 11.95,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.7,
      "support": "locked_off"
    },
    {
      "time": 12.9,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.7,
      "support": "handheld"
    },
    {
      "time": 13.7,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.25,
      "distance": 3.3,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 14.4,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.8,
      "support": "locked_off"
    },
    {
      "time": 15.6,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 16.4,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.3,
      "distance": 3.4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 17.1,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.2,
      "distance": 9.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 18.5,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 19.3,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.42,
      "distance": 7.2,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 20.2,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 6.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 21.1,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.9,
      "support": "handheld"
    },
    {
      "time": 21.9,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.5,
      "support": "locked_off"
    },
    {
      "time": 22.7,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.2,
      "distance": 3.5,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 24.4,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.7,
      "support": "handheld"
    },
    {
      "time": 25.15,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": -0.3,
      "distance": 4.5,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 25.95,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.2,
      "distance": 9,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 26.4,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 27.45,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.5,
      "distance": 7,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 28.35,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.6,
      "support": "locked_off"
    },
    {
      "time": 29.4,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 30.3,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.2,
      "support": "locked_off"
    },
    {
      "time": 31,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.28,
      "distance": 3.3,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 31.9,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": -0.25,
      "distance": 3.6,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 32.5,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.2,
      "distance": 7.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 33.3,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.25,
      "distance": 11,
      "fov": 48,
      "support": "locked_off"
    },
    {
      "time": 34.1,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.2,
      "distance": 7.2,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 35,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.3,
      "distance": 11,
      "fov": 48,
      "support": "locked_off"
    }
  ],
  "subtitles": [
    {
      "time": 0.6,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "就我们两个，今天了结。",
      "duration": 1.4
    },
    {
      "time": 2.3,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "你连站都站不稳了。",
      "duration": 1.25
    },
    {
      "time": 4.55,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "站得稳，就够了。",
      "duration": 1.3
    },
    {
      "time": 6.95,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "古国的荣耀轮不到你。",
      "duration": 1.4
    },
    {
      "time": 16.7,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "这一剑，还给古国。",
      "duration": 1.3
    },
    {
      "time": 32.05,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "到此为止。",
      "duration": 1
    }
  ],
  "dependencies": [
    {
      "fromChar": "B",
      "fromTime": 31.05,
      "toChar": "B",
      "toTime": 32,
      "on": "onComplete",
      "delay": 0.1
    }
  ],
  "effects": [
    {
      "time": 3.6,
      "type": "spark",
      "position": [
        0.03,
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
      "time": 6.5,
      "type": "spark",
      "position": [
        0.04,
        17.05,
        0.02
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
      "time": 15.6,
      "type": "spark",
      "position": [
        0.83,
        17.05,
        2.12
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
      "time": 21.9,
      "type": "spark",
      "position": [
        2.2,
        17.05,
        1.51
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
      "time": 24.4,
      "type": "spark",
      "position": [
        2.35,
        17.05,
        1.61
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
      "time": 30.3,
      "type": "spark",
      "position": [
        1.5,
        17.05,
        1.42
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
      "id": "glad_rel_01",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "parry_kick",
      "attackTime": 2.704,
      "defenseTime": 2.9,
      "contactDistance": 1.6,
      "defenseShare": 0.76,
      "distanceKeys": [
        {
          "dt": -0.7,
          "distance": 1.6
        },
        {
          "dt": -0.35,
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
      "attackNid": "g01a",
      "defenseNid": "g01d"
    },
    {
      "id": "glad_rel_02",
      "attacker": "A",
      "defender": "B",
      "attackAction": "rising_swing",
      "defenseAction": "brush_up",
      "attackTime": 5.24,
      "defenseTime": 5.732,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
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
          "distance": 2.896
        }
      ],
      "attackNid": "g02a",
      "defenseNid": "g02d"
    },
    {
      "id": "glad_rel_03",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "dodge_weapon",
      "attackTime": 8.504,
      "defenseTime": 8.9,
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
      "attackNid": "g03a",
      "defenseNid": "g03d"
    },
    {
      "id": "glad_rel_04",
      "attacker": "A",
      "defender": "B",
      "attackAction": "sweep_cut",
      "defenseAction": "roll_out",
      "attackTime": 11.766,
      "defenseTime": 11.78,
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
      "attackNid": "g04a",
      "defenseNid": "g04d"
    },
    {
      "id": "glad_rel_05",
      "attacker": "B",
      "defender": "A",
      "attackAction": "overhead_swing",
      "defenseAction": "sword_parry",
      "attackTime": 14.236,
      "defenseTime": 14.35,
      "contactDistance": 1.6,
      "defenseShare": 0.76,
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
      "attackNid": "g05a",
      "defenseNid": "g05d"
    },
    {
      "id": "glad_rel_06",
      "attacker": "A",
      "defender": "B",
      "attackAction": "feint_lash",
      "defenseAction": "retreat_dodge",
      "attackTime": 17.3975,
      "defenseTime": 17.8,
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
      "attackNid": "g06a",
      "defenseNid": "g06d"
    },
    {
      "id": "glad_rel_07",
      "attacker": "B",
      "defender": "A",
      "attackAction": "whip_lash",
      "defenseAction": "near_miss_wrap",
      "attackTime": 20.7,
      "defenseTime": 21.084,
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
      "attackNid": "g07a",
      "defenseNid": "g07d"
    },
    {
      "id": "glad_rel_08",
      "attacker": "A",
      "defender": "B",
      "attackAction": "flower_thrust",
      "defenseAction": "deflect_side",
      "attackTime": 22.6668,
      "defenseTime": 23.62,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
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
      "attackNid": "g08a",
      "defenseNid": "g08d"
    },
    {
      "id": "glad_rel_09",
      "attacker": "B",
      "defender": "A",
      "attackAction": "spin_parry_thrust",
      "defenseAction": "retreat_dodge",
      "attackTime": 25.812,
      "defenseTime": 26.6,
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
      "attackNid": "g09a",
      "defenseNid": "g09d"
    },
    {
      "id": "glad_rel_10",
      "attacker": "A",
      "defender": "B",
      "attackAction": "cloud_hew",
      "defenseAction": "pin_press",
      "attackTime": 28.688,
      "defenseTime": 29.26,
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
      "attackNid": "g10a",
      "defenseNid": "g10d"
    }
  ],
  "story": "黄昏的古国竞技场，沙地被夕阳染成暗金色。Arthur按住腹部的伤口，一步一步走向场心；Edward提着剑已经在等他。看台上人声鼎沸，场中只有两个人。\n\n\"就我们两个，今天了结。\"Arthur抬起剑。Edward冷笑：\"你连站都站不稳了。\"话音未落，他踏步直刺——Arthur侧剑拨开，却被震得后退半步。\"站得稳，就够了。\"\n\nEdward不等他站稳，又是一记踏步直刺，Arthur侧身滑开，剑锋擦着护肩落空。他顺势撩剑上挑，Edward抬剑往上格开；Arthur跟着横剑扫向腰肋，Edward沉剑低位截住，脚下仍被推得滑开一步。\"古国的荣耀轮不到你。\"他咬牙抡剑过顶重劈，Arthur横剑硬架，被压得连退；随即撤剑后跃，两人之间顿时拉开两米多的空隙。\n\nEdward抖腕快削，Arthur贴腕缠住，反手一记穿心刺；Edward侧剑拨开，自己也被带得侧退。他横剑扫向腰肋，Arthur贴地向侧后翻滚脱出，起身便回冲。\n\n\"这一剑，还给古国。\"Arthur反身绞刺，Edward死死压住剑身，仍被那股力道推得连退近一米，终于踉跄。他单膝跪倒在沙地上喘着气；Arthur收剑入鞘。\"到此为止。\"\n\n最后一声金铁交鸣后，Edward被那股力道推得连退两步，踉跄着仰面倒在沙地上，再也撑不起来。Arthur收剑入鞘，俯看着倒地的对手。\"到此为止。\"",
  "storyboard": "【终局决斗 · WP40 镜头分镜（42镜）】\n镜头1（0s）：竞技场沙地黄昏大远景，交代两人对峙｜锁定机位\n镜头2（1.2s）：Edward中远景｜锁定机位\n镜头3（2.2s）：越Edward肩拍Arthur｜锁定机位\n镜头4（2.85s）：两人中景｜锁定机位\n镜头5（3.22s）：过肩近景：越Arthur肩拍Edward｜手持微晃｜手持机位\n镜头6（3.6s）：越Edward肩拍Arthur｜锁定机位\n镜头7（4.3s）：Arthur中近景｜手持微晃｜手持机位\n镜头8（5s）：两人远景，拉开距离与走位｜锁定机位\n镜头9（5.45s）：越Arthur肩拍Edward｜锁定机位\n镜头10（6.5s）：过肩近景：越Edward肩拍Arthur｜手持微晃｜手持机位\n镜头11（7.3s）：Edward中景｜手持微晃｜手持机位\n镜头12（8.15s）：两人远景，拉开距离与走位｜锁定机位\n镜头13（8.85s）：过肩近景：越Arthur肩拍Edward｜手持微晃｜手持机位\n镜头14（9.95s）：Arthur中远景｜手持微晃｜手持机位\n镜头15（10.9s）：两人中景｜锁定机位\n镜头16（11.95s）：越Edward肩拍Arthur｜锁定机位\n镜头17（12.9s）：过肩近景：越Arthur肩拍Edward｜手持微晃｜手持机位\n镜头18（13.7s）：Edward中近景｜手持微晃｜手持机位\n镜头19（14.4s）：越Edward肩拍Arthur｜锁定机位\n镜头20（15.6s）：过肩近景：越Arthur肩拍Edward｜手持微晃｜手持机位\n镜头21（16.4s）：Arthur中近景｜手持微晃｜手持机位\n镜头22（17.1s）：两人远景，拉开距离与走位｜锁定机位\n镜头23（18.5s）：过肩近景：越Edward肩拍Arthur｜手持微晃｜手持机位\n镜头24（19.3s）：Edward中远景｜手持微晃｜手持机位\n镜头25（20.2s）：两人中景｜锁定机位\n镜头26（21.1s）：过肩近景：越Arthur肩拍Edward｜手持微晃｜手持机位\n镜头27（21.9s）：越Edward肩拍Arthur｜锁定机位\n镜头28（22.7s）：Arthur中近景｜手持微晃｜手持机位\n镜头29（24.4s）：过肩近景：越Arthur肩拍Edward｜手持微晃｜手持机位\n镜头30（25.15s）：Edward中景｜手持微晃｜手持机位\n镜头31（25.95s）：两人远景，拉开距离与走位｜锁定机位\n镜头32（26.4s）：过肩近景：越Arthur肩拍Edward｜手持微晃｜手持机位\n镜头33（27.45s）：Arthur中远景｜手持微晃｜手持机位\n镜头34（28.35s）：越Edward肩拍Arthur｜锁定机位\n镜头35（29.4s）：过肩近景：越Edward肩拍Arthur｜手持微晃｜手持机位\n镜头36（30.3s）：越Arthur肩拍Edward｜锁定机位\n镜头37（31s）：Edward中近景｜手持微晃｜手持机位\n镜头38（31.9s）：Arthur中近景｜锁定机位\n镜头39（32.5s）：两人中远景｜锁定机位\n镜头40（33.3s）：两人远景，拉开距离与走位｜锁定机位\n镜头41（34.1s）：收束镜头｜锁定机位\n镜头42（35s）：收束镜头｜锁定机位",
  "macro": "[场景]\ntype=plains\ntime=dusk\nduration=36\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.2 dist=16 support=locked_off fov=50\n1.2: cut shot=MEDIUM_WIDE subject=B az=-0.35 dist=8.5 support=locked_off fov=45\n2.2: cut shot=OVER_SHOULDER subject=A over=B dist=4.6 support=locked_off\n2.85: cut shot=MEDIUM subject=center az=0.1 dist=6.6 support=locked_off fov=45\n3.22: cut shot=OTS_CLOSE subject=B over=A dist=3.8 support=handheld\n3.6: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off\n4.3: cut shot=MEDIUM_CLOSE_UP subject=A az=0.28 dist=3.4 support=handheld fov=40\n5: cut shot=WIDE subject=center az=-0.15 dist=9.5 support=locked_off fov=45\n5.45: cut shot=OVER_SHOULDER subject=B over=A dist=4.8 support=locked_off\n6.5: cut shot=OTS_CLOSE subject=A over=B dist=3.8 support=handheld\n7.3: cut shot=MEDIUM subject=B az=0.32 dist=4.4 support=handheld fov=45\n8.15: cut shot=WIDE subject=center az=0.18 dist=10 support=locked_off fov=45\n8.85: cut shot=OTS_CLOSE subject=B over=A dist=3.9 support=handheld\n9.95: cut shot=MEDIUM_WIDE subject=A az=0.4 dist=7 support=handheld fov=45\n10.9: cut shot=MEDIUM subject=center az=-0.12 dist=6.5 support=locked_off fov=45\n11.95: cut shot=OVER_SHOULDER subject=A over=B dist=4.7 support=locked_off\n12.9: cut shot=OTS_CLOSE subject=B over=A dist=3.7 support=handheld\n13.7: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.25 dist=3.3 support=handheld fov=42\n14.4: cut shot=OVER_SHOULDER subject=A over=B dist=4.8 support=locked_off\n15.6: cut shot=OTS_CLOSE subject=B over=A dist=3.8 support=handheld\n16.4: cut shot=MEDIUM_CLOSE_UP subject=A az=0.3 dist=3.4 support=handheld fov=42\n17.1: cut shot=WIDE subject=center az=-0.2 dist=9.5 support=locked_off fov=45\n18.5: cut shot=OTS_CLOSE subject=A over=B dist=3.8 support=handheld\n19.3: cut shot=MEDIUM_WIDE subject=B az=0.42 dist=7.2 support=handheld fov=45\n20.2: cut shot=MEDIUM subject=center az=0.1 dist=6.8 support=locked_off fov=45\n21.1: cut shot=OTS_CLOSE subject=B over=A dist=3.9 support=handheld\n21.9: cut shot=OVER_SHOULDER subject=A over=B dist=4.5 support=locked_off\n22.7: cut shot=MEDIUM_CLOSE_UP subject=A az=0.2 dist=3.5 support=handheld fov=42\n24.4: cut shot=OTS_CLOSE subject=B over=A dist=3.7 support=handheld\n25.15: cut shot=MEDIUM subject=B az=-0.3 dist=4.5 support=handheld fov=45\n25.95: cut shot=WIDE subject=center az=-0.2 dist=9 support=locked_off fov=45\n26.4: cut shot=OTS_CLOSE subject=B over=A dist=3.8 support=handheld\n27.45: cut shot=MEDIUM_WIDE subject=A az=0.5 dist=7 support=handheld fov=45\n28.35: cut shot=OVER_SHOULDER subject=A over=B dist=4.6 support=locked_off\n29.4: cut shot=OTS_CLOSE subject=A over=B dist=3.8 support=handheld\n30.3: cut shot=OVER_SHOULDER subject=B over=A dist=4.2 support=locked_off\n31: cut shot=MEDIUM_CLOSE_UP subject=B az=0.28 dist=3.3 support=handheld fov=42\n31.9: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.25 dist=3.6 support=locked_off fov=40\n32.5: cut shot=MEDIUM_WIDE subject=center az=0.2 dist=7.5 support=locked_off fov=45\n33.3: cut shot=WIDE subject=center az=0.25 dist=11 support=locked_off fov=48\n34.1: cut shot=MEDIUM_WIDE subject=center az=0.2 dist=7.2 support=locked_off fov=45\n35: cut shot=WIDE subject=center az=0.3 dist=11 support=locked_off fov=48\n\n[人物A]\nskin=hero pos=-0.85,0,0 garment=mc outfit=0\n2.9: parry_kick nid=g01d dur=1.4 target=B\n4.8603: walk path=-0.85,15,0;-0.678,15,-0.335 speed=1.45 face_start=1.3444 face_end=1.117\n5.24: rising_swing nid=g02a dur=2 target=B\n8.4239: walk path=-0.678,15,-0.335;-0.608,15,0.177 speed=1.45 face_start=1.3387 face_end=1.641\n8.9: dodge_weapon nid=g03d path=-0.608,15,0.177;-1.661,15,2.306 dur=1 target=B face_start=1.6412 face_end=2.2697\n10.7802: walk path=-1.661,15,2.306;-0.919,15,1.294 speed=1.45 face_start=2.0967 face_end=1.7812\n11.766: sweep_cut nid=g04a dur=1.8 target=B\n13.666: walk path=-0.919,15,1.294;0.015,15,2.122 speed=2.21 face_start=1.2577 face_end=1.5716\n14.35: sword_parry nid=g05d dur=2.5 target=B\n16.9781: walk path=0.015,15,2.122;0.303,15,1.797 speed=1.45 face_start=1.292 face_end=1.0478\n17.3975: feint_lash nid=g06a dur=1.75 target=B\n20.1256: walk path=0.303,15,1.797;1.51,15,1.943 speed=1.45 face_start=1.8405 face_end=2.1299\n21.084: near_miss_wrap nid=g07d dur=1.2 target=B\n22.3945: walk path=1.51,15,1.943;1.554,15,1.727 speed=1.45 face_start=1.8331 face_end=1.7111\n22.6668: flower_thrust nid=g08a dur=2.8 target=B\n26.0803: walk path=1.554,15,1.727;1.842,15,2.23 speed=1.45 face_start=1.8455 face_end=2.2\n26.6: retreat_dodge nid=g09d path=1.842,15,2.23;-0.335,15,1.279 dur=1 target=B face_start=2.2001 face_end=1.5714\n27.779: walk path=-0.335,15,1.279;0.786,15,1.051 speed=1.45 face_start=1.3759 face_end=1.1003\n28.688: cloud_hew nid=g10a dur=2.6 target=B\n31.45: sheathe_sword dur=2\n\n[人物B]\nskin=guard pos=0.85,0,0 garment=mc outfit=0\n2.704: thrust_step nid=g01a dur=1.4 target=A\n5.3486: walk path=0.85,15,0;0.778,15,0.375 speed=1.45 face_start=-1.7867 face_end=-2.0245\n5.732: brush_up nid=g02d dur=1.2 target=A\n8.1169: walk path=0.778,15,0.375;1.008,15,0.063 speed=1.45 face_start=-1.713 face_end=-1.5006\n8.504: thrust_step nid=g03a dur=1.4 target=A\n11.0008: walk path=1.008,15,0.063;0.666,15,0.955 speed=1.45 face_start=-1.0024 face_end=-1.3603\n11.78: roll_out nid=g04d path=0.666,15,0.955;2.268,15,2.709 dur=1.6 target=A face_start=-1.3601 face_end=-1.9886\n13.5198: walk path=2.268,15,2.709;1.634,15,2.121 speed=1.45 face_start=-1.8255 face_end=-1.57\n14.236: overhead_swing nid=g05a dur=2.2 target=A\n17.3418: walk path=1.634,15,2.121;1.706,15,2.606 speed=1.45 face_start=-1.8096 face_end=-2.0938\n17.8: retreat_dodge nid=g06d path=1.706,15,2.606;3.77,15,1.43 dur=1 target=A face_start=-2.0938 face_end=-1.4653\n19.9234: walk path=3.77,15,1.43;2.883,15,1.084 speed=1.45 face_start=-1.3475 face_end=-1.0116\n20.7: whip_lash nid=g07a dur=2 target=A\n23.1557: walk path=2.883,15,1.084;3.159,15,1.5 speed=1.45 face_start=-1.1202 face_end=-1.4305\n23.62: deflect_side nid=g08d dur=1.2 target=A\n25.538: walk path=3.159,15,1.5;3.151,15,1.277 speed=1.45 face_start=-1.0647 face_end=-0.9416\n25.812: spin_parry_thrust nid=g09a dur=2.4 target=A\n28.4145: walk path=3.151,15,1.277;2.23,15,1.785 speed=1.45 face_start=-1.6662 face_end=-2.0413\n29.26: pin_press nid=g10d dur=1.6 target=A\n31.05: stagger dur=0.85\n32: lie_down dur=3.2\n\n[字幕]\n0.6: Arthur \"就我们两个，今天了结。\" dur=1.4 speakerId=A\n2.3: Edward \"你连站都站不稳了。\" dur=1.25 speakerId=B\n4.55: Arthur \"站得稳，就够了。\" dur=1.3 speakerId=A\n6.95: Edward \"古国的荣耀轮不到你。\" dur=1.4 speakerId=B\n16.7: Arthur \"这一剑，还给古国。\" dur=1.3 speakerId=A\n32.05: Arthur \"到此为止。\" dur=1 speakerId=A\n\n[依赖]\nfrom=B@31.05 to=B@32 on=onComplete delay=0.1\n\n[特效]\n3.6: spark pos=0.03,17.05,0 id=fx_spark_1 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n6.5: spark pos=0.04,17.05,0.02 id=fx_spark_2 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n15.6: spark pos=0.83,17.05,2.12 id=fx_spark_3 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n21.9: spark pos=2.2,17.05,1.51 id=fx_spark_4 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n24.4: spark pos=2.35,17.05,1.61 id=fx_spark_5 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n30.3: spark pos=1.5,17.05,1.42 id=fx_spark_6 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n"
};

export default arenaFinale30;
