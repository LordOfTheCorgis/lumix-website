// builds a tiny fake dlc.rpf, since committing somebody's actual car mod to a
// public repo is a bad look
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crc32, deflateRawSync } from "node:zlib";
import ts from "typescript";

const src = readFileSync(new URL("../src/lib/rpf.ts", import.meta.url), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { readRpf, convert, zip, findSources, modLink, LockedError } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));

const SYS = 0xa0fe0805, GFX = 0x20000000; // flags off a real yft, version 0xa2
const res = (body, big = false) => ({ res: true, body: Buffer.from(body), big });

// tree is {name: Buffer | string | res() | nested tree}
function makeRpf(tree, enc = 0x4e45504f) {
  const entries = [{ name: "", tree }];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.tree) continue;
    e.first = entries.length;
    for (const [name, v] of Object.entries(e.tree)) {
      const leaf = typeof v === "string" || Buffer.isBuffer(v) || v.res;
      entries.push(leaf ? { name, leaf: v } : { name, tree: v });
    }
    e.count = entries.length - e.first;
  }
  let names = Buffer.alloc(0);
  const toc = Buffer.alloc(entries.length * 16);
  const blocks = [];
  let block = 8; // 4 KB for the header, plenty
  entries.forEach((e, i) => {
    const o = i * 16, nameAt = names.length;
    names = Buffer.concat([names, Buffer.from(e.name + "\0")]);
    if (e.tree) {
      toc.writeUInt32LE(nameAt, o);
      toc.writeUInt32LE(0x7fffff00, o + 4);
      toc.writeUInt32LE(e.first, o + 8);
      toc.writeUInt32LE(e.count, o + 12);
      return;
    }
    let bytes, size, a, b = 0, flag = 0;
    if (e.leaf.res) {
      const h = Buffer.alloc(16, 0xee);
      bytes = Buffer.concat([h, e.leaf.body]);
      size = bytes.length; a = SYS; b = GFX; flag = 0x800000;
      if (e.leaf.big) {
        bytes[7] = size & 255; bytes[14] = (size >> 8) & 255; bytes[5] = (size >> 16) & 255; bytes[2] = size >>> 24;
        size = 0xffffff;
      }
    } else if (e.name.endsWith(".rpf")) {
      bytes = e.leaf; size = 0; a = bytes.length;
    } else {
      bytes = deflateRawSync(e.leaf); size = bytes.length; a = Buffer.from(e.leaf).length;
    }
    toc.writeUInt16LE(nameAt, o);
    toc.writeUIntLE(size, o + 2, 3);
    toc.writeUIntLE(block | flag, o + 5, 3);
    toc.writeUInt32LE(a, o + 8);
    toc.writeUInt32LE(b, o + 12);
    const padded = Buffer.alloc(Math.ceil(bytes.length / 512) * 512);
    bytes.copy(padded);
    blocks.push(padded);
    block += padded.length / 512;
  });
  const head = Buffer.alloc(16);
  head.writeUInt32LE(0x52504637, 0);
  head.writeUInt32LE(entries.length, 4);
  head.writeUInt32LE(names.length, 8);
  head.writeUInt32LE(enc, 12);
  const front = Buffer.alloc(4096);
  Buffer.concat([head, toc, names]).copy(front);
  return Buffer.concat([front, ...blocks]);
}

function makeGxt2(pairs) {
  const head = Buffer.alloc(8 + pairs.length * 8 + 8);
  head.writeUInt32LE(0x47585432, 0);
  head.writeUInt32LE(pairs.length, 4);
  let at = head.length;
  pairs.forEach(([h, s], i) => { head.writeUInt32LE(h, 8 + i * 8); head.writeUInt32LE(at, 12 + i * 8); at += Buffer.byteLength(s) + 1; });
  return Buffer.concat([head, ...pairs.map(([, s]) => Buffer.from(s + "\0"))]);
}

const item = (f, t) => `<Item><filename>dlc_x:/${f}</filename><fileType>${t}</fileType></Item>`;
const dlc = () => makeRpf({
  "setup2.xml": "<SSetupData><nameHash>Bayou Cruiser</nameHash></SSetupData>",
  "content.xml": item("common/data/handling.meta", "HANDLING_FILE") + item("common/data/oddly_named.meta", "CARCOLS_FILE")
    + item("common/data/dlctext.meta", "TEXTFILE_METAFILE") + item("common/data/missing.meta", "CARCOLS_FILE"),
  common: { data: {
    "handling.meta": "<handling/>", "oddly_named.meta": "<c/>", "dlctext.meta": "<t/>",
    "vehicles.meta": "<modelName>BayouCar</modelName>",
  } },
  x64: {
    "vehicles.rpf": makeRpf({ "bayoucar.yft": res("model"), "bayoucar.ytd": res("textures", true) }),
    "peds.rpf": makeRpf({ one: { "uppr_000_u.ydd": res("1") }, two: { "uppr_000_u.ydd": res("2") } }),
    "locked.rpf": makeRpf({ "a.yft": res("x") }, 0x0fefffff),
    audio: { "bayou_game.dat151.rel": "rel", sfx: { "dlc_bayou.rpf": makeRpf({ "engine.awc": "awc" }) } },
    lang: { "americandlc.rpf": makeRpf({ "global.gxt2": makeGxt2([[0xabc, 'The "Bayou"\nCar']]) }) },
  },
});

