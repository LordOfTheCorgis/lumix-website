// gta v dlc.rpf in, fivem resource out. all of it runs in the visitor's browser.
// no imports on purpose, the test transpiles this file by hand like fivem.ts.
//
// layout is from CodeWalker's RpfFile.cs. OpenIV writes every mod as an "OPEN"
// archive with no encryption, so there are no rockstar keys in here and there
// shouldn't be. an archive that needs them is either stock game data or locked
// by its author.

export interface SourceFile {
  path: string;
  size: number;
  read: () => Promise<Blob>;
  resource?: boolean; // RSC7, meaning the game streams it
  locked?: boolean;
}

export interface Move {
  from: string;
  to: string;
  size: number;
}

export interface Resource {
  name: string;
  files: { path: string; blob: Blob }[];
  moves: Move[];
  left: { path: string; why: string }[];
  models: string[];
  manifest: string;
}

export class LockedError extends Error {}

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const ext = (p: string) => base(p).toLowerCase().split(".").pop()!;

const inflate = (b: Blob) =>
  new Response(b.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();

// ---------------------------------------------------------------- reading

const DIR = 0x7fffff00;

export async function readRpf(rpf: Blob, prefix = ""): Promise<SourceFile[]> {
  const head = new DataView(await rpf.slice(0, 16).arrayBuffer());
  if (head.byteLength < 16 || head.getUint32(0, true) !== 0x52504637) {
    throw new Error("That isn't a GTA V .rpf file.");
  }
  const count = head.getUint32(4, true);
  const namesLen = head.getUint32(8, true);
  const enc = head.getUint32(12, true);
  if (enc !== 0 && enc !== 0x4e45504f) throw new LockedError("encrypted archive");

  const toc = await rpf.slice(16, 16 + count * 16 + namesLen).arrayBuffer();
  if (toc.byteLength < count * 16 + namesLen) throw new Error("That .rpf is cut off. Download it again.");
  const v = new DataView(toc);
  const names = new Uint8Array(toc, count * 16);
  const nameAt = (o: number) => new TextDecoder().decode(names.subarray(o, names.indexOf(0, o)));

  const out: SourceFile[] = [];
  const seen = new Set<number>(); // a broken archive can point a folder at itself

  const walk = async (i: number, dir: string): Promise<void> => {
    if (seen.has(i)) return;
    seen.add(i);
    const o = i * 16;
    if (v.getUint32(o + 4, true) === DIR) {
      const path = i === 0 ? dir : `${dir}${nameAt(v.getUint32(o, true))}/`;
      const first = v.getUint32(o + 8, true);
      const n = v.getUint32(o + 12, true);
      for (let k = first; k < first + n; k++) await walk(k, path);
      return;
    }

    const u24 = (at: number) => v.getUint16(at, true) | (v.getUint8(at + 2) << 16);
    const path = dir + nameAt(v.getUint16(o, true));
    const rawOffset = u24(o + 5);
    const start = (rawOffset & 0x7fffff) * 512;
    let size = u24(o + 2);
    const a = v.getUint32(o + 8, true);
    const b = v.getUint32(o + 12, true);

    if (rawOffset & 0x800000) {
      // 24 bits tops out at 16 MB. past that the real size is scattered through
      // the header bytes, in this order, no idea what rockstar was thinking
      if (size === 0xffffff) {
        const h = new Uint8Array(await rpf.slice(start, start + 16).arrayBuffer());
        size = (h[7] | (h[14] << 8) | (h[5] << 16) | (h[2] << 24)) >>> 0;
      }
      if (start + size > rpf.size) throw new Error("That .rpf is cut off. Download it again.");
      // those same bytes trash the header, so always write a clean one
      const rsc = new DataView(new ArrayBuffer(16));
      rsc.setUint32(0, 0x37435352, true);
      rsc.setUint32(4, ((a >>> 28) << 4) | (b >>> 28), true);
      rsc.setUint32(8, a, true);
      rsc.setUint32(12, b, true);
      const blob = new Blob([rsc.buffer, rpf.slice(start + 16, start + size)]);
      out.push({ path, size: blob.size, resource: true, read: async () => blob });
      return;
    }

    // size 0 means stored as is, and a is the real length either way
    const raw = rpf.slice(start, start + (size || a));
    const read = async () => (size ? inflate(raw) : raw);
    if (ext(path) === "rpf") {
      try {
        out.push(...(await readRpf(await read(), `${path}/`)));
      } catch (e) {
        if (!(e instanceof LockedError)) throw e;
        out.push({ path, size: a, locked: true, read });
      }
      return;
    }
    out.push({ path, size: a, locked: b !== 0, read });
  };

  await walk(0, prefix);
  return out;
}

// ---------------------------------------------------------------- converting

const STREAM = new Set("yft ytd ydr ydd ybn ymap ytyp ymf ycd ynv ynd ypt ywr yvr yld yed ymt".split(" "));

// only used when content.xml doesn't say, which is every loose-file mod
const BY_NAME: [RegExp, string][] = [
  [/^handling.*\.meta$/, "HANDLING_FILE"],
  [/^vehiclelayouts.*\.meta$/, "VEHICLE_LAYOUTS_FILE"],
  [/^vehicles.*\.meta$/, "VEHICLE_METADATA_FILE"],
  [/^carcols.*\.meta$/, "CARCOLS_FILE"],
  [/^carvariations.*\.meta$/, "VEHICLE_VARIATION_FILE"],
  [/^weaponarchetypes.*\.meta$/, "WEAPON_METADATA_FILE"],
  [/^weaponanimations.*\.meta$/, "WEAPON_ANIMATIONS_FILE"],
  [/^weaponcomponents.*\.meta$/, "WEAPONCOMPONENTSINFO_FILE"],
  [/^weapon.*\.meta$/, "WEAPONINFO_FILE"],
  [/^pedpersonality.*\.meta$/, "PED_PERSONALITY_FILE"],
  [/^peds.*\.meta$/, "PED_METADATA_FILE"],
  [/^loadouts.*\.meta$/, "LOADOUTS_FILE"],
  [/^gtxd.*\.meta$/, "GTXD_PARENTING_DATA"],
  [/^interiorproxies.*\.meta$/, "INTERIOR_PROXY_ORDER_FILE"],
  [/^timecycle_mods.*\.xml$/, "TIMECYCLEMOD_FILE"],
];

// singleplayer plumbing. fivem either has no use for these or does it itself
const DROP_TYPES = new Set(["RPF_FILE", "TEXTFILE_METAFILE", "VEHICLE_SHOP_DLC_FILE"]);

const AUDIO: [RegExp, string][] = [
  [/\.dat151\.rel$/, "AUDIO_GAMEDATA"],
  [/\.dat54\.rel$/, "AUDIO_SOUNDDATA"],
  [/\.dat10\.rel$/, "AUDIO_SYNTHDATA"],
];

const PED_PART = /^(head|berd|hair|uppr|lowr|hand|feet|teef|accs|task|decl|jbib|p_[a-z]+)_/i;

// these end up in a zip and in lua strings, so nothing clever gets through
const clean = (p: string) =>
  p.split("/").map((s) => s.replace(/[^\w.^+-]+/g, "_")).filter((s) => s && !/^\.+$/.test(s)).join("/");

export const resourceName = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|[-_]+$/g, "") || "converted-mod";

