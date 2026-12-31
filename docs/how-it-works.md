# How it works, and who decides what

Every 20 ms of the fly's life goes through the same loop. This page walks through it and marks each part as one of three things:
- **brain**: a published model, unchanged;
- **fitted**: a readout I fitted to a brain's own firing;
- **mine**: code or a number I wrote or picked.

## One step

1. **The body moves.** Simple flight physics turns the speed the fly wants into a new position. *Mine.*
2. **The eye gets a picture.** Rays go from each of the eye's 721 lenses into the meadow, and each lens gets the brightness of what it hits. *Mine.*
3. **The eye brain answers.** flyvis turns the picture into the firing of its cells, including the motion cells that tell which way things move across the eye. *Brain.*
4. **The eye's firing is read.**
   - The fly's own drift (sideways and up or down), from a linear readout of the motion cells. *Fitted.*
   - Something big coming at it, from how the motion spreads out from one spot. *Fitted threshold, mine otherwise.*
   - How close things are on the left and on the right. *Fitted.*
5. **The world becomes input for the whole brain.** Each sense drives a group of real sensory cells at a rate in spikes per second:
   - smell, from each food's distance and strength, separately for the left and right antenna, weaker once the nose gets used to it and stronger when the fly is hungry (*mine*, the brain has no smell physics);
   - closeness, from step 4, only in flight and more when the fly wants to land (*mine*);
   - looming, from step 4 (*mine*);
   - sugar, while the fly stands on food, more when it's hungry (*mine*);
   - wind, in gusts every 6 seconds while it stands (*mine*).
6. **The whole brain answers.** The Shiu et al. simulation runs 20 ms on the calmed wiring. It hears the eye one step late, because both brains run at the same time. *Brain, on wiring I changed* (see [story.md](story.md)).
7. **The whole brain's firing is read.** Linear readouts of the cells that carry commands to the body give six numbers: which side the smell is on, whether the smell is too strong, the landing command, the jump command, the eating command, and how active the command cells are overall. *Fitted.*
8. **The body acts.** Fixed thresholds turn those numbers into actions. *Mine.*

The body's needs run beside the loop. Hunger grows while flying and falls while eating, tiredness grows while flying and falls while standing, and the gut fills while eating and empties once it's full and the fly has stood still for 1.2 seconds. *Mine.* None of this comes from the brain.

## The numbers I picked

These live in `src/meadow/wanderer.js`. Change one and the fly behaves differently, which is the clearest sign of how much of the behavior they carry.

| What | Value |
| --- | --- |
| Landing command needed to start a landing | 60 Hz |
| Landing command below which a landing is called off | 12 Hz |
| Jump command needed to jump away | 40 Hz |
| Eating command needed to eat | 2 Hz |
| Command cell activity needed to take off again | 300 Hz |
| Smell strength where the pull of a smell fades, and where it turns into a push | 35 Hz, 75 Hz |
| How much more one antenna smells a food on its side | 60% |
| Strongest smell input | 150 Hz |
| Smell strength over which food tempts a hungry fly to land | 20 Hz to 50 Hz |
| How long hunger takes to fill up, tiredness, a rest, a meal, digesting | 70 s, 32 s, 7 s, 6 s, 8 s |

The take-off threshold is the shakiest one. It was 900 Hz until I fixed the bugs in my port of the whole brain, which lowered the command cells' activity, and it had to drop to 300 Hz.

## What each part of the brain gets credit for

- **Steering against gusts and jumping away from balls** (the pushed-around flight) come from the eye brain. My code only reads it and turns its answer into a steering push.
- **Turning toward food** comes from the whole brain's smell readout, which picks the right side 65% of the time. In the run on the page, 4 of 16 flies ate with the nose on and 3 of 16 with it off. Sixteen other flies with the same settings gave 9 and 1, and earlier runs gave 10 and 1, and 8 and 3.
- **Landing, jumping and eating** come from the whole brain's command cells crossing my thresholds. The readouts follow the senses well (0.98 for the jump command against sudden looming, 0.83 for eating against sugar, both correlations on senses the readout never saw), so the brain does pass these signals through.
- **Being hungry, tired or full, and taking a shit** come from my timers alone.

The trading page runs the same loop on a field of candlesticks, with market senses and trading rules in place of the meadow's. [candle-field.md](candle-field.md) marks its parts the same way.

## Files

| File | What it does |
| --- | --- |
| `src/whole_brain/prepare_wiring.py` | Builds the published and the calmed wiring, cell classes and sense groups |
| `src/whole_brain/whole_fly.py` | The Shiu et al. simulation in PyTorch, for several flies at once |
| `src/whole_brain/check_whole_fly.py` | Compares it with the authors' saved sugar run |
| `src/whole_brain/whole_brain.py`, `src/whole_brain/whole_gpu.js` | Runs it step by step for the meadow |
| `src/whole_brain/record_answers.py`, `src/whole_brain/fit_answers.py` | Random senses in, firing out, readouts fitted |
| `src/eye/export_brain.py`, `src/eye/brain.js`, `src/eye/check_brain.js` | The flyvis eye exported, ported to JavaScript and checked |
| `src/eye/gpu_brain.py`, `src/eye/eye_gpu.js` | The flyvis eye on the GPU for many flies |
| `src/eye/measure.js`, `src/eye/fit_calibration.js`, `src/eye/senses.js` | The eye's drift and looming readouts |
| `src/eye/record_near.js`, `src/eye/fit_near.py`, `src/eye/nearness.js` | The eye's closeness readout |
| `src/meadow/world.js`, `src/meadow/places.js` | The meadow and the eye's rays |
| `src/meadow/wanderer.js`, `src/meadow/record_day.js` | The fly left alone, and its recording |
| `src/meadow/pilot.js`, `src/meadow/record_flight.js` | The pushed-around flight, and its recording |
| `src/gpu/gpu_meter.js`, `src/page/gpu_panel.js` | The GPU's readings while a flight is recorded, and the page panel that replays them |
| `src/page/assemble.js`, `src/page/page.html`, `src/page/view.js` and the other page files | The page |
