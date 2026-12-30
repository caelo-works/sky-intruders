// Orbital elements in OMM CSV form: SISatMatch.parseOmm / parseElements and
// the download path of SITleNet. Real CelesTrak files (tests/fixtures/omm/),
// no network.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { SISatMatch, SITleNet, SINet } = require(__dirname + "/build/module.js");

const read = (f) => fs.readFileSync(path.join(__dirname, "fixtures", f), "utf8");
const csv = read("omm/stations.csv"), tle = read("omm/stations.tle"), recent = read("omm/last-30-days.csv");
const core = SISatMatch.core;

// --- content detection -------------------------------------------------------
assert.strictEqual(SISatMatch.isOmm(csv), true);
assert.strictEqual(SISatMatch.isOmm(csv.replace(/\n/g, "\r\n")), true, "CRLF header");
for (const t of [tle, "", "No GP data found", "<html></html>",
                 "OBJECT_NAME,OBJECT_ID,NORAD_CAT_ID,OBJECT_TYPE,OPS_STATUS_CODE,OWNER\n",
                 "GP data has not updated since your last successful\ndownload of GROUP=active\n"])
   assert.strictEqual(SISatMatch.isOmm(t), false, "not OMM: " + t.substring(0, 30));

// --- same satellites, same orbits as the TLE file ----------------------------
const omm = SISatMatch.parseOmm(csv);
const tles = SISatMatch.parseTles(tle);
assert.strictEqual(omm.dropped, 0);
assert.strictEqual(omm.records.length, 17);
assert.strictEqual(omm.text, csv, "nothing dropped: the text is unchanged");
assert.strictEqual(tles.length, 11, "the TLE file lacks the 6-digit objects");
assert.strictEqual(omm.records.filter((r) => r.noradId >= 100000).length, 6);
const byId = {};
omm.records.forEach((r) => { byId[r.noradId] = r; });
const t0 = Date.UTC(2026, 11, 30, 20, 0, 0);
for (const t of tles) {
   const o = byId[t.noradId];
   assert.ok(o, "in both files: " + t.noradId);
   assert.strictEqual(o.intlDes, t.intlDes);
   assert.strictEqual(o.name, t.name);
   const a = core.newSatEntry(t), b = core.newSatEntry(o);
   for (const hours of [-24, 0, 6, 48]) {
      const p = core.propagateAt(a, t0 + hours * 3600000), q = core.propagateAt(b, t0 + hours * 3600000);
      assert.ok(p && q);
      const d = Math.hypot(p.pos.x - q.pos.x, p.pos.y - q.pos.y, p.pos.z - q.pos.z);
      assert.ok(d < 0.01, `${t.name} ${hours} h: ${d} km apart`);
   }
}

// --- 6-digit catalog numbers ---------------------------------------------------
const fresh = SISatMatch.parseElements(recent);
assert.strictEqual(fresh.length, 12);
assert.strictEqual(fresh[0].noradId, 101551);
assert.strictEqual(fresh[0].name, "TIANGANG-01A");
assert.strictEqual(fresh[0].intlDes, "2026-273A");
for (const r of fresh) {
   const p = core.propagateAt(core.newSatEntry(r), t0);
   const radius = Math.hypot(p.pos.x, p.pos.y, p.pos.z);
   assert.ok(radius > 6500 && radius < 50000, r.name + " propagates: " + radius);
}
assert.strictEqual(SISatMatch.parseElements(tle).length, 11, "TLE files are still read");
assert.strictEqual(SITleNet.mergeElements(fresh.concat(omm.records, tles)).length,
   new Set(fresh.concat(omm.records).map((r) => r.noradId)).size, "merged across both forms");

