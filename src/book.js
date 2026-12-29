// The trading book the fly and the coin-flip traders share: fixed stop, target, size and time
// stop, so the only thing that differs between them is when they get in, which way and when they
// bail out. Prices in the bars are bid prices; buying pays the bar's spread.
//
// market.costs, written by market_senses.py from a market directory (src/market_format.py), holds
// the account, the instrument, every bar's costs in the account's money and the cross rates of the
// currencies the account does not count in. The book starts from the account's balance, sizes
// trades on the instrument's lots, refuses an entry whose margin the money cannot hold, charges
// each bar's costs and closes the position at the account's stop out.
"use strict";

const PERCENT = 100;
// Profit is booked in its own currency's cents before it converts.
const PROFIT_CENTS = 100;
// Lots that land this close under a step still count as that step, against float division.
const LOT_GRID_SLACK = 1e-9;
const STOP_OUT_MARGIN_PERCENT = "margin_percent";

const SETTINGS = {
  // Each trade risks this part of the equity at the stop.
  riskPart: 0.01,
  stopAtrs: 1.5,
  targetR: 2,
  // John Kurisko's time stop: out after 36 bars if neither level was hit.
  mostBars: 36,
};
const SIDES = { long: 1, short: -1 };
const WHY = {
  stop: "stop",
  target: "target",
  time: "time stop",
  brain: "the fly bailed out",
  stopOut: "stop out",
  end: "end of the data",
};
// The per-bar cost arrays of each side, as market_senses.py names them.
const SIDE_COSTS = {
  long: { open: "openLongPart", swap: "swapLong", hold: "holdLongPart" },
  short: { open: "openShortPart", swap: "swapShort", hold: "holdShortPart" },
};

const rounded = (money, digits) => Math.round(money * 10 ** digits) / 10 ** digits;

class Book {
  constructor(market, settings = SETTINGS) {
    if (!market.costs?.account) throw new Error("the market has no account: see market_format.py");
    this.market = market;
    this.costs = market.costs;
    this.account = market.costs.account;
    this.instrument = market.costs.instrument;
    this.settings = settings;
    this.equity = this.account.balance;
    this.position = null;
    this.trades = [];
    // The bar being settled, for prices of the moment such as the cross rates.
    this.bar = 0;
    this.refused = 0;
    this.stoppedOut = null;
  }

  lots(position) {
    return position.units / this.instrument.contractSize;
  }

  pay(money) {
    this.equity -= money;
    this.position.paid += money;
  }

  // amount in currency, in the account's money at bar. A gain converts at the cross rate's bid,
  // the price that makes it smaller, and a loss at its ask, the one that makes it larger.
  toAccount(amount, currency, bar) {
    if (currency === this.account.currency) return amount;
    const rate = this.costs.rates[currency];
    if (!rate) throw new Error(`no cross rate turns ${currency} into ${this.account.currency}`);
    return amount * (amount >= 0 ? rate.bid[bar] : rate.ask[bar]);
  }

  // A charge in currency, converted at the side that makes it larger.
  charge(amount, currency, bar) {
    return -this.toAccount(-amount, currency, bar);
  }

  // A share of a value in the profit currency, as a charge in the account's money.
  chargePart(part, value, bar) {
    return this.charge(part * value, this.instrument.profitCurrency, bar);
  }

  // Commission per lot and its share of the fill's value, for one side of the trade at bar.
  payToTrade(bar, price) {
    const { costs, position } = this;
    const value = position.units * price;
    this.pay(
      costs.commission[bar] * this.lots(position) +
        this.chargePart(costs.commissionPart[bar], value, bar),
    );
  }

  // What holding the position into bar costs: its side's swap per lot and its share of the
  // opening value.
  payToHold(bar) {
    const { costs, position } = this;
    const names = SIDE_COSTS[position.side];
    const value = position.units * position.entry;
    this.pay(
      costs[names.swap][bar] * this.lots(position) +
        this.chargePart(costs[names.hold][bar], value, bar),
    );
  }

  // What a closed position at price would bring at bar, in the account's money.
  worth(position, price, bar = this.bar) {
    const moved = position.units * (price - position.entry) * SIDES[position.side];
    const booked = Math.round(moved * PROFIT_CENTS) / PROFIT_CENTS;
    return this.toAccount(booked, this.instrument.profitCurrency, bar);
  }

  // Equity with the open position valued at bar's close, as it would close there.
  equityAt(bar) {
    const { position, market } = this;
    if (!position) return this.equity;
    const ask = position.side === "long" ? 0 : market.spread[bar];
    return this.equity + this.worth(position, market.close[bar] + ask, bar);
  }

  // The open position's profit at a bid price, in multiples of what it risks.
  heldR(bid) {
    const { position, market } = this;
    if (!position) return 0;
    const price = position.side === "long" ? bid : bid + market.spread[position.entryBar];
    return (this.worth(position, price) - position.paid) / position.risk;
  }

  // The margin lots of side hold at price, in the account's money: per lot the contract size,
  // times the price when the instrument's margin uses it, over the leverage when it uses that,
  // times the side's rate for opening a trade or for holding an open one.
  margin(lots, price, side, isOpen, bar) {
    const { contractSize, margin, marginCurrency } = this.instrument;
    const rate = margin.rates[side][isOpen ? "hold" : "open"];
    const valued = margin.usesPrice ? price : 1;
    const leverage = margin.usesLeverage ? this.account.leverage : 1;
    return this.charge(((lots * contractSize * valued) / leverage) * rate, marginCurrency, bar);
  }

