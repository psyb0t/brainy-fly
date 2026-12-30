# The story

This started as a side bet. Scientists have published complete wiring maps of small animal brains, and I wanted to know whether one of them, run as a simulation, could do anything useful. The fly was the most complete one around, so I gave it a meadow and watched what it did.

## What the scientists gave me

Two brain models, both published in Nature in 2024, plus a body.

**The eye.** flyvis, by Lappalainen and colleagues, is a model of the fly's visual system. Its wiring comes from the real fly's eye, and its authors then trained the strength of each kind of connection so the model reports how the world moves past the fly. They released 50 trained eyes. I use the first one.

**The whole brain.** Shiu and colleagues turned the FlyWire wiring map into a simulation. FlyWire is a map of every cell in an adult fly's brain, about 139,000 of them, and the roughly 15 million connections between them. The simulation treats every cell the same way: each one adds up its inputs, fires when it passes a threshold and then rests for 2.2 ms. Every synapse counts the same, and a connection with ten synapses counts ten times as much as one with one. Nothing in it is trained. The authors showed that it still gets some things right: drive the sugar-tasting cells, and the cells that move the mouth fire.

**The body.** flybody, by Vaxenburg and colleagues, is a 3D model of the fly's body for a physics engine. I only use it to draw the fly.

## What I built on top

### Running it

The eye came in Python. I ported it to JavaScript so the page can run it, and compiled its innermost loop to WebAssembly so it's fast enough. I compared it against flyvis on the authors' own test movie before trusting it. For recording I run the original on the GPU instead, for many flies at once.

The whole brain came as a simulation in Brian2, a Python simulator for spiking cells, and running it once took a while. I rewrote it in PyTorch so it runs on the GPU, with several flies side by side.

### The meadow

The meadow is a small world of grass, sky, plants, food, dung and mushrooms. For every step I trace rays from the fly's eye into the meadow to get the picture its eye sees, and the page draws the same objects in 3D.

### Reading the eye

The eye brain doesn't say "I'm sliding left". It has motion cells, and their firing has to be turned into something a body can use. I flew the fly through eight meadows at random speeds, recorded its motion cells, and fitted a simple linear readout of its own drift. A second readout spots something big coming at it, and a third learns how close things are on each side.

That's enough for the pushed-around flight. A gust shoves the fly, the readout says "sliding right" and the fly steers left.

### Wiring the whole brain to the world

The whole brain has no eyes of its own in this setup and no body. I drive its sensory cells from the meadow:
- the smell cells on each antenna, harder the closer and stronger the food;
- the looming cells, from the eye's "something is coming at me" readout;
- the closeness cells, from the eye's nearness readout;
- the sugar-tasting cells while the fly stands on food;
- the wind cells during gusts.

To read the brain, I fed it thousands of random combinations of senses and recorded the cells that carry commands from the brain to the body. Then I fitted readouts: which side the smell is on, whether a smell is too strong, the landing command, the escape jump command and the eating command.

### The body's own clockwork

Hunger, tiredness and the gut are timers. They aren't in the brain, because the brain simulation has no hunger. A hungry fly smells harder and a tired fly is readier to land, and that's all the timers do to the brain. Eating fills the gut, and a full gut empties wherever the fly is standing.

## What went wrong

### The whole brain lights up

Give the brain one smell and about 9,000 cells start firing, most of them in the part that learns smells (the Kenyon cells). It looks the same whichever side the smell came from, and nearly the same whatever the smell was. A fly can't follow a smell like that.

The cause is that every connection counts the same and nothing holds the activity back. I tried cutting groups of connections to see which ones feed the blowup:
1. excitatory connections into the smell receptor cells;
2. the projection cells exciting each other;
3. the excitatory local cells of the first smell center;
4. the Kenyon cells exciting each other.

Cutting the first one alone did little, and cutting the first, second and fourth still left about 8,300 cells firing. Cutting all four (400,389 of 15,091,983 connections) brought one smell down to about 1,100 cells, and the left and right antennas started giving different answers. That's the "calmed" wiring the meadow runs on. `make wiring` builds it from the published map, so anyone can check exactly what was cut.

This is a change to the real wiring, and I want to say so plainly. The published map is the fly's. The calmed map is the fly's minus four groups of connections that I picked because the simulation behaved better without them.

### Four bugs in my port

