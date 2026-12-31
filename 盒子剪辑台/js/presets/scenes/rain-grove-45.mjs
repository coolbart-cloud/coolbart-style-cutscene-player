// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const rainGrove45 = {
  "id": "rain_grove_45",
  "duration": 45,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "暴雨雨林空地",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "plains",
    "time": "day",
    "weather": "rain",
    "fog": 0.3,
    "particles": "rain",
    "notes": "雨林空地意象·暴雨：底座 forest 场景地形高差达 2m 且 LOW_ANGLE 低于地表，实拍多机位被方块遮挡；改用开阔草地 plains+rain+雾呈现雨林空地，宏层不支持中途切天气/场景，故以三段动作/走位/镜头/字幕区分证词"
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
          "time": 4.854,
          "type": "thrust_step",
          "target": "B",
          "nodeId": "r01a",
          "duration": 1.4
        },
        {
          "time": 6.8,
          "type": "sword_parry",
          "target": "B",
          "nodeId": "r02d",
          "duration": 2.5
        },
        {
          "time": 9.466,
          "type": "sweep_cut",
          "target": "B",
          "nodeId": "r03a",
          "duration": 1.8
        },
        {
          "time": 11.59,
          "type": "rising_swing",
          "target": "B",
          "nodeId": "r04a",
          "duration": 2
        },
        {
          "time": 19.104,
          "type": "thrust_step",
          "target": "B",
          "nodeId": "r05a",
          "duration": 1.4
        },
        {
          "time": 20.6975,
          "type": "feint_lash",
          "target": "B",
          "nodeId": "r06a",
          "duration": 1.75
        },
        {
          "time": 22.516,
          "type": "sweep_cut",
          "target": "B",
          "nodeId": "r07a",
          "duration": 1.8
        },
        {
          "time": 24.33,
          "type": "walk",
          "path": [
            [
              -0.85,
              15,
              0.05
            ],
            [
              0.25,
              15,
              0.25
            ]
          ],
          "speed": 1.8,
          "startFacing": 1.3877,
          "endFacing": 1.3854
        },
        {
          "time": 25.012,
          "type": "spin_parry_thrust",
          "target": "B",
          "nodeId": "r08a",
          "duration": 2.4
        },
        {
          "time": 27.64,
          "type": "rising_swing",
          "target": "B",
          "nodeId": "r09a",
          "duration": 2
        },
        {
          "time": 34.57,
          "type": "deflect_side",
          "target": "B",
          "nodeId": "r10d",
          "duration": 1.2
        },
        {
          "time": 36.316,
          "type": "sweep_cut",
          "target": "B",
          "nodeId": "r11a",
          "duration": 1.8
        },
        {
          "time": 38.12,
          "type": "walk",
          "path": [
            [
              0.25,
              15,
              0.25
            ],
            [
              1.12,
              15,
              0.18
            ]
          ],
          "speed": 3.4,
          "startFacing": 1.491,
          "endFacing": 1.4066
        },
        {
          "time": 38.39,
          "type": "rising_swing",
          "target": "B",
          "nodeId": "r12a",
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
        0.8,
        0,
        -0.05
      ],
      "actions": [
        {
          "time": 0.35,
          "type": "draw_sword",
          "duration": 1.8
        },
        {
          "time": 4.944,
          "type": "low_stop",
          "target": "A",
          "nodeId": "r01d",
          "duration": 1.3
        },
        {
          "time": 6.686,
          "type": "overhead_swing",
          "target": "A",
          "nodeId": "r02a",
          "duration": 2.2
        },
        {
          "time": 9.9,
          "type": "retreat_dodge",
          "target": "A",
          "nodeId": "r03d",
          "duration": 1,
          "path": [
            [
              0.8,
              15,
              -0.05
            ],
            [
              1.95,
              15,
              0.3
            ]
          ],
          "startFacing": -1.5103,
          "endFacing": -1.6598
        },
        {
          "time": 10.96,
          "type": "walk",
          "path": [
            [
              1.95,
              15,
              0.3
            ],
            [
              0.8,
              15,
              -0.05
            ]
          ],
          "speed": 2.4,
          "startFacing": -1.6598,
          "endFacing": -1.5103
        },
        {
          "time": 11.85,
          "type": "blade_shatter",
          "target": "A",
          "nodeId": "r04d",
          "duration": 2
        },
        {
          "time": 13.86,
          "type": "stagger",
          "duration": 0.8333,
          "facing": -1.15
        },
        {
          "time": 14.7933,
          "type": "lie_down",
          "duration": 3.2,
          "facing": -1.15
        },
        {
          "time": 18.85,
          "type": "stand",
          "duration": 0.25
        },
        {
          "time": 19.194,
          "type": "low_stop",
          "target": "A",
          "nodeId": "r05d",
          "duration": 1.3
        },
        {
          "time": 21.02,
          "type": "deflect_side",
          "target": "A",
          "nodeId": "r06d",
          "duration": 1.2
        },
        {
          "time": 22.95,
          "type": "retreat_dodge",
          "target": "A",
          "nodeId": "r07d",
          "duration": 1,
          "path": [
            [
              0.8,
              15,
              -0.05
            ],
            [
              1.85,
              15,
              0.55
            ]
          ],
          "startFacing": -1.5103,
          "endFacing": -1.7539
        },
        {
          "time": 25.72,
          "type": "deflect_side",
          "target": "A",
          "nodeId": "r08d",
          "duration": 1.2
        },
        {
          "time": 27.9,
          "type": "blade_shatter",
          "target": "A",
          "nodeId": "r09d",
          "duration": 2
        },
        {
          "time": 30,
          "type": "stagger",
          "duration": 0.8333,
          "facing": -1.65
        },
        {
          "time": 30.9333,
          "type": "lie_down",
          "duration": 3.2,
          "facing": -1.65
        },
        {
          "time": 34.14,
          "type": "stand",
          "duration": 0.25
        },
        {
          "time": 34.454,
          "type": "thrust_step",
          "target": "A",
          "nodeId": "r10a",
          "duration": 1.4
        },
        {
          "time": 36.33,
          "type": "roll_out",
          "target": "A",
          "nodeId": "r11d",
          "duration": 1.6,
          "path": [
            [
              1.85,
              15,
              0.55
            ],
            [
              2.75,
              15,
              0.45
            ]
          ],
          "startFacing": -1.7561,
          "endFacing": -1.6506
        },
        {
          "time": 38.65,
          "type": "blade_shatter",
          "target": "A",
          "nodeId": "r12d",
          "duration": 2
        },
        {
          "time": 40.66,
          "type": "stagger",
          "duration": 0.8333,
          "facing": -2.35
        },
        {
          "time": 41.5933,
          "type": "lie_down",
          "duration": 3.2,
          "facing": -2.35
        }
      ],
      "garment": "mc",
      "outfitState": 0
    },
    {
      "id": "C",
      "name": "Henry",
      "role": "旁观者",
      "skin": "villager",
      "body": "female",
      "position": [
        3.6,
        0,
        -2.7
      ],
      "actions": [
        {
          "time": 0.9,
          "type": "draw_sword",
          "duration": 1.8
        },
        {
          "time": 4,
          "type": "look_around",
          "target": "B",
          "duration": 3
        },
        {
          "time": 8,
          "type": "walk",
          "path": [
            [
              3.6,
              15,
              -2.7
            ],
            [
              3.15,
              15,
              -3.1
            ]
          ],
          "speed": 0.9,
          "startFacing": -0.8129,
          "endFacing": -0.6565
        },
        {
          "time": 17.1,
          "type": "walk",
          "path": [
            [
              3.15,
              15,
              -3.1
            ],
            [
              3.75,
              15,
              -2.7
            ]
          ],
          "speed": 0.9,
          "startFacing": -0.6565,
          "endFacing": -0.8389
        },
        {
          "time": 23.9,
          "type": "walk",
          "path": [
            [
              3.75,
              15,
              -2.7
            ],
            [
              4.15,
              15,
              -3.15
            ]
          ],
          "speed": 2,
          "startFacing": -0.5451,
          "endFacing": -0.5562
        },
        {
          "time": 24.3,
          "type": "stagger",
          "duration": 0.8333,
          "facing": -1.2
        },
        {
          "time": 26,
          "type": "look_around",
          "target": "B",
          "duration": 3
        },
        {
          "time": 33.3,
          "type": "walk",
          "path": [
            [
              4.15,
              15,
              -3.15
            ],
            [
              3.95,
              15,
              -3.5
            ]
          ],
          "speed": 0.7,
          "startFacing": -0.5562,
          "endFacing": -0.4784
        },
        {
          "time": 38.8,
          "type": "walk",
          "path": [
            [
              3.95,
              15,
              -3.5
            ],
            [
              4.35,
              15,
              -3.75
            ]
          ],
          "speed": 1.8,
          "startFacing": -0.2949,
          "endFacing": -0.364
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
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 0.85,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.22,
      "distance": 5.4,
      "fov": 36,
      "support": "locked_off"
    },
    {
      "time": 1.75,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": 0.28,
      "distance": 4.6,
      "fov": 35,
      "support": "locked_off"
    },
    {
      "time": 2.65,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.05,
      "distance": 9.2,
      "fov": 40,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.2,
      "distanceEnd": 10.1,
      "duration": 1.5
    },
    {
      "time": 4.05,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 9.2,
      "fov": 42,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.18,
      "distanceEnd": 10.2,
      "duration": 1.6
    },
    {
      "time": 5.5,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "fov": 34,
      "support": "locked_off"
    },
    {
      "time": 6.5,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": -0.22,
      "distance": 4.2,
      "fov": 32,
      "support": "handheld"
    },
    {
      "time": 7.68,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": 0.18,
      "distance": 5.4,
      "fov": 35,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.05,
      "distanceEnd": 5,
      "duration": 1.1
    },
    {
      "time": 8.35,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.18,
      "distance": 4,
      "fov": 32,
      "support": "locked_off"
    },
    {
      "time": 8.72,
      "type": "cut",
      "shotType": "HIGH_ANGLE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 8.6,
      "fov": 36,
      "support": "locked_off"
    },
    {
      "time": 10.3,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.28,
      "distance": 7,
      "fov": 34,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.15,
      "distanceEnd": 8.5,
      "duration": 1.4
    },
    {
      "time": 11.35,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": 0.2,
      "distance": 5.6,
      "fov": 34,
      "support": "locked_off"
    },
    {
      "time": 12.1,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.5,
      "fov": 34,
      "support": "locked_off"
    },
    {
      "time": 12.98,
      "type": "cut",
      "shotType": "HIGH_ANGLE",
      "subject": "B",
      "azimuth": -0.15,
      "distance": 6.4,
      "fov": 33,
      "support": "handheld"
    },
    {
      "time": 14.2,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.08,
      "distance": 10.6,
      "fov": 42,
      "support": "locked_off"
    },
    {
      "time": 17.65,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "C",
      "azimuth": 0.28,
      "distance": 5.2,
      "fov": 34,
      "support": "locked_off"
    },
    {
      "time": 18.45,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.08,
      "distance": 8.4,
      "fov": 40,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.22,
      "distanceEnd": 6.8,
      "duration": 1.3
    },
    {
      "time": 19.7,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.2,
      "distance": 5.4,
      "fov": 36,
      "support": "handheld"
    },
    {
      "time": 20.72,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 4.2,
      "fov": 33,
      "support": "handheld"
    },
    {
      "time": 21.55,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": 0.18,
      "distance": 5.8,
      "fov": 34,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.05,
      "distanceEnd": 5,
      "duration": 0.9
    },
    {
      "time": 22.62,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.3,
      "fov": 34,
      "support": "handheld"
    },
    {
      "time": 23.5,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.3,
      "distance": 7,
      "fov": 34,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.2,
      "distanceEnd": 8.4,
      "duration": 1.2
    },
    {
      "time": 24.6,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.16,
      "distance": 6,
      "fov": 35,
      "support": "locked_off"
    },
    {
      "time": 25.6,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": -0.22,
      "distance": 5.4,
      "fov": 33,
      "support": "handheld"
    },
    {
      "time": 26.35,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.08,
      "distance": 6.6,
      "fov": 34,
      "support": "handheld"
    },
    {
      "time": 26.95,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "A",
      "azimuth": 0.2,
      "distance": 3.8,
      "fov": 32,
      "support": "locked_off"
    },
    {
      "time": 27.78,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.06,
      "distance": 7.6,
      "fov": 35,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.18,
      "distanceEnd": 6.4,
      "duration": 1.1
    },
    {
      "time": 28.72,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": -0.18,
      "distance": 5.2,
      "fov": 34,
      "support": "handheld"
    },
    {
      "time": 29.55,
      "type": "cut",
      "shotType": "HIGH_ANGLE",
      "subject": "B",
      "azimuth": 0.1,
      "distance": 6.5,
      "fov": 33,
      "support": "locked_off"
    },
    {
      "time": 31.75,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 10.2,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 33.55,
      "type": "cut",
      "shotType": "HIGH_ANGLE",
      "subject": "center",
      "azimuth": 0.15,
      "distance": 8.8,
      "fov": 37,
      "support": "locked_off"
    },
    {
      "time": 34.55,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "C",
      "azimuth": 0.28,
      "distance": 4.8,
      "fov": 33,
      "support": "locked_off"
    },
    {
      "time": 35.15,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "fov": 34,
      "support": "handheld"
    },
    {
      "time": 37.1,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.3,
      "distance": 6.8,
      "fov": 34,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.22,
      "distanceEnd": 8.2,
      "duration": 1.3
    },
    {
      "time": 37.95,
      "type": "cut",
      "shotType": "HIGH_ANGLE",
      "subject": "B",
      "azimuth": 0.1,
      "distance": 7,
      "fov": 33,
      "support": "locked_off"
    },
    {
      "time": 38.45,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "C",
      "azimuth": 0.25,
      "distance": 4.2,
      "fov": 32,
      "support": "handheld"
    },
    {
      "time": 38.95,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.22,
      "distance": 5.7,
      "fov": 34,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.12,
      "distanceEnd": 5,
      "duration": 1
    },
    {
      "time": 39.62,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.2,
      "fov": 33,
      "support": "locked_off"
    },
    {
      "time": 40.72,
      "type": "cut",
      "shotType": "HIGH_ANGLE",
      "subject": "B",
      "azimuth": -0.1,
      "distance": 6.4,
      "fov": 33,
      "support": "locked_off"
    },
    {
      "time": 41.15,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "C",
      "azimuth": 0.22,
      "distance": 4.3,
      "fov": 32,
      "support": "locked_off"
    },
    {
      "time": 42.25,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 10.8,
      "fov": 42,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.15,
      "distanceEnd": 12.8,
      "duration": 1.8
    }
  ],
  "subtitles": [
    {
      "time": 0.7,
      "duration": 1.8,
      "speaker": "旁白",
      "text": "古门楼，雨下个不停。雨林里的事，各人有各人的说法。"
    },
    {
      "time": 3.95,
      "duration": 1.55,
      "speaker": "证词一",
      "text": "樵夫所见：我只看见两个人在雨里缠斗。"
    },
    {
      "time": 14.55,
      "duration": 1.5,
      "speaker": "樵夫",
      "text": "他倒下了……我吓得没敢再看。"
    },
    {
      "time": 18.15,
      "duration": 1.65,
      "speaker": "证词二",
      "text": "Arthur所说：我同他斗了二十三合，他终究不是对手。"
    },
    {
      "time": 31.2,
      "duration": 1.4,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "他倒下时，眼睛还盯着我。"
    },
    {
      "time": 33.55,
      "duration": 1.55,
      "speaker": "证词三",
      "text": "Henry所说：他只看了我一眼，我就昏了过去。"
    },
    {
      "time": 38.45,
      "duration": 0.9,
      "speaker": "Henry",
      "speakerId": "C",
      "text": "我那时……只看得到他的眼睛。"
    },
    {
      "time": 43.7,
      "duration": 1.2,
      "speaker": "旁白",
      "text": "雨声盖住了一切。门楼下的故事，还没有完。"
    }
  ],
  "effects": [
    {
      "time": 5.75,
      "type": "spark",
      "id": "fx_spark_1",
      "position": [
        -0.039,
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
      "time": 8.05,
      "type": "spark",
      "id": "fx_spark_2",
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
      "time": 12.85,
      "type": "spark",
      "id": "fx_spark_3",
      "position": [
        -0.039,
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
      "time": 20,
      "type": "spark",
      "id": "fx_spark_4",
      "position": [
        -0.039,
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
      "time": 21.8,
      "type": "spark",
      "id": "fx_spark_5",
      "position": [
        -0.039,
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
      "time": 26.5,
      "type": "spark",
      "id": "fx_spark_6",
      "position": [
        1.042,
        17.05,
        0.399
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
      "time": 28.9,
      "type": "spark",
      "id": "fx_spark_7",
      "position": [
        1.042,
        17.05,
        0.399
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
      "time": 35.35,
      "type": "spark",
      "id": "fx_spark_8",
      "position": [
        1.057,
        17.05,
        0.401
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
      "time": 39.65,
      "type": "spark",
      "id": "fx_spark_9",
      "position": [
        1.921,
        17.05,
        0.313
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
      "fromTime": 13.86,
      "toChar": "B",
      "toTime": 14.7933,
      "on": "onComplete",
      "delay": 0.1
    },
    {
      "fromChar": "B",
      "fromTime": 30,
      "toChar": "B",
      "toTime": 30.9333,
      "on": "onComplete",
      "delay": 0.1
    },
    {
      "fromChar": "B",
      "fromTime": 40.66,
      "toChar": "B",
      "toTime": 41.5933,
      "on": "onComplete",
      "delay": 0.1
    }
  ],
  "story": "古门楼前的暴雨把雨林浇成一片灰白。樵夫、Arthur、Edward与Henry三个人站在同一片泥地里，镜头却把同一场决斗分成三段说法。\n第一段是樵夫所见：Arthur先突刺，Edward压低剑身截停；Edward随即双手重劈，Arthur横剑硬架；Arthur横斩追迫，Edward向斜后方撤步；Arthur追步佯刺，Edward兵刃脱手，向右侧后倒进雨里。这一段以远距离长焦、俯拍和手持后拉为主，强调旁观者的模糊记忆。\n第二段是Arthur所说：他连续五次主动进攻——突刺、虚撩、横斩、旋身刺和最后的佯刺，把Edward一步步逼退；Edward一次斜后撤步仍逃不出剑圈，最后兵刃被震开，倒向右前方。镜头用侧逆光贴身中景、快速推近和贴身过肩，把Arthur的叙述拍成一场英雄化的完胜。Henry退到画面右缘，被吓得跌退半步。\n第三段是Henry所说：Edward先出刀，Arthur侧拨；Edward再压，Arthur横斩逼得Edward翻滚脱开；最后Arthur上撩追迫，Edward倒向画面右后侧。Henry始终在画面边缘观察、后退，没有加入夹击。三段里同一场决斗的出手顺序、攻守位移、倒地方向和镜头冷暖都不同，让“谁在说真话”留在雨幕里。",
  "storyboard": "【雨林三证 · WP46 镜头分镜（41镜 / 45s / 3轨 / 12对攻防）】\n镜头1（0.00s）：古门楼暴雨极远景：雨林、雨幕与三个人影，像证词开场。\n镜头2（0.85s）：侧逆光中景：Arthur拔刀，雨线压过肩背，树影压住画面边缘。\n镜头3（1.75s）：Henry中近景：她在画面右缘观察，手按刀柄不入战圈。\n镜头4（2.65s）：手持缓慢后退：三人三角站位与雨幕拉开，为第一段证词留白。\n镜头5（4.05s）：樵夫所见：长焦压缩、远距离旁观，镜头慢慢退开。\n镜头6（5.50s）：长焦过Edward肩看Arthur突刺，被低位截停（接触 5.75）。\n镜头7（6.50s）：贴身长焦：Arthur被低位截停后肩膀一震。\n镜头8（7.68s）：侧逆光手持推近Edward重劈（接触 8.05）。\n镜头9（8.35s）：长焦压缩Edward劈落后的喘息。\n镜头10（8.72s）：俯拍两人错开一步的距离，Henry在右缘后撤。\n镜头11（10.30s）：手持横移后拉：Arthur横斩，Edward斜后撤步（接触 10.60，机位突然后退）。\n镜头12（11.35s）：Arthur追步佯刺，雨丝切过侧逆光。\n镜头13（12.10s）：过Edward肩看Arthur追步上撩，Edward脱手僵住（接触 12.85）。\n镜头14（12.98s）：俯拍Edward向侧后倒去，樵夫的记忆开始模糊。\n镜头15（14.20s）：全景留白：一人倒向侧后，Henry远远退开，雨幕吞没声音。\n镜头16（17.65s）：Henry观察特写：眼神游移，为第二段证词切题。\n镜头17（18.45s）：Arthur所说：低角度英雄化开场，机位推近，他主动逼近。\n镜头18（19.70s）：侧逆光贴身推近Arthur先手突刺，雨水被剑势劈开（接触 20.00）。\n镜头19（20.72s）：Edward低位急挡，肩头连连后退。\n镜头20（21.55s）：快速推近Arthur虚撩，不给对手喘息（接触 21.80）。\n镜头21（22.62s）：过Edward肩看Arthur虚撩压上，Edward侧拨后仍被压住。\n镜头22（23.50s）：跟拍Edward斜后撤步，机位突然后退，攻方追距（接触 23.65）。\n镜头23（24.60s）：Arthur追近后旋身刺压，中景压缩放大压迫（接触 26.50）。\n镜头24（25.60s）：Edward低位死守，剑身发颤。\n镜头25（26.35s）：接触瞬间：Arthur旋身刺被Edward侧拨，雨幕被剑气压成一线（接触 26.50）。\n镜头26（26.95s）：Arthur冷笑特写，呼吸几乎不乱。\n镜头27（27.78s）：上撩变线压向中路（接触 28.90）。\n镜头28（28.72s）：贴身拍Edward兵刃被震开，人向后仰（接触 28.90）。\n镜头29（29.55s）：俯拍Edward脱手倒向右前，败者在雨里失声。\n镜头30（31.75s）：全景对峙：胜者独立，Henry退到右后，雨幕填满空白。\n镜头31（33.55s）：Henry所说：高俯拍冷眼注视，Edward重新站起。\n镜头32（34.55s）：Henry特写：她在画面边缘冷冷看着两个男人。\n镜头33（35.15s）：过Edward肩看Arthur侧拨Edward先手突刺（接触 35.35）。\n镜头34（37.10s）：长焦跟拍Edward翻滚脱开，机位突然后退（接触 37.45）。\n镜头35（37.95s）：俯拍Edward滚落定身，Henry在右缘再退一步。\n镜头36（38.45s）：Henry眼中颤动，手指按住短刀。\n镜头37（38.95s）：Arthur上撩追迫，镜头推近（接触 39.65）。\n镜头38（39.62s）：过Edward肩看Arthur上撩压顶，雨珠在刃口炸开。\n镜头39（40.72s）：俯拍Edward倒向画面右后侧，刀脱手落在泥水里。\n镜头40（41.15s）：Henry冷眼特写，没有一句解释。\n镜头41（42.25s）：镜头缓慢后拉：雨幕、倒地者与两个沉默的人，留白至结束。",
  "macro": "[场景]\ntype=plains\nweather=rain\ntime=day\nfog=0.3\nparticles=rain\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.12 dist=16 support=locked_off fov=46\n0.85: cut shot=MEDIUM subject=A az=-0.22 dist=5.4 support=locked_off fov=36\n1.75: cut shot=MEDIUM_CLOSE_UP subject=C az=0.28 dist=4.6 support=locked_off fov=35\n2.65: cut shot=WIDE subject=center az=0.05 dist=9.2 support=handheld az_end=-0.2 dist_end=10.1 dur=1.5 fov=40 moves=1\n4.05: cut shot=WIDE subject=center az=0.1 dist=9.2 support=handheld az_end=-0.18 dist_end=10.2 dur=1.6 fov=42 moves=1\n5.5: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off fov=34\n6.5: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.22 dist=4.2 support=handheld fov=32\n7.68: cut shot=MEDIUM subject=B az=0.18 dist=5.4 support=handheld az_end=-0.05 dist_end=5 dur=1.1 fov=35 moves=1\n8.35: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.18 dist=4 support=locked_off fov=32\n8.72: cut shot=HIGH_ANGLE subject=center az=0.12 dist=8.6 support=locked_off fov=36\n10.3: cut shot=MEDIUM_WIDE subject=A az=-0.28 dist=7 support=handheld az_end=0.15 dist_end=8.5 dur=1.4 fov=34 moves=1\n11.35: cut shot=MEDIUM subject=A az=0.2 dist=5.6 support=locked_off fov=34\n12.1: cut shot=OVER_SHOULDER subject=A over=B dist=4.5 support=locked_off fov=34\n12.98: cut shot=HIGH_ANGLE subject=B az=-0.15 dist=6.4 support=handheld fov=33\n14.2: cut shot=WIDE subject=center az=0.08 dist=10.6 support=locked_off fov=42\n17.65: cut shot=MEDIUM subject=C az=0.28 dist=5.2 support=locked_off fov=34\n18.45: cut shot=MEDIUM_WIDE subject=center az=-0.08 dist=8.4 support=handheld az_end=0.22 dist_end=6.8 dur=1.3 fov=40 moves=1\n19.7: cut shot=MEDIUM subject=A az=-0.2 dist=5.4 support=handheld fov=36\n20.72: cut shot=MEDIUM_CLOSE_UP subject=B az=0.22 dist=4.2 support=handheld fov=33\n21.55: cut shot=MEDIUM subject=A az=0.18 dist=5.8 support=handheld az_end=0.05 dist_end=5 dur=0.9 fov=34 moves=1\n22.62: cut shot=OVER_SHOULDER subject=A over=B dist=4.3 support=handheld fov=34\n23.5: cut shot=MEDIUM_WIDE subject=B az=-0.3 dist=7 support=handheld az_end=0.2 dist_end=8.4 dur=1.2 fov=34 moves=1\n24.6: cut shot=MEDIUM_WIDE subject=A az=0.16 dist=6 support=locked_off fov=35\n25.6: cut shot=MEDIUM subject=B az=-0.22 dist=5.4 support=handheld fov=33\n26.35: cut shot=MEDIUM_WIDE subject=center az=0.08 dist=6.6 support=handheld fov=34\n26.95: cut shot=CLOSE_UP subject=A az=0.2 dist=3.8 support=locked_off fov=32\n27.78: cut shot=MEDIUM_WIDE subject=center az=0.06 dist=7.6 support=handheld az_end=-0.18 dist_end=6.4 dur=1.1 fov=35 moves=1\n28.72: cut shot=MEDIUM subject=B az=-0.18 dist=5.2 support=handheld fov=34\n29.55: cut shot=HIGH_ANGLE subject=B az=0.1 dist=6.5 support=locked_off fov=33\n31.75: cut shot=WIDE subject=center az=0.12 dist=10.2 support=locked_off fov=40\n33.55: cut shot=HIGH_ANGLE subject=center az=0.15 dist=8.8 support=locked_off fov=37\n34.55: cut shot=MEDIUM_CLOSE_UP subject=C az=0.28 dist=4.8 support=locked_off fov=33\n35.15: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=handheld fov=34\n37.1: cut shot=MEDIUM_WIDE subject=B az=-0.3 dist=6.8 support=handheld az_end=0.22 dist_end=8.2 dur=1.3 fov=34 moves=1\n37.95: cut shot=HIGH_ANGLE subject=B az=0.1 dist=7 support=locked_off fov=33\n38.45: cut shot=CLOSE_UP subject=C az=0.25 dist=4.2 support=handheld fov=32\n38.95: cut shot=MEDIUM subject=A az=-0.22 dist=5.7 support=handheld az_end=0.12 dist_end=5 dur=1 fov=34 moves=1\n39.62: cut shot=OVER_SHOULDER subject=A over=B dist=4.2 support=locked_off fov=33\n40.72: cut shot=HIGH_ANGLE subject=B az=-0.1 dist=6.4 support=locked_off fov=33\n41.15: cut shot=CLOSE_UP subject=C az=0.22 dist=4.3 support=locked_off fov=32\n42.25: cut shot=WIDE subject=center az=0.1 dist=10.8 support=handheld az_end=-0.15 dist_end=12.8 dur=1.8 fov=42 moves=1\n\n[人物A]\nskin=hero pos=-0.85,0,0.05 garment=mc outfit=0\n0.2: draw_sword dur=1.8\n4.854: thrust_step nid=r01a dur=1.4 target=B\n6.8: sword_parry nid=r02d dur=2.5 target=B\n9.466: sweep_cut nid=r03a dur=1.8 target=B\n11.59: rising_swing nid=r04a dur=2 target=B\n19.104: thrust_step nid=r05a dur=1.4 target=B\n20.6975: feint_lash nid=r06a dur=1.75 target=B\n22.516: sweep_cut nid=r07a dur=1.8 target=B\n24.33: walk path=-0.85,15,0.05;0.25,15,0.25 speed=1.8 face_start=1.3877 face_end=1.3854\n25.012: spin_parry_thrust nid=r08a dur=2.4 target=B\n27.64: rising_swing nid=r09a dur=2 target=B\n34.57: deflect_side nid=r10d dur=1.2 target=B\n36.316: sweep_cut nid=r11a dur=1.8 target=B\n38.12: walk path=0.25,15,0.25;1.12,15,0.18 speed=3.4 face_start=1.491 face_end=1.4066\n38.39: rising_swing nid=r12a dur=2 target=B\n\n[人物B]\nskin=guard pos=0.8,0,-0.05 garment=mc outfit=0\n0.35: draw_sword dur=1.8\n4.944: low_stop nid=r01d dur=1.3 target=A\n6.686: overhead_swing nid=r02a dur=2.2 target=A\n9.9: retreat_dodge nid=r03d path=0.8,15,-0.05;1.95,15,0.3 dur=1 target=A face_start=-1.5103 face_end=-1.6598\n10.96: walk path=1.95,15,0.3;0.8,15,-0.05 speed=2.4 face_start=-1.6598 face_end=-1.5103\n11.85: blade_shatter nid=r04d dur=2 target=A\n13.86: stagger dur=0.8333 face=-1.15\n14.7933: lie_down dur=3.2 face=-1.15\n18.85: stand dur=0.25\n19.194: low_stop nid=r05d dur=1.3 target=A\n21.02: deflect_side nid=r06d dur=1.2 target=A\n22.95: retreat_dodge nid=r07d path=0.8,15,-0.05;1.85,15,0.55 dur=1 target=A face_start=-1.5103 face_end=-1.7539\n25.72: deflect_side nid=r08d dur=1.2 target=A\n27.9: blade_shatter nid=r09d dur=2 target=A\n30: stagger dur=0.8333 face=-1.65\n30.9333: lie_down dur=3.2 face=-1.65\n34.14: stand dur=0.25\n34.454: thrust_step nid=r10a dur=1.4 target=A\n36.33: roll_out nid=r11d path=1.85,15,0.55;2.75,15,0.45 dur=1.6 target=A face_start=-1.7561 face_end=-1.6506\n38.65: blade_shatter nid=r12d dur=2 target=A\n40.66: stagger dur=0.8333 face=-2.35\n41.5933: lie_down dur=3.2 face=-2.35\n\n[人物C]\nskin=villager pos=3.6,0,-2.7 garment=mc outfit=0 body=female\n0.9: draw_sword dur=1.8\n4: look_around dur=3 target=B\n8: walk path=3.6,15,-2.7;3.15,15,-3.1 speed=0.9 face_start=-0.8129 face_end=-0.6565\n17.1: walk path=3.15,15,-3.1;3.75,15,-2.7 speed=0.9 face_start=-0.6565 face_end=-0.8389\n23.9: walk path=3.75,15,-2.7;4.15,15,-3.15 speed=2 face_start=-0.5451 face_end=-0.5562\n24.3: stagger dur=0.8333 face=-1.2\n26: look_around dur=3 target=B\n33.3: walk path=4.15,15,-3.15;3.95,15,-3.5 speed=0.7 face_start=-0.5562 face_end=-0.4784\n38.8: walk path=3.95,15,-3.5;4.35,15,-3.75 speed=1.8 face_start=-0.2949 face_end=-0.364\n\n[字幕]\n0.7: 旁白 \"古门楼，雨下个不停。雨林里的事，各人有各人的说法。\" dur=1.8\n3.95: 证词一 \"樵夫所见：我只看见两个人在雨里缠斗。\" dur=1.55\n14.55: 樵夫 \"他倒下了……我吓得没敢再看。\" dur=1.5\n18.15: 证词二 \"Arthur所说：我同他斗了二十三合，他终究不是对手。\" dur=1.65\n31.2: Arthur \"他倒下时，眼睛还盯着我。\" dur=1.4 speakerId=A\n33.55: 证词三 \"Henry所说：他只看了我一眼，我就昏了过去。\" dur=1.55\n38.45: Henry \"我那时……只看得到他的眼睛。\" dur=0.9 speakerId=C\n43.7: 旁白 \"雨声盖住了一切。门楼下的故事，还没有完。\" dur=1.2\n\n[依赖]\nfrom=B@13.86 to=B@14.7933 on=onComplete delay=0.1\nfrom=B@30 to=B@30.9333 on=onComplete delay=0.1\nfrom=B@40.66 to=B@41.5933 on=onComplete delay=0.1\n\n[特效]\n5.75: spark pos=-0.039,17.05,0.001 id=fx_spark_1 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n8.05: spark pos=-0.011,17.05,-0.001 id=fx_spark_2 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n12.85: spark pos=-0.039,17.05,0.001 id=fx_spark_3 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n20: spark pos=-0.039,17.05,0.001 id=fx_spark_4 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n21.8: spark pos=-0.039,17.05,0.001 id=fx_spark_5 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n26.5: spark pos=1.042,17.05,0.399 id=fx_spark_6 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n28.9: spark pos=1.042,17.05,0.399 id=fx_spark_7 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n35.35: spark pos=1.057,17.05,0.401 id=fx_spark_8 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n39.65: spark pos=1.921,17.05,0.313 id=fx_spark_9 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n",
  "combatRelations": [
    {
      "id": "r01",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "low_stop",
      "attackNid": "r01a",
      "defenseNid": "r01d",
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
      "id": "r02",
      "attacker": "B",
      "defender": "A",
      "attackAction": "overhead_swing",
      "defenseAction": "sword_parry",
      "attackNid": "r02a",
      "defenseNid": "r02d",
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
          "distance": 2.95
        }
      ],
      "defenseShare": 0.76
    },
    {
      "id": "r03",
      "attacker": "A",
      "defender": "B",
      "attackAction": "sweep_cut",
      "defenseAction": "retreat_dodge",
      "attackNid": "r03a",
      "defenseNid": "r03d",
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
      "id": "r04",
      "attacker": "A",
      "defender": "B",
      "attackAction": "rising_swing",
      "defenseAction": "blade_shatter",
      "attackNid": "r04a",
      "defenseNid": "r04d",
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
          "dt": 0.74,
          "distance": 2.95
        }
      ],
      "defenseShare": 0.77
    },
    {
      "id": "r05",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "low_stop",
      "attackNid": "r05a",
      "defenseNid": "r05d",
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
      "defenseShare": 0.76
    },
    {
      "id": "r06",
      "attacker": "A",
      "defender": "B",
      "attackAction": "feint_lash",
      "defenseAction": "deflect_side",
      "attackNid": "r06a",
      "defenseNid": "r06d",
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
    },
    {
      "id": "r07",
      "attacker": "A",
      "defender": "B",
      "attackAction": "sweep_cut",
      "defenseAction": "retreat_dodge",
      "attackNid": "r07a",
      "defenseNid": "r07d",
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
      "id": "r08",
      "attacker": "A",
      "defender": "B",
      "attackAction": "spin_parry_thrust",
      "defenseAction": "deflect_side",
      "attackNid": "r08a",
      "defenseNid": "r08d",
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
      "defenseShare": 0.78
    },
    {
      "id": "r09",
      "attacker": "A",
      "defender": "B",
      "attackAction": "rising_swing",
      "defenseAction": "blade_shatter",
      "attackNid": "r09a",
      "defenseNid": "r09d",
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
          "dt": 0.74,
          "distance": 2.95
        }
      ],
      "defenseShare": 0.78
    },
    {
      "id": "r10",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "deflect_side",
      "attackNid": "r10a",
      "defenseNid": "r10d",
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
    },
    {
      "id": "r11",
      "attacker": "A",
      "defender": "B",
      "attackAction": "sweep_cut",
      "defenseAction": "roll_out",
      "attackNid": "r11a",
      "defenseNid": "r11d",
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
      "id": "r12",
      "attacker": "A",
      "defender": "B",
      "attackAction": "rising_swing",
      "defenseAction": "blade_shatter",
      "attackNid": "r12a",
      "defenseNid": "r12d",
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
          "dt": 0.74,
          "distance": 2.95
        }
      ],
      "defenseShare": 0.78
    }
  ],
  "name": "雨林三说",
  "description": "雨林三说：暴雨雨林中的三人三轨对决，按三段证词重演同一场决斗，出手顺序、距离、倒地方向与镜头语言各不相同，45 秒。"
};

export default rainGrove45;
