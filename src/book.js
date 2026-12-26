// The trading book the fly and the coin-flip traders share: fixed stop, target, size and time
// stop, so the only thing that differs between them is when they get in, which way and when they
// bail out. Prices in the bars are bid prices; buying pays the bar's spread. Money is in the
// symbol's profit currency. What trading costs on each bar's day comes from market.costs, written
// by market_senses.py from the market data API: swaps, commission, the exchange's taker fee and,
// for shorts, its margin fees.
"use strict";

const DAY_SECONDS = 86400;
const HOUR_SECONDS = 3600;
// MT5 charges swaps at the broker's midnight, 22:00 UTC for brokers on New York close time.
const ROLLOVER_HOUR = 22;
// 1 January 1970, day 0 of the bar times, was a Thursday; 0 is Sunday as in MT5.
const FIRST_WEEKDAY = 4;
const WEEKEND = [0, 6];
const TRIPLE_NIGHTS = 3;
// Exchanges charge margin rollover for every 4 hours a margin position stays open.
const ROLLOVER_SECONDS = 4 * HOUR_SECONDS;

const SETTINGS = {
  startEquity: 10000,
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
  end: "end of the data",
};

const brokerDay = (time) => Math.floor((time - ROLLOVER_HOUR * HOUR_SECONDS) / DAY_SECONDS);
const weekday = (day) => (day + FIRST_WEEKDAY) % 7;

// Costs that are zero on every bar, for bars that came without the API's costs.
function noCosts(count) {
  const zeros = new Array(count).fill(0);
  return {
    contractSize: 1,
    point: 0,
    swapLong: zeros,
    swapShort: zeros,
    tripleDay: zeros,
    commission: zeros,
    taker: zeros,
    marginOpen: zeros,
    marginRollover: zeros,
  };
}

class Book {
  constructor(market, settings = SETTINGS) {
    this.market = market;
    this.costs = market.costs ?? noCosts(market.time.length);
    this.settings = settings;
    this.equity = settings.startEquity;
    this.position = null;
    this.trades = [];
  }

  lots(position) {
    return position.units / this.costs.contractSize;
  }

  pay(money) {
    this.equity -= money;
    this.position.paid += money;
  }

  // Commission and taker fee for one side of the trade at bar, filled at price.
  payToTrade(bar, price) {
    const { costs, position } = this;
    this.pay(
      costs.commission[bar] * this.lots(position) + costs.taker[bar] * position.units * price,
    );
  }

  // What holding cost between bar - 1 and bar: a swap for every broker midnight, none for weekend
  // nights and three on the triple day, as MT5 charges it, and margin rollover on a short for every
  // 4 hours started.
  payToHold(bar) {
    const { costs, market, position } = this;
    const [before, now] = [market.time[bar - 1], market.time[bar]];
    const perNight = position.side === "long" ? costs.swapLong[bar] : costs.swapShort[bar];
    for (let day = brokerDay(before); day < brokerDay(now); day += 1) {
      if (WEEKEND.includes(weekday(day))) continue;
      const nights = weekday(day) === costs.tripleDay[bar] ? TRIPLE_NIGHTS : 1;
      this.pay(-perNight * nights * costs.point * costs.contractSize * this.lots(position));
    }
    if (position.side !== "short") return;
    const periods = Math.floor(now / ROLLOVER_SECONDS) - Math.floor(before / ROLLOVER_SECONDS);
    this.pay(periods * costs.marginRollover[bar] * position.units * position.entry);
  }

  // What a closed position at price would bring, in money.
  worth(position, price) {
    return position.units * (price - position.entry) * SIDES[position.side];
  }

  // Equity with the open position valued at bar's close, as it would close there.
  equityAt(bar) {
    const { position, market } = this;
    if (!position) return this.equity;
    const ask = position.side === "long" ? 0 : market.spread[bar];
    return this.equity + this.worth(position, market.close[bar] + ask);
  }

  // The open position's profit at a bid price, in multiples of what it risks.
  heldR(bid) {
    const { position, market } = this;
    if (!position) return 0;
    const price = position.side === "long" ? bid : bid + market.spread[position.entryBar];
    return (this.worth(position, price) - position.paid) / position.risk;
  }

  open(bar, side) {
    const { market, settings, costs } = this;
    const spread = market.spread[bar];
    const entry = market.open[bar] + (side === "long" ? spread : 0);
    const distance = settings.stopAtrs * market.atr[bar - 1];
    const risk = settings.riskPart * this.equity;
    const direction = SIDES[side];
    this.position = {
      side,
      entryBar: bar,
      entry,
      stop: entry - direction * distance,
      target: entry + direction * settings.targetR * distance,
      units: risk / distance,
      risk,
      paid: 0,
    };
    this.payToTrade(bar, entry);
    if (side === "short") this.pay(costs.marginOpen[bar] * this.position.units * entry);
  }

  close(bar, price, why) {
    const { position } = this;
    this.payToTrade(bar, price);
    const moved = this.worth(position, price);
    this.equity += moved;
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
  startBar(bar, { enter = null, exit = false } = {}) {
    const { market, settings } = this;
    if (this.position && this.position.entryBar < bar) {
      const hit = this.hitDuring(bar - 1);
      if (hit) this.close(bar - 1, hit.price, hit.why);
    }
    if (this.position && this.position.entryBar < bar) this.payToHold(bar);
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