// --- the element lines handed to SGP4 ------------------------------------------
const header = csv.split("\n")[0];
const cells = csv.split("\n")[1].split(",");
const row = (changes) => {
   const c = cells.slice();
   for (const k in changes) c[header.split(",").indexOf(k)] = changes[k];
   return c.join(",");
};
const one = (changes) => SISatMatch.parseOmm(header + "\n" + row(changes) + "\n");
const line1 = (changes) => one(changes).records[0].line1;
// Go fixtures aside, columns are the published TLE layout: epoch 19-32,
// first derivative 34-43, second 45-52, drag 54-61.
assert.strictEqual(line1({ EPOCH: "2024-12-31T12:00:00" }).substring(18, 32), "24366.50000000", "leap year");
assert.strictEqual(line1({ EPOCH: "2027-01-01T00:00:00.000000" }).substring(18, 32), "27001.00000000");
assert.strictEqual(line1({ EPOCH: "2026-12-30T23:59:59.999999" }).substring(18, 32), "26364.99999999", "never 1.0");
assert.strictEqual(line1({ BSTAR: "-.11606E-4" }).substring(53, 61), "-11606-4");
assert.strictEqual(line1({ BSTAR: ".999996E-3" }).substring(53, 61), " 10000-2", "mantissa carry");
assert.strictEqual(line1({ BSTAR: "0" }).substring(53, 61), " 00000+0");
assert.strictEqual(line1({ BSTAR: "0.25" }).substring(53, 61), " 25000+0");
assert.strictEqual(line1({ MEAN_MOTION_DOT: "-.2182E-4" }).substring(33, 43), "-.00002182");

// --- unusable rows -------------------------------------------------------------
for (const bad of [{ EPOCH: "2026-02-30T00:00:00" }, { EPOCH: "yesterday" }, { NORAD_CAT_ID: "A1551" },
                   { NORAD_CAT_ID: "0" }, { NORAD_CAT_ID: "" }, { ECCENTRICITY: "1.2" }, { ECCENTRICITY: "-.1" },
                   { INCLINATION: "abc" }, { MEAN_ANOMALY: "400" }, { MEAN_MOTION: "0" }, { MEAN_MOTION: "" },
                   { BSTAR: "NaN" }, { OBJECT_NAME: "A,B" }]) {
   const r = one(bad);
   assert.strictEqual(r.records.length, 0, JSON.stringify(bad));
   assert.strictEqual(r.dropped, 1, JSON.stringify(bad));
}
assert.strictEqual(one({ OBJECT_NAME: '"SAT ""X"", A"' }).records[0].name, 'SAT "X", A', "quoted name");
{
   const r = SISatMatch.parseOmm(csv + csv.split("\n")[1].substring(0, 40));
   assert.strictEqual(r.records.length, 17, "truncated last row dropped");
   assert.strictEqual(r.dropped, 1);
   assert.strictEqual(r.text, csv);
}

// --- matching: the reference satellite, renumbered with 6 digits ---------------
{
   const request = JSON.parse(read("match/request.json"));
   const delta = read("match/delta.tle");
   const ref = SISatMatch.match(request, delta, "delta");
   const rec = Object.assign({}, SISatMatch.parseTles(delta)[0], { noradId: 101551 });
   const got = SISatMatch.match(request, [rec], "delta");
   assert.strictEqual(got.error, null);
   assert.ok(got.frames[0].crossings.length > 0);
   assert.strictEqual(got.frames[0].crossings[0].noradId, 101551);
   ref.frames.forEach((f) => f.crossings.forEach((c) => { c.noradId = 101551; }));
   assert.deepStrictEqual(got, ref, "only the number differs");
   assert.ok(SISatMatch.match(request, []).error);
   assert.strictEqual(SISatMatch.match(request, csv).tle.count, 17, "OMM text accepted directly");
}

