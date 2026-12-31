// Put the two replay pages together, each as one file that needs nothing else: the meadow with the
// loose and pushed-around flights, and the market the fly trades.
// With --trading it writes the trading page alone, which needs none of the meadow's recordings.
// Usage: node assemble.js <body.json> <flight.json> <day.json> <no-nose.json> <trades.json>
// <meadow page.html> <trading page.html>
//    or: node assemble.js --trading <body.json> <flight.json> <trades.json> <trading page.html>
"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { gzipSync } = require("node:zlib");
const { buildSync } = require("esbuild");

const SMALLEST = 9;
const MONEY_DECIMALS = 0;

const TRADING_ONLY = "--trading";

const isTradingOnly = process.argv[2] === TRADING_ONLY;
const [bodyPath, flightPath, dayPath, noNosePath, tradesPath, meadowTarget, tradingTarget] =
  isTradingOnly
    ? (([body, flight, trades, trading]) => [body, flight, null, null, trades, null, trading])(
        process.argv.slice(3),
      )
    : process.argv.slice(2);
const built = buildSync({
  entryPoints: [resolve(__dirname, "view.js")],
  bundle: true,
  minify: true,
  write: false,
  format: "iife",
  nodePaths: (process.env.NODE_PATH ?? "").split(":").filter(Boolean),
});

// How many of the flies did each thing at least once.
const count = (everyone) => {
  const did = (what, isRight = () => true) =>
    everyone.filter(({ events }) =>
      events.some((event) => event.what === what && isRight(event.about)),
    ).length;
  return [
    `${did("landed", (about) => about !== "the ground")} landed on something`,
    `${did("ate")} ate`,
    `${did("shat")} took a shit`,
  ].join(", ");
};
const results = (everyone, withoutNose) =>
  `Click one to watch it. ${everyone.length} flies were let loose, each in its own meadow: ${count(everyone)}. This is the one that did the most different things. The same meadows with the nose switched off: ${count(withoutNose)}.`;

// How the flies' money ended up next to the coin flippers'.
const tradeResults = (saved) => {
  const { name, flies, coins, equity, market, firstBar, startEquity } = saved;
  // A windowed recording keeps the whole run's start and length beside the window it shows.
  const tradedFrom = saved.tradedFrom ?? firstBar;
  const start = equity.length ? market.time[tradedFrom] : 0;
  const bars = saved.tradedBars ?? market.time.length - firstBar;
  const window =
    tradedFrom === firstBar
      ? ""
      : ` The replay shows the last ${equity.length} of them, from ${new Date(market.time[firstBar] * 1000).toISOString().slice(0, 10)}.`;
  const money = (value) => value.toFixed(MONEY_DECIMALS);
  const finals = flies.map((fly) => fly.equity.at(-1)).toSorted((one, other) => one - other);
  const flips = coins.flips.map((flip) => flip.equity.at(-1)).toSorted((one, other) => one - other);
  const kept = equity.at(-1);
  const beaten = flips.filter((value) => value < kept).length;
  const days = new Date(start * 1000).toISOString().slice(0, 10);
  const middle = (values) => values[Math.floor(values.length / 2)];
  const fliesPart =
    flies.length === 1
      ? `One fly traded ${bars} bars of ${name} from ${days}, starting with ${money(startEquity)}, and ended with ${money(kept)}.`
      : `${flies.length} flies traded the same ${bars} bars of ${name} from ${days}, each starting with ${money(startEquity)}. They ended between ${money(finals[0])} and ${money(finals.at(-1))}.`;
  const shownFly = flies.length === 1 ? "It" : "This is the fly in the middle of the flies; it";
  const coinsPart = flips.length
    ? ` ${flips.length} coin flippers with the same book ended between ${money(flips[0])} and ${money(flips.at(-1))}, ${money(middle(flips))} in the middle. ${shownFly} did better than ${beaten} of the ${flips.length} coin flippers.`
    : "";
  return `Click a trade to watch it. ${fliesPart}${coinsPart}${window}`;
};

const everyoneIn = (path) => JSON.parse(readFileSync(path)).everyone;
const packed = (path) => gzipSync(readFileSync(path), { level: SMALLEST }).toString("base64");
const { u, v } = JSON.parse(readFileSync(flightPath));
const shared = {
  BODY: readFileSync(bodyPath, "utf8"),
  EYE: JSON.stringify({ u, v }),
  VIEW: built.outputFiles[0].text,
};
const meadow = () => ({
  target: meadowTarget,
  parts: {
    ...shared,
    PAGE: "meadow",
    TITLE: "The fly in the meadow",
    LOOSE: packed(dayPath),
    PUSHED: packed(flightPath),
    RESULTS: results(everyoneIn(dayPath), everyoneIn(noNosePath)),
    CANDLES: "",
    CANDLE_RESULTS: "",
    EQUITY_TITLE: "",
    OTHER_FLIES: "",
  },
});
// The equity chart's heading and legend count the flies and coin flippers the run had.
const equityParts = ({ flies, coins }) => {
  const others = flies.length - 1;
  const fliesNamed = flies.length === 1 ? "1 fly" : `${flies.length} flies`;
  return {
    EQUITY_TITLE: coins.flips.length
      ? `Equity: ${fliesNamed} against ${coins.flips.length} coin flippers, same bars, same book`
      : `Equity: ${fliesNamed}`,
    OTHER_FLIES: [`no other flies`, "the other fly"][others] ?? `the other ${others} flies`,
  };
};
const trading = () => ({
  target: tradingTarget,
  parts: {
    ...shared,
    PAGE: "trading",
    TITLE: "The fly trades a market",
    LOOSE: "",
    PUSHED: "",
    RESULTS: "",
    CANDLES: packed(tradesPath),
    CANDLE_RESULTS: tradeResults(JSON.parse(readFileSync(tradesPath))),
    ...equityParts(JSON.parse(readFileSync(tradesPath))),
  },
});
// Each page carries only its own recordings and leaves the other page's empty.
const pages = isTradingOnly ? [trading()] : [meadow(), trading()];
const template = readFileSync(resolve(__dirname, "page.html"), "utf8");
for (const { target, parts } of pages) {
  const page = template.replace(
    /"?\{\{(\w+)\}\}"?;?/g,
    // A closing tag inside a script would end it early.
    (_, name) => parts[name].replaceAll("</script", "<\\/script"),
  );
  writeFileSync(target, page);
  console.log(target, `${(page.length / 1e6).toFixed(1)} MB`);
}
