# brainy-fly

A fruit fly flies around a 3D meadow, and two published models of real fly brains decide part of what it does. One is a trained model of the fly's eye. The other simulates the fly's whole brain, wired cell by cell the way the real one is. On a second page the same fly trades a month of EURUSD against coin flippers. The rest is code I wrote, and this repository says which part is which.

Watch it in the meadow at https://psyb0t.github.io/brainy-fly/ and trading a market at https://psyb0t.github.io/brainy-fly/trading.html.

The video walks through both pages, the papers behind the two brains and the trading results:

[![I plugged two fruit fly brain models into a 3D fly, then let it trade EURUSD](https://img.youtube.com/vi/0KGDwQEwtXE/maxresdefault.jpg)](https://www.youtube.com/watch?v=0KGDwQEwtXE)

## What you see

The meadow page plays back two recorded flights, and the trading page a third.

- **Left alone in the meadow.** Sixteen flies are let loose, each in its own meadow with food, dung and mushrooms. They get hungry and tired, smell food, land, eat, take a shit and take off again. The page plays the fly that did the most different things. It also tells you how the same sixteen meadows went with the nose switched off.
- **Getting pushed around.** Gusts shove the fly and balls fly at it. Its eye brain notices the drift and the fly steers back. When a ball comes at it, it jumps out of the way.
- **Trading a market**, on its own page. The fly hovers among a month of hourly EURUSD candles and its brains decide when to open and close trades. A fixed book pays the spread, swaps and commission, and 100 coin flippers trade the same bars with the same book for comparison. In the run on the page, the ten flies ended the month between 9802 and 10494 from 10000, and the coin flippers between 8857 and 10928 with 9994 in the middle. The fly shown, the middle one of the ten, did better than 77 of the 100 coin flippers. That's chance, not skill. [docs/candle-field.md](docs/candle-field.md) explains what the brain decides and what I made up.

Next to the 3D view you see the picture on the fly's eye, how hard each sense drives the brain, which brain cells fire, and the moment the body follows them. Below the eye, the GPU that ran the brains while the flight was recorded: its power draw, temperature, how busy it was, its memory and the energy used up to that moment, read every half second.

## Honest status

It's a puppet with two real brains plugged in. Both brains run at every step and both have a say in every move. My code decides what goes into them, how their firing gets read and when the fly acts on it. If you came for "a real fly brain flies a fly", this isn't it, and as far as I know nobody has built that yet. [docs/how-it-works.md](docs/how-it-works.md) goes through every link from the senses to the actions and says who decides it.

In the run on the page, 4 of 16 flies found something to eat with their nose on and 3 of 16 with it off. Sixteen other flies with the same settings gave 9 and 1, and earlier runs gave 10 and 1, and 8 and 3, because the brain simulation is random from step to step. So the brain's sense of smell does move the fly, but sixteen flies are too few to say by how much.

## How it got here

I took the two published brains, ported both to the GPU so that many flies run at once, and built the meadow around them. Then I found that any smell sets almost the whole brain firing, so I cut four groups of connections to calm it down. Later a code review found four bugs in my port of the whole brain. With those fixed, my port reproduces the authors' own published test run almost exactly, and the fly got clearly worse at finding food. [docs/story.md](docs/story.md) tells the long version, including what I tried that didn't work.

## Build it yourself

You need Linux with an NVIDIA GPU, the NVIDIA container toolkit, Docker, Make and Git. Everything else runs inside one Docker image that `make` builds.

```bash
git clone https://github.com/psyb0t/brainy-fly
cd brainy-fly
make build
```

`make build` downloads the authors' model and the fly wiring data, prepares the wiring, calibrates the eye, records the flights and writes `website/index.html` and `website/trading.html`. Every step writes into `data/` and only runs again when its inputs change. The trading flight needs a market: bars with every cost per bar, and the account they are traded on, so the flies start from its balance, trade its lot sizes, get refused when the margin runs short and get stopped out. Pass `MARKET_DIR` with a market directory in the [market format](docs/candle-field.md#the-market-format), a `bars.csv` and a `terms.json` that any platform's exporter or a script can write. Or copy `.env.example` to `.env` and set `MARKET_DATA_URL` to a market data API, and `make market` writes the directory from it.

| Command | What it does |
| --- | --- |
| `make fetch` | Download the inputs, each at a fixed version, and check the wiring annotations against their checksum |
| `make wiring` | Turn the published wiring into the files the whole brain runs on, including the calmed version |
| `make test` | Run the unit tests, then each brain on its authors' own test, and compare the results with theirs |
| `make test-unit` | Test the market scripts' checks, costs and indicators, without a GPU or any downloads |
| `make eye` | Calibrate what the eye brain reports and record the pushed-around flight |
| `make near` | Learn how the eye's motion cells tell that something is close |
| `make answers` | Feed the whole brain random senses, record what it does and fit the readout |
| `make days` | Record the sixteen flies, with and without a nose |
| `make market` | Read the market directory at `MARKET_DIR`, or write one from the market data API at `MARKET_DATA_URL` in `.env` (see `.env.example`) |
| `make market-check` | Check a market directory and print what it holds |
| `make trades` | Record ten flies and 100 coin flippers trading that market |
| `make build` | All of the above, then the page |
| `make serve` | Serve `website/` on http://127.0.0.1:8000 |
| `make lint`, `make format` | Check or fix the Python, JavaScript and shell sources |
| `make image` | Build the `brainy-fly` image: the prepared models with the code on top |

`make help` lists every target. The meadows and flies come from seeds, so `make days FIRST_SEED=2000` records sixteen different flies.

### Run it from the image

`make image` prepares every model (the steps above up to `make answers`) and builds a `brainy-fly` image that holds them with the code. The models sit in their own layers below the code, so `make image` after a code change rebuilds only the top layer. The image runs any target that works from the prepared models. Give it the target and its variables, as you would give them to `make`:

```bash
mkdir -p market
docker run --rm --gpus all -e MARKET_DATA_URL \
  -v "$PWD/market:/work/data/market" \
  brainy-fly trades \
  MARKET_SYMBOL=EURUSD MARKET_TIMEFRAME=M5 \
  MARKET_FROM=2026-11-02 MARKET_TO=2026-11-30 FIRST_TRADING_DAY=2026-11-09
```

That writes the API's market directory, the senses and `trades.json` into `market/`. For a market directory of your own, mount it read-only with `-v <market directory>:/market:ro` and pass `MARKET_DIR=/market`. Mount `/work/website` to keep the pages `build` writes. With no target the image prints `make help`. The image never remakes the prepared models, because it holds none of the downloads they come from; run `make image` on the host for that. It runs as the user who ran `make image`, so the directories you mount must be writable by that user.

## Layout

| Path | What's in it |
| --- | --- |
| `src/eye/` | The flyvis eye: exported, ported to JavaScript, run on the GPU, and its readouts |
| `src/whole_brain/` | The Shiu et al. whole brain in PyTorch, its calmed wiring and its fitted readouts |
| `src/gpu/` | The bridge that lets the node recorders step the Python brains, and the GPU meter |
| `src/meadow/` | The meadow, the fly left alone, the pushed-around flight, and their recorders |
| `src/market/` | Market data, the trading senses and rules, and the trade recorder |
| `src/page/` | The page: the 3D view, the charts, and `assemble.js` that bundles it with the recordings |
| `scripts/` | Downloading the inputs, compiling the eye's inner loop to WebAssembly |
| `website/` | The finished pages, which GitHub Pages serves |
| `docs/` | The story, how it works, the candle field, credits |
| `data/` | Downloads and everything built from them, not in Git |

## Where to start

- How one step goes from senses to actions: [docs/how-it-works.md](docs/how-it-works.md), then `src/meadow/wanderer.js`, the fly left alone.
- How the fly decides: `src/meadow/wanderer.js`. Its thresholds are tuned to the whole-brain simulation in `src/whole_brain/whole_fly.py`, so change one and re-check the other.
- The trading: `src/market/trader.js` and [docs/candle-field.md](docs/candle-field.md).
- What the page shows: `src/page/view.js`.

Files that start with `"use strict"` and `require` run in node. Files that use `import` run in the page, and `src/page/assemble.js` bundles them. Every step has a make target, and `make help` lists them.

## Credits and license

My code here is MIT licensed. It runs on other people's work:
- the whole-brain model by Shiu et al. (MIT);
- the eye model flyvis by Lappalainen et al. (MIT);
- the fly's 3D body from flybody (Apache 2.0);
- the FlyWire wiring data (CC BY-NC 4.0).

Both pages are built from FlyWire data, so nobody may use them commercially. [docs/credits.md](docs/credits.md) lists the papers to cite and the exact versions used.
