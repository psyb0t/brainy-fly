# brainy-fly

A fruit fly flies around a 3D meadow, and two published models of real fly brains decide part of what it does. One is a trained model of the fly's eye. The other simulates the fly's whole brain, wired cell by cell the way the real one is. On a second page the same fly trades a month of EURUSD against coin flippers. The rest is code I wrote, and this repository says which part is which.

Watch it in the meadow at https://psyb0t.github.io/brainy-fly/ and trading a market at https://psyb0t.github.io/brainy-fly/trading.html.

The video walks through both pages, the papers behind the two brains and the trading results:

[![I plugged two fruit fly brain models into a 3D fly, then let it trade EURUSD](https://img.youtube.com/vi/0KGDwQEwtXE/maxresdefault.jpg)](https://www.youtube.com/watch?v=0KGDwQEwtXE)

## What you see

The meadow page plays back two recorded flights, and the trading page a third.

- **Left alone in the meadow.** Sixteen flies are let loose, each in its own meadow with food, dung and mushrooms. They get hungry and tired, smell food, land, eat, take a shit and take off again. The page plays the fly that did the most different things. It also tells you how the same sixteen meadows went with the nose switched off.
- **Getting pushed around.** Gusts shove the fly and balls fly at it. Its eye brain notices the drift and the fly steers back. When a ball comes at it, it jumps out of the way.
- **Trading a market**, on its own page. The fly hovers among a month of hourly EURUSD candles and its brains decide when to open and close trades. A fixed book pays the spread, swaps and commission, and 100 coin flippers trade the same bars with the same book for comparison. In the run on the page, the ten flies ended the month between 9285 and 10595 from 10000, and the coin flippers between 8831 and 11152 with 10074 in the middle. The fly shown, the middle one of the ten, did better than 65 of the 100 coin flippers. That's chance, not skill. [docs/candle-field.md](docs/candle-field.md) explains what the brain decides and what I made up.

Next to the 3D view you see the picture on the fly's eye, how hard each sense drives the brain, which brain cells fire, and the moment the body follows them.

## Honest status

It's a puppet with two real brains plugged in. Both brains run at every step and both have a say in every move. My code decides what goes into them, how their firing gets read and when the fly acts on it. If you came for "a real fly brain flies a fly", this isn't it, and as far as I know nobody has built that yet. [docs/how-it-works.md](docs/how-it-works.md) goes through every link from the senses to the actions and says who decides it.

In the run on the page, 10 of 16 flies found something to eat with their nose on and 1 of 16 with it off. An earlier run with the same settings gave 8 and 3, because the brain simulation is random from step to step. So the brain's sense of smell does move the fly, but sixteen flies are too few to say by how much.

## How it got here

I took the two published brains, ported both to the GPU so that many flies run at once, and built the meadow around them. Then I found that any smell sets almost the whole brain firing, so I cut four groups of connections to calm it down. Later a code review found four bugs in my port of the whole brain. With those fixed, my port reproduces the authors' own published test run almost exactly, and the fly got clearly worse at finding food. [docs/story.md](docs/story.md) tells the long version, including what I tried that didn't work.

## Build it yourself

You need Linux with an NVIDIA GPU, the NVIDIA container toolkit, Docker, Make and Git. Everything else runs inside one Docker image that `make` builds.

```bash
git clone https://github.com/psyb0t/brainy-fly
cd brainy-fly
make build
```

`make build` downloads the authors' model and the fly wiring data, prepares the wiring, calibrates the eye, records the flights and writes `website/index.html` and `website/trading.html`. Every step writes into `data/` and only runs again when its inputs change. The trading flight needs market bars. Copy `.env.example` to `.env` and set `MARKET_DATA_URL` to a market data API, or pass `MARKET_FILE=bars.csv` with columns time, open, high, low and close.

| Command | What it does |
| --- | --- |
| `make fetch` | Download the inputs, each at a fixed version, and check the wiring annotations against their checksum |
| `make wiring` | Turn the published wiring into the files the whole brain runs on, including the calmed version |
| `make test` | Run each brain on its authors' own test and compare the results with theirs |
| `make eye` | Calibrate what the eye brain reports and record the pushed-around flight |
| `make near` | Learn how the eye's motion cells tell that something is close |
| `make answers` | Feed the whole brain random senses, record what it does and fit the readout |
| `make days` | Record the sixteen flies, with and without a nose |
| `make market` | Load a market's bars and costs from the market data API at `MARKET_DATA_URL` in `.env` (see `.env.example`), or from `MARKET_FILE` |
| `make trades` | Record ten flies and 100 coin flippers trading that market |
| `make build` | All of the above, then the page |
| `make serve` | Serve `website/` on http://127.0.0.1:8000 |
| `make lint`, `make format` | Check or fix the Python, JavaScript and shell sources |

`make help` lists every target. The meadows and flies come from seeds, so `make days FIRST_SEED=2000` records sixteen different flies.

## Layout

| Path | What's in it |
| --- | --- |
| `src/` | The brains on the GPU (Python), the meadow and the fly's body (JavaScript), the page |
| `scripts/` | Downloading the inputs, compiling the eye's inner loop to WebAssembly |
| `website/` | The finished pages, which GitHub Pages serves |
| `docs/` | The story, how it works, the candle field, credits |
| `data/` | Downloads and everything built from them, not in Git |

## Credits and license

My code here is MIT licensed. It runs on other people's work:
- the whole-brain model by Shiu et al. (MIT);
- the eye model flyvis by Lappalainen et al. (MIT);
- the fly's 3D body from flybody (Apache 2.0);
- the FlyWire wiring data (CC BY-NC 4.0).

Both pages are built from FlyWire data, so nobody may use them commercially. [docs/credits.md](docs/credits.md) lists the papers to cite and the exact versions used.
