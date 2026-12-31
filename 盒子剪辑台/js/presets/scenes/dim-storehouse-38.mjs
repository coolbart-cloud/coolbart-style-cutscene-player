// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const dimStorehouse38 = {
  "id": "dim_storehouse_38",
  "name": "暗仓静斗",
  "description": "暗仓静斗：低照度暗仓内的双人克制决斗，背对背对白与静默后极简六拍交锋，短兵对长刀，38 秒双人武器攻防。",
  "duration": 38,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "低照度暗仓",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "interior",
    "time": "night",
    "fog": 0.18,
    "particles": "dust",
    "duration": 38
  },
  "characters": [
    {
      "id": "A",
      "name": "Arthur",
      "role": "剑士",
      "skin": "hero",
      "position": [
        -0.55,
        0,
        0
      ],
      "actions": [
        {
          "time": 0.4,
          "type": "walk",
          "path": [
            [
              -0.55,
              15,
              0
            ],
            [
              -0.81,
              15,
              0
            ]
          ],
          "speed": 1.2,
          "startFacing": 1.5708,
          "endFacing": 1.5708
        },
        {
          "time": 6.05,
          "type": "talk",
          "duration": 1.1,
          "facing": 1.5708
        },
        {
          "time": 8.35,
          "type": "draw_sword",
          "duration": 1.8,
          "facing": 1.5708
        },
        {
          "time": 11.3148,
          "type": "overhead_block",
          "duration": 1.208,
          "target": "B",
          "nodeId": "w01d"
        },
        {
          "time": 12.5728,
          "type": "walk",
          "path": [
            [
              -0.81,
              15,
              0
            ],
            [
              -0.69,
              15,
              -0.17
            ]
          ],
          "speed": 1.2,
          "startFacing": 1.3746,
          "endFacing": 1.2569
        },
        {
          "time": 15.304,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "B",
          "nodeId": "w02a"
        },
        {
          "time": 16.754,
          "type": "walk",
          "path": [
            [
              -0.69,
              15,
              -0.17
            ],
            [
              -0.626,
              15,
              0.216
            ]
          ],
          "speed": 1.2,
          "startFacing": 1.5745,
          "endFacing": 1.8152
        },
        {
          "time": 19.08,
          "type": "roll_out",
          "nodeId": "w03d",
          "path": [
            [
              -0.626,
              15,
              0.216
            ],
            [
              -1.634,
              15,
              2.283
            ]
          ],
          "duration": 1.6,
          "target": "B",
          "startFacing": 1.8152,
          "endFacing": 2.3322
        },
        {
          "time": 20.73,
          "type": "walk",
          "path": [
            [
              -1.634,
              15,
              2.283
            ],
            [
              -1.052,
              15,
              1.15
            ]
          ],
          "speed": 1.2,
          "startFacing": 2.0865,
          "endFacing": 1.6406
        },
        {
          "time": 23.604,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "B",
          "nodeId": "w04a"
        },
        {
          "time": 25.054,
          "type": "walk",
          "path": [
            [
              -1.052,
              15,
              1.15
            ],
            [
              -0.114,
              15,
              1.553
            ]
          ],
          "speed": 1.2,
          "startFacing": 1.2429,
          "endFacing": 1.292
        },
        {
          "time": 27.65,
          "type": "sword_parry",
          "duration": 2.5,
          "target": "B",
          "nodeId": "w05d"
        },
        {
          "time": 30.2,
          "type": "walk",
          "path": [
            [
              -0.114,
              15,
              1.553
            ],
            [
              0.05,
              15,
              1.496
            ]
          ],
          "speed": 1.2,
          "startFacing": 1.1554,
          "endFacing": 1.0823
        },
        {
          "time": 33.604,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "B",
          "nodeId": "w06a"
        },
        {
          "time": 35.18,
          "type": "sheathe_sword",
          "duration": 2,
          "facing": 1.0823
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
        0.55,
        0,
        0
      ],
      "actions": [
        {
          "time": 3.95,
          "type": "talk",
          "duration": 2,
          "facing": 1.5708
        },
        {
          "time": 7.2,
          "type": "talk",
          "duration": 1.2,
          "facing": 1.5708
        },
        {
          "time": 8.47,
          "type": "walk",
          "path": [
            [
              0.55,
              15,
              0
            ],
            [
              0.81,
              15,
              0
            ]
          ],
          "speed": 1.2,
          "startFacing": -1.5708,
          "endFacing": -1.5708
        },
        {
          "time": 8.84,
          "type": "draw_sword",
          "duration": 1.8,
          "facing": -1.5708
        },
        {
          "time": 10.736,
          "type": "overhead_swing",
          "duration": 2.2,
          "target": "A",
          "nodeId": "w01a"
        },
        {
          "time": 12.986,
          "type": "walk",
          "path": [
            [
              0.81,
              15,
              0
            ],
            [
              0.85,
              15,
              0.33
            ]
          ],
          "speed": 1.2,
          "startFacing": -1.6836,
          "endFacing": -1.8847
        },
        {
          "time": 15.42,
          "type": "deflect_side",
          "duration": 1.2,
          "target": "A",
          "nodeId": "w02d"
        },
        {
          "time": 16.67,
          "type": "walk",
          "path": [
            [
              0.85,
              15,
              0.33
            ],
            [
              0.946,
              15,
              -0.176
            ]
          ],
          "speed": 1.2,
          "startFacing": -1.6479,
          "endFacing": -1.3264
        },
        {
          "time": 19.066,
          "type": "sweep_cut",
          "duration": 1.8,
          "target": "A",
          "nodeId": "w03a"
        },
        {
          "time": 20.916,
          "type": "walk",
          "path": [
            [
              0.946,
              15,
              -0.176
            ],
            [
              0.564,
              15,
              1.037
            ]
          ],
          "speed": 1.2,
          "startFacing": -0.9849,
          "endFacing": -1.501
        },
        {
          "time": 23.8,
          "type": "retreat_dodge",
          "nodeId": "w04d",
          "path": [
            [
              0.564,
              15,
              1.037
            ],
            [
              2.222,
              15,
              2.242
            ]
          ],
          "duration": 1,
          "target": "A",
          "startFacing": -1.501,
          "endFacing": -1.8927
        },
        {
          "time": 24.85,
          "type": "walk",
          "path": [
            [
              2.222,
              15,
              2.242
            ],
            [
              1.444,
              15,
              1.999
            ]
          ],
          "speed": 1.2,
          "startFacing": -1.8576,
          "endFacing": -1.8496
        },
        {
          "time": 27.288,
          "type": "cloud_hew",
          "duration": 2.6,
          "target": "A",
          "nodeId": "w05a"
        },
        {
          "time": 29.988,
          "type": "stagger",
          "duration": 0.8333
        },
        {
          "time": 30.9013,
          "type": "kneel_cough",
          "duration": 1.5
        },
        {
          "time": 32.4913,
          "type": "stand",
          "duration": 0.25,
          "facing": -1.9171
        },
        {
          "time": 32.7913,
          "type": "walk",
          "path": [
            [
              1.444,
              15,
              1.999
            ],
            [
              1.48,
              15,
              2.256
            ]
          ],
          "speed": 1.2,
          "startFacing": -1.9171,
          "endFacing": -2.0593
        },
        {
          "time": 33.694,
          "type": "low_stop",
          "duration": 1.3,
          "target": "A",
          "nodeId": "w06d"
        },
        {
          "time": 35.09,
          "type": "stagger",
          "duration": 0.8333
        },
        {
          "time": 36.03,
          "type": "kneel_cough",
          "duration": 1.5,
          "facing": -2.0593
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
      "distance": 15,
      "fov": 50,
      "support": "locked_off"
    },
    {
      "time": 1.15,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.28,
      "distance": 8.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 2.1,
      "type": "cut",
      "shotType": "PROFILE",
      "subject": "A",
      "azimuth": -0.42,
      "distance": 4,
      "fov": 38,
      "support": "handheld",
      "anchor": "head"
    },
    {
      "time": 3.95,
      "type": "cut",
      "shotType": "PROFILE",
      "subject": "B",
      "azimuth": 0.42,
      "distance": 4,
      "fov": 38,
      "support": "handheld",
      "anchor": "head"
    },
    {
      "time": 5.95,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": -0.3,
      "distance": 3.9,
      "fov": 38,
      "support": "handheld"
    },
    {
      "time": 7.1,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.3,
      "distance": 3.9,
      "fov": 38,
      "support": "locked_off"
    },
    {
      "time": 8.45,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 5.2,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 8.95,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.24,
      "distance": 7.6,
      "fov": 45,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.12,
      "distanceEnd": 7,
      "duration": 1.8
    },
    {
      "time": 10.95,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.3,
      "support": "handheld"
    },
    {
      "time": 11.8,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.3,
      "support": "handheld",
      "anchor": "right_hand",
      "relation": "follows"
    },
    {
      "time": 12.78,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.16,
      "distance": 7.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 13.65,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": 0.26,
      "distance": 5.2,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 14.62,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.2,
      "distance": 9.8,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 15.45,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.3,
      "support": "handheld"
    },
    {
      "time": 16.12,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 4,
      "support": "handheld",
      "anchor": "right_hand"
    },
    {
      "time": 16.88,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.14,
      "distance": 7.5,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 17.75,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": -0.28,
      "distance": 5.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 18.52,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 4.2,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 19.82,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.2,
      "distance": 7.2,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 20.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.26,
      "distance": 7.5,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 21.72,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.22,
      "distance": 10,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 22.55,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "A",
      "azimuth": -0.18,
      "distance": 5,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 23.65,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.3,
      "support": "handheld"
    },
    {
      "time": 24.72,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.3,
      "distance": 7.8,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 25.6,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "A",
      "azimuth": -0.22,
      "distance": 5.2,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 26.45,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.18,
      "distance": 9.8,
      "fov": 46,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.08,
      "distanceEnd": 9,
      "duration": 0.85
    },
    {
      "time": 27.4,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "B",
      "over": "A",
      "distance": 4.2,
      "support": "handheld"
    },
    {
      "time": 28.58,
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
      "time": 29.88,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": 0.24,
      "distance": 3.9,
      "fov": 38,
      "support": "handheld"
    },
    {
      "time": 30.75,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.28,
      "distance": 6.4,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 31.7,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "B",
      "azimuth": 0.22,
      "distance": 5.4,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 32.55,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "A",
      "azimuth": -0.26,
      "distance": 3.6,
      "fov": 36,
      "support": "handheld",
      "anchor": "head"
    },
    {
      "time": 33.42,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 7,
      "fov": 45,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.03,
      "distanceEnd": 6.4,
      "duration": 1.1
    },
    {
      "time": 34.35,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "A",
      "over": "B",
      "distance": 4.3,
      "support": "handheld",
      "anchor": "right_hand"
    },
    {
      "time": 35.18,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.14,
      "distance": 7.8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 36.1,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "B",
      "azimuth": 0.26,
      "distance": 4,
      "fov": 38,
      "support": "locked_off"
    },
    {
      "time": 36.55,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "A",
      "azimuth": -0.24,
      "distance": 3.6,
      "fov": 36,
      "support": "handheld",
      "anchor": "head"
    },
    {
      "time": 37,
      "type": "cut",
      "shotType": "EXTREME_WIDE",
      "subject": "center",
      "azimuth": 0.16,
      "distance": 15.5,
      "fov": 50,
      "support": "locked_off"
    }
  ],
  "subtitles": [
    {
      "time": 0.45,
      "speaker": "旁白",
      "speakerId": "A",
      "text": "乱世，穷困的浪人被派去处决旧友；两人都理解彼此的处境。",
      "duration": 3.2
    },
    {
      "time": 3.95,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "我逃了一辈子，只想过几天安稳日子。",
      "duration": 2
    },
    {
      "time": 6.05,
      "speaker": "Arthur",
      "speakerId": "A",
      "text": "我也有家要养，不能死在这里。",
      "duration": 1.1
    },
    {
      "time": 7.2,
      "speaker": "Edward",
      "speakerId": "B",
      "text": "你我都一样。",
      "duration": 1.2
    },
    {
      "time": 36.35,
      "speaker": "旁白",
      "speakerId": "A",
      "text": "刀落，暗仓重归寂静。",
      "duration": 1.3
    }
  ],
  "dependencies": [],
  "effects": [
    {
      "time": 12.1,
      "type": "spark",
      "position": [
        0.01,
        17.05,
        0
      ],
      "id": "fx_spark_1",
      "count": 30,
      "size": 0.05,
      "speed": 5.5,
      "spread": 2,
      "life": 0.4,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 16.2,
      "type": "spark",
      "position": [
        0.08,
        17.05,
        0.08
      ],
      "id": "fx_spark_2",
      "count": 30,
      "size": 0.05,
      "speed": 5.5,
      "spread": 2,
      "life": 0.4,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 28.9,
      "type": "spark",
      "position": [
        0.67,
        17.05,
        1.78
      ],
      "id": "fx_spark_3",
      "count": 30,
      "size": 0.05,
      "speed": 5.5,
      "spread": 2,
      "life": 0.4,
      "gravity": -4,
      "burst": true
    },
    {
      "time": 34.5,
      "type": "spark",
      "position": [
        0.76,
        17.05,
        1.87
      ],
      "id": "fx_spark_4",
      "count": 30,
      "size": 0.05,
      "speed": 5.5,
      "spread": 2,
      "life": 0.4,
      "gravity": -4,
      "burst": true
    }
  ],
  "combatRelations": [
    {
      "id": "twilight_rel_01",
      "attacker": "B",
      "defender": "A",
      "attackAction": "overhead_swing",
      "defenseAction": "overhead_block",
      "attackTime": 10.736,
      "defenseTime": 11.3148,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
      "distanceKeys": [
        {
          "dt": -0.7,
          "distance": 1.6
        },
        {
          "dt": -0.35,
          "distance": 2.582
        },
        {
          "dt": 0,
          "distance": 1.6
        },
        {
          "dt": 0.4228,
          "distance": 2.868
        }
      ],
      "attackNid": "w01a",
      "defenseNid": "w01d"
    },
    {
      "id": "twilight_rel_02",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "deflect_side",
      "attackTime": 15.304,
      "defenseTime": 15.42,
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
          "dt": 0.42,
          "distance": 2.86
        }
      ],
      "attackNid": "w02a",
      "defenseNid": "w02d"
    },
    {
      "id": "twilight_rel_03",
      "attacker": "B",
      "defender": "A",
      "attackAction": "sweep_cut",
      "defenseAction": "roll_out",
      "attackTime": 19.066,
      "defenseTime": 19.08,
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
      "attackNid": "w03a",
      "defenseNid": "w03d"
    },
    {
      "id": "twilight_rel_04",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "retreat_dodge",
      "attackTime": 23.604,
      "defenseTime": 23.8,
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
      "attackNid": "w04a",
      "defenseNid": "w04d"
    },
    {
      "id": "twilight_rel_05",
      "attacker": "B",
      "defender": "A",
      "attackAction": "cloud_hew",
      "defenseAction": "sword_parry",
      "attackTime": 27.288,
      "defenseTime": 27.65,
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
      "attackNid": "w05a",
      "defenseNid": "w05d"
    },
    {
      "id": "twilight_rel_06",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "low_stop",
      "attackTime": 33.604,
      "defenseTime": 33.694,
      "contactDistance": 1.6,
      "defenseShare": 0.78,
      "distanceKeys": [
        {
          "dt": -0.56,
          "distance": 1.6
        },
        {
          "dt": -0.28,
          "distance": 2.608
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
      "attackNid": "w06a",
      "defenseNid": "w06d"
    }
  ],
  "story": "乱世，穷困的浪人Arthur被主命派去处决旧友Edward。暗仓里只从门缝漏进一道灰白天光，两个人都背对着背，先听见彼此的呼吸。\n\n“我逃了一辈子，只想过几天安稳日子。”“我也有家要养，不能死在这里。”“你我都一样。”Edward的长刀在暗处泛着冷光；Arthur手中只有一柄短兵。\n\nEdward先动，长刀过顶劈下；Arthur横短兵硬架，火星在黑暗里一闪。Arthur贴身踏步刺入，Edward侧刀转开；长刀横扫，Arthur就势翻滚出刀圈。\n\nArthur立刻又贴回去，一记近身短刺逼得Edward后撤半步。Edward被逼出火气，双手举起长刀重劈；Arthur横短兵硬架，被压得臂膀发颤，却半步不退。\n\nEdward喘息、踉跄、单膝跪地咳嗽，撑刀再起。Arthur等他站定，才沉肩一记近身短刺；Edward下截已慢，刀光贴着肋侧掠过，整个人向后踉跄。\n\nArthur收短兵，Edward跪撑在暗处咳嗽。门缝天光落在两人之间，谁都明白，这场处决没有赢家。",
  "storyboard": "【暗仓决战 · Arthur vs Edward · WP46 序列03 镜头分镜（38镜）】\n镜头1（0.00s）：暗仓大远景：门缝天光、木箱与仓库深处对峙的两人｜锁定机位\n镜头2（1.15s）：两人中全景，侧逆光勾出人物轮廓｜锁定机位\n镜头3（2.10s）：Arthur背对背侧影｜面部锚点｜手持微晃\n镜头4（3.95s）：Edward背对背侧影｜面部锚点｜手持微晃\n镜头5（5.95s）：Arthur中近景｜手持微晃\n镜头6（7.10s）：Edward中近景｜锁定机位\n镜头7（8.45s）：低角度Edward：长刀/短兵与人物轮廓｜手持微晃\n镜头8（8.95s）：两人中全景，侧逆光勾出人物轮廓｜缓慢横移｜手持微晃\n镜头9（10.95s）：越Arthur肩拍Edward｜手持微晃\n镜头10（11.80s）：越Edward肩拍Arthur｜手/兵刃锚点插入·跟拍｜手持微晃\n镜头11（12.78s）：两人中全景，侧逆光勾出人物轮廓｜锁定机位\n镜头12（13.65s）：Edward中景，黑暗里半张侧脸｜手持微晃\n镜头13（14.62s）：两人远景，低照度与空间遮挡｜锁定机位\n镜头14（15.45s）：越Arthur肩拍Edward｜手持微晃\n镜头15（16.12s）：过肩近景：越Edward肩拍Arthur｜手/兵刃锚点插入｜手持微晃\n镜头16（16.88s）：两人中全景，侧逆光勾出人物轮廓｜手持微晃\n镜头17（17.75s）：Edward中景，黑暗里半张侧脸｜锁定机位\n镜头18（18.52s）：过肩近景：越Arthur肩拍Edward｜跟拍｜手持微晃\n镜头19（19.82s）：Edward中全景，侧逆光勾出人物轮廓｜跟拍｜手持微晃\n镜头20（20.55s）：Arthur中全景，侧逆光勾出人物轮廓｜跟拍｜手持微晃\n镜头21（21.72s）：两人远景，低照度与空间遮挡｜锁定机位\n镜头22（22.55s）：低角度Arthur：长刀/短兵与人物轮廓｜手持微晃\n镜头23（23.65s）：越Arthur肩拍Edward｜手持微晃\n镜头24（24.72s）：Edward中全景，侧逆光勾出人物轮廓｜跟拍｜手持微晃\n镜头25（25.60s）：Arthur中景，黑暗里半张侧脸｜手持微晃\n镜头26（26.45s）：两人远景，低照度与空间遮挡｜缓慢横移｜手持微晃\n镜头27（27.40s）：过肩近景：越Arthur肩拍Edward｜手持微晃\n镜头28（28.58s）：越Edward肩拍Arthur｜手/兵刃锚点插入·跟拍｜手持微晃\n镜头29（29.88s）：Arthur中近景｜手持微晃\n镜头30（30.75s）：Edward中全景，侧逆光勾出人物轮廓｜锁定机位\n镜头31（31.70s）：低角度Edward：长刀/短兵与人物轮廓｜手持微晃\n镜头32（32.55s）：Arthur反应特写｜面部锚点｜手持微晃\n镜头33（33.42s）：两人中全景，侧逆光勾出人物轮廓｜缓慢横移｜手持微晃\n镜头34（34.35s）：越Edward肩拍Arthur｜手/兵刃锚点插入｜手持微晃\n镜头35（35.18s）：两人中全景，侧逆光勾出人物轮廓｜锁定机位\n镜头36（36.10s）：Edward中近景｜锁定机位\n镜头37（36.55s）：Arthur反应特写｜面部锚点｜手持微晃\n镜头38（37.00s）：暗仓大远景：门缝天光、木箱与仓库深处对峙的两人｜锁定机位",
  "macro": "[场景]\ntype=interior\ntime=night\nfog=0.18\nparticles=dust\nduration=38\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.15 dist=15 support=locked_off fov=50\n1.15: cut shot=MEDIUM_WIDE subject=center az=-0.28 dist=8.4 support=locked_off fov=45\n2.1: cut shot=PROFILE subject=A az=-0.42 dist=4 support=handheld anchor=head fov=38\n3.95: cut shot=PROFILE subject=B az=0.42 dist=4 support=handheld anchor=head fov=38\n5.95: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.3 dist=3.9 support=handheld fov=38\n7.1: cut shot=MEDIUM_CLOSE_UP subject=B az=0.3 dist=3.9 support=locked_off fov=38\n8.45: cut shot=LOW_ANGLE subject=B az=0.22 dist=5.2 support=handheld fov=40\n8.95: cut shot=MEDIUM_WIDE subject=center az=-0.24 dist=7.6 support=handheld az_end=-0.12 dist_end=7 dur=1.8 fov=45 moves=1\n10.95: cut shot=OVER_SHOULDER subject=B over=A dist=4.3 support=handheld\n11.8: cut shot=OVER_SHOULDER subject=A over=B dist=4.3 support=handheld relation=follows anchor=right_hand\n12.78: cut shot=MEDIUM_WIDE subject=center az=-0.16 dist=7.4 support=locked_off fov=45\n13.65: cut shot=MEDIUM subject=B az=0.26 dist=5.2 support=handheld fov=45\n14.62: cut shot=WIDE subject=center az=0.2 dist=9.8 support=locked_off fov=46\n15.45: cut shot=OVER_SHOULDER subject=B over=A dist=4.3 support=handheld\n16.12: cut shot=OTS_CLOSE subject=A over=B dist=4 support=handheld anchor=right_hand\n16.88: cut shot=MEDIUM_WIDE subject=center az=0.14 dist=7.5 support=handheld fov=45\n17.75: cut shot=MEDIUM subject=B az=-0.28 dist=5.4 support=locked_off fov=45\n18.52: cut shot=OTS_CLOSE subject=B over=A dist=4.2 support=handheld relation=follows\n19.82: cut shot=MEDIUM_WIDE subject=B az=0.2 dist=7.2 support=handheld relation=follows fov=45\n20.55: cut shot=MEDIUM_WIDE subject=A az=-0.26 dist=7.5 support=handheld relation=follows fov=45\n21.72: cut shot=WIDE subject=center az=0.22 dist=10 support=locked_off fov=46\n22.55: cut shot=LOW_ANGLE subject=A az=-0.18 dist=5 support=handheld fov=40\n23.65: cut shot=OVER_SHOULDER subject=B over=A dist=4.3 support=handheld\n24.72: cut shot=MEDIUM_WIDE subject=B az=0.3 dist=7.8 support=handheld relation=follows fov=45\n25.6: cut shot=MEDIUM subject=A az=-0.22 dist=5.2 support=handheld fov=42\n26.45: cut shot=WIDE subject=center az=-0.18 dist=9.8 support=handheld az_end=-0.08 dist_end=9 dur=0.85 fov=46 moves=1\n27.4: cut shot=OTS_CLOSE subject=B over=A dist=4.2 support=handheld\n28.58: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=handheld relation=follows anchor=right_hand\n29.88: cut shot=MEDIUM_CLOSE_UP subject=A az=0.24 dist=3.9 support=handheld fov=38\n30.75: cut shot=MEDIUM_WIDE subject=B az=0.28 dist=6.4 support=locked_off fov=45\n31.7: cut shot=LOW_ANGLE subject=B az=0.22 dist=5.4 support=handheld fov=40\n32.55: cut shot=CLOSE_UP subject=A az=-0.26 dist=3.6 support=handheld anchor=head fov=36\n33.42: cut shot=MEDIUM_WIDE subject=center az=0.12 dist=7 support=handheld az_end=0.03 dist_end=6.4 dur=1.1 fov=45 moves=1\n34.35: cut shot=OVER_SHOULDER subject=A over=B dist=4.3 support=handheld anchor=right_hand\n35.18: cut shot=MEDIUM_WIDE subject=center az=-0.14 dist=7.8 support=locked_off fov=45\n36.1: cut shot=MEDIUM_CLOSE_UP subject=B az=0.26 dist=4 support=locked_off fov=38\n36.55: cut shot=CLOSE_UP subject=A az=-0.24 dist=3.6 support=handheld anchor=head fov=36\n37: cut shot=EXTREME_WIDE subject=center az=0.16 dist=15.5 support=locked_off fov=50\n\n[人物A]\nskin=hero pos=-0.55,0,0 garment=mc outfit=0\n0.4: walk path=-0.55,15,0;-0.81,15,0 speed=1.2 face_start=1.5708 face_end=1.5708\n6.05: talk dur=1.1 face=1.5708\n8.35: draw_sword dur=1.8 face=1.5708\n11.3148: overhead_block nid=w01d dur=1.208 target=B\n12.5728: walk path=-0.81,15,0;-0.69,15,-0.17 speed=1.2 face_start=1.3746 face_end=1.2569\n15.304: thrust_step nid=w02a dur=1.4 target=B\n16.754: walk path=-0.69,15,-0.17;-0.626,15,0.216 speed=1.2 face_start=1.5745 face_end=1.8152\n19.08: roll_out nid=w03d path=-0.626,15,0.216;-1.634,15,2.283 dur=1.6 target=B face_start=1.8152 face_end=2.3322\n20.73: walk path=-1.634,15,2.283;-1.052,15,1.15 speed=1.2 face_start=2.0865 face_end=1.6406\n23.604: thrust_step nid=w04a dur=1.4 target=B\n25.054: walk path=-1.052,15,1.15;-0.114,15,1.553 speed=1.2 face_start=1.2429 face_end=1.292\n27.65: sword_parry nid=w05d dur=2.5 target=B\n30.2: walk path=-0.114,15,1.553;0.05,15,1.496 speed=1.2 face_start=1.1554 face_end=1.0823\n33.604: thrust_step nid=w06a dur=1.4 target=B\n35.18: sheathe_sword dur=2 face=1.0823\n\n[人物B]\nskin=guard pos=0.55,0,0 garment=mc outfit=0\n3.95: talk dur=2 face=1.5708\n7.2: talk dur=1.2 face=1.5708\n8.47: walk path=0.55,15,0;0.81,15,0 speed=1.2 face_start=-1.5708 face_end=-1.5708\n8.84: draw_sword dur=1.8 face=-1.5708\n10.736: overhead_swing nid=w01a dur=2.2 target=A\n12.986: walk path=0.81,15,0;0.85,15,0.33 speed=1.2 face_start=-1.6836 face_end=-1.8847\n15.42: deflect_side nid=w02d dur=1.2 target=A\n16.67: walk path=0.85,15,0.33;0.946,15,-0.176 speed=1.2 face_start=-1.6479 face_end=-1.3264\n19.066: sweep_cut nid=w03a dur=1.8 target=A\n20.916: walk path=0.946,15,-0.176;0.564,15,1.037 speed=1.2 face_start=-0.9849 face_end=-1.501\n23.8: retreat_dodge nid=w04d path=0.564,15,1.037;2.222,15,2.242 dur=1 target=A face_start=-1.501 face_end=-1.8927\n24.85: walk path=2.222,15,2.242;1.444,15,1.999 speed=1.2 face_start=-1.8576 face_end=-1.8496\n27.288: cloud_hew nid=w05a dur=2.6 target=A\n29.988: stagger dur=0.8333\n30.9013: kneel_cough dur=1.5\n32.4913: stand dur=0.25 face=-1.9171\n32.7913: walk path=1.444,15,1.999;1.48,15,2.256 speed=1.2 face_start=-1.9171 face_end=-2.0593\n33.694: low_stop nid=w06d dur=1.3 target=A\n35.09: stagger dur=0.8333\n36.03: kneel_cough dur=1.5 face=-2.0593\n\n[字幕]\n0.45: 旁白 \"乱世，穷困的浪人被派去处决旧友；两人都理解彼此的处境。\" dur=3.2 speakerId=A\n3.95: Edward \"我逃了一辈子，只想过几天安稳日子。\" dur=2 speakerId=B\n6.05: Arthur \"我也有家要养，不能死在这里。\" dur=1.1 speakerId=A\n7.2: Edward \"你我都一样。\" dur=1.2 speakerId=B\n36.35: 旁白 \"刀落，暗仓重归寂静。\" dur=1.3 speakerId=A\n\n[特效]\n12.1: spark pos=0.01,17.05,0 id=fx_spark_1 count=30 size=0.05 speed=5.5 spread=2 life=0.4 gravity=-4 burst=1\n16.2: spark pos=0.08,17.05,0.08 id=fx_spark_2 count=30 size=0.05 speed=5.5 spread=2 life=0.4 gravity=-4 burst=1\n28.9: spark pos=0.67,17.05,1.78 id=fx_spark_3 count=30 size=0.05 speed=5.5 spread=2 life=0.4 gravity=-4 burst=1\n34.5: spark pos=0.76,17.05,1.87 id=fx_spark_4 count=30 size=0.05 speed=5.5 spread=2 life=0.4 gravity=-4 burst=1\n"
};

export default dimStorehouse38;
