// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const snowPlatform35 = {
  "id": "snow_platform_35",
  "name": "雪夜月台",
  "description": "雪夜月台：雪夜旧站台的双人近身短兵对决，先礼后兵、月台边缘逼退与一击后静止倒落，35 秒双人武器攻防。",
  "duration": 35,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "雪夜旧站台",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "snowy_yard",
    "time": "night",
    "weather": "snow",
    "duration": 35
  },
  "characters": [
    {
      "id": "A",
      "name": "Arthur",
      "skin": "hero",
      "body": "female",
      "position": [
        -1.78,
        0,
        0.22
      ],
      "actions": [
        {
          "time": 1.7,
          "type": "draw_sword",
          "duration": 1.8
        },
        {
          "time": 4.02,
          "type": "walk",
          "path": [
            [
              -1.78,
              15,
              0.22
            ],
            [
              -0.78,
              15,
              0.22
            ]
          ],
          "speed": 1.429,
          "startFacing": 1.5708,
          "endFacing": 1.5708
        },
        {
          "time": 4.904,
          "type": "thrust_step",
          "nodeId": "gm01a",
          "duration": 1.4,
          "target": "B"
        },
        {
          "time": 7.7146,
          "type": "overhead_block",
          "nodeId": "gm02d",
          "duration": 1.2083,
          "target": "B"
        },
        {
          "time": 9.866,
          "type": "sweep_cut",
          "nodeId": "gm03a",
          "duration": 1.8,
          "target": "B"
        },
        {
          "time": 12.82,
          "type": "deflect_side",
          "nodeId": "gm04d",
          "duration": 1.2,
          "target": "B"
        },
        {
          "time": 15.084,
          "type": "wrist_flick",
          "nodeId": "gm05a",
          "duration": 1.2,
          "target": "B"
        },
        {
          "time": 18.1,
          "type": "dodge_weapon",
          "nodeId": "gm06d",
          "path": [
            [
              -0.78,
              15,
              0.22
            ],
            [
              -2.073,
              15,
              -1.743
            ]
          ],
          "duration": 1,
          "target": "B",
          "startFacing": 1.5708,
          "endFacing": 1.5708
        },
        {
          "time": 19.28,
          "type": "walk",
          "path": [
            [
              -2.073,
              15,
              -1.743
            ],
            [
              -0.78,
              15,
              0.22
            ]
          ],
          "speed": 2.448,
          "startFacing": 0.9747,
          "endFacing": 0.9747
        },
        {
          "time": 20.2668,
          "type": "flower_thrust",
          "nodeId": "gm07a",
          "duration": 2.8,
          "target": "B"
        },
        {
          "time": 23.5,
          "type": "sword_parry",
          "nodeId": "gm08d",
          "duration": 2.5,
          "target": "B"
        },
        {
          "time": 26.0475,
          "type": "feint_lash",
          "nodeId": "gm09a",
          "duration": 1.75,
          "target": "B"
        },
        {
          "time": 28.54,
          "type": "rising_swing",
          "nodeId": "gm10a",
          "duration": 2,
          "target": "B"
        },
        {
          "time": 30.74,
          "type": "walk",
          "path": [
            [
              -0.78,
              15,
              0.22
            ],
            [
              -3.35,
              15,
              0.8
            ]
          ],
          "speed": 1.711,
          "startFacing": 1.5708,
          "endFacing": 1.5708
        },
        {
          "time": 32.42,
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
      "skin": "wizard",
      "position": [
        1.82,
        0,
        0.22
      ],
      "actions": [
        {
          "time": 1.92,
          "type": "draw_sword",
          "duration": 1.8
        },
        {
          "time": 4.02,
          "type": "walk",
          "path": [
            [
              1.82,
              15,
              0.22
            ],
            [
              0.82,
              15,
              0.22
            ]
          ],
          "speed": 1.429,
          "startFacing": -1.5708,
          "endFacing": -1.5708
        },
        {
          "time": 4.55,
          "type": "sword_parry",
          "nodeId": "gm01d",
          "duration": 2.5,
          "target": "A"
        },
        {
          "time": 7.136,
          "type": "overhead_swing",
          "nodeId": "gm02a",
          "duration": 2.2,
          "target": "A"
        },
        {
          "time": 10.3,
          "type": "retreat_dodge",
          "nodeId": "gm03d",
          "path": [
            [
              0.82,
              15,
              0.22
            ],
            [
              2.726,
              15,
              0.45
            ]
          ],
          "duration": 1,
          "target": "A",
          "startFacing": -1.4326,
          "endFacing": -1.4326
        },
        {
          "time": 11.5,
          "type": "walk",
          "path": [
            [
              2.726,
              15,
              0.45
            ],
            [
              0.82,
              15,
              0.22
            ]
          ],
          "speed": 1.92,
          "startFacing": -1.6363,
          "endFacing": -1.6363
        },
        {
          "time": 12.704,
          "type": "thrust_step",
          "nodeId": "gm04a",
          "duration": 1.4,
          "target": "A"
        },
        {
          "time": 15.094,
          "type": "low_stop",
          "nodeId": "gm05d",
          "duration": 1.3,
          "target": "A"
        },
        {
          "time": 17.704,
          "type": "thrust_step",
          "nodeId": "gm06a",
          "duration": 1.4,
          "target": "A"
        },
        {
          "time": 21.232,
          "type": "brush_up",
          "nodeId": "gm07d",
          "duration": 1.2,
          "target": "A"
        },
        {
          "time": 23.6475,
          "type": "feint_lash",
          "nodeId": "gm08a",
          "duration": 1.75,
          "target": "A"
        },
        {
          "time": 26.45,
          "type": "retreat_dodge",
          "nodeId": "gm09d",
          "path": [
            [
              0.82,
              15,
              0.22
            ],
            [
              2.724,
              15,
              0.469
            ]
          ],
          "duration": 1,
          "target": "A",
          "startFacing": -1.4326,
          "endFacing": -1.4326
        },
        {
          "time": 27.55,
          "type": "walk",
          "path": [
            [
              2.724,
              15,
              0.469
            ],
            [
              0.82,
              15,
              0.22
            ]
          ],
          "speed": 2.021,
          "startFacing": -1.6417,
          "endFacing": -1.6417
        },
        {
          "time": 28.8,
          "type": "blade_shatter",
          "nodeId": "gm10d",
          "duration": 2,
          "target": "A"
        },
        {
          "time": 30.84,
          "type": "stagger",
          "duration": 0.8333
        },
        {
          "time": 31.7733,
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
      "azimuth": 0.1,
      "distance": 17,
      "fov": 50,
      "support": "locked_off"
    },
    {
      "time": 1.05,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.08,
      "distance": 11.5,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 1.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.04,
      "distance": 9,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 2.05,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.18,
      "distance": 5.4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 2.6,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": -0.1,
      "distance": 6.3,
      "fov": 42,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.04,
      "distanceEnd": 4.5,
      "duration": 1.9
    },
    {
      "time": 4.55,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.2,
      "distance": 3.7,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 5.15,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.5,
      "support": "locked_off"
    },
    {
      "time": 5.62,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.08,
      "distance": 6.8,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 6.35,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.22,
      "distance": 4,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 7.2,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.6,
      "support": "locked_off"
    },
    {
      "time": 7.9,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.16,
      "distance": 5,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 8.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.12,
      "distance": 6.4,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 9.2,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.26,
      "distance": 3.8,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 9.95,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.18,
      "distance": 6.2,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 10.3,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "B",
      "azimuth": 0.06,
      "distance": 8,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 11.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.22,
      "distance": 5.6,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 12.2,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.2,
      "distance": 6,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 12.95,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "locked_off"
    },
    {
      "time": 13.8,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.24,
      "distance": 3.9,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 14.7,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.1,
      "distance": 6,
      "fov": 44,
      "support": "locked_off"
    },
    {
      "time": 15.3,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": -0.24,
      "distance": 3.7,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 16.05,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.3,
      "support": "locked_off"
    },
    {
      "time": 16.8,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.14,
      "distance": 6.2,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 17.55,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": 0.18,
      "distance": 5.2,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 18.05,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "A",
      "azimuth": 0.08,
      "distance": 7.4,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 18.95,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.2,
      "distance": 6,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 19.75,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 5.4,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 20.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.24,
      "distance": 7.1,
      "fov": 44,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.04,
      "distanceEnd": 5,
      "duration": 0.95
    },
    {
      "time": 21.55,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.24,
      "distance": 3.9,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 22.15,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.2,
      "support": "locked_off"
    },
    {
      "time": 23.02,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.26,
      "distance": 3.9,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 23.58,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.4,
      "support": "locked_off"
    },
    {
      "time": 24.7,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 6.6,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 25.9,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.22,
      "distance": 3.8,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 26.45,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "B",
      "azimuth": -0.08,
      "distance": 8.2,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 27.15,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.16,
      "distance": 5.4,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 28.25,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": -0.22,
      "distance": 3.9,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 29.35,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.06,
      "distance": 7.8,
      "fov": 46,
      "support": "handheld"
    },
    {
      "time": 29.86,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.2,
      "support": "handheld"
    },
    {
      "time": 30.75,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.18,
      "distance": 4.9,
      "fov": 42,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.26,
      "distanceEnd": 8,
      "duration": 0.8
    },
    {
      "time": 31.55,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.16,
      "distance": 3.8,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 32.05,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.18,
      "distance": 5.6,
      "fov": 42,
      "support": "locked_off"
    },
    {
      "time": 33.15,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.08,
      "distance": 10.5,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 34.2,
      "type": "cut",
      "shotType": "EXTREME_WIDE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 16,
      "fov": 50,
      "support": "locked_off"
    }
  ],
  "subtitles": [
    {
      "time": 0.85,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "师兄，师父的东西，你该还了。",
      "duration": 1.65
    },
    {
      "time": 2.85,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "师门的东西，只交师门的人。",
      "duration": 1.55
    },
    {
      "time": 4.45,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "我已立誓。今日，只替师门收账。",
      "duration": 1.55
    },
    {
      "time": 6.2,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "那就看你，拿不拿得走。",
      "duration": 1.25
    },
    {
      "time": 11.35,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "你退什么？",
      "duration": 0.75
    },
    {
      "time": 13.85,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "退的是你。",
      "duration": 0.75
    },
    {
      "time": 17.05,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "这一刀，我替父亲问。",
      "duration": 1.25
    },
    {
      "time": 21.25,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "回头吧，师兄。",
      "duration": 1.05
    },
    {
      "time": 23.05,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "我回不了头。",
      "duration": 0.95
    },
    {
      "time": 27.15,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "挂印式，关隘在回头。",
      "duration": 1.25
    },
    {
      "time": 30.55,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "……师弟，师父当年……慢了半招。",
      "duration": 1.65
    },
    {
      "time": 32.45,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "不是慢了。是他留了你一条命。",
      "duration": 1.85
    }
  ],
  "dependencies": [
    {
      "fromChar": "B",
      "fromTime": 30.84,
      "toChar": "B",
      "toTime": 31.7733,
      "on": "onComplete",
      "delay": 0.1
    }
  ],
  "effects": [
    {
      "time": 5.8,
      "type": "spark",
      "position": [
        0.02,
        17.05,
        0.22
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
      "time": 8.5,
      "type": "spark",
      "position": [
        0.02,
        17.05,
        0.22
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
        0.02,
        17.05,
        0.22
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
      "time": 15.9,
      "type": "spark",
      "position": [
        0.02,
        17.05,
        0.22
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
      "time": 22,
      "type": "spark",
      "position": [
        0.02,
        17.05,
        0.22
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
      "time": 24.75,
      "type": "spark",
      "position": [
        0.02,
        17.05,
        0.22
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
      "time": 29.8,
      "type": "spark",
      "position": [
        0.02,
        17.05,
        0.22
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
      "id": "gm_rel_01",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "sword_parry",
      "attackTime": 4.904,
      "defenseTime": 4.55,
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
      "attackNid": "gm01a",
      "defenseNid": "gm01d"
    },
    {
      "id": "gm_rel_02",
      "attacker": "B",
      "defender": "A",
      "attackAction": "overhead_swing",
      "defenseAction": "overhead_block",
      "attackTime": 7.136,
      "defenseTime": 7.7146,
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
      "attackNid": "gm02a",
      "defenseNid": "gm02d"
    },
    {
      "id": "gm_rel_03",
      "attacker": "A",
      "defender": "B",
      "attackAction": "sweep_cut",
      "defenseAction": "retreat_dodge",
      "attackTime": 9.866,
      "defenseTime": 10.3,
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
      "attackNid": "gm03a",
      "defenseNid": "gm03d"
    },
    {
      "id": "gm_rel_04",
      "attacker": "B",
      "defender": "A",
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
      "attackNid": "gm04a",
      "defenseNid": "gm04d"
    },
    {
      "id": "gm_rel_05",
      "attacker": "A",
      "defender": "B",
      "attackAction": "wrist_flick",
      "defenseAction": "low_stop",
      "attackTime": 15.084,
      "defenseTime": 15.094,
      "contactDistance": 1.6,
      "defenseShare": 0.77,
      "distanceKeys": [
        {
          "dt": -0.806,
          "distance": 1.6
        },
        {
          "dt": -0.403,
          "distance": 2.6075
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
      "attackNid": "gm05a",
      "defenseNid": "gm05d"
    },
    {
      "id": "gm_rel_06",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "dodge_weapon",
      "attackTime": 17.704,
      "defenseTime": 18.1,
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
      "attackNid": "gm06a",
      "defenseNid": "gm06d"
    },
    {
      "id": "gm_rel_07",
      "attacker": "A",
      "defender": "B",
      "attackAction": "flower_thrust",
      "defenseAction": "brush_up",
      "attackTime": 20.2668,
      "defenseTime": 21.232,
      "contactDistance": 1.6,
      "defenseShare": 0.77,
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
      "attackNid": "gm07a",
      "defenseNid": "gm07d"
    },
    {
      "id": "gm_rel_08",
      "attacker": "B",
      "defender": "A",
      "attackAction": "feint_lash",
      "defenseAction": "sword_parry",
      "attackTime": 23.6475,
      "defenseTime": 23.5,
      "contactDistance": 1.6,
      "defenseShare": 0.77,
      "distanceKeys": [
        {
          "dt": -1.1025,
          "distance": 1.6
        },
        {
          "dt": -0.5512,
          "distance": 2.7
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.6475,
          "distance": 2.9
        }
      ],
      "attackNid": "gm08a",
      "defenseNid": "gm08d"
    },
    {
      "id": "gm_rel_09",
      "attacker": "A",
      "defender": "B",
      "attackAction": "feint_lash",
      "defenseAction": "retreat_dodge",
      "attackTime": 26.0475,
      "defenseTime": 26.45,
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
      "attackNid": "gm09a",
      "defenseNid": "gm09d"
    },
    {
      "id": "gm_rel_10",
      "attacker": "A",
      "defender": "B",
      "attackAction": "rising_swing",
      "defenseAction": "blade_shatter",
      "attackTime": 28.54,
      "defenseTime": 28.8,
      "contactDistance": 1.6,
      "defenseShare": 0.77,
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
          "distance": 2.9
        }
      ],
      "attackNid": "gm10a",
      "defenseNid": "gm10d"
    }
  ],
  "story": "大年三十的雪夜，月台空得只剩风声。灯柱下的雪已积了半尺，远处轨道被雪线吞没，站台尽头浮着一层白雾。Arthur立在月台左侧，黑衣落满雪，手按刀柄，没有拔。Edward从雪幕里走出来，脚步停在七步外，肩头同样落白。\n“师兄，师父的东西，你该还了。”Arthur的声音很轻，像怕惊动什么。“师门的东西，只交师门的人。”Edward没有看她。Arthur把围巾往下压了压：“我已立誓。今日，只替师门收账。”Edward终于抬眼：“那就看你，拿不拿得走。”\n两人隔着雪互相一礼，才缓缓拔刃。Arthur先动，踏步直刺；Edward横刃硬架，刃身相撞，雪片在两人之间炸开。Edward借势反手过顶劈落，Arthur横刃上封，两刃相抵，呼吸在冷空气里结成白雾。Arthur沉腕低扫，Edward撤步让开，靴底在雪面犁出两道沟痕；他退得急，却没有乱，横刃守住门户，把气喘匀。\n“你退什么？”“退的是你。”Edward踏步再刺，Arthur侧刃卸开，两刃贴着滑过；Arthur顺势贴身一挑，Edward低刃一截，火星在腰腹前炸亮。一触即分，两人各退半步，雪雾慢慢落定。Edward压低重心，踏步直刺，Arthur侧撤步闪开，脚尖在雪面一点，整个人滑出丈外，胸口起伏，旋即又踏雪返身。\n雪越落越密。Arthur抢入内圈，直取中线，Edward撩刃拨开；Edward上挑反撩，Arthur横刃硬封，两刃连续相撞，火星落入雪里即灭。Arthur低扫，Edward一步步退向月台边缘，身后已是悬空的雪夜；Arthur却不追，只在雪里站定：“回头吧，师兄。”“我回不了头。”\nEdward在边缘稳住脚跟，横刃再守。Arthur闭目一息，再睁眼时上步托刃，一线寒光自下而上撞开Edward门户——快过半拍，正是挂印式里那一下“回头”。Edward横刃崩碎，整个人跌进雪里，长刃脱手。他仰面喘息：“……师弟，师父当年……慢了半招。”Arthur垂刃立在灯下，隔了很久才说：“不是慢了。是他留了你一条命。”雪落无声，她收刃入鞘，月台重归寂静。",
  "storyboard": "【旧站台雪夜决战 · Arthur vs Edward（44镜）】\n镜头1（0s）：雪夜月台大远景：站台纵深没入风雪，两道人影隔雪相望｜锁定机位\n镜头2（1.05s）：月台全景：Arthur立左，Edward自雪幕右端停步，灯柱把两人影拉长｜锁定机位\n镜头3（1.55s）：灯柱下的月台：两人隔雪站定，谁也没有先动｜锁定机位\n镜头4（2.05s）：Arthur立在雪里，肩头落雪，先礼后兵，只抬手按刀｜手持微晃｜手持机位\n镜头5（2.6s）：缓慢推近Edward：风掀衣角，他垂眼不看Arthur｜手持微晃｜手持机位\n镜头6（4.55s）：Arthur拔刃出鞘半寸，雪光沿刃口亮起｜手持微晃｜手持机位\n镜头7（5.15s）：过Arthur肩看Edward：两人同时沉肩，呼吸在冷空气里结成白雾｜锁定机位\n镜头8（5.62s）：第一击：Arthur踏步直刺，Edward横刃硬架，雪面炸开一圈碎雪｜手持微晃｜手持机位\n镜头9（6.35s）：Edward虎口受力，肩头一沉，脚跟压进雪里｜锁定机位\n镜头10（7.2s）：Edward反手起势，过顶劈落｜锁定机位\n镜头11（7.9s）：低机位贴雪面：刀光压向Arthur眉前｜手持微晃｜手持机位\n镜头12（8.55s）：Arthur横刃上架，两刃相抵；雪片凝在刃背｜手持微晃｜手持机位\n镜头13（9.2s）：Arthur腕间一翻，低扫逼向Edward下盘｜锁定机位\n镜头14（9.95s）：Edward撤步让开低扫，靴底在月台雪面犁出两道痕｜手持微晃｜手持机位\n镜头15（10.3s）：跟拍Edward：后撤三步，Arthur不追，只在雪里调匀呼吸｜手持微晃｜手持机位\n镜头16（11.55s）：Arthur收刃立定，胸口起伏，留白半拍｜手持微晃｜手持机位\n镜头17（12.2s）：Edward踏步欺近，直刺Arthur中路｜手持微晃｜手持机位\n镜头18（12.95s）：Arthur侧刃卸开来势，刀身贴着Edward刃脊滑过｜锁定机位\n镜头19（13.8s）：Edward腕口一震，收势不退｜手持微晃｜手持机位\n镜头20（14.7s）：两人错刃分开半步，雪雾在中间慢慢落定｜锁定机位\n镜头21（15.3s）：Arthur贴身短打：沉腕一挑，刃尖点向Edward腕骨｜手持微晃｜手持机位\n镜头22（16.05s）：Edward低刃一截，两刃在腰腹前磕出火星｜锁定机位\n镜头23（16.8s）：贴身一触即分，两人各自退开半步｜手持微晃｜手持机位\n镜头24（17.55s）：Edward压低重心，虚划一刀再逼Arthur侧翼｜手持微晃｜手持机位\n镜头25（18.05s）：跟拍Arthur：侧撤步闪开，脚尖在雪面一点，整个人滑出丈外｜手持微晃｜手持机位\n镜头26（18.95s）：Arthur稳住身形，呼吸一顿，又踏雪返身｜手持微晃｜手持机位\n镜头27（19.75s）：Edward横刃守住门户，眼角盯着Arthur脚下｜手持微晃｜手持机位\n镜头28（20.55s）：Arthur身法忽快：绕外门抢入内圈，刃光贴着Edward臂侧掠过｜手持微晃｜手持机位\n镜头29（21.55s）：Arthur抢入内圈，Edward撩刃拨开；呼吸在刃口间一顿｜手持微晃｜手持机位\n镜头30（22.15s）：Arthur抢入中线直取膻中，Edward撩刃拨开｜锁定机位\n镜头31（23.02s）：Edward上挑反撩的余势未尽，Arthur横刃硬封｜手持微晃｜手持机位\n镜头32（23.58s）：过Arthur肩：Edward虚晃一刀再斩，Arthur沉腕封住中线｜锁定机位\n镜头33（24.7s）：两刃在胸前撞出一串火星，雪雾被刃风逼开｜手持微晃｜手持机位\n镜头34（25.9s）：Arthur沉肩换势，低扫逼Edward退向月台边｜手持微晃｜手持机位\n镜头35（26.45s）：跟拍Edward：再退三步，身后已是月台边缘；Arthur停步不追｜手持微晃｜手持机位\n镜头36（27.15s）：Edward在雪里稳住脚跟，深吸一口气，重新横刃｜手持微晃｜手持机位\n镜头37（28.25s）：Arthur立在灯影下闭目一息，再睁眼时刀势已起｜锁定机位\n镜头38（29.35s）：Arthur上步托刃，一线寒光自下而上撞向Edward门户｜手持微晃｜手持机位\n镜头39（29.86s）：回风式：这一托快过半拍，Edward横刃崩碎，整个人向后跌出｜手持微晃｜手持机位\n镜头40（30.75s）：Edward重重落在雪里，长刃脱手，胸口急促起伏｜手持微晃｜手持机位\n镜头41（31.55s）：Edward踉跄着跪进雪里，长刃脱手，呼吸在冷空气里散成白雾｜手持微晃｜手持机位\n镜头42（32.05s）：Arthur立在原地，刃尖垂向雪面，呼吸极轻｜锁定机位\n镜头43（33.15s）：Edward躺倒雪中，Arthur收刃入鞘，月台重归寂静｜锁定机位\n镜头44（34.2s）：雪夜远景：一人独立，一人倒落，风雪掩去来路｜锁定机位",
  "macro": "[场景]\ntype=snowy_yard\nweather=snow\ntime=night\nduration=35\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.1 dist=17 support=locked_off fov=50\n1.05: cut shot=WIDE subject=center az=-0.08 dist=11.5 support=locked_off fov=46\n1.55: cut shot=MEDIUM_WIDE subject=center az=0.04 dist=9 support=locked_off fov=46\n2.05: cut shot=MEDIUM subject=A az=-0.18 dist=5.4 support=handheld fov=42\n2.6: cut shot=MEDIUM subject=B az=-0.1 dist=6.3 support=handheld az_end=0.04 dist_end=4.5 dur=1.9 fov=42 moves=1\n4.55: cut shot=MEDIUM_CLOSE_UP subject=A az=0.2 dist=3.7 support=handheld fov=40\n5.15: cut shot=OVER_SHOULDER subject=B over=A dist=4.5 support=locked_off\n5.62: cut shot=MEDIUM_WIDE subject=center az=0.08 dist=6.8 support=handheld fov=44\n6.35: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.22 dist=4 support=locked_off fov=40\n7.2: cut shot=OVER_SHOULDER subject=A over=B dist=4.6 support=locked_off\n7.9: cut shot=LOW_ANGLE subject=B az=0.16 dist=5 support=handheld fov=40\n8.55: cut shot=MEDIUM_WIDE subject=center az=-0.12 dist=6.4 support=handheld fov=44\n9.2: cut shot=MEDIUM_CLOSE_UP subject=A az=0.26 dist=3.8 support=locked_off fov=40\n9.95: cut shot=MEDIUM_WIDE subject=B az=-0.18 dist=6.2 support=handheld fov=44\n10.3: cut shot=WIDE subject=B az=0.06 dist=8 support=handheld relation=follows fov=45\n11.55: cut shot=MEDIUM_WIDE subject=A az=0.22 dist=5.6 support=handheld fov=42\n12.2: cut shot=MEDIUM_WIDE subject=B az=-0.2 dist=6 support=handheld fov=44\n12.95: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off\n13.8: cut shot=MEDIUM_CLOSE_UP subject=B az=0.24 dist=3.9 support=handheld fov=40\n14.7: cut shot=MEDIUM_WIDE subject=center az=0.1 dist=6 support=locked_off fov=44\n15.3: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.24 dist=3.7 support=handheld fov=40\n16.05: cut shot=OVER_SHOULDER subject=B over=A dist=4.3 support=locked_off\n16.8: cut shot=MEDIUM_WIDE subject=center az=-0.14 dist=6.2 support=handheld fov=44\n17.55: cut shot=MEDIUM subject=B az=0.18 dist=5.2 support=handheld fov=42\n18.05: cut shot=WIDE subject=A az=0.08 dist=7.4 support=handheld relation=follows fov=45\n18.95: cut shot=MEDIUM_WIDE subject=A az=-0.2 dist=6 support=handheld fov=44\n19.75: cut shot=MEDIUM subject=B az=0.22 dist=5.4 support=handheld fov=44\n20.55: cut shot=MEDIUM_WIDE subject=A az=0.24 dist=7.1 support=handheld az_end=-0.04 dist_end=5 dur=0.95 fov=44 moves=1\n21.55: cut shot=MEDIUM_CLOSE_UP subject=B az=0.24 dist=3.9 support=handheld fov=40\n22.15: cut shot=OVER_SHOULDER subject=B over=A dist=4.2 support=locked_off\n23.02: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.26 dist=3.9 support=handheld fov=40\n23.58: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off\n24.7: cut shot=MEDIUM_WIDE subject=center az=0.12 dist=6.6 support=handheld fov=44\n25.9: cut shot=MEDIUM_CLOSE_UP subject=A az=0.22 dist=3.8 support=handheld fov=40\n26.45: cut shot=WIDE subject=B az=-0.08 dist=8.2 support=handheld relation=follows fov=45\n27.15: cut shot=MEDIUM_WIDE subject=B az=0.16 dist=5.4 support=handheld fov=44\n28.25: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.22 dist=3.9 support=locked_off fov=40\n29.35: cut shot=WIDE subject=center az=0.06 dist=7.8 support=handheld fov=46\n29.86: cut shot=OVER_SHOULDER subject=A over=B dist=4.2 support=handheld\n30.75: cut shot=MEDIUM_WIDE subject=B az=0.18 dist=4.9 support=handheld az_end=0.26 dist_end=8 dur=0.8 fov=42 moves=1\n31.55: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.16 dist=3.8 support=handheld fov=40\n32.05: cut shot=MEDIUM subject=A az=-0.18 dist=5.6 support=locked_off fov=42\n33.15: cut shot=WIDE subject=center az=0.08 dist=10.5 support=locked_off fov=46\n34.2: cut shot=EXTREME_WIDE subject=center az=0.12 dist=16 support=locked_off fov=50\n\n[人物A]\nskin=hero pos=-1.78,0,0.22 garment=mc outfit=0 body=female\n1.7: draw_sword dur=1.8\n4.02: walk path=-1.78,15,0.22;-0.78,15,0.22 speed=1.429 face_start=1.5708 face_end=1.5708\n4.904: thrust_step nid=gm01a dur=1.4 target=B\n7.7146: overhead_block nid=gm02d dur=1.2083 target=B\n9.866: sweep_cut nid=gm03a dur=1.8 target=B\n12.82: deflect_side nid=gm04d dur=1.2 target=B\n15.084: wrist_flick nid=gm05a dur=1.2 target=B\n18.1: dodge_weapon nid=gm06d path=-0.78,15,0.22;-2.073,15,-1.743 dur=1 target=B face_start=1.5708 face_end=1.5708\n19.28: walk path=-2.073,15,-1.743;-0.78,15,0.22 speed=2.448 face_start=0.9747 face_end=0.9747\n20.2668: flower_thrust nid=gm07a dur=2.8 target=B\n23.5: sword_parry nid=gm08d dur=2.5 target=B\n26.0475: feint_lash nid=gm09a dur=1.75 target=B\n28.54: rising_swing nid=gm10a dur=2 target=B\n30.74: walk path=-0.78,15,0.22;-3.35,15,0.8 speed=1.711 face_start=1.5708 face_end=1.5708\n32.42: sheathe_sword dur=2\n\n[人物B]\nskin=wizard pos=1.82,0,0.22 garment=mc outfit=0\n1.92: draw_sword dur=1.8\n4.02: walk path=1.82,15,0.22;0.82,15,0.22 speed=1.429 face_start=-1.5708 face_end=-1.5708\n4.55: sword_parry nid=gm01d dur=2.5 target=A\n7.136: overhead_swing nid=gm02a dur=2.2 target=A\n10.3: retreat_dodge nid=gm03d path=0.82,15,0.22;2.726,15,0.45 dur=1 target=A face_start=-1.4326 face_end=-1.4326\n11.5: walk path=2.726,15,0.45;0.82,15,0.22 speed=1.92 face_start=-1.6363 face_end=-1.6363\n12.704: thrust_step nid=gm04a dur=1.4 target=A\n15.094: low_stop nid=gm05d dur=1.3 target=A\n17.704: thrust_step nid=gm06a dur=1.4 target=A\n21.232: brush_up nid=gm07d dur=1.2 target=A\n23.6475: feint_lash nid=gm08a dur=1.75 target=A\n26.45: retreat_dodge nid=gm09d path=0.82,15,0.22;2.724,15,0.469 dur=1 target=A face_start=-1.4326 face_end=-1.4326\n27.55: walk path=2.724,15,0.469;0.82,15,0.22 speed=2.021 face_start=-1.6417 face_end=-1.6417\n28.8: blade_shatter nid=gm10d dur=2 target=A\n30.84: stagger dur=0.8333\n31.7733: lie_down dur=3.2\n\n[字幕]\n0.85: Arthur \"师兄，师父的东西，你该还了。\" dur=1.65 speakerId=A\n2.85: Edward \"师门的东西，只交师门的人。\" dur=1.55 speakerId=B\n4.45: Arthur \"我已立誓。今日，只替师门收账。\" dur=1.55 speakerId=A\n6.2: Edward \"那就看你，拿不拿得走。\" dur=1.25 speakerId=B\n11.35: Arthur \"你退什么？\" dur=0.75 speakerId=A\n13.85: Edward \"退的是你。\" dur=0.75 speakerId=B\n17.05: Arthur \"这一刀，我替父亲问。\" dur=1.25 speakerId=A\n21.25: Arthur \"回头吧，师兄。\" dur=1.05 speakerId=A\n23.05: Edward \"我回不了头。\" dur=0.95 speakerId=B\n27.15: Arthur \"挂印式，关隘在回头。\" dur=1.25 speakerId=A\n30.55: Edward \"……师弟，师父当年……慢了半招。\" dur=1.65 speakerId=B\n32.45: Arthur \"不是慢了。是他留了你一条命。\" dur=1.85 speakerId=A\n\n[依赖]\nfrom=B@30.84 to=B@31.7733 on=onComplete delay=0.1\n\n[特效]\n5.8: spark pos=0.02,17.05,0.22 id=fx_spark_1 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n8.5: spark pos=0.02,17.05,0.22 id=fx_spark_2 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n13.6: spark pos=0.02,17.05,0.22 id=fx_spark_3 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n15.9: spark pos=0.02,17.05,0.22 id=fx_spark_4 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n22: spark pos=0.02,17.05,0.22 id=fx_spark_5 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n24.75: spark pos=0.02,17.05,0.22 id=fx_spark_6 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n29.8: spark pos=0.02,17.05,0.22 id=fx_spark_7 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n"
};

export default snowPlatform35;
