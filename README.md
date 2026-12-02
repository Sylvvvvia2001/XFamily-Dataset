<h1 align="center">XFamily Dataset</h1>

<p align="center"><a href="https://sylvvvvia2001.github.io/xfamily-benchmark/">Project homepage</a></p>

<p align="center">A benchmark for understanding everyday routines in a smart home.</p>

![The X-Family living room, with the dining area and kitchen visible beyond the sofas.](images/xfamily-living-room.jpg)

XFamily Replay renders 420 days of household routines across six resident profiles. Choose a resident and date to follow the activity timeline and device events in the same 3D home.

[Open XFamily Replay](https://sylvvvvia2001.github.io/XFamily-Dataset/)

## Local commands

Run these from the root of a local XFamily workspace with the simulation tools, motion library, and House assets installed.

```sh
PIPE=simulation/house-day-pipeline
SKILLS=$PIPE/skill-extensions
HOUSE=$PIPE/house-extensions
DAY=simulation/cohort-day-s02-2026-07-07/planner
```

1. **Define a skill.** Start with `$SKILLS/desk_pause.json`. Set the motion, posture, hand, preconditions, effects, and incoming and outgoing graph edges. To use your own animation, export it from the benchmark armature and reference the resulting NPZ file and frame rate in the skill JSON.

   ```sh
   blender -b gesture.blend -P "$SKILLS/export_bound_motion.py" -- \
     --armature Streetwear_MixamoRig --start 1 --end 91 --out gesture.npz
   ```

2. **Add furniture, props, or a room (optional).** Copy `$HOUSE/examples/atelier/house.json` and point it to your GLB models. Define the actor's stances, routes, grasp or moving part, and interaction skill. For a new room, include its shell and cameras A and B.

   ```sh
   python3 "$HOUSE/extend_house.py" inspect my-room/models/cabinet.glb
   python3 "$HOUSE/extend_house.py" build my-room/house.json --out ./my-house
   ```

3. **Generate the day and open the replay.** Replace the sample skill JSON with yours. If you built a house extension, add `--house ./my-house` to the first command. Pass each skill only once, either in the house manifest or on the command line.

   ```sh
   python3 "$SKILLS/extend_activity_graph.py" "$SKILLS/desk_pause.json" \
     --planner "$DAY" --generate S02 --out ./my-planner
   python3 "$SKILLS/replay_skill_sequence.py" build \
     --planner ./my-planner --participant S02 --out ./my-replay
   python3 "$SKILLS/replay_skill_sequence.py" serve --replay ./my-replay --port 8774
   ```

   Open the printed URL for camera or free view. Use fresh output directories for each run.

4. **Export a clip.** Stop the preview with Ctrl+C, then choose a skill listed in `my-replay/replay.json`. Each command writes `A.mp4` and `B.mp4`.

   ```sh
   python3 "$SKILLS/replay_skill_sequence.py" threejs --replay ./my-replay \
     --skill custom.settle_at_desk --out ./threejs-clips
   python3 "$SKILLS/replay_skill_sequence.py" blender --replay ./my-replay \
     --skill custom.settle_at_desk --out ./blender-clips
   ```