const luaString = (s: string) =>
  `"${s.replace(/[\\"]/g, "\\$&").replace(/[\x00-\x1f\x7f]/g, (c) => `\\${String(c.charCodeAt(0)).padStart(3, "0")}`)}"`;

// the names the game shows for a car or gun. hash -> text
export function readGxt2(buf: ArrayBuffer): [number, string][] {
  const v = new DataView(buf);
  if (v.getUint32(0, true) !== 0x47585432) throw new Error("not a gxt2");
  const bytes = new Uint8Array(buf);
  return Array.from({ length: v.getUint32(4, true) }, (_, i) => {
    const at = v.getUint32(12 + i * 8, true);
    const end = bytes.indexOf(0, at);
    return [v.getUint32(8 + i * 8, true), new TextDecoder().decode(bytes.subarray(at, end < 0 ? undefined : end))];
  });
}

// a pasted gta5-mods link. we only open their page, never fetch the file: their
// robots.txt shuts bots out of every /download/ and the author loses the count
export function modLink(text: string) {
  const m = text.trim().match(/^(?:https?:\/\/)?(?:[a-z-]+\.)?gta5-mods\.com\/([a-z]+)\/([a-z0-9_-]+)(?:\/download\/(\d+))?\/?(?:[?#].*)?$/i);
  if (!m || !/^(vehicles|paintjobs|weapons|scripts|player|maps|misc|tools)$/i.test(m[1])) return null;
  const [, kind, slug, id] = m;
  return {
    url: `https://www.gta5-mods.com/${kind.toLowerCase()}/${slug}${id ? `/download/${id}` : ""}`,
    name: slug,
    singleplayerOnly: /^(scripts|tools)$/i.test(kind),
  };
}

export async function convert(files: SourceFile[], fallbackName: string): Promise<Resource> {
  const text = async (f?: SourceFile) => (f && !f.locked ? (await f.read()).text() : "");
  const setup = await text(files.find((f) => base(f.path).toLowerCase() === "setup2.xml"));
  const name = resourceName(setup.match(/<nameHash>([^<]+)</)?.[1].trim() || fallbackName);

  // content.xml is the mod's own word on what each file is, so it wins over names
  const types = new Map<string, string>();
  for (const f of files.filter((f) => base(f.path).toLowerCase() === "content.xml")) {
    const root = f.path.slice(0, -"content.xml".length);
    for (const m of (await text(f)).matchAll(/<filename>([^<]+)<\/filename>[\s\S]*?<fileType>([^<]+)</g)) {
      const p = m[1].trim().replace(/^[^:]*:\/*/, "").replace(/%PLATFORM%/i, "x64");
      types.set((root + p).toLowerCase(), m[2].trim());
    }
  }

  const out = new Map<string, Blob>();
  const from = new Map<string, string>();
  const data: [string, string][] = [];
  const left: Resource["left"] = [];
  const models = new Set<string>();
  const labels = new Map<number, string>();
  const hasEnglish = files.some((f) => /american.*\.gxt2$/i.test(f.path));

  for (const f of files) {
    const low = f.path.toLowerCase();
    const file = base(f.path);
    const listed = types.get(low);
    const parent = f.path.split("/").at(-2) ?? "";
    const skip = (why: string) => left.push({ path: f.path, why });
    const put = async (to: string, type?: string, typePath = to) => {
      const prev = from.get(to);
      if (prev) left.push({ path: prev, why: `another file has the same name, kept ${f.path}` });
      out.set(to, await f.read());
      from.set(to, f.path);
      if (type && !data.some(([t, p]) => t === type && p === typePath)) data.push([type, typePath]);
    };

    if (f.locked) skip("encrypted by its author");
    else if (/^(content|setup2)\.xml$/i.test(file)) skip("singleplayer loader file, fxmanifest.lua replaces it");
    else if (listed && DROP_TYPES.has(listed)) skip("singleplayer only");
    else if (ext(low) === "gxt2") {
      if (hasEnglish && !low.includes("american")) { skip("other language"); continue; }
      for (const [h, s] of readGxt2(await (await f.read()).arrayBuffer())) labels.set(h, s);
      from.set(`names.lua#${f.path}`, f.path);
    }
    else if (ext(low) === "awc") {
      const pack = `audio/${clean(parent.replace(/\.rpf$/i, "")) || "sfx"}`;
      await put(`${pack}/${clean(file)}`, "AUDIO_WAVEPACK", pack);
    }
    else if (AUDIO.some(([re]) => re.test(low))) {
      const to = `audio/${clean(file)}`;
      // fivem wants the path without the .dat151.rel tail and adds it back itself
      await put(to, AUDIO.find(([re]) => re.test(low))![1], to.replace(/\.dat\d+\.rel$/i, ".dat"));
    }
    else if (ext(low) === "ytyp") await put(`stream/${clean(file)}`, "DLC_ITYP_REQUEST");
    else if ((f.resource && ext(low) !== "ysc") || (STREAM.has(ext(low)) && !listed)) {
      // clothing is folder/uppr_000_u.ydd in every pack, so the folder has to
      // ride along in the name or two outfits overwrite each other
      const ped = low.includes(".rpf/") && PED_PART.test(file) && parent && !/\.rpf$/i.test(parent);
      await put(`stream/${ped ? `${clean(parent)}^` : ""}${clean(file)}`);
    }
    else {
      const type = listed ?? BY_NAME.find(([re]) => re.test(file.toLowerCase()))?.[1];
      if (!type) { skip("not something FiveM loads"); continue; }
      await put(`data/${clean(f.path.replace(/^common\/data\//i, ""))}`, type);
      if (type === "VEHICLE_METADATA_FILE") {
        for (const m of (await text(f)).matchAll(/<modelName>([^<]+)</g)) models.add(m[1].trim().toLowerCase());
      }
    }
  }

  if (!out.size) {
    throw new Error(
      files.some((f) => f.locked)
        ? "The author encrypted this archive, so its files can't be read. Ask them for a FiveM version."
        : "Nothing in there is a file FiveM can load. Script mods (.asi, .dll) only work in singleplayer.",
    );
  }

  const paths = [...out.keys()];
  // streamed files find themselves. everything else has to be sent on purpose
  const listedFiles = paths.filter((p) => !p.startsWith("stream/") || p.endsWith(".ytyp"));
  const manifest = [
    "-- Converted with lumixsolutions.org/tools/dlc-rpf-to-fivem",
    "fx_version 'cerulean'",
    "game 'gta5'",
    ...(paths.some((p) => /\.ymap$/i.test(p)) ? ["this_is_a_map 'yes'"] : []),
    ...(listedFiles.length ? ["", "files {", ...listedFiles.map((p) => `  '${p}',`), "}"] : []),
    ...(data.length ? ["", ...data.map(([t, p]) => `data_file '${t}' '${p}'`)] : []),
    ...(labels.size ? ["", "client_script 'names.lua'"] : []),
    "",
  ].join("\n");

  const extra = [{ path: "fxmanifest.lua", blob: new Blob([manifest]) }];
  if (labels.size) {
    const lua = [...labels].map(([h, s]) => `AddTextEntryByHash(0x${h.toString(16).toUpperCase().padStart(8, "0")}, ${luaString(s)})`);
    extra.push({ path: "names.lua", blob: new Blob([lua.join("\n") + "\n"]) });
  }

  return {
    name,
    files: [...extra, ...[...out].map(([path, blob]) => ({ path, blob }))],
    moves: [...from].map(([to, src]) => {
      const dest = to.split("#")[0];
      return { from: src, to: dest, size: out.get(dest)?.size ?? 0 };
    }),
    left,
    models: [...models],
    manifest,
  };
}

// ---------------------------------------------------------------- zip out

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

async function crc32(blob: Blob) {
  let c = 0xffffffff;
  // 4 MB at a time so a 500 MB map doesn't sit in memory twice or freeze the tab
  for (let at = 0; at < blob.size; at += 4 << 20) {
    const bytes = new Uint8Array(await blob.slice(at, at + (4 << 20)).arrayBuffer());
    for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// stored, not deflated. game files are already deflated inside, squeezing them
// again burns time for about nothing
export async function zip(files: { path: string; blob: Blob }[]): Promise<Blob> {
  const parts: BlobPart[] = [];
  const central: BlobPart[] = [];
  let at = 0;
  let centralSize = 0;
  for (const { path, blob } of files) {
    const name = new TextEncoder().encode(path);
    const crc = await crc32(blob);
    const local = new DataView(new ArrayBuffer(30));
    const entry = new DataView(new ArrayBuffer(46));
    local.setUint32(0, 0x04034b50, true);
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint32(42, at, true);
    // the two headers share this run of fields, two bytes apart
    for (const [d, o] of [[local, 4], [entry, 6]] as const) {
      d.setUint16(o, 20, true);
      d.setUint16(o + 2, 0x0800, true); // utf-8 names
      d.setUint16(o + 8, 0x21, true); // 1980-01-01, zero isn't a real date
      d.setUint32(o + 10, crc, true);
      d.setUint32(o + 14, blob.size, true);
      d.setUint32(o + 18, blob.size, true);
      d.setUint16(o + 22, name.length, true);
    }
    parts.push(local.buffer, name, blob);
    central.push(entry.buffer, name);
    at += 30 + name.length + blob.size;
    centralSize += 46 + name.length;
  }
  // shortcut: plain zip, no zip64, so 4 GB is the wall. add zip64 if anyone ever hits it
  if (at + centralSize > 0xffffffff || files.length > 0xffff) {
    throw new Error("That mod is over 4 GB, too big for one zip. Split it up first.");
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
}

// ---------------------------------------------------------------- what's in a download

export interface Source {
  label: string;
  name: string;
  load: () => Promise<SourceFile[]>;
}

// one gta5-mods download is often three mods in a coat: addon, replace, and
// sometimes a fivem version already. hand back each one that needs converting
export function findSources(files: SourceFile[], fallbackName: string) {
  const ready = files
    .filter((f) => /(^|\/)(fxmanifest|__resource)\.lua$/i.test(f.path))
    .map((f) => f.path.slice(0, -base(f.path).length));
  const rest = files.filter((f) => !ready.some((dir) => f.path.startsWith(dir)));

  const sources: Source[] = rest.filter((f) => ext(f.path) === "rpf").map((f) => ({
    label: f.path,
    // "dlc" tells nobody anything, the folder it sat in usually does
    name: /^dlc\.rpf$/i.test(base(f.path)) ? f.path.split("/").at(-2) ?? fallbackName : base(f.path).replace(/\.rpf$/i, ""),
    load: async () => readRpf(await f.read()),
  }));
  const loose = rest.filter((f) => ext(f.path) !== "rpf");
  if (loose.some((f) => STREAM.has(ext(f.path)) || BY_NAME.some(([re]) => re.test(base(f.path).toLowerCase())))) {
    sources.push({ label: "Loose files (replaces a stock model)", name: fallbackName, load: async () => loose });
  }
  return { sources, ready, innerArchives: rest.filter((f) => /^(zip|rar|7z|oiv)$/.test(ext(f.path))).map((f) => f.path) };
}
