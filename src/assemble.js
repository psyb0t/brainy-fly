// Put the replay page together as one file that needs nothing else.
// Usage: node assemble.js <body.json> <flight.json> <day.json> <no-nose.json> <page.html>.
"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { gzipSync } = require("node:zlib");
const { buildSync } = require("esbuild");

const SMALLEST = 9;

const [bodyPath, flightPath, dayPath, noNosePath, target] = process.argv.slice(2);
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

const everyoneIn = (path) => JSON.parse(readFileSync(path)).everyone;
const packed = (path) => gzipSync(readFileSync(path), { level: SMALLEST }).toString("base64");
const { u, v } = JSON.parse(readFileSync(flightPath));
const parts = {
  BODY: readFileSync(bodyPath, "utf8"),
  EYE: JSON.stringify({ u, v }),
  LOOSE: packed(dayPath),
  PUSHED: packed(flightPath),
  RESULTS: results(everyoneIn(dayPath), everyoneIn(noNosePath)),
  VIEW: built.outputFiles[0].text,
};
const page = readFileSync(resolve(__dirname, "page.html"), "utf8").replace(
  /"?\{\{(\w+)\}\}"?;?/g,
  // A closing tag inside a script would end it early.
  (_, name) => parts[name].replaceAll("</script", "<\\/script"),
);
writeFileSync(target, page);
console.log(target, `${(page.length / 1e6).toFixed(1)} MB`);
