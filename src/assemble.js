// Put the two replay pages together, each as one file that needs nothing else: the meadow with the
// loose and pushed-around flights, and the market the fly trades.
// Usage: node assemble.js <body.json> <flight.json> <day.json> <no-nose.json> <trades.json>
// <meadow page.html> <trading page.html>
"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { gzipSync } = require("node:zlib");
const { buildSync } = require("esbuild");
const { SETTINGS } = require("./book.js");

const SMALLEST = 9;
const MONEY_DECIMALS = 0;

const [bodyPath, flightPath, dayPath, noNosePath, tradesPath, meadowTarget, tradingTarget] =
  process.argv.slice(2);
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
const tradeResults = ({ name, flies, coins, equity, market, firstBar }) => {
  const start = equity.length ? market.time[firstBar] : 0;
  const bars = market.time.length - firstBar;
  const money = (value) => value.toFixed(MONEY_DECIMALS);
  const finals = flies.map((fly) => fly.equity.at(-1)).toSorted((one, other) => one - other);
  const flips = coins.flips.map((flip) => flip.equity.at(-1)).toSorted((one, other) => one - other);
  const kept = equity.at(-1);
  const beaten = flips.filter((value) => value < kept).length;
  const days = new Date(start * 1000).toISOString().slice(0, 10);
  const middle = (values) => values[Math.floor(values.length / 2)];
  return `Click a trade to watch it. ${flies.length} flies traded the same ${bars} bars of ${name} from ${days}, each starting with ${money(SETTINGS.startEquity)}. They ended between ${money(finals[0])} and ${money(finals.at(-1))}. ${flips.length} coin flippers with the same book ended between ${money(flips[0])} and ${money(flips.at(-1))}, ${money(middle(flips))} in the middle. This is the fly in the middle of the flies; it did better than ${beaten} of the ${flips.length} coin flippers.`;
};

const everyoneIn = (path) => JSON.parse(readFileSync(path)).everyone;
const packed = (path) => gzipSync(readFileSync(path), { level: SMALLEST }).toString("base64");
const { u, v } = JSON.parse(readFileSync(flightPath));
const shared = {
  BODY: readFileSync(bodyPath, "utf8"),
  EYE: JSON.stringify({ u, v }),
  VIEW: built.outputFiles[0].text,
};
// Each page carries only its own recordings and leaves the other page's empty.
const pages = [
  {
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
    },
  },
  {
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
    },
  },
];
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
