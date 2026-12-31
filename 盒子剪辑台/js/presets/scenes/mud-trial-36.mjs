// 原创场景预设（去版权化整理 20261228）：动作/时间/路径/nodeId/speakerId 与原数据一致，仅改名称、人物显示名与文本专名。
export const mudTrial36 = {
  "id": "mud_trial_36",
  "name": "泥地试炼",
  "description": "泥地试炼：雨后村庄泥地上的三人场外旁观试炼，两次被打倒再站起，低机位贴泥地、手持跟移与结尾大面积留白，36 秒。",
  "duration": 36,
  "reference": {
    "film": "原创场景（无电影出处）",
    "scene": "雨后村庄泥地",
    "note": "原预设去版权化重命名版：仅调整名称、人物显示名与文本专名；动作、时间、路径、nodeId、speakerId 未改。"
  },
  "scene": {
    "type": "village",
    "time": "dusk",
    "fog": 0.3,
    "particles": "rain",
    "duration": 36
  },
  "characters": [
    {
      "id": "A",
      "name": "Arthur",
      "role": "剑士",
      "skin": "hero",
      "position": [
        -0.62,
        0,
        -2.88
      ],
      "actions": [
        {
          "time": 0.37,
          "type": "walk",
          "path": [
            [
              -0.62,
              15,
              -2.88
            ],
            [
              -0.798,
              15,
              -2.941
            ]
          ],
          "speed": 1.2,
          "startFacing": 1.4162,
          "endFacing": 1.3959
        },
        {
          "time": 2.35,
          "type": "talk",
          "duration": 1.6,
          "facing": 1.3959
        },
        {
          "time": 5.9,
          "type": "draw_sword",
          "duration": 1.8,
          "facing": 1.3959
        },
        {
          "time": 10.0148,
          "type": "overhead_block",
          "duration": 1.208,
          "target": "B",
          "nodeId": "w01d"
        },
        {
          "time": 11.3228,
          "type": "stagger",
          "duration": 0.8333
        },
        {
          "time": 12.2361,
          "type": "kneel_cough",
          "duration": 1.5
        },
        {
          "time": 13.8361,
          "type": "stand",
          "duration": 0.25,
          "facing": 1.3203
        },
        {
          "time": 14.1361,
          "type": "walk",
          "path": [
            [
              -0.798,
              15,
              -2.941
            ],
            [
              -0.699,
              15,
              -2.963
            ]
          ],
          "speed": 2.32,
          "startFacing": 1.3203,
          "endFacing": 1.292
        },
        {
          "time": 14.22,
          "type": "deflect_side",
          "duration": 1.2,
          "target": "B",
          "nodeId": "w02d"
        },
        {
          "time": 15.47,
          "type": "walk",
          "path": [
            [
              -0.699,
              15,
              -2.963
            ],
            [
              -0.632,
              15,
              -2.622
            ]
          ],
          "speed": 1.2,
          "startFacing": 1.5678,
          "endFacing": 1.7798
        },
        {
          "time": 18.304,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "B",
          "nodeId": "w03a"
        },
        {
          "time": 19.754,
          "type": "walk",
          "path": [
            [
              -0.632,
              15,
              -2.622
            ],
            [
              0.359,
              15,
              -2.444
            ]
          ],
          "speed": 1.2,
          "startFacing": 1.3523,
          "endFacing": 1.327
        },
        {
          "time": 22.28,
          "type": "roll_out",
          "nodeId": "w04d",
          "path": [
            [
              0.359,
              15,
              -2.444
            ],
            [
              -1.42,
              15,
              -1.15
            ]
          ],
          "duration": 1.6,
          "target": "B",
          "startFacing": 1.327,
          "endFacing": 1.834
        },
        {
          "time": 24,
          "type": "stagger",
          "duration": 0.8333
        },
        {
          "time": 24.8833,
          "type": "walk",
          "path": [
            [
              -1.42,
              15,
              -1.15
            ],
            [
              -0.435,
              15,
              -1.772
            ]
          ],
          "speed": 1.2,
          "startFacing": 1.6187,
          "endFacing": 1.2565
        },
        {
          "time": 26.65,
          "type": "sword_parry",
          "duration": 2.5,
          "target": "B",
          "nodeId": "w05d"
        },
        {
          "time": 29.2,
          "type": "walk",
          "path": [
            [
              -0.435,
              15,
              -1.772
            ],
            [
              -0.324,
              15,
              -1.771
            ]
          ],
          "speed": 1.2,
          "startFacing": 1.1773,
          "endFacing": 1.1516
        },
        {
          "time": 31.104,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "B",
          "nodeId": "w06a"
        },
        {
          "time": 33.05,
          "type": "sheathe_sword",
          "duration": 2,
          "facing": 1.1516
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
        0.62,
        0,
        -2.72
      ],
      "actions": [
        {
          "time": 0.41,
          "type": "walk",
          "path": [
            [
              0.62,
              15,
              -2.72
            ],
            [
              0.798,
              15,
              -2.659
            ]
          ],
          "speed": 1.2,
          "startFacing": -1.7254,
          "endFacing": -1.7457
        },
        {
          "time": 2.55,
          "type": "talk",
          "duration": 1.3,
          "facing": -1.7457
        },
        {
          "time": 6.25,
          "type": "draw_sword",
          "duration": 1.8,
          "facing": -1.7457
        },
        {
          "time": 9.436,
          "type": "overhead_swing",
          "duration": 2.2,
          "target": "A",
          "nodeId": "w01a"
        },
        {
          "time": 11.686,
          "type": "walk",
          "path": [
            [
              0.798,
              15,
              -2.659
            ],
            [
              0.859,
              15,
              -2.517
            ]
          ],
          "speed": 1.2,
          "startFacing": -1.7711,
          "endFacing": -1.8496
        },
        {
          "time": 14.104,
          "type": "thrust_step",
          "duration": 1.4,
          "target": "A",
          "nodeId": "w02a"
        },
        {
          "time": 15.554,
          "type": "walk",
          "path": [
            [
              0.859,
              15,
              -2.517
            ],
            [
              0.952,
              15,
              -2.958
            ]
          ],
          "speed": 1.2,
          "startFacing": -1.6411,
          "endFacing": -1.3618
        },
        {
          "time": 18.5,
          "type": "retreat_dodge",
          "nodeId": "w03d",
          "path": [
            [
              0.952,
              15,
              -2.958
            ],
            [
              2.762,
              15,
              -1.995
            ]
          ],
          "duration": 1,
          "target": "A",
          "startFacing": -1.3618,
          "endFacing": -1.7535
        },
        {
          "time": 19.55,
          "type": "walk",
          "path": [
            [
              2.762,
              15,
              -1.995
            ],
            [
              1.931,
              15,
              -2.053
            ]
          ],
          "speed": 1.2,
          "startFacing": -1.7555,
          "endFacing": -1.8146
        },
        {
          "time": 22.266,
          "type": "sweep_cut",
          "duration": 1.8,
          "target": "A",
          "nodeId": "w04a"
        },
        {
          "time": 24.116,
          "type": "walk",
          "path": [
            [
              1.931,
              15,
              -2.053
            ],
            [
              1.106,
              15,
              -1.271
            ]
          ],
          "speed": 1.2,
          "startFacing": -1.4526,
          "endFacing": -1.8851
        },
        {
          "time": 26.288,
          "type": "cloud_hew",
          "duration": 2.6,
          "target": "A",
          "nodeId": "w05a"
        },
        {
          "time": 28.938,
          "type": "walk",
          "path": [
            [
              1.106,
              15,
              -1.271
            ],
            [
              1.155,
              15,
              -1.112
            ]
          ],
          "speed": 1.2,
          "startFacing": -1.9072,
          "endFacing": -1.99
        },
        {
          "time": 31.194,
          "type": "low_stop",
          "duration": 1.3,
          "target": "A",
          "nodeId": "w06d"
        },
        {
          "time": 33.35,
          "type": "sheathe_sword",
          "duration": 2,
          "facing": -1.99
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
      "position": [
        0.1,
        0,
        2.8
      ],
      "actions": [
        {
          "time": 0.48,
          "type": "walk",
          "path": [
            [
              0.1,
              15,
              2.8
            ],
            [
              0.55,
              15,
              2.9
            ]
          ],
          "speed": 1.2,
          "startFacing": -2.9864,
          "endFacing": -2.9148
        },
        {
          "time": 3.25,
          "type": "talk",
          "duration": 1.7,
          "facing": -2.9148
        },
        {
          "time": 5.2,
          "type": "look_around",
          "duration": 2.2,
          "facing": 3.097
        },
        {
          "time": 7.65,
          "type": "talk",
          "duration": 1.4,
          "facing": 3.097
        },
        {
          "time": 12.3,
          "type": "look_around",
          "duration": 2.4,
          "facing": -2.9148
        },
        {
          "time": 15.95,
          "type": "talk",
          "duration": 1.2,
          "facing": -2.9148
        },
        {
          "time": 18.6,
          "type": "look_around",
          "duration": 2.2,
          "facing": 3.097
        },
        {
          "time": 22.8,
          "type": "talk",
          "duration": 1.5,
          "facing": -2.9148
        },
        {
          "time": 25.6,
          "type": "look_around",
          "duration": 2,
          "facing": -2.9148
        },
        {
          "time": 29,
          "type": "talk",
          "duration": 1.4,
          "facing": 3.097
        },
        {
          "time": 32.4,
          "type": "look_around",
          "duration": 2.6,
          "facing": -2.9148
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
      "distance": 16,
      "fov": 50,
      "support": "locked_off"
    },
    {
      "time": 1.05,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "center",
      "azimuth": -0.18,
      "distance": 6.8,
      "fov": 42,
      "support": "handheld"
    },
    {
      "time": 2.1,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.2,
      "distance": 8.6,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 3.25,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "A",
      "azimuth": -0.24,
      "distance": 5.2,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 4.35,
      "type": "cut",
      "shotType": "MEDIUM_CLOSE_UP",
      "subject": "A",
      "azimuth": -0.28,
      "distance": 3.9,
      "fov": 38,
      "support": "handheld"
    },
    {
      "time": 5.25,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "C",
      "azimuth": 0.2,
      "distance": 4,
      "fov": 38,
      "support": "handheld",
      "anchor": "head"
    },
    {
      "time": 6.35,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": -0.22,
      "distance": 7.8,
      "fov": 45,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.1,
      "distanceEnd": 7.1,
      "duration": 1.7
    },
    {
      "time": 8.1,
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
      "time": 9.25,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.16,
      "distance": 7.6,
      "fov": 45,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": 0.06,
      "distanceEnd": 6.9,
      "duration": 1.3
    },
    {
      "time": 10.55,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.3,
      "support": "handheld"
    },
    {
      "time": 10.95,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 4,
      "support": "handheld",
      "anchor": "right_hand"
    },
    {
      "time": 12.05,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "A",
      "azimuth": -0.18,
      "distance": 4.8,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 13.35,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": 0.26,
      "distance": 5.2,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 14.25,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "C",
      "azimuth": 0.22,
      "distance": 4,
      "fov": 38,
      "support": "handheld",
      "anchor": "head"
    },
    {
      "time": 14.85,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 10.2,
      "fov": 46,
      "support": "locked_off"
    },
    {
      "time": 15.55,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 4,
      "support": "handheld",
      "anchor": "right_hand"
    },
    {
      "time": 16.45,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "A",
      "azimuth": -0.2,
      "distance": 5,
      "fov": 40,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 17.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.28,
      "distance": 6.6,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 18.45,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.3,
      "support": "handheld"
    },
    {
      "time": 19.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.24,
      "distance": 7.2,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 20.7,
      "type": "cut",
      "shotType": "MEDIUM",
      "subject": "B",
      "azimuth": 0.26,
      "distance": 5.4,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 21.8,
      "type": "cut",
      "shotType": "WIDE",
      "subject": "center",
      "azimuth": -0.14,
      "distance": 10,
      "fov": 46,
      "support": "handheld",
      "isMovement": true,
      "azimuthEnd": -0.02,
      "distanceEnd": 9.2,
      "duration": 1.2
    },
    {
      "time": 23.05,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "A",
      "azimuth": -0.2,
      "distance": 4.8,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 24.65,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "A",
      "azimuth": 0.14,
      "distance": 4.6,
      "fov": 40,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 25.6,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "C",
      "azimuth": 0.22,
      "distance": 4,
      "fov": 38,
      "support": "handheld",
      "anchor": "head"
    },
    {
      "time": 26.5,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "center",
      "azimuth": 0.16,
      "distance": 8,
      "fov": 45,
      "support": "locked_off"
    },
    {
      "time": 27.55,
      "type": "cut",
      "shotType": "OVER_SHOULDER",
      "subject": "B",
      "over": "A",
      "distance": 4.3,
      "support": "handheld"
    },
    {
      "time": 28.6,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 4,
      "support": "handheld",
      "anchor": "right_hand"
    },
    {
      "time": 29.7,
      "type": "cut",
      "shotType": "LOW_ANGLE",
      "subject": "A",
      "azimuth": -0.18,
      "distance": 5,
      "fov": 40,
      "support": "handheld"
    },
    {
      "time": 30.65,
      "type": "cut",
      "shotType": "CLOSE_UP",
      "subject": "C",
      "azimuth": 0.2,
      "distance": 4,
      "fov": 38,
      "support": "locked_off",
      "anchor": "head"
    },
    {
      "time": 31.55,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "B",
      "azimuth": 0.26,
      "distance": 6.6,
      "fov": 45,
      "support": "handheld"
    },
    {
      "time": 32.25,
      "type": "cut",
      "shotType": "OTS_CLOSE",
      "subject": "A",
      "over": "B",
      "distance": 4,
      "support": "handheld"
    },
    {
      "time": 33.3,
      "type": "cut",
      "shotType": "MEDIUM_WIDE",
      "subject": "A",
      "azimuth": -0.22,
      "distance": 7.4,
      "fov": 45,
      "support": "handheld",
      "relation": "follows"
    },
    {
      "time": 34.25,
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
      "time": 35.2,
      "type": "cut",
      "shotType": "EXTREME_WIDE",
      "subject": "center",
      "azimuth": 0.12,
      "distance": 16.5,
      "fov": 50,
      "support": "locked_off"
    }
  ],
  "subtitles": [
    {
      "time": 0.4,
      "speaker": "旁白",
      "speakerId": "A",
      "text": "钝刀试炼/无刃——雨后村庄，Arthur 对 Edward。",
      "duration": 3.1
    },
    {
      "time": 4.1,
      "speaker": "旁白",
      "speakerId": "B",
      "text": "钝刀无刃，击倒才算数；倒下的人必须自己站起来。",
      "duration": 2.6
    },
    {
      "time": 10.95,
      "speaker": "旁白",
      "speakerId": "A",
      "text": "泥水未干，胜负在一次次起身之间。",
      "duration": 2.2
    },
    {
      "time": 33.55,
      "speaker": "旁白",
      "speakerId": "B",
      "text": "没有杀意，只有不肯倒下的人。",
      "duration": 1.9
    }
  ],
  "dependencies": [],
  "effects": [],
  "combatRelations": [
    {
      "id": "lastsamurai_rel_01",
      "attacker": "B",
      "defender": "A",
      "attackAction": "overhead_swing",
      "defenseAction": "overhead_block",
      "attackTime": 9.436,
      "defenseTime": 10.0148,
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
      "id": "lastsamurai_rel_02",
      "attacker": "B",
      "defender": "A",
      "attackAction": "thrust_step",
      "defenseAction": "deflect_side",
      "attackTime": 14.104,
      "defenseTime": 14.22,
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
      "id": "lastsamurai_rel_03",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "retreat_dodge",
      "attackTime": 18.304,
      "defenseTime": 18.5,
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
      "attackNid": "w03a",
      "defenseNid": "w03d"
    },
    {
      "id": "lastsamurai_rel_04",
      "attacker": "B",
      "defender": "A",
      "attackAction": "sweep_cut",
      "defenseAction": "roll_out",
      "attackTime": 22.266,
      "defenseTime": 22.28,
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
      "attackNid": "w04a",
      "defenseNid": "w04d"
    },
    {
      "id": "lastsamurai_rel_05",
      "attacker": "B",
      "defender": "A",
      "attackAction": "cloud_hew",
      "defenseAction": "sword_parry",
      "attackTime": 26.288,
      "defenseTime": 26.65,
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
      "id": "lastsamurai_rel_06",
      "attacker": "A",
      "defender": "B",
      "attackAction": "thrust_step",
      "defenseAction": "low_stop",
      "attackTime": 31.104,
      "defenseTime": 31.194,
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
  "story": "雨停不久，村庄泥地还积着水，围观的人退在远处。钝刀试炼/无刃——Arthur 对 Edward，不是生死斗，倒下去的人必须自己站起来。\n\nEdward 先动，钝刀当头压下；Arthur 举刀硬架，泥水溅起，整个人被压得踉跄跪倒。围观者屏住呼吸，Edward 退开半步等他起身。\n\nArthur 撑着泥地站起，重新逼近。Edward 进步直刺，Arthur 侧刀拨开，贴身踏步反击，逼得 Edward 后撤。\n\nEdward 横扫钝刀，Arthur 蜷身翻滚出刀圈，在泥里踉跄了一下又站稳。他再次迎上去，硬接 Edward 一记重劈，双臂发麻却没有退。\n\nArthur 沉肩近身一刺，Edward 低截架住。没有血，没有火星。两个人隔着半步的泥水喘息，围观的人仍然远远站在场外。\n\nArthur 收刀，Edward 也收刀。雨后村庄只剩雨滴、泥和水洼里的倒影，大片空地把两个人留在画面两侧。",
  "storyboard": "【雨后村庄·钝刀试炼/无刃 · Arthur vs Edward（C 场外旁观） · WP46 序列03 镜头分镜（35镜）】\n镜头1（0.00s）：雨后村庄大远景：泥地、水洼、场外旁观者与大面积留白｜锁定机位\n镜头2（1.05s）：低机位贴泥地拍两人与旁观者｜手持微晃\n镜头3（2.10s）：两人与旁观者中全景，泥地与雨后村庄空间｜锁定机位\n镜头4（3.25s）：低机位贴泥地拍Arthur｜手持微晃\n镜头5（4.35s）：Arthur中近景｜手持微晃\n镜头6（5.25s）：Henry反应特写｜面部锚点｜手持微晃\n镜头7（6.35s）：两人与旁观者中全景，泥地与雨后村庄空间｜手持缓移｜手持微晃\n镜头8（8.10s）：越Edward肩拍Arthur｜手/钝刀锚点·手持跟移｜手持微晃\n镜头9（9.25s）：两人与旁观者中全景，泥地与雨后村庄空间｜手持缓移｜手持微晃\n镜头10（10.55s）：越Arthur肩拍Edward｜手持微晃\n镜头11（10.95s）：过肩近景：越Edward肩拍Arthur｜手/钝刀锚点｜手持微晃\n镜头12（12.05s）：低机位贴泥地拍Arthur｜手持微晃\n镜头13（13.35s）：Edward中景｜手持微晃\n镜头14（14.25s）：Henry反应特写｜面部锚点｜手持微晃\n镜头15（14.85s）：两人与旁观者远景，雨雾低照度与场外旁观者｜锁定机位\n镜头16（15.55s）：过肩近景：越Edward肩拍Arthur｜手/钝刀锚点｜手持微晃\n镜头17（16.45s）：低机位贴泥地拍Arthur｜手持跟移｜手持微晃\n镜头18（17.55s）：Edward中全景，泥地与雨后村庄空间｜锁定机位\n镜头19（18.45s）：越Arthur肩拍Edward｜手持微晃\n镜头20（19.55s）：Arthur中全景，泥地与雨后村庄空间｜手持跟移｜手持微晃\n镜头21（20.70s）：Edward中景｜手持微晃\n镜头22（21.80s）：两人与旁观者远景，雨雾低照度与场外旁观者｜手持缓移｜手持微晃\n镜头23（23.05s）：低机位贴泥地拍Arthur｜手持微晃\n镜头24（24.65s）：低机位贴泥地拍Arthur｜手持跟移｜手持微晃\n镜头25（25.60s）：Henry反应特写｜面部锚点｜手持微晃\n镜头26（26.50s）：两人与旁观者中全景，泥地与雨后村庄空间｜锁定机位\n镜头27（27.55s）：越Arthur肩拍Edward｜手持微晃\n镜头28（28.60s）：过肩近景：越Edward肩拍Arthur｜手/钝刀锚点｜手持微晃\n镜头29（29.70s）：低机位贴泥地拍Arthur｜手持微晃\n镜头30（30.65s）：Henry反应特写｜面部锚点｜锁定机位\n镜头31（31.55s）：Edward中全景，泥地与雨后村庄空间｜手持微晃\n镜头32（32.25s）：过肩近景：越Edward肩拍Arthur｜手持微晃\n镜头33（33.30s）：Arthur中全景，泥地与雨后村庄空间｜手持跟移｜手持微晃\n镜头34（34.25s）：Arthur反应特写｜面部锚点｜手持微晃\n镜头35（35.20s）：雨后村庄大远景：泥地、水洼、场外旁观者与大面积留白｜锁定机位",
  "macro": "[场景]\ntype=village\ntime=dusk\nfog=0.3\nparticles=rain\nduration=36\n\n[镜头]\n0: cut shot=EXTREME_WIDE subject=center az=0.1 dist=16 support=locked_off fov=50\n1.05: cut shot=LOW_ANGLE subject=center az=-0.18 dist=6.8 support=handheld fov=42\n2.1: cut shot=MEDIUM_WIDE subject=center az=0.2 dist=8.6 support=locked_off fov=45\n3.25: cut shot=LOW_ANGLE subject=A az=-0.24 dist=5.2 support=handheld fov=40\n4.35: cut shot=MEDIUM_CLOSE_UP subject=A az=-0.28 dist=3.9 support=handheld fov=38\n5.25: cut shot=CLOSE_UP subject=C az=0.2 dist=4 support=handheld anchor=head fov=38\n6.35: cut shot=MEDIUM_WIDE subject=center az=-0.22 dist=7.8 support=handheld az_end=-0.1 dist_end=7.1 dur=1.7 fov=45 moves=1\n8.1: cut shot=OVER_SHOULDER subject=A over=B dist=4.4 support=handheld relation=follows anchor=right_hand\n9.25: cut shot=MEDIUM_WIDE subject=center az=0.16 dist=7.6 support=handheld az_end=0.06 dist_end=6.9 dur=1.3 fov=45 moves=1\n10.55: cut shot=OVER_SHOULDER subject=B over=A dist=4.3 support=handheld\n10.95: cut shot=OTS_CLOSE subject=A over=B dist=4 support=handheld anchor=right_hand\n12.05: cut shot=LOW_ANGLE subject=A az=-0.18 dist=4.8 support=handheld fov=40\n13.35: cut shot=MEDIUM subject=B az=0.26 dist=5.2 support=handheld fov=45\n14.25: cut shot=CLOSE_UP subject=C az=0.22 dist=4 support=handheld anchor=head fov=38\n14.85: cut shot=WIDE subject=center az=0.12 dist=10.2 support=locked_off fov=46\n15.55: cut shot=OTS_CLOSE subject=A over=B dist=4 support=handheld anchor=right_hand\n16.45: cut shot=LOW_ANGLE subject=A az=-0.2 dist=5 support=handheld relation=follows fov=40\n17.55: cut shot=MEDIUM_WIDE subject=B az=0.28 dist=6.6 support=locked_off fov=45\n18.45: cut shot=OVER_SHOULDER subject=B over=A dist=4.3 support=handheld\n19.55: cut shot=MEDIUM_WIDE subject=A az=-0.24 dist=7.2 support=handheld relation=follows fov=45\n20.7: cut shot=MEDIUM subject=B az=0.26 dist=5.4 support=handheld fov=45\n21.8: cut shot=WIDE subject=center az=-0.14 dist=10 support=handheld az_end=-0.02 dist_end=9.2 dur=1.2 fov=46 moves=1\n23.05: cut shot=LOW_ANGLE subject=A az=-0.2 dist=4.8 support=handheld fov=40\n24.65: cut shot=LOW_ANGLE subject=A az=0.14 dist=4.6 support=handheld relation=follows fov=40\n25.6: cut shot=CLOSE_UP subject=C az=0.22 dist=4 support=handheld anchor=head fov=38\n26.5: cut shot=MEDIUM_WIDE subject=center az=0.16 dist=8 support=locked_off fov=45\n27.55: cut shot=OVER_SHOULDER subject=B over=A dist=4.3 support=handheld\n28.6: cut shot=OTS_CLOSE subject=A over=B dist=4 support=handheld anchor=right_hand\n29.7: cut shot=LOW_ANGLE subject=A az=-0.18 dist=5 support=handheld fov=40\n30.65: cut shot=CLOSE_UP subject=C az=0.2 dist=4 support=locked_off anchor=head fov=38\n31.55: cut shot=MEDIUM_WIDE subject=B az=0.26 dist=6.6 support=handheld fov=45\n32.25: cut shot=OTS_CLOSE subject=A over=B dist=4 support=handheld\n33.3: cut shot=MEDIUM_WIDE subject=A az=-0.22 dist=7.4 support=handheld relation=follows fov=45\n34.25: cut shot=CLOSE_UP subject=A az=-0.24 dist=3.6 support=handheld anchor=head fov=36\n35.2: cut shot=EXTREME_WIDE subject=center az=0.12 dist=16.5 support=locked_off fov=50\n\n[人物A]\nskin=hero pos=-0.62,0,-2.88 garment=mc outfit=0\n0.37: walk path=-0.62,15,-2.88;-0.798,15,-2.941 speed=1.2 face_start=1.4162 face_end=1.3959\n2.35: talk dur=1.6 face=1.3959\n5.9: draw_sword dur=1.8 face=1.3959\n10.0148: overhead_block nid=w01d dur=1.208 target=B\n11.3228: stagger dur=0.8333\n12.2361: kneel_cough dur=1.5\n13.8361: stand dur=0.25 face=1.3203\n14.1361: walk path=-0.798,15,-2.941;-0.699,15,-2.963 speed=2.32 face_start=1.3203 face_end=1.292\n14.22: deflect_side nid=w02d dur=1.2 target=B\n15.47: walk path=-0.699,15,-2.963;-0.632,15,-2.622 speed=1.2 face_start=1.5678 face_end=1.7798\n18.304: thrust_step nid=w03a dur=1.4 target=B\n19.754: walk path=-0.632,15,-2.622;0.359,15,-2.444 speed=1.2 face_start=1.3523 face_end=1.327\n22.28: roll_out nid=w04d path=0.359,15,-2.444;-1.42,15,-1.15 dur=1.6 target=B face_start=1.327 face_end=1.834\n24: stagger dur=0.8333\n24.8833: walk path=-1.42,15,-1.15;-0.435,15,-1.772 speed=1.2 face_start=1.6187 face_end=1.2565\n26.65: sword_parry nid=w05d dur=2.5 target=B\n29.2: walk path=-0.435,15,-1.772;-0.324,15,-1.771 speed=1.2 face_start=1.1773 face_end=1.1516\n31.104: thrust_step nid=w06a dur=1.4 target=B\n33.05: sheathe_sword dur=2 face=1.1516\n\n[人物B]\nskin=guard pos=0.62,0,-2.72 garment=mc outfit=0\n0.41: walk path=0.62,15,-2.72;0.798,15,-2.659 speed=1.2 face_start=-1.7254 face_end=-1.7457\n2.55: talk dur=1.3 face=-1.7457\n6.25: draw_sword dur=1.8 face=-1.7457\n9.436: overhead_swing nid=w01a dur=2.2 target=A\n11.686: walk path=0.798,15,-2.659;0.859,15,-2.517 speed=1.2 face_start=-1.7711 face_end=-1.8496\n14.104: thrust_step nid=w02a dur=1.4 target=A\n15.554: walk path=0.859,15,-2.517;0.952,15,-2.958 speed=1.2 face_start=-1.6411 face_end=-1.3618\n18.5: retreat_dodge nid=w03d path=0.952,15,-2.958;2.762,15,-1.995 dur=1 target=A face_start=-1.3618 face_end=-1.7535\n19.55: walk path=2.762,15,-1.995;1.931,15,-2.053 speed=1.2 face_start=-1.7555 face_end=-1.8146\n22.266: sweep_cut nid=w04a dur=1.8 target=A\n24.116: walk path=1.931,15,-2.053;1.106,15,-1.271 speed=1.2 face_start=-1.4526 face_end=-1.8851\n26.288: cloud_hew nid=w05a dur=2.6 target=A\n28.938: walk path=1.106,15,-1.271;1.155,15,-1.112 speed=1.2 face_start=-1.9072 face_end=-1.99\n31.194: low_stop nid=w06d dur=1.3 target=A\n33.35: sheathe_sword dur=2 face=-1.99\n\n[人物C]\nskin=villager pos=0.1,0,2.8 garment=mc outfit=0\n0.48: walk path=0.1,15,2.8;0.55,15,2.9 speed=1.2 face_start=-2.9864 face_end=-2.9148\n3.25: talk dur=1.7 face=-2.9148\n5.2: look_around dur=2.2 face=3.097\n7.65: talk dur=1.4 face=3.097\n12.3: look_around dur=2.4 face=-2.9148\n15.95: talk dur=1.2 face=-2.9148\n18.6: look_around dur=2.2 face=3.097\n22.8: talk dur=1.5 face=-2.9148\n25.6: look_around dur=2 face=-2.9148\n29: talk dur=1.4 face=3.097\n32.4: look_around dur=2.6 face=-2.9148\n\n[字幕]\n0.4: 旁白 \"钝刀试炼/无刃——雨后村庄，Arthur 对 Edward。\" dur=3.1 speakerId=A\n4.1: 旁白 \"钝刀无刃，击倒才算数；倒下的人必须自己站起来。\" dur=2.6 speakerId=B\n10.95: 旁白 \"泥水未干，胜负在一次次起身之间。\" dur=2.2 speakerId=A\n33.55: 旁白 \"没有杀意，只有不肯倒下的人。\" dur=1.9 speakerId=B\n"
};

export default mudTrial36;
