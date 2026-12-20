/**
 * The plan tree's 16 new templates (docs/contracts/plan-tree.md §3): Research's plans as drafted on
 * 2026-12-17, library lifts only, copied in once. Maintained by hand from here: there's no fixture or
 * generator in the repo, so edit the plans here, and tests/shared/plan-tree.test.ts checks every one
 * (QA 3 on #901). Their tree metadata is plan-templates.ts's.
 */
import type { PlanTemplate } from './plan-templates';

export const PLAN_TREE_TEMPLATES: ReadonlyArray<Omit<PlanTemplate, 'level' | 'branch' | 'next' | 'notFor'>> = [
  {
    "id": "home-bodyweight-band-3",
    "name": "Home start: body weight and a band",
    "summary": "Three full-body sessions a week at home, for 8 weeks. Week 1 is one set each.",
    "equipment": "A resistance band and a sturdy chair or step",
    "plan": {
      "name": "Home start",
      "weeks": 8,
      "days": [
        {
          "key": "a",
          "name": "Home A",
          "lifts": [
            {
              "key": "a-1",
              "exerciseId": "box-squat-bw",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-2",
              "exerciseId": "incline-pushup",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-3",
              "exerciseId": "band-row",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-4",
              "exerciseId": "glute-bridge",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-5",
              "exerciseId": "dead-bug",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-6",
              "exerciseId": "bw-calf-raise",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 20,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "b",
          "name": "Home B",
          "lifts": [
            {
              "key": "b-1",
              "exerciseId": "reverse-lunge-bw",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-2",
              "exerciseId": "band-chest-press",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-3",
              "exerciseId": "band-pulldown",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-4",
              "exerciseId": "band-glute-bridge",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-5",
              "exerciseId": "band-overhead-press",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-6",
              "exerciseId": "bird-dog",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "c",
          "name": "Home C",
          "lifts": [
            {
              "key": "c-1",
              "exerciseId": "reverse-lunge-bw",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-2",
              "exerciseId": "knee-pushup",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-3",
              "exerciseId": "band-pulldown",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-4",
              "exerciseId": "glute-bridge",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-5",
              "exerciseId": "band-pull-apart",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-6",
              "exerciseId": "dead-bug",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        3,
        5
      ],
      "lighterWeeks": [],
      "weekSets": [
        {
          "fromWeek": 1,
          "setsDelta": -1
        },
        {
          "fromWeek": 2,
          "setsDelta": 0
        }
      ]
    }
  },
  {
    "id": "machines-full-body-3",
    "name": "Machine full body, three days",
    "summary": "The step after the starter plan: three different full-body sessions a week, for 10 weeks.",
    "equipment": "Machines and a cable station",
    "plan": {
      "name": "Machine full body",
      "weeks": 10,
      "days": [
        {
          "key": "a",
          "name": "Full body A",
          "lifts": [
            {
              "key": "a-1",
              "exerciseId": "leg-press",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-2",
              "exerciseId": "chest-press",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-3",
              "exerciseId": "lat-pulldown",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-4",
              "exerciseId": "seated-leg-curl",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-5",
              "exerciseId": "pallof-press",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "b",
          "name": "Full body B",
          "lifts": [
            {
              "key": "b-1",
              "exerciseId": "hack-squat",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-2",
              "exerciseId": "seated-row",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-3",
              "exerciseId": "pec-deck",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-4",
              "exerciseId": "lying-leg-curl",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-5",
              "exerciseId": "reverse-pec-deck",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-6",
              "exerciseId": "cable-crunch",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "c",
          "name": "Full body C",
          "lifts": [
            {
              "key": "c-1",
              "exerciseId": "leg-press",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-2",
              "exerciseId": "shoulder-press",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-3",
              "exerciseId": "cable-row",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-4",
              "exerciseId": "seated-leg-curl",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-5",
              "exerciseId": "hip-abduction-machine",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-6",
              "exerciseId": "dead-bug",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        3,
        5
      ],
      "lighterWeeks": [],
      "weekSets": []
    }
  },
  {
    "id": "full-body-30-3",
    "name": "Thirty minutes, three times a week",
    "summary": "Three short sessions a week, four lifts each, for 8 weeks. Fits a lunch break.",
    "equipment": "Machines, dumbbells and a bench",
    "plan": {
      "name": "Thirty-minute full body",
      "weeks": 8,
      "days": [
        {
          "key": "a",
          "name": "Short A",
          "lifts": [
            {
              "key": "a-1",
              "exerciseId": "leg-press",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-2",
              "exerciseId": "chest-press",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-3",
              "exerciseId": "seated-row",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-4",
              "exerciseId": "dead-bug",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 3,
          "finisherMin": 0
        },
        {
          "key": "b",
          "name": "Short B",
          "lifts": [
            {
              "key": "b-1",
              "exerciseId": "goblet-squat",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-2",
              "exerciseId": "shoulder-press",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-3",
              "exerciseId": "lat-pulldown",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-4",
              "exerciseId": "glute-bridge",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 3,
          "finisherMin": 0
        },
        {
          "key": "c",
          "name": "Short C",
          "lifts": [
            {
              "key": "c-1",
              "exerciseId": "hack-squat",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-2",
              "exerciseId": "db-bench",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-3",
              "exerciseId": "cable-row",
              "sets": 2,
              "optionalSets": 1,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-4",
              "exerciseId": "seated-leg-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 3,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        3,
        5
      ],
      "lighterWeeks": [],
      "weekSets": [
        {
          "fromWeek": 1,
          "setsDelta": -1
        },
        {
          "fromWeek": 2,
          "setsDelta": 0
        }
      ]
    }
  },
  {
    "id": "full-body-strength-3",
    "name": "Full body, strength focus",
    "summary": "Three different full-body days built on the barbell lifts, for 10 weeks. Lighter weeks at 5 and 10; one more set on every lift from week 6.",
    "equipment": "Barbell and a rack with safeties, bench, dumbbells, cables and machines",
    "plan": {
      "name": "Full body strength",
      "weeks": 10,
      "days": [
        {
          "key": "a",
          "name": "Squat and bench",
          "lifts": [
            {
              "key": "a-1",
              "exerciseId": "barbell-back-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 4,
              "repMax": 6,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "a-2",
              "exerciseId": "barbell-bench-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 4,
              "repMax": 6,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "a-3",
              "exerciseId": "barbell-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "a-4",
              "exerciseId": "lying-leg-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-5",
              "exerciseId": "cable-crunch",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "b",
          "name": "Deadlift and press",
          "lifts": [
            {
              "key": "b-1",
              "exerciseId": "barbell-deadlift",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 4,
              "repMax": 6,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "b-2",
              "exerciseId": "barbell-overhead-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 4,
              "repMax": 6,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "b-3",
              "exerciseId": "lat-pulldown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-4",
              "exerciseId": "db-split-squat",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-5",
              "exerciseId": "face-pull",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "c",
          "name": "Volume day",
          "lifts": [
            {
              "key": "c-1",
              "exerciseId": "leg-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 150,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-2",
              "exerciseId": "incline-db-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-3",
              "exerciseId": "seated-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-4",
              "exerciseId": "back-extension",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-5",
              "exerciseId": "db-lateral-raise",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-6",
              "exerciseId": "hammer-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-7",
              "exerciseId": "cable-pushdown",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        3,
        5
      ],
      "lighterWeeks": [
        5,
        10
      ],
      "weekSets": [
        {
          "fromWeek": 6,
          "setsDelta": 1
        }
      ]
    }
  },
  {
    "id": "upper-lower-dumbbells-4",
    "name": "Upper and lower with dumbbells",
    "summary": "Upper body and lower body twice each a week, dumbbells and a bench only, for 10 weeks. Lighter weeks at 5 and 10.",
    "equipment": "Dumbbells and an adjustable bench",
    "plan": {
      "name": "Dumbbell upper and lower",
      "weeks": 10,
      "days": [
        {
          "key": "u1",
          "name": "Upper 1",
          "lifts": [
            {
              "key": "u1-1",
              "exerciseId": "db-bench",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-2",
              "exerciseId": "db-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-3",
              "exerciseId": "db-shoulder-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-4",
              "exerciseId": "db-pullover",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-5",
              "exerciseId": "db-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-6",
              "exerciseId": "db-overhead-extension",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "l1",
          "name": "Lower 1",
          "lifts": [
            {
              "key": "l1-1",
              "exerciseId": "goblet-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-2",
              "exerciseId": "db-rdl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-3",
              "exerciseId": "db-walking-lunge",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "l1-4",
              "exerciseId": "db-calf-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-5",
              "exerciseId": "dead-bug",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "u2",
          "name": "Upper 2",
          "lifts": [
            {
              "key": "u2-1",
              "exerciseId": "incline-db-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-2",
              "exerciseId": "chest-supported-db-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-3",
              "exerciseId": "arnold-press",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-4",
              "exerciseId": "db-lateral-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-5",
              "exerciseId": "db-rear-delt-fly",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-6",
              "exerciseId": "hammer-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-7",
              "exerciseId": "db-kickback",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "l2",
          "name": "Lower 2",
          "lifts": [
            {
              "key": "l2-1",
              "exerciseId": "bulgarian-split-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "l2-2",
              "exerciseId": "db-hip-thrust",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l2-3",
              "exerciseId": "single-leg-db-rdl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "l2-4",
              "exerciseId": "db-step-up",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "l2-5",
              "exerciseId": "reverse-crunch",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        2,
        4,
        5
      ],
      "lighterWeeks": [
        5,
        10
      ],
      "weekSets": []
    }
  },
  {
    "id": "upper-lower-machines-4",
    "name": "Upper and lower on machines",
    "summary": "Upper body and lower body twice each a week on machines and cables, for 10 weeks. Lighter weeks at 5 and 10.",
    "equipment": "Machines, cables and a Smith machine",
    "plan": {
      "name": "Machine upper and lower",
      "weeks": 10,
      "days": [
        {
          "key": "u1",
          "name": "Upper 1",
          "lifts": [
            {
              "key": "u1-1",
              "exerciseId": "chest-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-2",
              "exerciseId": "lat-pulldown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-3",
              "exerciseId": "shoulder-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-4",
              "exerciseId": "seated-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-5",
              "exerciseId": "cable-pushdown",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-6",
              "exerciseId": "cable-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "l1",
          "name": "Lower 1",
          "lifts": [
            {
              "key": "l1-1",
              "exerciseId": "leg-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-2",
              "exerciseId": "seated-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-3",
              "exerciseId": "leg-extension",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-4",
              "exerciseId": "hip-abduction-machine",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-5",
              "exerciseId": "standing-calf-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-6",
              "exerciseId": "cable-crunch",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "u2",
          "name": "Upper 2",
          "lifts": [
            {
              "key": "u2-1",
              "exerciseId": "assisted-pullup",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-2",
              "exerciseId": "smith-bench-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-3",
              "exerciseId": "cable-row-1arm",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-4",
              "exerciseId": "cable-lateral-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-5",
              "exerciseId": "reverse-pec-deck",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-6",
              "exerciseId": "overhead-cable-extension",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-7",
              "exerciseId": "preacher-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "l2",
          "name": "Lower 2",
          "lifts": [
            {
              "key": "l2-1",
              "exerciseId": "hack-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l2-2",
              "exerciseId": "lying-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l2-3",
              "exerciseId": "back-extension",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l2-4",
              "exerciseId": "hip-adduction-machine",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l2-5",
              "exerciseId": "seated-calf-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l2-6",
              "exerciseId": "pallof-press",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        2,
        4,
        5
      ],
      "lighterWeeks": [
        5,
        10
      ],
      "weekSets": []
    }
  },
  {
    "id": "full-body-muscle-3",
    "name": "Full body, muscle focus",
    "summary": "Three different full-body days in the 8–15 rep range, for 10 weeks. Lighter weeks at 5 and 10; one more set on every lift from week 6.",
    "equipment": "Machines, cables, dumbbells and a bench",
    "plan": {
      "name": "Full body muscle",
      "weeks": 10,
      "days": [
        {
          "key": "a",
          "name": "Full body A",
          "lifts": [
            {
              "key": "a-1",
              "exerciseId": "hack-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-2",
              "exerciseId": "incline-db-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-3",
              "exerciseId": "lat-pulldown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-4",
              "exerciseId": "seated-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-5",
              "exerciseId": "db-lateral-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-6",
              "exerciseId": "cable-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "b",
          "name": "Full body B",
          "lifts": [
            {
              "key": "b-1",
              "exerciseId": "db-rdl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-2",
              "exerciseId": "chest-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-3",
              "exerciseId": "chest-supported-db-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-4",
              "exerciseId": "leg-extension",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-5",
              "exerciseId": "cable-pushdown",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-6",
              "exerciseId": "standing-calf-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "c",
          "name": "Full body C",
          "lifts": [
            {
              "key": "c-1",
              "exerciseId": "leg-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-2",
              "exerciseId": "db-shoulder-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-3",
              "exerciseId": "cable-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-4",
              "exerciseId": "db-hip-thrust",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-5",
              "exerciseId": "cable-fly",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-6",
              "exerciseId": "face-pull",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-7",
              "exerciseId": "cable-crunch",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        3,
        5
      ],
      "lighterWeeks": [
        5,
        10
      ],
      "weekSets": [
        {
          "fromWeek": 6,
          "setsDelta": 1
        }
      ]
    }
  },
  {
    "id": "home-dumbbells-3",
    "name": "Home dumbbells, three days",
    "summary": "Three different full-body days with adjustable dumbbells, a bench and a pull-up bar, for 10 weeks. Lighter weeks at 5 and 10.",
    "equipment": "Adjustable dumbbells, a bench and a pull-up bar",
    "plan": {
      "name": "Home dumbbells",
      "weeks": 10,
      "days": [
        {
          "key": "a",
          "name": "Home A",
          "lifts": [
            {
              "key": "a-1",
              "exerciseId": "goblet-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-2",
              "exerciseId": "db-bench",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-3",
              "exerciseId": "db-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-4",
              "exerciseId": "single-leg-db-rdl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "a-5",
              "exerciseId": "db-lateral-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-6",
              "exerciseId": "dead-bug",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "b",
          "name": "Home B",
          "lifts": [
            {
              "key": "b-1",
              "exerciseId": "db-rdl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-2",
              "exerciseId": "standing-db-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-3",
              "exerciseId": "chinup",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Use a band for help if you cannot do 6 yet."
            },
            {
              "key": "b-4",
              "exerciseId": "bulgarian-split-squat",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "b-5",
              "exerciseId": "db-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-6",
              "exerciseId": "db-overhead-extension",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "c",
          "name": "Home C",
          "lifts": [
            {
              "key": "c-1",
              "exerciseId": "db-step-up",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "c-2",
              "exerciseId": "incline-db-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-3",
              "exerciseId": "chest-supported-db-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-4",
              "exerciseId": "db-hip-thrust",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-5",
              "exerciseId": "db-rear-delt-fly",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-6",
              "exerciseId": "db-calf-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        3,
        5
      ],
      "lighterWeeks": [
        5,
        10
      ],
      "weekSets": []
    }
  },
  {
    "id": "upper-lower-30-4",
    "name": "Upper and lower in 30 minutes",
    "summary": "Four short sessions a week, four lifts each, for 8 weeks. Lighter weeks at 4 and 8.",
    "equipment": "Machines, dumbbells and a bench",
    "plan": {
      "name": "Thirty-minute upper and lower",
      "weeks": 8,
      "days": [
        {
          "key": "ua",
          "name": "Upper A",
          "lifts": [
            {
              "key": "ua-1",
              "exerciseId": "chest-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "ua-2",
              "exerciseId": "lat-pulldown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "ua-3",
              "exerciseId": "db-shoulder-press",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "ua-4",
              "exerciseId": "seated-row",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 3,
          "finisherMin": 0
        },
        {
          "key": "la",
          "name": "Lower A",
          "lifts": [
            {
              "key": "la-1",
              "exerciseId": "leg-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "la-2",
              "exerciseId": "seated-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "la-3",
              "exerciseId": "leg-extension",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "la-4",
              "exerciseId": "standing-calf-raise",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 3,
          "finisherMin": 0
        },
        {
          "key": "ub",
          "name": "Upper B",
          "lifts": [
            {
              "key": "ub-1",
              "exerciseId": "incline-db-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "ub-2",
              "exerciseId": "cable-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "ub-3",
              "exerciseId": "db-lateral-raise",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "ub-4",
              "exerciseId": "cable-pushdown",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 3,
          "finisherMin": 0
        },
        {
          "key": "lb",
          "name": "Lower B",
          "lifts": [
            {
              "key": "lb-1",
              "exerciseId": "hack-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "lb-2",
              "exerciseId": "db-rdl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "lb-3",
              "exerciseId": "db-walking-lunge",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "lb-4",
              "exerciseId": "cable-crunch",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 3,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        2,
        4,
        5
      ],
      "lighterWeeks": [
        4,
        8
      ],
      "weekSets": []
    }
  },
  {
    "id": "upper-lower-strength-4",
    "name": "Upper and lower, strength focus",
    "summary": "Upper and lower twice each a week, each day led by one heavy barbell lift, for 10 weeks. Lighter weeks at 5 and 10.",
    "equipment": "Barbell and a rack with safeties, bench, pull-up bar, dumbbells, cables and machines",
    "plan": {
      "name": "Upper and lower strength",
      "weeks": 10,
      "days": [
        {
          "key": "u1",
          "name": "Upper: bench",
          "lifts": [
            {
              "key": "u1-1",
              "exerciseId": "barbell-bench-press",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 4,
              "repMax": 6,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "u1-2",
              "exerciseId": "barbell-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 8,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "u1-3",
              "exerciseId": "db-shoulder-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-4",
              "exerciseId": "lat-pulldown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-5",
              "exerciseId": "ez-skullcrusher",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-6",
              "exerciseId": "hammer-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "l1",
          "name": "Lower: squat",
          "lifts": [
            {
              "key": "l1-1",
              "exerciseId": "barbell-back-squat",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 4,
              "repMax": 6,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "l1-2",
              "exerciseId": "barbell-rdl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "l1-3",
              "exerciseId": "leg-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-4",
              "exerciseId": "lying-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-5",
              "exerciseId": "standing-calf-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-6",
              "exerciseId": "hanging-knee-raise",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "u2",
          "name": "Upper: press",
          "lifts": [
            {
              "key": "u2-1",
              "exerciseId": "barbell-overhead-press",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 4,
              "repMax": 6,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "u2-2",
              "exerciseId": "chinup",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 4,
              "repMax": 8,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Swap to the assisted pull-up until you can do 4."
            },
            {
              "key": "u2-3",
              "exerciseId": "incline-db-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-4",
              "exerciseId": "seated-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-5",
              "exerciseId": "db-lateral-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-6",
              "exerciseId": "barbell-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "l2",
          "name": "Lower: deadlift",
          "lifts": [
            {
              "key": "l2-1",
              "exerciseId": "barbell-deadlift",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 3,
              "repMax": 5,
              "restSec": 210,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "l2-2",
              "exerciseId": "bulgarian-split-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "l2-3",
              "exerciseId": "barbell-hip-thrust",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l2-4",
              "exerciseId": "seated-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l2-5",
              "exerciseId": "seated-calf-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l2-6",
              "exerciseId": "cable-crunch",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        2,
        4,
        5
      ],
      "lighterWeeks": [
        5,
        10
      ],
      "weekSets": []
    }
  },
  {
    "id": "push-pull-legs-6",
    "name": "Push, pull, legs, twice a week",
    "summary": "Six days a week, each muscle twice, for 12 weeks. Week 1 eases in with a set less. Lighter weeks at 6 and 12.",
    "equipment": "Full gym: barbell and a rack with safeties, pull-up bar, dip station, dumbbells, cables and machines",
    "plan": {
      "name": "Push, pull, legs",
      "weeks": 12,
      "days": [
        {
          "key": "push1",
          "name": "Push 1",
          "lifts": [
            {
              "key": "push1-1",
              "exerciseId": "barbell-bench-press",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 8,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "push1-2",
              "exerciseId": "barbell-overhead-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "push1-3",
              "exerciseId": "incline-db-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "push1-4",
              "exerciseId": "cable-lateral-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "push1-5",
              "exerciseId": "cable-pushdown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "push1-6",
              "exerciseId": "overhead-cable-extension",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "pull1",
          "name": "Pull 1",
          "lifts": [
            {
              "key": "pull1-1",
              "exerciseId": "barbell-row",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 150,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "pull1-2",
              "exerciseId": "pullup",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 10,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull1-3",
              "exerciseId": "cable-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull1-4",
              "exerciseId": "face-pull",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull1-5",
              "exerciseId": "barbell-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull1-6",
              "exerciseId": "hammer-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "legs1",
          "name": "Legs 1",
          "lifts": [
            {
              "key": "legs1-1",
              "exerciseId": "barbell-back-squat",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 8,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "legs1-2",
              "exerciseId": "barbell-rdl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "legs1-3",
              "exerciseId": "leg-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs1-4",
              "exerciseId": "lying-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs1-5",
              "exerciseId": "standing-calf-raise",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs1-6",
              "exerciseId": "hanging-knee-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "push2",
          "name": "Push 2",
          "lifts": [
            {
              "key": "push2-1",
              "exerciseId": "db-bench",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "push2-2",
              "exerciseId": "db-shoulder-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "push2-3",
              "exerciseId": "chest-dip",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Lean forward a little. Stop short of any shoulder pain."
            },
            {
              "key": "push2-4",
              "exerciseId": "cable-fly",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "push2-5",
              "exerciseId": "db-lateral-raise",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 20,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "push2-6",
              "exerciseId": "ez-skullcrusher",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "pull2",
          "name": "Pull 2",
          "lifts": [
            {
              "key": "pull2-1",
              "exerciseId": "lat-pulldown",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull2-2",
              "exerciseId": "chest-supported-db-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull2-3",
              "exerciseId": "straight-arm-pulldown",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull2-4",
              "exerciseId": "reverse-pec-deck",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull2-5",
              "exerciseId": "incline-db-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull2-6",
              "exerciseId": "preacher-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "legs2",
          "name": "Legs 2",
          "lifts": [
            {
              "key": "legs2-1",
              "exerciseId": "hack-squat",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 150,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs2-2",
              "exerciseId": "barbell-hip-thrust",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs2-3",
              "exerciseId": "bulgarian-split-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "legs2-4",
              "exerciseId": "seated-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs2-5",
              "exerciseId": "leg-extension",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs2-6",
              "exerciseId": "seated-calf-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs2-7",
              "exerciseId": "cable-crunch",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        2,
        3,
        4,
        5,
        6
      ],
      "lighterWeeks": [
        6,
        12
      ],
      "weekSets": [
        {
          "fromWeek": 1,
          "setsDelta": -1
        },
        {
          "fromWeek": 2,
          "setsDelta": 0
        }
      ]
    }
  },
  {
    "id": "upper-lower-ppl-5",
    "name": "Five days: upper, lower, push, pull, legs",
    "summary": "A heavier upper and lower pair, then push, pull and legs for volume, for 12 weeks. Lighter weeks at 6 and 12; a set more from week 8.",
    "equipment": "Full gym: barbell and a rack with safeties, pull-up bar, dumbbells, cables and machines",
    "plan": {
      "name": "Upper, lower, push, pull, legs",
      "weeks": 12,
      "days": [
        {
          "key": "upper",
          "name": "Upper",
          "lifts": [
            {
              "key": "upper-1",
              "exerciseId": "barbell-bench-press",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 8,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "upper-2",
              "exerciseId": "barbell-row",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "upper-3",
              "exerciseId": "barbell-overhead-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 8,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "upper-4",
              "exerciseId": "lat-pulldown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "upper-5",
              "exerciseId": "barbell-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "upper-6",
              "exerciseId": "ez-skullcrusher",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "lower",
          "name": "Lower",
          "lifts": [
            {
              "key": "lower-1",
              "exerciseId": "barbell-back-squat",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 4,
              "repMax": 6,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "lower-2",
              "exerciseId": "barbell-rdl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 8,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "lower-3",
              "exerciseId": "leg-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "lower-4",
              "exerciseId": "seated-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "lower-5",
              "exerciseId": "standing-calf-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "push",
          "name": "Push",
          "lifts": [
            {
              "key": "push-1",
              "exerciseId": "incline-db-press",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "push-2",
              "exerciseId": "db-shoulder-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "push-3",
              "exerciseId": "pec-deck",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "push-4",
              "exerciseId": "cable-lateral-raise",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "push-5",
              "exerciseId": "cable-pushdown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "pull",
          "name": "Pull",
          "lifts": [
            {
              "key": "pull-1",
              "exerciseId": "pullup",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 10,
              "restSec": 150,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull-2",
              "exerciseId": "chest-supported-db-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull-3",
              "exerciseId": "cable-row-1arm",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull-4",
              "exerciseId": "face-pull",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull-5",
              "exerciseId": "hammer-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "pull-6",
              "exerciseId": "incline-db-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "legs",
          "name": "Legs",
          "lifts": [
            {
              "key": "legs-1",
              "exerciseId": "hack-squat",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 150,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs-2",
              "exerciseId": "barbell-hip-thrust",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs-3",
              "exerciseId": "db-walking-lunge",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "legs-4",
              "exerciseId": "lying-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs-5",
              "exerciseId": "leg-extension",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "legs-6",
              "exerciseId": "cable-crunch",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        2,
        3,
        5,
        6
      ],
      "lighterWeeks": [
        6,
        12
      ],
      "weekSets": [
        {
          "fromWeek": 1,
          "setsDelta": -1
        },
        {
          "fromWeek": 2,
          "setsDelta": 0
        },
        {
          "fromWeek": 8,
          "setsDelta": 1
        }
      ]
    }
  },
  {
    "id": "strength-block-4",
    "name": "Strength block, four days",
    "summary": "One heavy barbell lift leads each day, with three rounds of three building weeks and a lighter fourth, for 12 weeks.",
    "equipment": "Barbell and a rack with safeties, bench, pull-up bar, dumbbells, cables and machines",
    "plan": {
      "name": "Strength block",
      "weeks": 12,
      "days": [
        {
          "key": "squat",
          "name": "Squat day",
          "lifts": [
            {
              "key": "squat-1",
              "exerciseId": "barbell-back-squat",
              "sets": 3,
              "optionalSets": 0,
              "byWeek": [
                {
                  "fromWeek": 1,
                  "sets": 3,
                  "optionalSets": 0
                },
                {
                  "fromWeek": 5,
                  "sets": 4,
                  "optionalSets": 0
                },
                {
                  "fromWeek": 9,
                  "sets": 5,
                  "optionalSets": 0
                }
              ],
              "repMin": 3,
              "repMax": 5,
              "restSec": 240,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "squat-2",
              "exerciseId": "barbell-rdl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 8,
              "restSec": 180,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "squat-3",
              "exerciseId": "bulgarian-split-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "squat-4",
              "exerciseId": "seated-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "squat-5",
              "exerciseId": "hanging-knee-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "bench",
          "name": "Bench day",
          "lifts": [
            {
              "key": "bench-1",
              "exerciseId": "barbell-bench-press",
              "sets": 3,
              "optionalSets": 0,
              "byWeek": [
                {
                  "fromWeek": 1,
                  "sets": 3,
                  "optionalSets": 0
                },
                {
                  "fromWeek": 5,
                  "sets": 4,
                  "optionalSets": 0
                },
                {
                  "fromWeek": 9,
                  "sets": 5,
                  "optionalSets": 0
                }
              ],
              "repMin": 3,
              "repMax": 5,
              "restSec": 240,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "bench-2",
              "exerciseId": "barbell-row",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 8,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "bench-3",
              "exerciseId": "db-shoulder-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "bench-4",
              "exerciseId": "chinup",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 8,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "bench-5",
              "exerciseId": "ez-skullcrusher",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "deadlift",
          "name": "Deadlift day",
          "lifts": [
            {
              "key": "deadlift-1",
              "exerciseId": "barbell-deadlift",
              "sets": 3,
              "optionalSets": 0,
              "byWeek": [
                {
                  "fromWeek": 1,
                  "sets": 2,
                  "optionalSets": 0
                },
                {
                  "fromWeek": 5,
                  "sets": 3,
                  "optionalSets": 0
                },
                {
                  "fromWeek": 9,
                  "sets": 3,
                  "optionalSets": 1
                }
              ],
              "repMin": 3,
              "repMax": 5,
              "restSec": 240,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "deadlift-2",
              "exerciseId": "leg-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "deadlift-3",
              "exerciseId": "barbell-hip-thrust",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "deadlift-4",
              "exerciseId": "back-extension",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "deadlift-5",
              "exerciseId": "standing-calf-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "deadlift-6",
              "exerciseId": "pallof-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "press",
          "name": "Press day",
          "lifts": [
            {
              "key": "press-1",
              "exerciseId": "barbell-overhead-press",
              "sets": 3,
              "optionalSets": 0,
              "byWeek": [
                {
                  "fromWeek": 1,
                  "sets": 3,
                  "optionalSets": 0
                },
                {
                  "fromWeek": 5,
                  "sets": 4,
                  "optionalSets": 0
                },
                {
                  "fromWeek": 9,
                  "sets": 5,
                  "optionalSets": 0
                }
              ],
              "repMin": 3,
              "repMax": 5,
              "restSec": 210,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "press-2",
              "exerciseId": "incline-db-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "press-3",
              "exerciseId": "lat-pulldown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "press-4",
              "exerciseId": "face-pull",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "press-5",
              "exerciseId": "barbell-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "press-6",
              "exerciseId": "db-lateral-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        2,
        4,
        5
      ],
      "lighterWeeks": [
        4,
        8,
        12
      ],
      "weekSets": []
    }
  },
  {
    "id": "dumbbell-advanced-4",
    "name": "Advanced dumbbells, four days",
    "summary": "High-volume upper and lower days with dumbbells, a bench and a pull-up bar, for 12 weeks. Lighter weeks at 6 and 12; a set more from week 8.",
    "equipment": "Dumbbells (heavy pairs), an adjustable bench and a pull-up bar",
    "plan": {
      "name": "Advanced dumbbells",
      "weeks": 12,
      "days": [
        {
          "key": "u1",
          "name": "Upper 1",
          "lifts": [
            {
              "key": "u1-1",
              "exerciseId": "db-bench",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-2",
              "exerciseId": "db-row",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-3",
              "exerciseId": "chinup",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-4",
              "exerciseId": "arnold-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-5",
              "exerciseId": "db-lateral-raise",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 20,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u1-6",
              "exerciseId": "incline-db-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "l1",
          "name": "Lower 1",
          "lifts": [
            {
              "key": "l1-1",
              "exerciseId": "bulgarian-split-squat",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "l1-2",
              "exerciseId": "db-rdl",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-3",
              "exerciseId": "db-hip-thrust",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-4",
              "exerciseId": "db-calf-raise",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l1-5",
              "exerciseId": "hanging-knee-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "u2",
          "name": "Upper 2",
          "lifts": [
            {
              "key": "u2-1",
              "exerciseId": "incline-db-press",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-2",
              "exerciseId": "chest-supported-db-row",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-3",
              "exerciseId": "pullup",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-4",
              "exerciseId": "db-fly",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-5",
              "exerciseId": "db-rear-delt-fly",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-6",
              "exerciseId": "db-overhead-extension",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "u2-7",
              "exerciseId": "hammer-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "l2",
          "name": "Lower 2",
          "lifts": [
            {
              "key": "l2-1",
              "exerciseId": "goblet-squat",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l2-2",
              "exerciseId": "single-leg-db-rdl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "l2-3",
              "exerciseId": "db-walking-lunge",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "l2-4",
              "exerciseId": "db-step-up",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "l2-5",
              "exerciseId": "db-calf-raise",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "l2-6",
              "exerciseId": "lying-leg-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        2,
        4,
        5
      ],
      "lighterWeeks": [
        6,
        12
      ],
      "weekSets": [
        {
          "fromWeek": 8,
          "setsDelta": 1
        }
      ]
    }
  },
  {
    "id": "full-body-advanced-3",
    "name": "Full body, three hard days",
    "summary": "For three days a week at the advanced level: heavy compound lifts plus volume, for 12 weeks. Lighter weeks at 6 and 12; a set more from week 8.",
    "equipment": "Full gym: barbell and a rack with safeties, pull-up bar, dumbbells, cables and machines",
    "plan": {
      "name": "Full body advanced",
      "weeks": 12,
      "days": [
        {
          "key": "a",
          "name": "Day A",
          "lifts": [
            {
              "key": "a-1",
              "exerciseId": "barbell-back-squat",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 8,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "a-2",
              "exerciseId": "barbell-bench-press",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 180,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Needs a rack with safeties: the phone asks first."
            },
            {
              "key": "a-3",
              "exerciseId": "lat-pulldown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-4",
              "exerciseId": "lying-leg-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-5",
              "exerciseId": "db-lateral-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-6",
              "exerciseId": "cable-crunch",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "b",
          "name": "Day B",
          "lifts": [
            {
              "key": "b-1",
              "exerciseId": "barbell-deadlift",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 4,
              "repMax": 6,
              "restSec": 210,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": "Start with the empty bar the first time. Leave 1–2 reps in the tank."
            },
            {
              "key": "b-2",
              "exerciseId": "db-shoulder-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-3",
              "exerciseId": "chest-supported-db-row",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-4",
              "exerciseId": "bulgarian-split-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": "Reps per leg."
            },
            {
              "key": "b-5",
              "exerciseId": "cable-fly",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-6",
              "exerciseId": "barbell-curl",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "c",
          "name": "Day C",
          "lifts": [
            {
              "key": "c-1",
              "exerciseId": "leg-press",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-2",
              "exerciseId": "incline-db-press",
              "sets": 4,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-3",
              "exerciseId": "pullup",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 5,
              "repMax": 10,
              "restSec": 150,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-4",
              "exerciseId": "barbell-hip-thrust",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-5",
              "exerciseId": "face-pull",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 12,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-6",
              "exerciseId": "cable-pushdown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "c-7",
              "exerciseId": "standing-calf-raise",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 60,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        1,
        3,
        5
      ],
      "lighterWeeks": [
        6,
        12
      ],
      "weekSets": [
        {
          "fromWeek": 1,
          "setsDelta": -1
        },
        {
          "fromWeek": 2,
          "setsDelta": 0
        },
        {
          "fromWeek": 8,
          "setsDelta": 1
        }
      ]
    }
  },
  {
    "id": "maintain-2",
    "name": "Keep what you have built, two days",
    "summary": "For busy stretches after the beginner level: two full-body sessions a week to hold strength and muscle, for 12 weeks.",
    "equipment": "Machines, dumbbells and a bench",
    "plan": {
      "name": "Two-day maintenance",
      "weeks": 12,
      "days": [
        {
          "key": "a",
          "name": "Day A",
          "lifts": [
            {
              "key": "a-1",
              "exerciseId": "leg-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 150,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-2",
              "exerciseId": "db-bench",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 6,
              "repMax": 10,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-3",
              "exerciseId": "lat-pulldown",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-4",
              "exerciseId": "db-rdl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "a-5",
              "exerciseId": "pallof-press",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        },
        {
          "key": "b",
          "name": "Day B",
          "lifts": [
            {
              "key": "b-1",
              "exerciseId": "goblet-squat",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 120,
              "warmup": true,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-2",
              "exerciseId": "db-shoulder-press",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-3",
              "exerciseId": "seated-row",
              "sets": 3,
              "optionalSets": 0,
              "repMin": 8,
              "repMax": 12,
              "restSec": 90,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-4",
              "exerciseId": "seated-leg-curl",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 12,
              "restSec": 75,
              "warmup": false,
              "progression": "double",
              "startWeight": null,
              "note": null
            },
            {
              "key": "b-5",
              "exerciseId": "dead-bug",
              "sets": 2,
              "optionalSets": 0,
              "repMin": 10,
              "repMax": 15,
              "restSec": 45,
              "warmup": false,
              "progression": "reps",
              "startWeight": null,
              "note": null
            }
          ],
          "warmupMin": 5,
          "finisherMin": 0
        }
      ],
      "weekdays": [
        2,
        5
      ],
      "lighterWeeks": [],
      "weekSets": []
    }
  }
];