  // The units a trade of risk money with its stop distance away buys: whole lot steps, floored,
  // under the largest lot and the volume limit, and none when the smallest lot would risk more.
  sizedUnits(risk, distance, bar) {
    const { contractSize, lots, profitCurrency } = this.instrument;
    const lossPerLot = this.charge(distance * contractSize, profitCurrency, bar);
    const largest = lots.limit > 0 ? Math.min(lots.max, lots.limit) : lots.max;
    const wanted = Math.min(largest, risk / lossPerLot);
    if (wanted < lots.min) return 0;
    const steps = Math.floor((wanted - lots.min) / lots.step + LOT_GRID_SLACK);
    return (lots.min + steps * lots.step) * contractSize;
  }

  // What entering units at price would cost at once: commission and its share of the value.
  entryCost(units, price, bar) {
    const { costs } = this;
    return (
      (costs.commission[bar] * units) / this.instrument.contractSize +
      this.chargePart(costs.commissionPart[bar], units * price, bar)
    );
  }

  // Whether an entry of units at price fits: one whose margin the equity left after its
  // commission cannot hold is refused.
  hasMarginFor(units, price, side, bar) {
    const needed = this.margin(units / this.instrument.contractSize, price, side, false, bar);
    return this.equity - this.entryCost(units, price, bar) >= needed;
  }

  open(bar, side) {
    const { market, settings, costs } = this;
    const spread = market.spread[bar];
    const entry = market.open[bar] + (side === "long" ? spread : 0);
    const distance = settings.stopAtrs * market.atr[bar - 1];
    const risk = settings.riskPart * this.equity;
    const units = this.sizedUnits(risk, distance, bar);
    if (units <= 0 || !this.hasMarginFor(units, entry, side, bar)) {
      this.refused += 1;
      return;
    }
    const direction = SIDES[side];
    this.position = {
      side,
      entryBar: bar,
      entry,
      stop: entry - direction * distance,
      target: entry + direction * settings.targetR * distance,
      units,
      risk,
      paid: 0,
    };
    this.payToTrade(bar, entry);
    this.pay(this.chargePart(costs[SIDE_COSTS[side].open][bar], units * entry, bar));
  }

  close(bar, price, why) {
    const { position } = this;
    this.payToTrade(bar, price);
    const moved = this.worth(position, price, bar);
    this.equity = rounded(this.equity + moved, this.account.digits);
    const money = moved - position.paid;
    this.trades.push({
      ...position,
      exitBar: bar,
      exit: price,
      why,
      money,
      r: money / position.risk,
    });
    this.position = null;
  }

  // Whether the stop out closes the position at bar's open: when equity falls under the stop out,
  // that percent of the margin held or that much money. At exactly the level it keeps the
  // position. A stop out ends the account's trading, as it ends a backtest.
  stopsOut(bar) {
    const { account, position, market } = this;
    if (!account.stopOut || !position) return false;
    const price = market.open[bar] + (position.side === "long" ? 0 : market.spread[bar]);
    const held = this.margin(this.lots(position), position.entry, position.side, true, bar);
    const equity = this.equity + this.worth(position, price, bar);
    const { kind, level } = account.stopOut;
    const floor = kind === STOP_OUT_MARGIN_PERCENT ? (level * held) / PERCENT : level;
    if (held <= 0 || equity >= floor) return false;
    this.close(bar, price, WHY.stopOut);
    this.stoppedOut = {
      bar,
      price,
      marginLevel: (equity / held) * PERCENT,
      left: this.equity,
    };
    return true;
  }

  // Whether the stop or the target was hit during bar, and where it filled. The stop counts first
  // when a bar reaches both, and a bar that opens past a level fills at its open.
  hitDuring(bar) {
    const { position, market } = this;
    const ask = position.side === "long" ? 0 : market.spread[bar];
    const [open, high, low] = [market.open[bar], market.high[bar], market.low[bar]].map(
      (price) => price + ask,
    );
    if (position.side === "long") {
      if (low <= position.stop) return { price: Math.min(open, position.stop), why: WHY.stop };
      if (high >= position.target)
        return { price: Math.max(open, position.target), why: WHY.target };
      return null;
    }
    if (high >= position.stop) return { price: Math.max(open, position.stop), why: WHY.stop };
    if (low <= position.target) return { price: Math.min(open, position.target), why: WHY.target };
    return null;
  }

  // Settle bar - 1 and act at bar's open: enter is "long", "short" or null, exit true to get out.
  // After a stop out the account trades nothing.
  startBar(bar, { enter = null, exit = false } = {}) {
    const { market, settings } = this;
    if (this.stoppedOut) return;
    if (this.position && this.position.entryBar < bar) {
      this.bar = bar - 1;
      const hit = this.hitDuring(bar - 1);
      if (hit) this.close(bar - 1, hit.price, hit.why);
    }
    this.bar = bar;
    if (this.position && this.position.entryBar < bar) this.payToHold(bar);
    if (this.stopsOut(bar)) return;
    const exitPrice = () =>
      market.open[bar] + (this.position.side === "long" ? 0 : market.spread[bar]);
    if (this.position && exit) this.close(bar, exitPrice(), WHY.brain);
    if (this.position && bar - this.position.entryBar >= settings.mostBars) {
      this.close(bar, exitPrice(), WHY.time);
    }
    if (!this.position && enter) this.open(bar, enter);
  }

  // Settle the last bar and close what is still open at its close.
  finish(lastBar) {
    if (!this.position) return;
    this.bar = lastBar;
    const hit = this.hitDuring(lastBar);
    if (hit) {
      this.close(lastBar, hit.price, hit.why);
      return;
    }
    const ask = this.position.side === "long" ? 0 : this.market.spread[lastBar];
    this.close(lastBar, this.market.close[lastBar] + ask, WHY.end);
  }
}

module.exports = { Book, SETTINGS, SIDES, WHY };
