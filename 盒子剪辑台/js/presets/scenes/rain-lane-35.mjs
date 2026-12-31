// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const rainLane35 = {
  "id": "rain_lane_35",
  "name": "雨巷迫战",
  "description": "雨巷迫战：雨夜窄巷的双人近身短兵决战，湿石后撤与侧闪、贴脸手持与锁定侧移、崩刀后静止倒落，35 秒双人武器攻防。",
  "duration": 35,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "雨夜窄巷与院落",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "village",
    "time": "night",
    "weather": "rain",
    "duration": 35
  },
  "characters": [
    {
      "id": "A",
      "name": "Arthur",
      "skin": "hero",
      "position": [
        2.35,
        0,
        0.4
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
              2.35,
              15,
              0.4
            ],
            [
              3.35,
              15,
              0.4
            ]
          ],
          "speed": 1.429,
          "startFacing": 1.5708,
          "endFacing": 1.5708
        },
        {
          "time": 4.784,
          "type": "wrist_flick",
          "nodeId": "lx01a",
          "duration": 1.2,
          "target": "B"
        },
        {
          "time": 6.65,
          "type": "sword_parry",
          "nodeId": "lx02d",
          "duration": 2.5,
          "target": "B"
        },
        {
          "time": 9.466,
          "type": "sweep_cut",
          "nodeId": "lx03a",
          "duration": 1.8,
          "target": "B"
        },
        {
          "time": 12.6146,
          "type": "overhead_block",
          "nodeId": "lx04d",
          "duration": 1.2083,
          "target": "B"
        },
        {
          "time": 14.666,
          "type": "sweep_cut",
          "nodeId": "lx05a",
          "duration": 1.8,
          "target": "B"
        },
        {
          "time": 16.95,
          "type": "sword_parry",
          "nodeId": "lx06d",
          "duration": 2.5,
          "target": "B"
        },
        {
          "time": 20.3,
          "type": "dodge_weapon",
          "nodeId": "lx07d",
          "path": [
            [
              3.35,
              15,
              0.4
            ],
            [
              2.057,
              15,
              -1.563
            ]
          ],
          "duration": 1,
          "target": "B",
          "startFacing": 1.5708,
          "endFacing": 1.5708
        },
        {
          "time": 21.45,
          "type": "walk",
          "path": [
            [
              2.057,
              15,
              -1.563
            ],
            [
              3.35,
              15,
              0.4
            ]
          ],
          "speed": 2.399,
          "startFacing": 0.9746,
          "endFacing": 0.9746
        },
        {
          "time": 22.836,
          "type": "overhead_swing",
          "nodeId": "lx08a",
          "duration": 2.2,
          "target": "B"
        },
        {
          "time": 25.8975,
          "type": "feint_lash",
          "nodeId": "lx09a",
          "duration": 1.75,
          "target": "B"
        },
        {
          "time": 28.54,
          "type": "rising_swing",
          "nodeId": "lx10a",
          "duration": 2,
          "target": "B"
        },
        {
          "time": 30.74,
          "type": "walk",
          "path": [
            [
              3.35,
              15,
              0.4
            ],
            [
              1.95,
              15,
              0.55
            ]
          ],
          "speed": 1.564,
          "startFacing": 1.5708,
          "endFacing": 1.5708
        },
        {
          "time": 32,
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
        5.95,
        0,
        0.4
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
              5.95,
              15,
              0.4
            ],
            [
              4.95,
              15,
              0.4
            ]
          ],
          "speed": 1.429,
          "startFacing": -1.5708,
          "endFacing": -1.5708
        },
        {
          "time": 4.794,
          "type": "low_stop",
          "nodeId": "lx01d",
          "duration": 1.3,
          "target": "A"
        },
        {
          "time": 7.004,
          "type": "thrust_step",
          "nodeId": "lx02a",
          "duration": 1.4,
          "target": "A"
        },
        {
          "time": 9.9,
          "type": "retreat_dodge",
          "nodeId": "lx03d",
          "path": [
            [
              4.95,
              15,
              0.4
            ],
            [
              6.864,
              15,
              0.553
            ]
          ],
          "duration": 1,
          "target": "A",
          "startFacing": -1.5208,
          "endFacing": -1.5208
        },
        {
          "time": 11.05,
          "type": "walk",
          "path": [
            [
              6.864,
              15,
              0.553
            ],
            [
              4.95,
              15,
              0.4
            ]
          ],
          "speed": 2.4,
          "startFacing": -1.6143,
          "endFacing": -1.6143
        },
        {
          "time": 12.036,
          "type": "overhead_swing",
          "nodeId": "lx04a",
          "duration": 2.2,
          "target": "A"
        },
        {
          "time": 14.994,
          "type": "low_stop",
          "nodeId": "lx05d",
          "duration": 1.3,
          "target": "A"
        },
        {
          "time": 17.0975,
          "type": "feint_lash",
          "nodeId": "lx06a",
          "duration": 1.75,
          "target": "A"
        },
        {
          "time": 19.904,
          "type": "thrust_step",
          "nodeId": "lx07a",
          "duration": 1.4,
          "target": "A"
        },
        {
          "time": 22.95,
          "type": "sword_parry",
          "nodeId": "lx08d",
          "duration": 2.5,
          "target": "A"
        },
        {
          "time": 26.3,
          "type": "retreat_dodge",
          "nodeId": "lx09d",
          "path": [
            [
              4.95,
              15,
              0.4
            ],
            [
              6.864,
              15,
              0.553
            ]
          ],
          "duration": 1,
          "target": "A",
          "startFacing": -1.5208,
          "endFacing": -1.5208
        },
        {
          "time": 27.45,
          "type": "walk",
          "path": [
            [
              6.864,
              15,
              0.553
            ],
            [
              4.95,
              15,
              0.4
            ]
          ],
          "speed": 2.4,
          "startFacing": -1.6143,
          "endFacing": -1.6143
        },
        {
          "time": 28.8,
          "type": "blade_shatter",
          "nodeId": "lx10d",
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
      "distance": 16.8,
      "fov": 48,
      "support": "locked_off"
    },
    {
      "time": 1.05,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.06,
      "distance": 11.2,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 1.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.03,
      "distance": 8.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 2.05,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.16,
      "distance": 5.4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 2.55,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": -0.1,
      "distance": 6.2,
      "fov": 42,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.05,
      "distanceEnd": 4.6,
      "duration": 1.8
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
      "time": 5.68,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.08,
      "distance": 6.6,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 6.35,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.22,
      "distance": 3.9,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 7.15,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.5,
      "support": "locked_off"
    },
    {
      "time": 7.85,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.16,
      "distance": 4.9,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 8.45,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.1,
      "distance": 6.3,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 9.15,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.24,
      "distance": 3.8,
      "fov": 40,
      "support": "locked_off"
    },
    {
      "time": 9.85,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.16,
      "distance": 6.1,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 10.3,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "B",
      "azimuth": 0.05,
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
      "azimuth": 0.2,
      "distance": 5.6,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 12.25,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": -0.18,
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
      "time": 13.85,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 3.9,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 14.7,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.08,
      "distance": 6,
      "fov": 44,
      "support": "locked_off"
    },
    {
      "time": 15.35,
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
      "time": 16.85,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.12,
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
      "time": 18.15,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "A",
      "azimuth": 0.06,
      "distance": 7.6,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 18.95,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.18,
      "distance": 5.9,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 19.75,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": 0.2,
      "distance": 5.4,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 20.5,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "A",
      "azimuth": 0.08,
      "distance": 7.5,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 21.5,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.2,
      "distance": 6,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 22.2,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 5.4,
      "fov": 44,
      "support": "handheld"
    },
    {
      "time": 23,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": 0.22,
      "distance": 7,
      "fov": 44,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.04,
      "distanceEnd": 5.2,
      "duration": 0.9
    },
    {
      "time": 23.95,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.2,
      "support": "locked_off"
    },
    {
      "time": 24.65,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.26,
      "distance": 3.9,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 25.45,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.22,
      "distance": 3.8,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 26.1,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "B",
      "azimuth": -0.08,
      "distance": 8,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 26.55,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 4,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 26.95,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.16,
      "distance": 5.3,
      "fov": 42,
      "support": "locked_off"
    },
    {
      "time": 27.35,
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
      "time": 29,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.06,
      "distance": 7.8,
      "fov": 46,
      "support": "handheld"
    },
    {
      "time": 29.72,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.2,
      "support": "handheld"
    },
    {
      "time": 30.5,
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
      "time": 31.4,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": -0.16,
      "distance": 3.8,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 32.1,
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
      "distance": 10.4,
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
      "text": "旧案的刀我收了，你的账，今夜也该清了。",
      "duration": 1.65
    },
    {
      "time": 2.85,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "一个小吏，也配来问官府的账？",
      "duration": 1.55
    },
    {
      "time": 4.45,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "你卖的是同僚的命，我讨的是他们的债。",
      "duration": 1.55
    },
    {
      "time": 6.08,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "雨夜路滑，先倒的未必是我。",
      "duration": 1.2
    },
    {
      "time": 11.05,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "这一巷的血，该你偿。",
      "duration": 1.25
    },
    {
      "time": 13.55,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "旧巷的火还没熄，你护得住谁？",
      "duration": 1.4
    },
    {
      "time": 17.5,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "职责我认；你的命，我今天也要收。",
      "duration": 1.4
    },
    {
      "time": 21.55,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "禁军的刀，终究只是别人的刀。",
      "duration": 1.35
    },
    {
      "time": 24.55,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "刀是我自己的。今夜只问私义。",
      "duration": 1.45
    },
    {
      "time": 27.55,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "雨停之前，你走不出这条巷子。",
      "duration": 1.25
    },
    {
      "time": 30.55,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "……原来你早就不肯低头。",
      "duration": 1.5
    },
    {
      "time": 32.35,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "你欠的，今夜都清了。",
      "duration": 1.7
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
      "time": 5.6,
      "type": "spark",
      "position": [
        4.15,
        17.05,
        0.4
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
      "time": 7.9,
      "type": "spark",
      "position": [
        4.15,
        17.05,
        0.4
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
      "time": 13.4,
      "type": "spark",
      "position": [
        4.15,
        17.05,
        0.4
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
      "time": 15.8,
      "type": "spark",
      "position": [
        4.15,
        17.05,
        0.4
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
      "time": 18.2,
      "type": "spark",
      "position": [
        4.15,
        17.05,
        0.4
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
      "time": 24.2,
      "type": "spark",
      "position": [
        4.15,
        17.05,
        0.4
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
        4.15,
        17.05,
        0.4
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
      "id": "lx_rel_01",
      "attacker": "A",
      "defender": "B",
      "attackAction": "wrist_flick",
      "defenseAction": "low_stop",
      "attackTime": 4.784,
      "defenseTime": 4.794,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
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
      "attackNid": "lx01a",
      "defenseNid": "lx01d"
    },
    {
      "id": "lx_rel_02",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "sword_parry",
      "attackTime": 7.004,
      "defenseTime": 6.65,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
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
      "attackNid": "lx02a",
      "defenseNid": "lx02d"
    },
    {
      "id": "lx_rel_03",
      "attacker": "A",
      "defender": "B",
      "attackAction": "sweep_cut",
      "defenseAction": "retreat_dodge",
      "attackTime": 9.466,
      "defenseTime": 9.9,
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
      "attackNid": "lx03a",
      "defenseNid": "lx03d"
    },
    {
      "id": "lx_rel_04",
      "attacker": "B",
      "defender": "A",
      "attackAction": "overhead_swing",
      "defenseAction": "overhead_block",
      "attackTime": 12.036,
      "defenseTime": 12.6146,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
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
      "attackNid": "lx04a",
      "defenseNid": "lx04d"
    },
    {
      "id": "lx_rel_05",
      "attacker": "A",
      "defender": "B",
      "attackAction": "sweep_cut",
      "defenseAction": "low_stop",
      "attackTime": 14.666,
      "defenseTime": 14.994,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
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
          "dt": 0.494,
          "distance": 2.9
        }
      ],
      "attackNid": "lx05a",
      "defenseNid": "lx05d"
    },
    {
      "id": "lx_rel_06",
      "attacker": "B",
      "defender": "A",
      "attackAction": "feint_lash",
      "defenseAction": "sword_parry",
      "attackTime": 17.0975,
      "defenseTime": 16.95,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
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
      "attackNid": "lx06a",
      "defenseNid": "lx06d"
    },
    {
      "id": "lx_rel_07",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "dodge_weapon",
      "attackTime": 19.904,
      "defenseTime": 20.3,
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
      "attackNid": "lx07a",
      "defenseNid": "lx07d"
    },
    {
      "id": "lx_rel_08",
      "attacker": "A",
      "defender": "B",
      "attackAction": "overhead_swing",
      "defenseAction": "sword_parry",
      "attackTime": 22.836,
      "defenseTime": 22.95,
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
          "dt": 0.836,
          "distance": 2.9
        }
      ],
      "attackNid": "lx08a",
      "defenseNid": "lx08d"
    },
    {
      "id": "lx_rel_09",
      "attacker": "A",
      "defender": "B",
      "attackAction": "feint_lash",
      "defenseAction": "retreat_dodge",
      "attackTime": 25.8975,
      "defenseTime": 26.3,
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
      "attackNid": "lx09a",
      "defenseNid": "lx09d"
    },
    {
      "id": "lx_rel_10",
      "attacker": "A",
      "defender": "B",
      "attackAction": "rising_swing",
      "defenseAction": "blade_shatter",
      "attackTime": 28.54,
      "defenseTime": 28.8,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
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
      "attackNid": "lx10a",
      "defenseNid": "lx10d"
    }
  ],
  "story": "雨下了一整夜，窄巷里的青石早被泡得发亮。巷口不知谁家檐下还亮着一团火，火光落在积水里，被雨线一遍遍切碎。Arthur立在巷子左侧，刀未出鞘，雨水顺着他的旧袍下摆往下滴。Edward从巷子另一头走来，收伞，停在水洼对面，眼神像看一个不该出现在这里的死人。\n“旧案的刀我收了，你的账，今夜也该清了。”“一个小吏，也配来问官府的账？”Arthur把刀柄握紧：“你卖的是同僚的命，我讨的是他们的债。”Edward冷笑：“雨夜路滑，先倒的未必是我。”\n两人几乎同时拔刀。Arthur先沉腕下点，Edward低刃一截，火星落进水里滋地灭了。Edward踏步直刺，Arthur横刀硬封，刃锋在雨幕里撞出一声闷响；Arthur反手横斩，Edward撤步滑开，靴底在湿石上犁出水痕。Arthur不追，只在雨里调匀呼吸。\nEdward重新踏水逼近，反手抡刀过顶；Arthur横刀上架，两刃相抵又各自滑开。两人错刃分开半步，Arthur沉肩低扫，Edward低刃截住，火星在水洼上方炸亮。一触即分，Edward虚晃一刀再逼侧翼，Arthur横刀守住中线，脚下一滑又立刻站稳。\n“这一巷的血，该你偿。”“旧巷的火还没熄，你护得住谁？”“职责我认；你的命，我今天也要收。”Edward踏步直刺，Arthur侧身滑步闪出丈外，在湿石上稳住身形，回身重新面对巷口。Edward横刀守门：“禁军的刀，终究只是别人的刀。”Arthur答：“刀是我自己的。今夜只问私义。”\nArthur抢上一步，双手举刀过顶，Edward横刀硬架；两刃相抵，Edward肩头一沉，脚跟压进水里。Arthur沉腕变势，虚点一刀再撩向下盘，Edward一步步退到巷尾雨幕前：“雨停之前，你走不出这条巷子。”Arthur闭目一息，再睁眼时上步反撩——一线寒光自下而上撞开Edward门户。Edward横刀崩碎，整个人跌进水里，长刀脱手：“……原来你早就不肯低头。”Arthur垂刃立在灯影与雨线之间：“你欠的，今夜都清了。”雨声填满窄巷，他收刀入鞘，巷口火光在积水里轻轻晃了一下。",
  "storyboard": "【雨夜窄巷决战 · Arthur vs Edward（46镜）】\n镜头1（0s）：雨夜窄巷大远景：积水反着巷口火光，两道人影堵住巷子两端｜锁定机位\n镜头2（1.05s）：窄巷全景：Arthur立在青石路左，Edward自雨幕右端收伞停步｜锁定机位\n镜头3（1.55s）：雨水沿瓦檐成线落下，两人隔着一汪水洼谁也没先动｜锁定机位\n镜头4（2.05s）：Arthur半身：雨水顺着刀脊往下淌，他只把刀柄握紧｜手持微晃｜手持机位\n镜头5（2.55s）：缓慢推近Edward：他抬手抹去脸上雨水，眼里没有退意｜手持微晃｜手持机位\n镜头6（4.55s）：Arthur拔刀半寸，冷光切开雨线｜手持微晃｜手持机位\n镜头7（5.15s）：过Arthur肩看Edward：两人同时沉肩，雨点砸在刀面上｜锁定机位\n镜头8（5.68s）：试探第一刀：Arthur沉腕下点，Edward低刃一截，火星落入积水｜手持微晃｜手持机位\n镜头9（6.35s）：Edward横刃护住门户，袖口被雨打透｜手持微晃｜手持机位\n镜头10（7.15s）：过Arthur肩：Edward踏步直刺，雨幕被刀风撕开｜锁定机位\n镜头11（7.85s）：低机位贴湿石：刀锋压向Arthur胸口｜手持微晃｜手持机位\n镜头12（8.45s）：Arthur横刀硬封，两刃在水洼上方磕出一串火星｜手持微晃｜手持机位\n镜头13（9.15s）：Arthur手腕一压，反手横斩逼向Edward腰侧｜锁定机位\n镜头14（9.85s）：Edward撤步让开，靴底在湿石上滑出一道水痕｜手持微晃｜手持机位\n镜头15（10.3s）：跟拍Edward：他一路退到巷壁边，Arthur不追，只把刀压低｜手持微晃｜手持机位\n镜头16（11.55s）：Arthur立在雨里调匀呼吸，水珠沿下颌滴落｜手持微晃｜手持机位\n镜头17（12.25s）：Edward重新踏水逼近，反手抡刀过顶｜手持微晃｜手持机位\n镜头18（12.95s）：Arthur横刀上架，架住Edward过顶一劈｜锁定机位\n镜头19（13.85s）：Edward刀势被架住，收势不退，雨水从刀尖连成线｜手持微晃｜手持机位\n镜头20（14.7s）：两人错刃分开半步，水洼里两道倒影晃了一下｜锁定机位\n镜头21（15.35s）：Arthur沉肩贴身：低扫横斩，刀光贴着水面掠过｜手持微晃｜手持机位\n镜头22（16.05s）：Edward低刃截住，两刃在腰腹前撞出火星｜锁定机位\n镜头23（16.85s）：一触即分，两人各自退开半步，雨雾在中间落定｜手持微晃｜手持机位\n镜头24（17.55s）：Edward压低重心，虚晃一刀再逼Arthur侧翼｜手持微晃｜手持机位\n镜头25（18.15s）：Arthur横刀守住中线，脚下一滑又立刻站稳｜手持微晃｜手持机位\n镜头26（18.95s）：Arthur收势立定，雨水顺着眉心滴下，他不眨眼｜手持微晃｜手持机位\n镜头27（19.75s）：Edward眼角盯着Arthur脚下，刀尖在雨里轻轻一点｜手持微晃｜手持机位\n镜头28（20.5s）：跟拍Arthur：Edward踏步直刺，Arthur侧身滑步闪出丈外｜手持微晃｜手持机位\n镜头29（21.5s）：Arthur在湿石上稳住身形，回身重新面对巷口｜手持微晃｜手持机位\n镜头30（22.2s）：Edward横刀守门，雨水沿着刀背汇成细线｜手持微晃｜手持机位\n镜头31（23s）：Arthur抢上一步，双手举刀过顶；镜头随他缓慢推近｜手持微晃｜手持机位\n镜头32（23.95s）：Arthur过顶劈落，Edward横刀硬架｜锁定机位\n镜头33（24.65s）：两刃相抵，Edward肩头一沉，脚跟压进水里｜手持微晃｜手持机位\n镜头34（25.45s）：Arthur沉腕变势，虚点一刀再撩向Edward下盘｜手持微晃｜手持机位\n镜头35（26.1s）：跟拍Edward：他再退三步，身后已是巷尾的雨幕｜手持微晃｜手持机位\n镜头36（26.55s）：Edward在雨里后撤，靴底踩碎水洼里那点火光｜手持微晃｜手持机位\n镜头37（26.95s）：Arthur收势站定，刀尖垂向水面，雨线从刃口不断线｜锁定机位\n镜头38（27.35s）：Edward在巷尾稳住脚跟，深吸一口气，重新横刀｜手持微晃｜手持机位\n镜头39（28.25s）：Arthur立在灯影与雨线之间，闭目一息，再睁眼时刀势已起｜锁定机位\n镜头40（29s）：Arthur上步反撩，一线寒光自下而上撞向Edward门户｜手持微晃｜手持机位\n镜头41（29.72s）：反撩快过半拍，Edward横刀崩碎，整个人向后跌进雨里｜手持微晃｜手持机位\n镜头42（30.5s）：Edward重重跌坐在水洼里，长刀脱手，雨水溅起一片｜手持微晃｜手持机位\n镜头43（31.4s）：Edward踉跄着跪倒在雨里，胸口急促起伏｜手持微晃｜手持机位\n镜头44（32.1s）：Arthur立在原地，刃尖垂向积水，呼吸极轻｜锁定机位\n镜头45（33.15s）：Edward倒在巷尾雨水中，Arthur收刀入鞘，窄巷只剩雨声｜锁定机位\n镜头46（34.2s）：雨夜远景：一人独立，一人倒落，巷口火光被雨线切碎｜锁定机位",
  "macro": "[场景]\ntype=village\nweather=rain\ntime=night\nduration=35\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.1 dist=16.8 support=locked_off fov=48\n1.05: cut shot=WIDE subject=center az=-0.06 dist=11.2 support=locked_off fov=46\n1.55: cut shot=MEDIUM_WIDE subject=center az=0.03 dist=8.8 support=locked_off fov=45\n2.05: cut shot=MEDIUM subject=A az=-0.16 dist=5.4 support=handheld fov=42\n2.55: cut shot=MEDIUM subject=B az=-0.1 dist=6.2 support=handheld az_end=0.05 dist_end=4.6 dur=1.8 fov=42 moves=1\n4.55: cut shot=MEDIUM_CLOSE_UP subject=A az=0.2 dist=3.7 support=handheld fov=40\n5.15: cut shot=OVER_SHOULDER subject=B over=A dist=4.5 support=locked_off\n5.68: cut shot=MEDIUM_WIDE subject=center az=0.08 dist=6.6 support=handheld fov=44\n6.35: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.22 dist=3.9 support=handheld fov=40\n7.15: cut shot=OVER_SHOULDER subject=A over=B dist=4.5 support=locked_off\n7.85: cut shot=LOW_ANGLE subject=B az=0.16 dist=4.9 support=handheld fov=40\n8.45: cut shot=MEDIUM_WIDE subject=center az=-0.1 dist=6.3 support=handheld fov=44\n9.15: cut shot=MEDIUM_CLOSE_UP subject=A az=0.24 dist=3.8 support=locked_off fov=40\n9.85: cut shot=MEDIUM_WIDE subject=B az=-0.16 dist=6.1 support=handheld fov=44\n10.3: cut shot=WIDE subject=B az=0.05 dist=8 support=handheld relation=follows fov=45\n11.55: cut shot=MEDIUM_WIDE subject=A az=0.2 dist=5.6 support=handheld fov=42\n12.25: cut shot=MEDIUM_WIDE subject=B az=-0.18 dist=6 support=handheld fov=44\n12.95: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=locked_off\n13.85: cut shot=MEDIUM_CLOSE_UP subject=B az=0.22 dist=3.9 support=handheld fov=40\n14.7: cut shot=MEDIUM_WIDE subject=center az=0.08 dist=6 support=locked_off fov=44\n15.35: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.24 dist=3.7 support=handheld fov=40\n16.05: cut shot=OVER_SHOULDER subject=B over=A dist=4.3 support=locked_off\n16.85: cut shot=MEDIUM_WIDE subject=center az=-0.12 dist=6.2 support=handheld fov=44\n17.55: cut shot=MEDIUM subject=B az=0.18 dist=5.2 support=handheld fov=42\n18.15: cut shot=WIDE subject=A az=0.06 dist=7.6 support=handheld fov=45\n18.95: cut shot=MEDIUM_WIDE subject=A az=-0.18 dist=5.9 support=handheld fov=44\n19.75: cut shot=MEDIUM subject=B az=0.2 dist=5.4 support=handheld fov=42\n20.5: cut shot=WIDE subject=A az=0.08 dist=7.5 support=handheld relation=follows fov=45\n21.5: cut shot=MEDIUM_WIDE subject=A az=-0.2 dist=6 support=handheld fov=44\n22.2: cut shot=MEDIUM subject=B az=0.22 dist=5.4 support=handheld fov=44\n23: cut shot=MEDIUM_WIDE subject=A az=0.22 dist=7 support=handheld az_end=0.04 dist_end=5.2 dur=0.9 fov=44 moves=1\n23.95: cut shot=OVER_SHOULDER subject=B over=A dist=4.2 support=locked_off\n24.65: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.26 dist=3.9 support=handheld fov=40\n25.45: cut shot=MEDIUM_CLOSE_UP subject=A az=0.22 dist=3.8 support=handheld fov=40\n26.1: cut shot=WIDE subject=B az=-0.08 dist=8 support=handheld relation=follows fov=45\n26.55: cut shot=MEDIUM_CLOSE_UP subject=B az=0.22 dist=4 support=handheld fov=40\n26.95: cut shot=MEDIUM subject=A az=-0.16 dist=5.3 support=locked_off fov=42\n27.35: cut shot=MEDIUM_WIDE subject=B az=0.16 dist=5.4 support=handheld fov=44\n28.25: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.22 dist=3.9 support=locked_off fov=40\n29: cut shot=WIDE subject=center az=0.06 dist=7.8 support=handheld fov=46\n29.72: cut shot=OVER_SHOULDER subject=A over=B dist=4.2 support=handheld\n30.5: cut shot=MEDIUM_WIDE subject=B az=0.18 dist=4.9 support=handheld az_end=0.26 dist_end=8 dur=0.8 fov=42 moves=1\n31.4: cut shot=MEDIUM_CLOSE_UP subject=B az=-0.16 dist=3.8 support=handheld fov=40\n32.1: cut shot=MEDIUM subject=A az=-0.18 dist=5.6 support=locked_off fov=42\n33.15: cut shot=WIDE subject=center az=0.08 dist=10.4 support=locked_off fov=46\n34.2: cut shot=EXTREME_WIDE subject=center az=0.12 dist=16 support=locked_off fov=50\n\n[人物A]\nskin=hero pos=2.35,0,0.4 garment=mc outfit=0\n1.7: draw_sword dur=1.8\n4.02: walk path=2.35,15,0.4;3.35,15,0.4 speed=1.429 face_start=1.5708 face_end=1.5708\n4.784: wrist_flick nid=lx01a dur=1.2 target=B\n6.65: sword_parry nid=lx02d dur=2.5 target=B\n9.466: sweep_cut nid=lx03a dur=1.8 target=B\n12.6146: overhead_block nid=lx04d dur=1.2083 target=B\n14.666: sweep_cut nid=lx05a dur=1.8 target=B\n16.95: sword_parry nid=lx06d dur=2.5 target=B\n20.3: dodge_weapon nid=lx07d path=3.35,15,0.4;2.057,15,-1.563 dur=1 target=B face_start=1.5708 face_end=1.5708\n21.45: walk path=2.057,15,-1.563;3.35,15,0.4 speed=2.399 face_start=0.9746 face_end=0.9746\n22.836: overhead_swing nid=lx08a dur=2.2 target=B\n25.8975: feint_lash nid=lx09a dur=1.75 target=B\n28.54: rising_swing nid=lx10a dur=2 target=B\n30.74: walk path=3.35,15,0.4;1.95,15,0.55 speed=1.564 face_start=1.5708 face_end=1.5708\n32: sheathe_sword dur=2\n\n[人物B]\nskin=wizard pos=5.95,0,0.4 garment=mc outfit=0\n1.92: draw_sword dur=1.8\n4.02: walk path=5.95,15,0.4;4.95,15,0.4 speed=1.429 face_start=-1.5708 face_end=-1.5708\n4.794: low_stop nid=lx01d dur=1.3 target=A\n7.004: thrust_step nid=lx02a dur=1.4 target=A\n9.9: retreat_dodge nid=lx03d path=4.95,15,0.4;6.864,15,0.553 dur=1 target=A face_start=-1.5208 face_end=-1.5208\n11.05: walk path=6.864,15,0.553;4.95,15,0.4 speed=2.4 face_start=-1.6143 face_end=-1.6143\n12.036: overhead_swing nid=lx04a dur=2.2 target=A\n14.994: low_stop nid=lx05d dur=1.3 target=A\n17.0975: feint_lash nid=lx06a dur=1.75 target=A\n19.904: thrust_step nid=lx07a dur=1.4 target=A\n22.95: sword_parry nid=lx08d dur=2.5 target=A\n26.3: retreat_dodge nid=lx09d path=4.95,15,0.4;6.864,15,0.553 dur=1 target=A face_start=-1.5208 face_end=-1.5208\n27.45: walk path=6.864,15,0.553;4.95,15,0.4 speed=2.4 face_start=-1.6143 face_end=-1.6143\n28.8: blade_shatter nid=lx10d dur=2 target=A\n30.84: stagger dur=0.8333\n31.7733: lie_down dur=3.2\n\n[字幕]\n0.85: Arthur \"旧案的刀我收了，你的账，今夜也该清了。\" dur=1.65 speakerId=A\n2.85: Edward \"一个小吏，也配来问官府的账？\" dur=1.55 speakerId=B\n4.45: Arthur \"你卖的是同僚的命，我讨的是他们的债。\" dur=1.55 speakerId=A\n6.08: Edward \"雨夜路滑，先倒的未必是我。\" dur=1.2 speakerId=B\n11.05: Arthur \"这一巷的血，该你偿。\" dur=1.25 speakerId=A\n13.55: Edward \"旧巷的火还没熄，你护得住谁？\" dur=1.4 speakerId=B\n17.5: Arthur \"职责我认；你的命，我今天也要收。\" dur=1.4 speakerId=A\n21.55: Edward \"禁军的刀，终究只是别人的刀。\" dur=1.35 speakerId=B\n24.55: Arthur \"刀是我自己的。今夜只问私义。\" dur=1.45 speakerId=A\n27.55: Edward \"雨停之前，你走不出这条巷子。\" dur=1.25 speakerId=B\n30.55: Edward \"……原来你早就不肯低头。\" dur=1.5 speakerId=B\n32.35: Arthur \"你欠的，今夜都清了。\" dur=1.7 speakerId=A\n\n[依赖]\nfrom=B@30.84 to=B@31.7733 on=onComplete delay=0.1\n\n[特效]\n5.6: spark pos=4.15,17.05,0.4 id=fx_spark_1 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n7.9: spark pos=4.15,17.05,0.4 id=fx_spark_2 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n13.4: spark pos=4.15,17.05,0.4 id=fx_spark_3 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n15.8: spark pos=4.15,17.05,0.4 id=fx_spark_4 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n18.2: spark pos=4.15,17.05,0.4 id=fx_spark_5 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n24.2: spark pos=4.15,17.05,0.4 id=fx_spark_6 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n29.8: spark pos=4.15,17.05,0.4 id=fx_spark_7 count=36 size=0.06 speed=6 spread=2.2 life=0.45 gravity=-4 burst=1\n"
};

export default rainLane35;
