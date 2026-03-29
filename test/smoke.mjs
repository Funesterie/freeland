import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const freeland = require("../dist/index.js");

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "freeland-"));
const encodedFile = path.join(tempRoot, "hello.b64.txt");
const jsonFile = path.join(tempRoot, "profile.json");
fs.writeFileSync(encodedFile, "SGVsbG8=");
fs.writeFileSync(jsonFile, JSON.stringify({ name: "A11", mode: "dev" }), "utf8");

const decoded = await freeland.decodeSystemValue("b64:SGVsbG8=");
assert.equal(decoded, "Hello");

const nested = await freeland.resolveFreelandValue(`b64:file:${encodedFile}`);
assert.equal(nested.kind, "text");
assert.equal(nested.value, "Hello");

const profile = await freeland.resolveFreelandValue(`file:${jsonFile}`);
assert.equal(profile.kind, "json");
assert.equal(profile.value.name, "A11");

const executable = await freeland.resolveFreelandValue(
  'exe:json:{"windows":"path:./bin/piper.exe","linux":"path:./bin/piper","default":"path:./bin/piper"}',
  { cwd: tempRoot, runtime: "railway", readFiles: false }
);
assert.equal(executable.kind, "executable");
assert.equal(executable.runtime, "railway");

const cube = freeland.toFreelandCube(profile, "node");
assert.deepEqual(cube, {
  r: "json",
  g: "json",
  b: "node",
  a: "compatible"
});

console.log("freeland smoke tests passed");
