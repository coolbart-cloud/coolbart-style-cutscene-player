// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const cliffDuel25 = {
  "id": "cliff_duel_25",
  "name": "断崖试剑",
  "description": "断崖试剑：黎明悬崖上的双人拔剑对练，含四种移动防守、绕位周旋、高分担格挡与力竭仰倒收束，33 秒双人武器攻防。",
  "duration": 33,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "山顶断崖试剑台",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "mountain",
    "time": "dawn",
    "duration": 33
  },
  "characters": [
    {
      "id": "A",
      "skin": "hero",
      "position": [
        -0.8,
        0,
        0
      ],
      "actions": [
        {
          "time": 0.2,
          "type": "draw_sword",
          "duration": 1.8
        },
        {
          "time": 3.15,
          "type": "sword_parry",
          "duration": 2.5,
          "target": "B",
          "nodeId": "g01d"
        },
        {
          "time": 5.9712,
          "type": "walk",
          "path": [
            [
              -0.8,
              15,
              0
            ],
            [
              -0.665,
              15,
              -0.35
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.3144,
          "endFacing": 1.0822
        },
        {
          "time": 6.35,
          "type": "dodge_weapon",
          "nodeId": "g02d",
          "path": [
            [
              -0.665,
              15,
              -0.35
            ],
            [
              -2.687,
              15,
              0.897
            ]
          ],
          "duration": 1,
          "target": "B",
          "startFacing": 1.0823,
          "endFacing": 1.7109
        },
        {
          "time": 7.45,
          "type": "walk",
          "path": [
            [
              -2.687,
              15,
              0.897
            ],
            [
              -1.48,
              15,
              1.195
            ]
          ],
          "speed": 1.6,
          "startFacing": 1.795,
          "endFacing": 2.1473
        },
        {
          "time": 8.3475,
          "type": "feint_lash",
          "duration": 1.75,
          "target": "B",
          "nodeId": "g03a"
        },
        {
          "time": 10.9772,
          "type": "walk",
          "path": [
            [
              -1.48,
              15,
              1.195
            ],
            [
              -1.411,
              15,
              0.688
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.8782,
          "endFacing": 1.5888
        },
        {
          "time": 11.45,
          "type": "retreat_dodge",
          "nodeId": "g04d",
          "path": [
            [
              -1.411,
              15,
              0.688
            ],
            [
              -2.647,
              15,
              -1.34
            ]
          ],
          "duration": 1,
          "target": "B",
          "startFacing": 1.5887,
          "endFacing": 0.9601
        },
        {
          "time": 12.7352,
          "type": "walk",
          "path": [
            [
              -2.647,
              15,
              -1.34
            ],
            [
              -1.869,
              15,
              -0.327
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.0816,
          "endFacing": 1.4139
        },
        {
          "time": 13.736,
          "type": "overhead_swing",
          "duration": 2.2,
          "target": "B",
          "nodeId": "g05a"
        },
        {
          "time": 16.0976,
          "type": "walk",
          "path": [
            [
              -1.869,
              15,
              -0.327
            ],
            [
              -0.905,
              15,
              -1.101
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.832,
          "endFacing": 1.5189
        },
        {
          "time": 17.07,
          "type": "deflect_side",
          "duration": 1.2,
          "target": "B",
          "nodeId": "g06d"
        },
        {
          "time": 18.338,
          "type": "cloud_hew",
          "duration": 2.6,
          "target": "B",
          "nodeId": "g07a"
        },
        {
          "time": 21.0554,
          "type": "walk",
          "path": [
            [
              -0.905,
              15,
              -1.101
            ],
            [
              -0.654,
              15,
              -1.379
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.5108,
          "endFacing": 1.3293
        },
        {
          "time": 21.434,
          "type": "low_stop",
          "duration": 1.3,
          "target": "B",
          "nodeId": "g08d"
        },
        {
          "time": 23.105,
          "type": "walk",
          "path": [
            [
              -0.654,
              15,
              -1.379
            ],
            [
              -0.493,
              15,
              -0.887
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.5159,
          "endFacing": 1.8183
        },
        {
          "time": 23.582,
          "type": "brush_up",
          "duration": 1.2,
          "target": "B",
          "nodeId": "g09d"
        },
        {
          "time": 25.0681,
          "type": "walk",
          "path": [
            [
              -0.493,
              15,
              -0.887
            ],
            [
              -0.394,
              15,
              -1.119
            ]
          ],
          "speed": 1.45,
          "startFacing": 1.4784,
          "endFacing": 1.3296
        },
        {
          "time": 25.362,
          "type": "spin_parry_thrust",
          "duration": 2.4,
          "target": "B",
          "nodeId": "g10a"
        },
        {
          "time": 28.2,
          "type": "sheathe_sword",
          "duration": 2
        }
      ],
      "name": "Arthur",
      "garment": "mc",
      "outfitState": 0
    },
    {
      "id": "B",
      "skin": "guard",
      "position": [
        0.8,
        0,
        0
      ],
      "actions": [
        {
          "time": 0.35,
          "type": "draw_sword",
          "duration": 1.8
        },
        {
          "time": 3.504,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "A",
          "nodeId": "g01a"
        },
        {
          "time": 5.55,
          "type": "walk",
          "path": [
            [
              0.8,
              15,
              0
            ],
            [
              0.765,
              15,
              0.41
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.8055,
          "endFacing": -2.0594
        },
        {
          "time": 5.954,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "A",
          "nodeId": "g02a"
        },
        {
          "time": 7.8986,
          "type": "walk",
          "path": [
            [
              0.765,
              15,
              0.41
            ],
            [
              -0.122,
              15,
              0.312
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.2344,
          "endFacing": -0.9943
        },
        {
          "time": 8.634,
          "type": "near_miss_wrap",
          "duration": 1.2,
          "target": "A",
          "nodeId": "g03d"
        },
        {
          "time": 10.3354,
          "type": "walk",
          "path": [
            [
              -0.122,
              15,
              0.312
            ],
            [
              0.209,
              15,
              0.659
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.2869,
          "endFacing": -1.5528
        },
        {
          "time": 10.786,
          "type": "overhead_swing",
          "duration": 2.2,
          "target": "A",
          "nodeId": "g04a"
        },
        {
          "time": 13.2565,
          "type": "walk",
          "path": [
            [
              0.209,
              15,
              0.659
            ],
            [
              -0.269,
              15,
              -0.074
            ]
          ],
          "speed": 1.45,
          "startFacing": -2.0138,
          "endFacing": -1.7277
        },
        {
          "time": 13.98,
          "type": "roll_out",
          "nodeId": "g05d",
          "path": [
            [
              -0.269,
              15,
              -0.074
            ],
            [
              1.236,
              15,
              -1.911
            ]
          ],
          "duration": 1.6,
          "target": "A",
          "startFacing": -1.7276,
          "endFacing": -1.0991
        },
        {
          "time": 15.7555,
          "type": "walk",
          "path": [
            [
              1.236,
              15,
              -1.911
            ],
            [
              0.712,
              15,
              -1.017
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.2092,
          "endFacing": -1.6227
        },
        {
          "time": 16.59,
          "type": "rising_swing",
          "duration": 2,
          "target": "A",
          "nodeId": "g06a"
        },
        {
          "time": 18.7255,
          "type": "walk",
          "path": [
            [
              0.712,
              15,
              -1.017
            ],
            [
              0.81,
              15,
              -1.47
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.4801,
          "endFacing": -1.2037
        },
        {
          "time": 19.1648,
          "type": "overhead_block",
          "duration": 1.208,
          "target": "A",
          "nodeId": "g07d"
        },
        {
          "time": 20.6476,
          "type": "walk",
          "path": [
            [
              0.81,
              15,
              -1.47
            ],
            [
              0.919,
              15,
              -0.992
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.5091,
          "endFacing": -1.8123
        },
        {
          "time": 21.106,
          "type": "sweep_cut",
          "duration": 1.8,
          "target": "A",
          "nodeId": "g08a"
        },
        {
          "time": 23.1848,
          "type": "walk",
          "path": [
            [
              0.919,
              15,
              -0.992
            ],
            [
              1.078,
              15,
              -1.284
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.4966,
          "endFacing": -1.3233
        },
        {
          "time": 23.534,
          "type": "wrist_flick",
          "duration": 1.2,
          "target": "A",
          "nodeId": "g09a"
        },
        {
          "time": 25.643,
          "type": "walk",
          "path": [
            [
              1.078,
              15,
              -1.284
            ],
            [
              1.179,
              15,
              -0.732
            ]
          ],
          "speed": 1.45,
          "startFacing": -1.4591,
          "endFacing": -1.812
        },
        {
          "time": 26.15,
          "type": "retreat_dodge",
          "nodeId": "g10d",
          "path": [
            [
              1.179,
              15,
              -0.732
            ],
            [
              2.834,
              15,
              -2.436
            ]
          ],
          "duration": 1,
          "target": "A",
          "startFacing": -1.812,
          "endFacing": -1.1834
        },
        {
          "time": 27.95,
          "type": "stagger",
          "duration": 0.85
        },
        {
          "time": 28.95,
          "type": "lie_down",
          "duration": 3.2
        }
      ],
      "name": "Edward",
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
      "time": 1.3,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.35,
      "distance": 8.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 2.4,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.6,
      "support": "locked_off"
    },
    {
      "time": 3.5,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 6.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 4.05,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 4.4,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "locked_off"
    },
    {
      "time": 5.35,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": 0.3,
      "distance": 4.6,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 6.2,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 6.9,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.18,
      "distance": 7.5,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 7.7,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.3,
      "distance": 9.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 8.5,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.6,
      "support": "locked_off"
    },
    {
      "time": 9.45,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "locked_off"
    },
    {
      "time": 10.3,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": 0.08,
      "distance": 6.5,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 11.2,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 12.15,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.4,
      "distance": 8.8,
      "fov": 45,
      "support": "locked_off",
      "relation": "follows"
    },
    {
      "time": 13,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.25,
      "distance": 3.6,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 13.85,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": -0.2,
      "distance": 3.5,
      "fov": 40,
      "support": "locked_off",
      "rig": "dolly_in"
    },
    {
      "time": 14.6,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.5,
      "support": "handheld"
    },
    {
      "time": 15.05,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.35,
      "distance": 5.6,
      "fov": 45,
      "support": "handheld",
      "isMovement": {},
      "azimuthEnd": -0.45,
      "distanceEnd": 4.8,
      "duration": 1.6
    },
    {
      "time": 16.65,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.25,
      "distance": 8.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 17.2,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.25,
      "distance": 4.4,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 17.85,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "locked_off"
    },
    {
      "time": 18.55,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.7,
      "support": "handheld"
    },
    {
      "time": 19,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.22,
      "distance": 6.8,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 19.95,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.3,
      "support": "locked_off"
    },
    {
      "time": 20.9,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 21.6,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 6.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 22.05,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "locked_off",
      "anchor": "right_hand"
    },
    {
      "time": 22.85,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.25,
      "distance": 6.2,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 23.8,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 3.7,
      "support": "handheld"
    },
    {
      "time": 24.35,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 6.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 24.95,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.8,
      "support": "handheld"
    },
    {
      "time": 25.6,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.25,
      "distance": 5.8,
      "fov": 45,
      "support": "locked_off",
      "isMovement": {},
      "azimuthEnd": -0.4,
      "distanceEnd": 5,
      "duration": 1.25
    },
    {
      "time": 26.3,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 4.2,
      "fov": 42,
      "support": "locked_off"
    },
    {
      "time": 26.85,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.4,
      "support": "locked_off"
    },
    {
      "time": 27.9,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "center",
      "azimuth": 0.05,
      "distance": 6.2,
      "fov": 45,
      "support": "locked_off",
      "relation": "follows"
    },
    {
      "time": 28.85,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 3.9,
      "support": "locked_off"
    },
    {
      "time": 29.3,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.15,
      "distance": 7,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 29.85,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.2,
      "distance": 3.6,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 30.4,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.25,
      "distance": 10.5,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 31.4,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.22,
      "distance": 7.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 32.2,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.28,
      "distance": 10.8,
      "fov": 46,
      "support": "locked_off"
    }
  ],
  "subtitles": [
    {
      "time": 0.5,
      "speaker": "Arthur",
      "speakerId": "B",
      "text": "起手守势？",
      "duration": 1.2
    },
    {
      "time": 1.85,
      "speaker": "Edward",
      "speakerId": "A",
      "text": "岩石地滑，正合适。",
      "duration": 1.2
    },
    {
      "time": 12.75,
      "speaker": "Edward",
      "speakerId": "A",
      "text": "还没完呢。",
      "duration": 0.85
    },
    {
      "time": 24.72,
      "speaker": "Arthur",
      "speakerId": "B",
      "text": "其实我惯用左手。",
      "duration": 1.1
    },
    {
      "time": 29,
      "speaker": "Edward",
      "speakerId": "A",
      "text": "承让了。",
      "duration": 1
    }
  ],
  "dependencies": [
    {
      "fromChar": "B",
      "fromTime": 27.95,
      "toChar": "B",
      "toTime": 28.95,
      "on": "onComplete",
      "delay": 0.1
    }
  ],
  "effects": [
    {
      "time": 4.4,
      "type": "spark",
      "position": [
        0,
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
      "time": 9.45,
      "type": "spark",
      "position": [
        -0.81,
        17.05,
        0.76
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
      "time": 17.85,
      "type": "spark",
      "position": [
        -0.09,
        17.05,
        -1.06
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
      "time": 19.95,
      "type": "spark",
      "position": [
        -0.09,
        17.05,
        -1.28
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
      "time": 22.24,
      "type": "spark",
      "position": [
        0.14,
        17.05,
        -1.18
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
      "time": 24.35,
      "type": "spark",
      "position": [
        0.3,
        17.05,
        -1.09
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
      "id": "bride_rel_01",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "sword_parry",
      "attackTime": 3.504,
      "defenseTime": 3.15,
      "contactDistance": 1.6,
      "defenseShare": 0.76,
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
      "attackNid": "g01a",
      "defenseNid": "g01d"
    },
    {
      "id": "bride_rel_06",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "dodge_weapon",
      "attackTime": 5.954,
      "defenseTime": 6.35,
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
      "attackNid": "g02a",
      "defenseNid": "g02d"
    },
    {
      "id": "bride_rel_02",
      "attacker": "A",
      "defender": "B",
      "attackAction": "feint_lash",
      "defenseAction": "near_miss_wrap",
      "attackTime": 8.3475,
      "defenseTime": 8.634,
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
      "attackNid": "g03a",
      "defenseNid": "g03d"
    },
    {
      "id": "bride_rel_07",
      "attacker": "B",
      "defender": "A",
      "attackAction": "overhead_swing",
      "defenseAction": "retreat_dodge",
      "attackTime": 10.786,
      "defenseTime": 11.45,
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
      "attackNid": "g04a",
      "defenseNid": "g04d"
    },
    {
      "id": "bride_rel_03",
      "attacker": "A",
      "defender": "B",
      "attackAction": "overhead_swing",
      "defenseAction": "roll_out",
      "attackTime": 13.736,
      "defenseTime": 13.98,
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
      "attackNid": "g05a",
      "defenseNid": "g05d"
    },
    {
      "id": "bride_rel_04",
      "attacker": "B",
      "defender": "A",
      "attackAction": "rising_swing",
      "defenseAction": "deflect_side",
      "attackTime": 16.59,
      "defenseTime": 17.07,
      "contactDistance": 1.6,
      "defenseShare": 0.76,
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
      "attackNid": "g06a",
      "defenseNid": "g06d"
    },
    {
      "id": "bride_rel_08",
      "attacker": "A",
      "defender": "B",
      "attackAction": "cloud_hew",
      "defenseAction": "overhead_block",
      "attackTime": 18.338,
      "defenseTime": 19.1648,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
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
      "attackNid": "g07a",
      "defenseNid": "g07d"
    },
    {
      "id": "bride_rel_09",
      "attacker": "B",
      "defender": "A",
      "attackAction": "sweep_cut",
      "defenseAction": "low_stop",
      "attackTime": 21.106,
      "defenseTime": 21.434,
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
      "attackNid": "g08a",
      "defenseNid": "g08d"
    },
    {
      "id": "bride_rel_10",
      "attacker": "B",
      "defender": "A",
      "attackAction": "wrist_flick",
      "defenseAction": "brush_up",
      "attackTime": 23.534,
      "defenseTime": 23.582,
      "contactDistance": 1.6,
      "defenseShare": 0.76,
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
          "dt": 0.384,
          "distance": 2.752
        }
      ],
      "attackNid": "g09a",
      "defenseNid": "g09d"
    },
    {
      "id": "bride_rel_05",
      "attacker": "A",
      "defender": "B",
      "attackAction": "spin_parry_thrust",
      "defenseAction": "retreat_dodge",
      "attackTime": 25.362,
      "defenseTime": 26.15,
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
      "attackNid": "g10a",
      "defenseNid": "g10d"
    }
  ],
  "story": "黎明的悬崖顶上，风卷着砂砾从乱石间掠过。Arthur按剑而立，Edward踏上最后一级岩石。两人同时拔剑，隔着一道石缝站定。\n\nArthur盯着对方的手腕：\"起手守势？\"Edward横剑于胸前：\"岩石地滑，正合适。\"话音未落，Arthur踏步直刺——正是古剑谱的路数，Edward横剑格住，剑锋交击处溅起一簇火星。\n\nArthur不给喘息，紧接第二记直刺；Edward侧身向崖边滑开一步，剑锋擦衣而过。Edward随即反手虚招反撩，Arthur贴身缠腕化解，两人交错换位、脚步贴近。Arthur抢步抡剑劈向头顶，Edward撤步退开，抬头应了一句：\"还没完呢。\"\n\nEdward顺势反身抡剑重劈，Arthur贴着石面向侧后方翻滚脱出。Edward追上压近，两人旋身再刺、侧拨卸力；紧接着一记云头重劈狠狠砸下，Arthur双剑高架死死顶住，虎口震得发麻。Arthur趁势横斩下盘，Edward低剑截住。\n\n两人各自退开半步调匀呼吸。Arthur骤然手腕一翻抢刺，被Edward挑剑拨开——剑光快得只剩残影。Arthur收剑半步，低声道：\"其实我惯用左手。\"他当即再次递剑，却被Edward旋身抢进，一剑绞上他的剑柄——长剑脱手飞出，落进岩石缝里。\n\nArthur踉跄后退，单膝撑地，低头喘着粗气。Edward收剑入鞘，神色平静：\"承让了。\"晨光照在悬崖顶上，一立一跪，剑斗到此收束。\n\nArthur终因力竭，后跃时脚下踩空，仰面重重倒在岩石上，长剑脱手滚开。Edward没有上前，只把剑缓缓收回鞘中。\"承让了。\"",
  "storyboard": "【断崖试剑 · WP35 镜头分镜（42镜）】\n镜头1（0s）：黎明悬崖全貌大远景，交代孤峰战场｜锁定机位\n镜头2（1.3s）：Arthur按剑而立中远景，字幕“起手守势？”｜锁定机位\n镜头3（2.4s）：越Arthur肩拍Edward拔剑过肩镜头｜锁定机位\n镜头4（3.5s）：两人拔剑对峙双人中景，字幕“岩石地滑，正合适”余韵｜锁定机位\n镜头5（4.05s）：越Edward肩看Arthur刺剑压近（过肩近景）｜手持微晃｜手持机位\n镜头6（4.4s）：第1合：越Arthur肩看Edward格挡交锋火花｜锁定机位\n镜头7（5.35s）：Edward承接攻势斜身防反中景｜手持微晃｜手持机位\n镜头8（6.2s）：越Edward肩拍Arthur再次突刺｜手持微晃｜手持机位\n镜头9（6.9s）：Edward dodge_weapon 侧闪横移双人跟拍｜手持微晃｜手持机位\n镜头10（7.7s）：交锋间隙双方回位走位远景｜锁定机位\n镜头11（8.5s）：越Edward肩看Arthur接虚招｜锁定机位\n镜头12（9.45s）：第3合：越Arthur肩拍虚招锁腕交锋火花｜锁定机位\n镜头13（10.3s）：近身缠斗双人中景｜手持微晃｜手持机位\n镜头14（11.2s）：越Arthur肩看Edward压剑进攻｜手持微晃｜手持机位\n镜头15（12.15s）：第4合 retreat_dodge：Edward后撤拉开距离跟拍全景｜锁定机位\n镜头16（13s）：Arthur重劈蓄力中近景｜手持微晃｜手持机位\n镜头17（13.85s）：挂载 dolly_in 推镜逼近Edward应战机位｜锁定机位\n镜头18（14.6s）：越Edward肩拍Arthur起势｜手持微晃｜手持机位\n镜头19（15.05s）：第5合 roll_out：Edward贴地翻滚首尾插值环绕跟拍｜手持微晃｜手持机位\n镜头20（16.65s）：翻滚收势后双人远景｜锁定机位\n镜头21（17.2s）：Edward调整剑势中景｜手持微晃｜手持机位\n镜头22（17.85s）：第6合：越Arthur肩拍旋身突刺交锋火花｜锁定机位\n镜头23（18.55s）：越Edward肩拍重剑下压｜手持微晃｜手持机位\n镜头24（19s）：重劈架挡角力侧面中远景｜手持微晃｜手持机位\n镜头25（19.95s）：第7合：越Edward肩拍Arthur过顶架挡大火花｜锁定机位\n镜头26（20.9s）：Arthur横扫逼近过肩近景｜手持微晃｜手持机位\n镜头27（21.6s）：低位攻防转换双人中景｜锁定机位\n镜头28（22.05s）：第8合：越Arthur肩拍低位拦停火花（剑手锚点）｜锁定机位\n镜头29（22.85s）：Arthur腕花蓄势中远景｜手持微晃｜手持机位\n镜头30（23.8s）：越Arthur肩拍上挑剑招｜手持微晃｜手持机位\n镜头31（24.35s）：第9合火花同框，接“其实我惯用左手”台词字幕｜锁定机位\n镜头32（24.95s）：越Edward肩看Arthur左势快攻｜手持微晃｜手持机位\n镜头33（25.6s）：决胜起手首尾插值环绕跟拍｜锁定机位\n镜头34（26.3s）：Arthur被绞剑逼退半步的中近景｜锁定机位\n镜头35（26.85s）：第10合决胜：越Arthur肩拍决胜交锋大火花｜锁定机位\n镜头36（27.9s）：Arthur踉跄 stagger 双人跟拍中景｜锁定机位\n镜头37（28.85s）：越Edward肩拍Arthur单膝跪地喘息｜锁定机位\n镜头38（29.3s）：Arthur仰倒石地、Edward收剑的中远景｜锁定机位\n镜头39（29.85s）：Edward收剑入鞘中近景配字幕“承让了”｜锁定机位\n镜头40（30.4s）：悬崖收势拉远定格远景｜锁定机位\n镜头41（31.4s）：收束镜头｜锁定机位\n镜头42（32.2s）：收束镜头｜锁定机位",
  "macro": "[场景]\ntype=mountain\ntime=dawn\nduration=33\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.2 dist=16 support=locked_off fov=50\n1.3: cut shot=MEDIUM_WIDE subject=B az=-0.35 dist=8.5 support=locked_off fov=45\n2.4: cut shot=OVER_SHOULDER subject=A over=B dist=4.6 support=locked_off\n3.5: cut shot=MEDIUM subject=center az=0.12 dist=6.8 support=locked_off fov=45\n4.05: cut shot=OTS_CLOSE subject=B over=A dist=3.8 support=handheld\n4.4: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off\n5.35: cut shot=MEDIUM subject=A az=0.3 dist=4.6 support=handheld fov=45\n6.2: cut shot=OTS_CLOSE subject=B over=A dist=3.8 support=handheld\n6.9: cut shot=MEDIUM_WIDE subject=center az=0.18 dist=7.5 support=handheld relation=follows fov=45\n7.7: cut shot=WIDE subject=center az=0.3 dist=9.5 support=locked_off fov=45\n8.5: cut shot=OVER_SHOULDER subject=B over=A dist=4.6 support=locked_off\n9.45: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off\n10.3: cut shot=MEDIUM subject=center az=0.08 dist=6.5 support=handheld fov=45\n11.2: cut shot=OTS_CLOSE subject=A over=B dist=3.8 support=handheld\n12.15: cut shot=WIDE subject=center az=0.4 dist=8.8 support=locked_off relation=follows fov=45\n13: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.25 dist=3.6 support=handheld fov=40\n13.85: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.2 dist=3.5 rig=dolly_in support=locked_off fov=40\n14.6: cut shot=OVER_SHOULDER subject=B over=A dist=4.5 support=handheld\n15.05: cut shot=MEDIUM_WIDE subject=A az=0.35 dist=5.6 support=handheld az_end=-0.45 dist_end=4.8 dur=1.6 fov=45 moves=1\n16.65: cut shot=WIDE subject=center az=0.25 dist=8.5 support=locked_off fov=45\n17.2: cut shot=MEDIUM subject=A az=-0.25 dist=4.4 support=handheld fov=45\n17.85: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off\n18.55: cut shot=OTS_CLOSE subject=B over=A dist=3.7 support=handheld\n19: cut shot=MEDIUM_WIDE subject=center az=-0.22 dist=6.8 support=handheld fov=45\n19.95: cut shot=OVER_SHOULDER subject=B over=A dist=4.3 support=locked_off\n20.9: cut shot=OTS_CLOSE subject=A over=B dist=3.8 support=handheld\n21.6: cut shot=MEDIUM subject=center az=0.12 dist=6.4 support=locked_off fov=45\n22.05: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off anchor=right_hand\n22.85: cut shot=MEDIUM_WIDE subject=B az=-0.25 dist=6.2 support=handheld fov=45\n23.8: cut shot=OTS_CLOSE subject=A over=B dist=3.7 support=handheld\n24.35: cut shot=MEDIUM_WIDE subject=center az=0.1 dist=6.8 support=locked_off fov=45\n24.95: cut shot=OTS_CLOSE subject=B over=A dist=3.8 support=handheld\n25.6: cut shot=MEDIUM_WIDE subject=A az=0.25 dist=5.8 support=locked_off az_end=-0.4 dist_end=5 dur=1.25 fov=45 moves=1\n26.3: cut shot=MEDIUM_CLOSE_UP subject=B az=0.22 dist=4.2 support=locked_off fov=42\n26.85: cut shot=OVER_SHOULDER subject=B over=A dist=4.4 support=locked_off\n27.9: cut shot=MEDIUM subject=center az=0.05 dist=6.2 support=locked_off relation=follows fov=45\n28.85: cut shot=OTS_CLOSE subject=B over=A dist=3.9 support=locked_off\n29.3: cut shot=MEDIUM_WIDE subject=center az=0.15 dist=7 support=locked_off fov=45\n29.85: cut shot=MEDIUM_CLOSE_UP subject=A az=0.2 dist=3.6 support=locked_off fov=40\n30.4: cut shot=WIDE subject=center az=0.25 dist=10.5 support=locked_off fov=45\n31.4: cut shot=MEDIUM_WIDE subject=center az=0.22 dist=7.4 support=locked_off fov=45\n32.2: cut shot=WIDE subject=center az=0.28 dist=10.8 support=locked_off fov=46\n\n[人物A]\nskin=hero pos=-0.8,0,0 garment=mc outfit=0\n0.2: draw_sword dur=1.8\n3.15: sword_parry nid=g01d dur=2.5 target=B\n5.9712: walk path=-0.8,15,0;-0.665,15,-0.35 speed=1.45 face_start=1.3144 face_end=1.0822\n6.35: dodge_weapon nid=g02d path=-0.665,15,-0.35;-2.687,15,0.897 dur=1 target=B face_start=1.0823 face_end=1.7109\n7.45: walk path=-2.687,15,0.897;-1.48,15,1.195 speed=1.6 face_start=1.795 face_end=2.1473\n8.3475: feint_lash nid=g03a dur=1.75 target=B\n10.9772: walk path=-1.48,15,1.195;-1.411,15,0.688 speed=1.45 face_start=1.8782 face_end=1.5888\n11.45: retreat_dodge nid=g04d path=-1.411,15,0.688;-2.647,15,-1.34 dur=1 target=B face_start=1.5887 face_end=0.9601\n12.7352: walk path=-2.647,15,-1.34;-1.869,15,-0.327 speed=1.45 face_start=1.0816 face_end=1.4139\n13.736: overhead_swing nid=g05a dur=2.2 target=B\n16.0976: walk path=-1.869,15,-0.327;-0.905,15,-1.101 speed=1.45 face_start=1.832 face_end=1.5189\n17.07: deflect_side nid=g06d dur=1.2 target=B\n18.338: cloud_hew nid=g07a dur=2.6 target=B\n21.0554: walk path=-0.905,15,-1.101;-0.654,15,-1.379 speed=1.45 face_start=1.5108 face_end=1.3293\n21.434: low_stop nid=g08d dur=1.3 target=B\n23.105: walk path=-0.654,15,-1.379;-0.493,15,-0.887 speed=1.45 face_start=1.5159 face_end=1.8183\n23.582: brush_up nid=g09d dur=1.2 target=B\n25.0681: walk path=-0.493,15,-0.887;-0.394,15,-1.119 speed=1.45 face_start=1.4784 face_end=1.3296\n25.362: spin_parry_thrust nid=g10a dur=2.4 target=B\n28.2: sheathe_sword dur=2\n\n[人物B]\nskin=guard pos=0.8,0,0 garment=mc outfit=0\n0.35: draw_sword dur=1.8\n3.504: thrust_step nid=g01a dur=1.4 target=A\n5.55: walk path=0.8,15,0;0.765,15,0.41 speed=1.45 face_start=-1.8055 face_end=-2.0594\n5.954: thrust_step nid=g02a dur=1.4 target=A\n7.8986: walk path=0.765,15,0.41;-0.122,15,0.312 speed=1.45 face_start=-1.2344 face_end=-0.9943\n8.634: near_miss_wrap nid=g03d dur=1.2 target=A\n10.3354: walk path=-0.122,15,0.312;0.209,15,0.659 speed=1.45 face_start=-1.2869 face_end=-1.5528\n10.786: overhead_swing nid=g04a dur=2.2 target=A\n13.2565: walk path=0.209,15,0.659;-0.269,15,-0.074 speed=1.45 face_start=-2.0138 face_end=-1.7277\n13.98: roll_out nid=g05d path=-0.269,15,-0.074;1.236,15,-1.911 dur=1.6 target=A face_start=-1.7276 face_end=-1.0991\n15.7555: walk path=1.236,15,-1.911;0.712,15,-1.017 speed=1.45 face_start=-1.2092 face_end=-1.6227\n16.59: rising_swing nid=g06a dur=2 target=A\n18.7255: walk path=0.712,15,-1.017;0.81,15,-1.47 speed=1.45 face_start=-1.4801 face_end=-1.2037\n19.1648: overhead_block nid=g07d dur=1.208 target=A\n20.6476: walk path=0.81,15,-1.47;0.919,15,-0.992 speed=1.45 face_start=-1.5091 face_end=-1.8123\n21.106: sweep_cut nid=g08a dur=1.8 target=A\n23.1848: walk path=0.919,15,-0.992;1.078,15,-1.284 speed=1.45 face_start=-1.4966 face_end=-1.3233\n23.534: wrist_flick nid=g09a dur=1.2 target=A\n25.643: walk path=1.078,15,-1.284;1.179,15,-0.732 speed=1.45 face_start=-1.4591 face_end=-1.812\n26.15: retreat_dodge nid=g10d path=1.179,15,-0.732;2.834,15,-2.436 dur=1 target=A face_start=-1.812 face_end=-1.1834\n27.95: stagger dur=0.85\n28.95: lie_down dur=3.2\n\n[字幕]\n0.5: Arthur \"起手守势？\" dur=1.2 speakerId=B\n1.85: Edward \"岩石地滑，正合适。\" dur=1.2 speakerId=A\n12.75: Edward \"还没完呢。\" dur=0.85 speakerId=A\n24.72: Arthur \"其实我惯用左手。\" dur=1.1 speakerId=B\n29: Edward \"承让了。\" dur=1 speakerId=A\n\n[依赖]\nfrom=B@27.95 to=B@28.95 on=onComplete delay=0.1\n\n[特效]\n4.4: spark pos=0,17.05,0 id=fx_spark_1 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n9.45: spark pos=-0.81,17.05,0.76 id=fx_spark_2 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n17.85: spark pos=-0.09,17.05,-1.06 id=fx_spark_3 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n19.95: spark pos=-0.09,17.05,-1.28 id=fx_spark_4 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n22.24: spark pos=0.14,17.05,-1.18 id=fx_spark_5 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n24.35: spark pos=0.3,17.05,-1.09 id=fx_spark_6 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n"
};

export default cliffDuel25;
