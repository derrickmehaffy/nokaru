/**
 * Equipment data (docs/research/library/gym-equipment.json, version 1.1, 2026-11-29): the 14 families, what
 * each exercise needs, the presets, the slots' candidates and the cardio preference. Generated: do
 * not edit by hand. Copy a new research version into tests/fixtures/gym/ and regenerate; a test
 * checks the two are equal.
 */
export const EQUIPMENT_DATA_VERSION = '1.1';

export const EQUIPMENT_DATA = {
  "families": {
    "leg-press": {
      "name": "Leg press machine",
      "attrs": {}
    },
    "chest-press": {
      "name": "Seated chest press machine",
      "attrs": {}
    },
    "seated-row": {
      "name": "Seated row machine",
      "attrs": {}
    },
    "lat-pulldown": {
      "name": "Lat pulldown machine",
      "attrs": {}
    },
    "leg-curl": {
      "name": "Leg curl machine",
      "attrs": {
        "variants": [
          "seated",
          "lying"
        ]
      }
    },
    "shoulder-press": {
      "name": "Seated shoulder press machine",
      "attrs": {}
    },
    "assisted-pullup": {
      "name": "Assisted pull-up / dip machine",
      "attrs": {}
    },
    "cable": {
      "name": "Cable station (adjustable pulley or functional trainer)",
      "attrs": {}
    },
    "dumbbells": {
      "name": "Dumbbells (fixed rack or adjustable)",
      "attrs": {
        "maxLb": "number"
      }
    },
    "bench": {
      "name": "Weight bench",
      "attrs": {
        "adjustable": "boolean (true = incline/upright settings)"
      }
    },
    "bike": {
      "name": "Exercise bike (upright or recumbent)",
      "attrs": {}
    },
    "elliptical": {
      "name": "Elliptical / cross-trainer",
      "attrs": {}
    },
    "treadmill": {
      "name": "Treadmill",
      "attrs": {
        "maxInclinePct": "number"
      }
    },
    "bands": {
      "name": "Resistance bands (with a door anchor)",
      "attrs": {}
    }
  },
  "implicit": [
    "floor",
    "sturdy-surface (chair, box, counter, wall)"
  ],
  "requirements": {
    "leg-press": [
      [
        "leg-press",
        {}
      ]
    ],
    "goblet-squat": [
      [
        "dumbbells",
        {}
      ],
      [
        "bench",
        {}
      ]
    ],
    "box-squat-bw": [],
    "chest-press": [
      [
        "chest-press",
        {}
      ]
    ],
    "db-bench": [
      [
        "dumbbells",
        {}
      ],
      [
        "bench",
        {}
      ]
    ],
    "incline-pushup": [],
    "seated-row": [
      [
        "seated-row",
        {}
      ]
    ],
    "db-row": [
      [
        "dumbbells",
        {}
      ],
      [
        "bench",
        {}
      ]
    ],
    "cable-row": [
      [
        "cable",
        {}
      ]
    ],
    "lat-pulldown": [
      [
        "lat-pulldown",
        {}
      ]
    ],
    "assisted-pullup": [
      [
        "assisted-pullup",
        {}
      ]
    ],
    "cable-pulldown-1arm": [
      [
        "cable",
        {}
      ]
    ],
    "seated-leg-curl": [
      [
        "leg-curl",
        {
          "variant": "seated"
        }
      ]
    ],
    "lying-leg-curl": [
      [
        "leg-curl",
        {
          "variant": "lying"
        }
      ]
    ],
    "db-rdl": [
      [
        "dumbbells",
        {}
      ]
    ],
    "band-row": [
      [
        "bands",
        {}
      ]
    ],
    "db-pullover": [
      [
        "dumbbells",
        {}
      ],
      [
        "bench",
        {}
      ]
    ],
    "band-pulldown": [
      [
        "bands",
        {}
      ]
    ],
    "glute-bridge": [],
    "standing-db-press": [
      [
        "dumbbells",
        {}
      ]
    ],
    "band-overhead-press": [
      [
        "bands",
        {}
      ]
    ],
    "shoulder-press": [
      [
        "shoulder-press",
        {}
      ]
    ],
    "db-shoulder-press": [
      [
        "dumbbells",
        {}
      ],
      [
        "bench",
        {
          "adjustable": true
        }
      ]
    ],
    "high-incline-db-press": [
      [
        "dumbbells",
        {}
      ],
      [
        "bench",
        {
          "adjustable": true
        }
      ]
    ]
  },
  "cardioPreference": {
    "warmup": [
      "bike",
      "elliptical",
      "treadmill",
      "brisk-walk-or-march"
    ],
    "finisher": [
      "bike",
      "elliptical",
      "treadmill",
      "brisk-walk-or-march"
    ],
    "incline-walk": [
      "treadmill"
    ]
  },
  "presets": {
    "big-box": {
      "leg-press": {},
      "chest-press": {},
      "seated-row": {},
      "lat-pulldown": {},
      "leg-curl": {
        "variants": [
          "seated",
          "lying"
        ]
      },
      "shoulder-press": {},
      "assisted-pullup": {},
      "cable": {},
      "dumbbells": {
        "maxLb": 100
      },
      "bench": {
        "adjustable": true
      },
      "bike": {},
      "elliptical": {},
      "treadmill": {
        "maxInclinePct": 15
      }
    },
    "hotel": {
      "dumbbells": {
        "maxLb": 50
      },
      "bench": {
        "adjustable": false
      },
      "bike": {},
      "treadmill": {
        "maxInclinePct": 12
      }
    },
    "home-dumbbells": {
      "dumbbells": {
        "maxLb": 50
      },
      "bench": {
        "adjustable": true
      }
    },
    "bodyweight": {},
    "bodyweight-bands": {
      "bands": {}
    }
  },
  "slotCandidates": {
    "leg-press": [
      "leg-press",
      "goblet-squat",
      "box-squat-bw"
    ],
    "chest-press": [
      "chest-press",
      "db-bench",
      "incline-pushup"
    ],
    "seated-row": [
      "seated-row",
      "db-row",
      "cable-row",
      "band-row"
    ],
    "lat-pulldown": [
      "lat-pulldown",
      "assisted-pullup",
      "cable-pulldown-1arm",
      "db-pullover",
      "band-pulldown"
    ],
    "seated-leg-curl": [
      "seated-leg-curl",
      "lying-leg-curl",
      "db-rdl",
      "glute-bridge"
    ],
    "shoulder-press": [
      "shoulder-press",
      "db-shoulder-press",
      "high-incline-db-press",
      "standing-db-press",
      "band-overhead-press"
    ]
  }
} as const;