A code review of my PyTorch port found four ways it differed from the authors' simulation:
1. Cells rested one step (0.1 ms) too long after firing.
2. Input that reached a resting cell was kept and counted later. In the original it's lost.
3. The outside drive the authors use to make a cell fire was too weak, about 14 mV where they use 68.75 mV, and it landed after the reset instead of before.
4. My check against the authors' saved run drove the sugar cells at 150 Hz. Their run used 200 Hz.

Before the fix, my port matched the authors' sugar run at 0.926 (the correlation between their firing rates and mine, cell by cell). After it, 0.999. The mouth motor cell the authors report fires at 93.0 Hz in mine and 93.27 Hz in theirs.

Then I re-recorded everything that depended on it, and the fly got worse:

| Sixteen flies, 60 seconds each | Landed on something | Ate | Took a shit |
| --- | --- | --- | --- |
| Buggy port, with nose | 16 | 16 | 11 |
| Fixed port, with nose, first run | 8 | 8 | 8 |
| Fixed port, with nose, the run on the page | 11 | 10 | 8 |
| Buggy port, no nose | 2 | 2 | 2 |
| Fixed port, no nose, first run | 4 | 3 | 3 |
| Fixed port, no nose, the run on the page | 2 | 1 | 1 |

The two fixed runs used the same meadows and the same settings. They differ because the brain simulation draws random input at every step, so no two runs come out the same. With sixteen flies, a difference of two or three is noise.

The bugs had been making the fly look smarter than it is. The readout of the smell's side dropped from a correlation of 0.60 to 0.25, and it now gets the side right 65% of the time, where a coin gets 50%. I kept the fixed version.

The fix also moved the brain's overall activity, so I had to move the take-off threshold from 900 Hz to 300 Hz to keep standing flies from never leaving. Numbers like that, which I set by hand, are listed in [how-it-works.md](how-it-works.md).

### Making it faster

The port was slow for a dumb reason. Every 0.1 ms step launched a pile of small GPU jobs from Python and stopped twice to ask the GPU how many cells had fired, so the GPU spent most of its time waiting. I rewrote the step with the same equations as four small GPU programs written by hand in Triton, a Python dialect for GPU code. One updates every cell and writes the ones that fired into a list, one gives the driven cells their outside kicks, one walks each listed spike's synapses 1.8 ms later, and one moves the clock on. Each 20 ms of steps is recorded once and replayed on the GPU, so Python never waits inside a run. A step that fires more cells than the list holds runs again with a bigger list, so no spike is lost.

Ten flies now take about 23 ms per 20 ms of brain time instead of 179 ms, and one fly about 4 ms instead of 121 ms. A trading run with ten flies takes about 0.3 s per bar instead of 2.1 s. The check against the authors' sugar run matches at 0.998, and the mouth motor cell fires at 94.25 Hz against their 93.27 Hz. The random input arrives in a different order than before, so a run doesn't repeat the old version's run exactly, only its statistics.

## The fly trades a market

Then I put the same two brains in a field of candlesticks and let them trade. The market goes in through senses I made up: a smell for oversold and overbought, a breeze for busy bars, sugar and bitter for an open trade's profit and loss. The fly goes in when its landing cells get loud and gets out when its jump cells do. My first try never traded at all: the whole brain bursts for its first second, and that burst set levels the cells never reached again. Measuring the levels over the last 120 bars instead, without the burst, fixed it.

On a month of EURUSD with real costs, ten flies ended between 9802 and 10494 from 10000, inside the spread of 100 coin flippers with the same book. No edge, which is what I expected from brains that have never seen a chart. [candle-field.md](candle-field.md) has the details.

## Where it ended up

Both brains are real in the sense that matters. The eye is the published trained model, and the whole brain reproduces its authors' test to 0.999 on their wiring. But neither drives the body directly. Between them and the fly sit readouts I fitted and thresholds I picked.

The eye part holds up well: the steering and the escape jumps come from what its cells report. The whole brain's part is thinner. With its smell signal, 4 to 10 of 16 flies ate in my runs, mostly 8 to 10. Without it, 1 to 3. Its landing, jump and eating commands do fire when they should. It only does that much on a wiring map I had to calm down first.

Making the map work properly would mean learning the numbers the map doesn't contain: how strong each connection is, how each kind of cell behaves, the electrical connections the microscope can't see. That's years of lab work, and I'm leaving it to the scientists. If someone releases a fly brain model trained against recordings of real flies, this repository is set up to swap it in.