const run = async () => convert(await readRpf(new Blob([dlc()])), "fallback");
const get = (r, p) => r.files.find((f) => f.path === p)?.blob;

test("streamed files come out with a clean RSC7 header, over 16 MB marker included", async () => {
  const r = await run();
  for (const [p, body] of [["stream/bayoucar.yft", "model"], ["stream/bayoucar.ytd", "textures"]]) {
    const b = Buffer.from(await get(r, p).arrayBuffer());
    assert.equal(b.toString("latin1", 0, 4), "RSC7");
    assert.equal(b.readUInt32LE(4), 0xa2);
    assert.equal(b.readUInt32LE(8), SYS);
    assert.equal(b.toString("utf8", 16), body);
  }
});

test("the manifest lists what exists, typed by content.xml first and name second", async () => {
  const r = await run();
  assert.equal(r.name, "bayou-cruiser");
  assert.deepEqual(r.models, ["bayoucar"]);
  assert.match(r.manifest, /data_file 'HANDLING_FILE' 'data\/handling\.meta'/);
  assert.match(r.manifest, /data_file 'CARCOLS_FILE' 'data\/oddly_named\.meta'/);
  assert.match(r.manifest, /data_file 'VEHICLE_METADATA_FILE' 'data\/vehicles\.meta'/);
  assert.match(r.manifest, /data_file 'AUDIO_GAMEDATA' 'audio\/bayou_game\.dat'/);
  assert.match(r.manifest, /data_file 'AUDIO_WAVEPACK' 'audio\/dlc_bayou'/);
  assert.doesNotMatch(r.manifest, /missing|dlctext/);
  assert.equal(await get(r, "data/handling.meta").text(), "<handling/>");
});

test("two outfits with the same part name both survive", async () => {
  const r = await run();
  assert.ok(get(r, "stream/one^uppr_000_u.ydd") && get(r, "stream/two^uppr_000_u.ydd"));
});

test("game text turns into lua that can't break out of its string", async () => {
  assert.equal(await get(await run(), "names.lua").text(), 'AddTextEntryByHash(0x00000ABC, "The \\"Bayou\\"\\010Car")\n');
});

test("locked archives: one inside is reported, a whole one is refused", async () => {
  assert.ok((await run()).left.some((l) => l.path === "x64/locked.rpf" && /encrypted/.test(l.why)));
  await assert.rejects(readRpf(new Blob([makeRpf({ "a.yft": res("x") }, 0x0fefffff)])), LockedError);
});

test("junk is refused", async () => {
  await assert.rejects(readRpf(new Blob(["hello there, not an rpf"])), /isn't a GTA V/);
  await assert.rejects(readRpf(new Blob([dlc().subarray(0, 40)])), /cut off/);
});

test("same name twice keeps one and says so", async () => {
  const f = (path) => ({ path, size: 1, read: async () => new Blob([path]) });
  const r = await convert([f("a/car.yft"), f("b/car.yft")], "x");
  assert.equal(r.moves.length, 1);
  assert.match(r.left[0].why, /same name/);
});

test("nothing climbs out of the zip", async () => {
  const r = await convert([{ path: "../../x'y/handling.meta", size: 1, read: async () => new Blob(["h"]) }], "x");
  assert.ok(r.files.every((f) => !f.path.includes("..") && !f.path.includes("'")));
});

test("a download with a fivem version in it only offers the rest", () => {
  const f = (path) => ({ path, size: 1, read: async () => new Blob([]) });
  const s = findSources([f("Mod/FiveM/car/fxmanifest.lua"), f("Mod/FiveM/car/stream/car.yft"), f("Mod/SP/dlc.rpf"), f("Mod/readme.txt")], "Mod");
  assert.deepEqual(s.sources.map((x) => x.label), ["Mod/SP/dlc.rpf"]);
  assert.deepEqual(s.ready, ["Mod/FiveM/car/"]);
});

test("mod links: only gta5-mods mod pages, rebuilt clean", () => {
  const url = "https://www.gta5-mods.com/vehicles/some-car-add-on";
  for (const s of [url, " gta5-mods.com/vehicles/some-car-add-on/ ", "https://de.gta5-mods.com/vehicles/some-car-add-on?x=1#c"]) {
    assert.deepEqual(modLink(s), { url, name: "some-car-add-on", singleplayerOnly: false });
  }
  assert.equal(modLink(`${url}/download/205637`).url, `${url}/download/205637`);
  assert.equal(modLink("https://www.gta5-mods.com/scripts/menyoo").singleplayerOnly, true);
  for (const s of ["", "javascript:alert(1)", "https://evil.com/gta5-mods.com/vehicles/x", "https://gta5-mods.com.evil.com/vehicles/x", "https://notgta5-mods.com/vehicles/x", "https://www.gta5-mods.com/users/x", "https://www.gta5-mods.com/vehicles"]) {
    assert.equal(modLink(s), null, s);
  }
});

test("zip headers line up", async () => {
  const b = Buffer.from(await (await zip([{ path: "a/b.txt", blob: new Blob(["hi"]) }])).arrayBuffer());
  const central = b.readUInt32LE(b.length - 6);
  assert.equal(b.readUInt32LE(14), crc32("hi"));
  assert.equal(b.readUInt32LE(central), 0x02014b50);
  assert.equal(b.readUInt32LE(central + 16), crc32("hi"));
  assert.equal(b.toString("utf8", central + 46, central + 53), "a/b.txt");
});
