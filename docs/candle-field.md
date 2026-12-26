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
| Starting money | 10000 |
| Risked per trade | 1% of the money at the stop |
| Stop | 1.5 ATR from the entry |
| Target | 2R |
| Time stop | out at the open after 36 bars |
| Trades at a time | one |

When a bar reaches both the stop and the target, the stop counts. A bar that opens past a level fills at its open. Longs buy at the ask and sell at the bid; shorts the other way round. The bid is the bar's price and the ask is the bid plus the spread.

### What it costs

The market data API keeps each symbol's trading costs, and the book charges every one of them that applies:

- **Spread**, from each bar's recorded spread. Bars with no spread recorded get that month's estimate from the API.
- **Swaps**, in points per lot for every night a trade is held over the broker's midnight (22:00 UTC). None on weekends, triple on the broker's triple-swap day. Swap terms are recorded only from the day the API began keeping them, so earlier bars borrow the first record; `make market` prints how many bars did.
- **Commission**, per lot per side, from the broker's measured commission records. Days without a record borrow the last record before them, or the first one when there is none before.
- **Exchange fees**, for crypto exchanges: the taker fee on each side, plus the margin fee for opening and every 4 hours a short is open.

A CSV or Parquet file carries no costs, so with one the book charges only the spread.

## The coin flippers

Each coin flipper starts with the same money and trades the same bars with the same book. On every bar it holds nothing, it goes in with the chance that matches how often the flies went in per bar without a trade, on a side picked by a coin toss.

## What came of it

The run on the page traded EURUSD hourly bars from 2 to 30 November 2026, 504 bars after a 120-bar warm-up, with the broker's spread, swaps and commission.

| Who | Trades | Money at the end, from 10000 |
| --- | --- | --- |
| 10 flies | 85 in all, 6 to 11 each | 9285 to 10595, about 10130 in the middle |
| 100 coin flippers | 8.4 each on average | 8831 to 11152, 10074 in the middle, 52 of 100 above 10000 |

The page plays fly 8, the middle one of the ten. It made 7 trades: 3 hit the target, 4 hit the stop, and it ended at 10183, better than 65 of the 100 coin flippers. Six of its seven trades were longs.

The flies landed inside the coin flippers' spread, so a month of one market shows no edge either way. The brain does decide when to trade, and the ten flies traded differently because the whole brain is random from step to step. Whether that timing beats chance would need many more months and markets than this.

## Running it

`make market` loads the bars and costs and works out the senses; `make trades` records the flies and coin flippers. Both are part of `make build`.

The market data API's address goes in `.env` as `MARKET_DATA_URL` (see `.env.example`). The API serves the bars at `/v1/brokers/{broker}/symbols/{symbol}/bars` and the costs at `/v1/brokers/{broker}/symbols/{symbol}/costs`. Without an API, point `MARKET_FILE` at a CSV or Parquet file with the columns time, open, high, low and close.

```bash
make trades \
  MARKET_SYMBOL=GBPUSD \
  MARKET_FROM=2026-08-01 \
  MARKET_TO=2026-09-30 \
  FIRST_TRADING_DAY=2026-08-15
```

| Variable | Default | What it is |
| --- | --- | --- |
| `MARKET_BROKER`, `MARKET_SYMBOL`, `MARKET_TIMEFRAME` | roboforex-pro, EURUSD, H1 | Which bars to load from the API |
| `MARKET_FROM`, `MARKET_TO` | 2026-09-15, 2026-11-30 | The days to load, warm-up included |
| `MARKET_FILE` | empty | A CSV or Parquet file to use instead of the API |
| `FIRST_TRADING_DAY` | 2026-11-02 | Trading starts here; the bars before it are for the averages and the warm-up |
| `WARM_BARS` | 120 | How many bars before trading the brain's levels learn from |
| `TRADING_FLIES`, `COIN_FLIPS`, `TRADING_SEED` | 10, 100, 1 | How many of each, and the first fly's seed |

## Files

| File | What it does |
| --- | --- |
| `src/market_bars.py` | Loads bars and costs from the API or a file |
| `src/market_senses.py` | ATR, the 200-bar average, the four stochastics, the reasons to buy and sell, the volume, and the costs per bar |
| `src/candle_field.js` | The candles as a world the eye can see |
| `src/trader.js` | Senses in, decisions out, for one fly |
| `src/book.js` | Positions, stops, targets and costs |
| `src/record_trades.js` | The flies and coin flippers, and the recording |
| `src/candles.js` | The flight on the page |
| `src/candle_chart.js`, `src/equity_chart.js` | The candlestick chart and the equity chart on the page |
