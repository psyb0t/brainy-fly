# The candle field: the fly trades a market

The trading page, `website/trading.html`, puts the fly in a field of candlesticks instead of a meadow. It shows only what the trading uses: the eye's picture, the senses and brain cells that drive the trades, the trades and the money. The fly has no hunger, tiredness or gut here.

Under the 3D view sits an ordinary candlestick chart that plays along: the last 80 bars with the forming one growing, the 200-bar average, a BUY or SELL arrow at each entry, a dashed line to a cross at each exit (green for a win, red for a loss), and the open trade's entry, stop loss and take profit. Below it, an equity chart shows all 110 traders the way a Monte Carlo study shows its runs: the coin flippers as a band from their 5th to their 95th percentile with their median dashed, each fly as a line, and the fly on screen in white. A histogram of final equity sits underneath. Each hourly bar of a market is a candle, and the fly's two brains decide when it opens and closes trades. A fixed book turns those decisions into money, paying the spread, overnight swaps and commission. Coin flippers trade the same bars with the same book, so you can see whether the brain does any better than chance.

It doesn't predict anything. The brains were never trained on markets and nothing here is tuned on profit. It's a way to watch what two real fly brain models do with a stream they were never built for.

Like [how-it-works.md](how-it-works.md), this page marks each part as **brain** (a published model, unchanged), **fitted** (a readout fitted to a brain's own firing) or **mine** (code or a number I picked).

## The field

The fly hovers just past the newest candle and faces the past, so it only ever sees bars that have already closed, plus the bar that is forming. *Mine.*

- Every bar is two candles, one row on each side of the fly, 0.4 cm apart along its path. Each candle has a thin wick from low to high and a thick body from open to close.
- Heights are measured from the current price in units of the market's average bar range (the 14-bar average true range, or ATR). Half an ATR is 1 cm, and the price now sits at the fly's cruising height. So EURUSD and Bitcoin look alike to the fly.
- A bar that rose is pale and one that fell is dark. Brightness is all a fly's eye tells apart. On the page, people also see them in green and red.
- Each bar plays out in 10 steps of 20 ms. Inside a bar only its open, high, low and close are known, so the price runs open, low, high, close on a rising bar and open, high, low, close on a falling one.

## One step

1. **The eye gets a picture of the candles and the eye brain answers.** The same flyvis model as in the meadow, on the same 721 lenses. *Brain.*
2. **The eye's firing is read** into closeness on the left and right and into sudden looming, with the same readouts as in the meadow. *Fitted.*
3. **The market becomes input for the whole brain.** *Mine*, every one:
   - smell on the left antenna for a reason to buy, on the right for a reason to sell, up to 150 Hz. A stochastic says where the close sits in the range of the last N bars, from 0 at the low to 100 at the high, and four of them agreeing is a common way to spot a move that went too far. The buy smell grows as the four stochastics (9,3), (14,3), (40,4) and (60,10) fall from 50 and is full when all four are under 20. It is then weighed by the trend: full when the price is 2 ATR above its 200-bar average, half at the average, none 2 ATR below it. Selling is the mirror image, over 80 and below the average;
   - closeness and looming from step 2, driving the same sensory cells as in the meadow;
   - a breeze when the bar trades more than its usual volume, fully at twice the 20-bar average, up to 40 Hz;
   - sugar while an open trade is in profit and bitter while it's in loss, fully at 1R, up to 150 Hz. R is what a trade risks: the distance from where it went in to its stop.
4. **The whole brain answers.** The Shiu et al. simulation runs 20 ms on the calmed wiring, as in the meadow. *Brain, on wiring I changed.*
5. **The whole brain's firing is read** with the same readouts as in the meadow: the landing command, the jump command and which side the smell is on. *Fitted.*
6. **The fly decides.** *Mine.*
   - When it holds no trade and the landing command gets louder than in 98% of the steps of the last 120 bars, it goes in at the next bar's open. The smell side picks the direction: right of its usual lean (the median over the same 120 bars) means short, otherwise long.
   - When it holds a trade and the jump command gets louder than in 99% of those steps, it gets out at the next bar's open.
   - The first 120 bars only fill those windows. The fly doesn't trade until they are full.

The levels come from the brain's own firing and move with it. They never look at prices or profit.

## The book

The book is the same for the flies and the coin flippers. *Mine.*

| What | Value |
| --- | --- |
| Starting money | the account's balance from the market directory, 10000 from the API |
| Risked per trade | 1% of the money at the stop |
| Stop | 1.5 ATR from the entry |
| Target | 2R |
| Time stop | out at the open after 36 bars |
| Trades at a time | one |

When a bar reaches both the stop and the target, the stop counts. A bar that opens past a level fills at its open. Longs buy at the ask and sell at the bid; shorts the other way round. The bid is the bar's price and the ask is the bid plus the spread.

The book trades the account the market directory gives it:

- It starts from the account's balance and counts money in the account's currency.
- Trade sizes are whole lot steps, rounded down, never more than the largest lot or the volume limit. A trade whose smallest lot would risk more than 1% is not taken.
- A trade is refused when the money left after its commission cannot hold its margin. `make trades` prints how many each trader had refused.
- It charges every cost of every bar: commission on each fill, the opening charge, and the swaps and holding charges of each bar a trade is held into.
- With a stop out, the book checks it at every bar's open. If the money with the open trade valued there falls under it (a share of the margin held, or an amount of money), the trade closes at that price and the account trades nothing more, the way a stop out ends a backtest. `make trades` prints when each fly was stopped out, at what margin level and with how much left. A platform may check more often than once a bar, so on long bars a stop out can come later than there, or not at all when the price comes back within the bar.

## The market format

The flies trade a market directory: `bars.csv` and `terms.json`. Nothing in it belongs to one trading platform. Whatever writes it, an exporter of a platform's backtest, of an exchange or a script, works out every cost per bar, and the book only charges them. `make market-check MARKET_DIR=<directory>` checks one and prints what it holds.

`bars.csv` has one row per bar, oldest first:

| Column | Needed | What it is |
| --- | --- | --- |
| `time` | yes | The bar's open, UTC, in seconds or as an ISO 8601 time |
| `open`, `high`, `low`, `close` | yes | Bid prices |
| `volume` | no | Tick or real volume; 0 when missing |
| `spread` | no | The ask minus the bid, in price units; 0 when missing |
| `commission` | no | Account money per lot, on every fill |
| `commission_part` | no | A share of each fill's value, on every fill, such as 0.00055 for 0.055% |
| `open_long_part`, `open_short_part` | no | A share of the trade's value when it opens, such as an exchange's margin opening fee |
| `swap_long`, `swap_short` | no | Account money per lot, on each bar a trade is held into: the swaps of every night since the bar before, triple nights included |
| `hold_long_part`, `hold_short_part` | no | A share of the trade's opening value, on each bar it is held into, such as an exchange's margin rollover or a swap on the opening price |
| `rate_<CUR>_bid`, `rate_<CUR>_ask` | when the account does not count in CUR | Account money for one unit of CUR at the bar's open, for each currency the profit or the margin is in |

Every cost is positive when the trader pays it and negative when the trader is paid. A cost column that is missing is 0 on every bar. A value in another currency, a fill's value or a margin, converts through the cross rate: a gain at its bid, a loss or a charge at its ask.

`terms.json`:

```json
{
  "name": "EURUSD M5",
  "trading_from": "2026-11-02T00:00:00Z",
  "account": {
    "currency": "USD",
    "balance": 10000,
    "leverage": 100,
    "digits": 2,
    "stop_out": { "kind": "margin_percent", "level": 50 }
  },
  "instrument": {
    "symbol": "EURUSD",
    "digits": 5,
    "contract_size": 100000,
    "profit_currency": "USD",
    "margin_currency": "EUR",
    "lots": { "min": 0.01, "step": 0.01, "max": 100, "limit": null },
    "margin": {
      "uses_price": false,
      "uses_leverage": true,
      "rates": {
        "long": { "open": 1, "hold": 1 },
        "short": { "open": 1, "hold": 1 }
      }
    }
  }
}
```

- `name` and `trading_from` are optional: the market's name on the page, and when trading starts. The bars before it are the warm-up.
- `account.stop_out` is `null` for none, or a `kind` of `margin_percent` (equity as a percent of the margin held) or `money`, with its `level`. `account.digits` rounds the balance after each trade, 2 when missing.
- `instrument.digits` is the number of price decimals the chart shows. `lots.limit` caps the lots of one trade, `null` for none.
- The margin of one lot is the contract size, times the price when `uses_price` is true, divided by the leverage when `uses_leverage` is true, times the side's rate, in `margin_currency`. `open` is the rate for opening a trade and `hold` the rate for keeping one open, used for the stop out. A platform's contract types are combinations of these: a forex pair holds the contract size over the leverage, a CFD the contract's value, a leveraged CFD its value over the leverage.

### From the market data API

Without `MARKET_DIR`, `make market` writes a market directory from the market data API. The API keeps each symbol's trading costs by day, and `src/market/market_api.py` turns every one of them that applies into per-bar costs:

- **Spread**, from each bar's recorded spread. Bars with no spread recorded get that month's estimate from the API.
- **Swaps**, for every night a trade is held over the broker's midnight, taken as 22:00 UTC. Each midnight counts as the weekday of the broker day it ends: none for Saturday and Sunday, triple for the broker's triple-swap day. The swap mode says how to read the rate: points per lot, money per lot in the profit currency, or a yearly percentage of the price (the current price, or the price the trade opened at), spread over 360 days. Swap terms are recorded only from the day the API began keeping them, so earlier bars borrow the first record; `make market` prints how many bars did.
- **Commission**, per lot per side, from the broker's measured commission records. Days without a record borrow the last record before them, or the first one when there is none before.
- **Exchange fees**, for crypto exchanges: the taker fee on each side, plus the margin fee for opening and every 4 hours a short is open.

The API keeps no account, so the account comes from `MARKET_DEPOSIT`, `MARKET_LEVERAGE`, `MARKET_LOTS` and `MARKET_STOP_OUT`. It counts in the symbol's profit currency, and a trade holds its value over the leverage as margin.

## The coin flippers

Each coin flipper starts with the same money and trades the same bars with the same book. On every bar it holds nothing, it goes in with the chance that matches how often the flies went in per bar without a trade, on a side picked by a coin toss.

## What came of it

The run on the page traded EURUSD hourly bars from 2 to 29 November 2026, 480 bars after a 120-bar warm-up, with the broker's spread, swaps and commission.

| Who | Trades | Money at the end, from 10000 |
| --- | --- | --- |
| 10 flies | 57 in all, 4 to 7 each | 9802 to 10494, about 10200 in the middle |
| 100 coin flippers | 5.9 each on average | 8857 to 10928, 9994 in the middle, 48 of 100 above 10000 |

The page plays fly 4, the middle one of the ten. It made 7 trades: 3 hit the target, 4 hit the stop, and it ended at 10202, better than 77 of the 100 coin flippers. Four of its seven trades were longs.

The flies landed inside the coin flippers' spread, so a month of one market shows no edge either way. The brain does decide when to trade, and the ten flies traded differently because the whole brain is random from step to step. Whether that timing beats chance would need many more months and markets than this.

## Running it

`make market` reads the market directory and works out the senses; `make trades` records the flies and coin flippers. Both are part of `make build`.

`MARKET_DIR` names a market directory to trade. Its `trading_from` sets the first trading day, or pass `FIRST_TRADING_DAY`:

```bash
make trades MARKET_DIR=/path/to/market
```

Without `MARKET_DIR`, the bars and costs come from the market data API. Its address goes in `.env` as `MARKET_DATA_URL` (see `.env.example`). The API serves the bars at `/v1/brokers/{broker}/symbols/{symbol}/bars` and the costs at `/v1/brokers/{broker}/symbols/{symbol}/costs`.

```bash
make trades \
  MARKET_SYMBOL=GBPUSD \
  MARKET_FROM=2026-08-01 \
  MARKET_TO=2026-09-30 \
  FIRST_TRADING_DAY=2026-08-15
```

| Variable | Default | What it is |
| --- | --- | --- |
| `MARKET_DIR` | empty | A market directory to trade instead of the API's |
| `MARKET_BROKER`, `MARKET_SYMBOL`, `MARKET_TIMEFRAME` | roboforex-pro, EURUSD, H1 | Which bars to load from the API |
| `MARKET_FROM`, `MARKET_TO` | 2026-09-15, 2026-11-30 | The days to load from the API, warm-up included |
| `MARKET_DEPOSIT`, `MARKET_LEVERAGE` | 10000, 100 | The API account's balance and leverage |
| `MARKET_LOTS` | 0.01 0.01 100 | The API account's smallest lot, lot step and largest lot |
| `MARKET_STOP_OUT` | 50 | The API account's stop out, as a margin level in percent; 0 for none |
| `FIRST_TRADING_DAY` | 2026-11-02, or `terms` with `MARKET_DIR` | Trading starts here; the bars before it are for the averages and the warm-up. `terms` takes `trading_from` |
| `MARKET_NAME` | `MARKET_SYMBOL MARKET_TIMEFRAME`, or `terms` with `MARKET_DIR` | The market's name on the page; `terms` takes the terms' name, or the symbol |
| `WARM_BARS` | 120 | How many bars before trading the brain's levels learn from |
| `TRADING_FLIES`, `COIN_FLIPS`, `TRADING_SEED` | 10, 100, 1 | How many of each, and the first fly's seed |
| `SHOWN_BARS` | 0 | How many of the last traded bars the page replays, 0 for all of them |

The eye's pictures take about 29 kB a bar, so a page that replays a year of hourly bars would weigh about 250 MB. With `SHOWN_BARS` the recorder keeps the pictures for the last bars only, and the page replays those. Its results line and `trades.json` still cover the whole run. `make trading-page` writes the trading page alone, without recording the meadow first:

```bash
make trades trading-page MARKET_DIR=/path/to/market SHOWN_BARS=720
```

## The recording

`data/market/trades.json` holds everything the page draws, so you can draw the run your own way. `data/market/page-trades.json` is the same recording cut down to the replayed bars. Bars are counted from the first bar of `market.time`, steps from the recording's `firstBar`, and money is in the account's currency.

| Field | What it holds |
| --- | --- |
| `name`, `currency`, `startEquity`, `seed` | The market's name, the account's currency, the money each trader starts with, the shown fly's seed |
| `stepSeconds`, `stepsPerBar` | One brain step is 0.02 s, and each bar is shown for 10 steps |
| `firstBar` | The first traded bar; in `page-trades.json` the first replayed bar |
| `tradedFrom`, `tradedBars` | Only in `page-trades.json`: the first traded bar and how many bars were traded |
| `shownFrom` | The first bar with eye pictures |
| `equity`, `levels` | The shown fly's money and its brain's signal threshold, one per bar from `firstBar` |
| `tracks`, `numbers` | The names of the 15 brain readouts and senses, and their values at every step from `firstBar` |
| `trades` | The shown fly's trades: `side`, `entryBar` and `entry` price, `stop`, `target`, `units` (lots times the contract size), `risk`, `paid` costs, `exitBar` and `exit` price, `why` it closed, `money` made and `r`, the result in units of the risk |
| `events` | What the shown fly did bar by bar, as `bar`, `what` and `about`: `deciding` with a side, `opened` with a side, `closed` with why |
| `stoppedOut`, `flowTop` | Whether the shown fly was stopped out, and the scale of the motion arrows |
| `flies` | Every fly: seed, money per bar from `firstBar`, number of trades, whether it was stopped out |
| `coins` | The coin flippers' chance to open a trade on a flat bar, and per flipper the same fields as `flies` |
| `market` | Per bar from the first bar of the market: `time` (UTC seconds), `open`, `high`, `low`, `close`, `spread`, the senses (`atr`, `trend`, `stochastics`, `buy`, `sell`, `volume`) and the costs |
| `light`, `right`, `up` | The eye's pictures at every step from `shownFrom`, base64, one byte per eye cell |
| `gpu` | The GPU's name, readings every `sampleMs` milliseconds tagged with their step, and power, temperature, load, memory and energy used |

## Files

| File | What it does |
| --- | --- |
| `src/market/market_format.py` | Reads and checks a market directory |
| `src/market/market_api.py` | Writes a market directory from the market data API, with every cost per bar |
| `src/market/market_senses.py` | ATR, the 200-bar average, the four stochastics, the reasons to buy and sell and the volume, with the account and the costs for the book |
| `src/market/candle_field.js` | The candles as a world the eye can see |
| `src/market/trader.js` | Senses in, decisions out, for one fly |
| `src/market/book.js` | Positions, stops, targets and costs |
| `src/market/record_trades.js` | The flies and coin flippers, and the recording |
| `src/market/window_trades.js` | Cuts the recording down to the bars the page replays |
| `src/page/trading_flight.js` | The flight on the page |
| `src/page/candle_chart.js`, `src/page/equity_chart.js` | The candlestick chart and the equity chart on the page |