// --- download and cache ----------------------------------------------------------
const files = {}, log = [];
global.File = {
   exists: (p) => p in files, directoryExists: () => true, createDirectory: () => {},
   readTextFile: (p) => files[p], writeTextFile: (p, t) => { files[p] = t; }, remove: (p) => { delete files[p]; }
};
console.warningln = (s) => log.push(s);
console.writeln = () => {};
global.format = (f) => f;
SINet.pause = () => {};
let served = {}, urls = [];
SINet.getText = (url) => {
   urls.push(url);
   const body = Object.keys(served).filter((k) => url.indexOf(k) >= 0).map((k) => served[k])[0];
   return body === undefined ? { ok: true, code: 403, text: "", error: "" }
                             : { ok: true, code: 200, text: body, error: "" };
};
const run = (net, fn) => { served = net; urls = []; log.length = 0; SITleNet.resetMirrorManifest(); return fn(); };
const hourAgo = new Date(Date.now() - 3600000).toISOString();

// An upgrade from 0.4.1: its one-hour-old TLE cache is not fresh any more,
// is replaced when a source answers, and still serves offline.
files["/c/stations.tle"] = tle;
files["/c/stations.meta.json"] = JSON.stringify({ fetchedUtc: hourAgo, sourceUrl: "x", count: 11 });
run({}, () => {
   const r = SITleNet.fetchElements("stations", "/c", 12);
   assert.strictEqual(r.stale, true);
   assert.strictEqual(r.path, "/c/stations.tle");
});
run({ "GROUP=stations&FORMAT=csv": csv.replace(/\n/g, "\r\n") }, () => {
   const r = SITleNet.fetchElements("stations", "/c", 12);
   assert.deepStrictEqual([r.fromCache, r.count, r.path], [false, 17, "/c/stations.csv"]);
   assert.strictEqual(files["/c/stations.csv"], csv, "cached with LF line ends");
   assert.ok(!("/c/stations.tle" in files), "an older version must not take the TLE copy for a fresh one");
   assert.strictEqual(JSON.parse(files["/c/stations.meta.json"]).format, "omm");
});
run({}, () => {
   assert.strictEqual(SITleNet.fetchElements("stations", "/c", 12).fromCache, true);
   assert.strictEqual(urls.length, 0, "fresh cache, no request");
});

// A custom mirror that serves TLE files keeps working, and its cache is fresh
run({ "mirror.example": tle }, () => {
   const r = SITleNet.fetchElements("custom", "/c", 12, "https://mirror.example/{group}.tle");
   assert.deepStrictEqual([r.count, r.path], [11, "/c/custom.tle"]);
   assert.strictEqual(SITleNet.fetchElements("custom", "/c", 12).fromCache, true);
   assert.strictEqual(urls.length, 1);
});

// Bad rows: a few are left out, more than 5 % rejects the file
const rows = (n, bad) => header + "\n" + Array.from({ length: n }, (_, i) =>
   row(i < bad ? { EPOCH: "?" } : { NORAD_CAT_ID: String(200000 + i) })).join("\n") + "\n";
run({ "GROUP=g5": rows(100, 5) }, () => {
   assert.strictEqual(SITleNet.fetchElements("g5", "/c", 12).count, 95);
   assert.deepStrictEqual(log, ["g5: 5 element set(s) dropped (malformed)"]);
});
run({ "GROUP=g6": rows(100, 6) }, () => {
   assert.throws(() => SITleNet.fetchElements("g6", "/c", 12), /no source reachable/);
   assert.ok(log.indexOf("g6: payload rejected as corrupt: 6 of 100 element sets are malformed") >= 0);
});
run({ "GROUP=empty": header + "\n" }, () =>
   assert.throws(() => SITleNet.fetchElements("empty", "/c", 12), /no source reachable/, "a header alone is no data"));

// The merged catalog of a run
run({ "GROUP=stations": csv, "GROUP=last-30-days": recent }, () => {
   for (const k in files) delete files[k];
   const m = SITleNet.fetchMergedElements("stations", ["last-30-days", "catalog"], "/m", 12, null);
   assert.strictEqual(m.info.count, m.elements.length);
   assert.ok(m.elements.some((e) => e.noradId === 25544) && m.elements.some((e) => e.noradId === 101551));
   assert.ok(log.some((l) => l.indexOf("catalog") >= 0), "the unreachable group is reported, not fatal");
});

process.stdout.write("omm.test.js: all assertions passed\n");
