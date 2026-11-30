const crypto = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const zlib = require("zlib");
const readline = require("readline");
const { Readable, Transform } = require("stream");
const { pipeline } = require("stream/promises");
const { EJSON } = require("mongoose").mongo.BSON;

// Encrypted database backups.
//
// File layout (".hfbk"):
//   "HFBK" | version (1 byte) | salt (16) | iv (12) | encrypted body ... | GCM tag (16)
// The body is gzip-compressed text, one JSON object per line:
//   {"meta": {...}}                     first line: what is inside
//   {"c": "<collection>", "d": <doc>}   one line per document (Extended JSON, so ids and dates survive)
//
// Encryption: AES-256-GCM with a key derived (scrypt) from BACKUP_KEY. Without that passphrase the
// file is useless, and any change to it is detected before anything is restored.

const MAGIC = Buffer.from("HFBK");
const VERSION = 1;
const HEADER_LEN = MAGIC.length + 1 + 16 + 12;
const TAG_LEN = 16;
const FORMAT = "healthcare-followup-backup";

function checkPassphrase(passphrase) {
  if (typeof passphrase !== "string" || passphrase.length < 16) {
    throw new Error("BACKUP_KEY must be set to a passphrase of at least 16 characters");
  }
}

const deriveKey = (passphrase, salt) => crypto.scryptSync(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

const backupFileName = (date = new Date()) => `backup-${date.toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-")}.hfbk`;

/**
 * Writes an encrypted backup of every collection in `db` (a MongoDB driver Db) to `dir`.
 * Returns { file, collections: { name: count }, bytes }.
 */
async function createBackup({ db, dir, passphrase, now = new Date() }) {
  checkPassphrase(passphrase);
  await fsp.mkdir(dir, { recursive: true });

  const collections = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .filter((name) => !name.startsWith("system."))
    .sort();

  const counts = {};
  for (const name of collections) counts[name] = await db.collection(name).countDocuments();

  async function* lines() {
    yield `${JSON.stringify({ meta: { format: FORMAT, version: VERSION, createdAt: now.toISOString(), collections: counts } })}\n`;
    for (const name of collections) {
      for await (const doc of db.collection(name).find({})) {
        yield `${EJSON.stringify({ c: name, d: doc }, { relaxed: false })}\n`;
      }
    }
  }

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);

  const file = path.join(dir, backupFileName(now));
  const partial = `${file}.partial`;
  const out = fs.createWriteStream(partial, { mode: 0o600 });
  out.write(Buffer.concat([MAGIC, Buffer.from([VERSION]), salt, iv]));

  try {
    await pipeline(Readable.from(lines()), zlib.createGzip(), cipher, out, { end: false });
    await new Promise((resolve, reject) => out.end(cipher.getAuthTag(), (err) => (err ? reject(err) : resolve())));
    await fsp.rename(partial, file); // the file only appears under its real name once complete
  } catch (err) {
    out.destroy();
    await fsp.rm(partial, { force: true });
    throw err;
  }
  const { size } = await fsp.stat(file);
  return { file, collections: counts, bytes: size };
}

// Streams the decrypted, decompressed lines of a backup. The GCM tag is checked at the very end:
// if the file was damaged or the passphrase is wrong, the stream errors out.
async function openBackup(file, passphrase) {
  checkPassphrase(passphrase);
  const handle = await fsp.open(file, "r");
  let size;
  let header;
  let tag;
  try {
    ({ size } = await handle.stat());
    if (size < HEADER_LEN + TAG_LEN) throw new Error("This file is too small to be a backup");
    header = Buffer.alloc(HEADER_LEN);
    await handle.read(header, 0, HEADER_LEN, 0);
    tag = Buffer.alloc(TAG_LEN);
    await handle.read(tag, 0, TAG_LEN, size - TAG_LEN);
  } finally {
    await handle.close();
  }
  if (!header.subarray(0, 4).equals(MAGIC)) throw new Error("This is not a backup file made by this app");
  if (header[4] !== VERSION) throw new Error(`Unsupported backup version ${header[4]}`);

  const salt = header.subarray(5, 21);
  const iv = header.subarray(21, 33);
  const decipher = crypto.createDecipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
  decipher.setAuthTag(tag);

  const body = fs.createReadStream(file, { start: HEADER_LEN, end: size - TAG_LEN - 1 });
  const gunzip = zlib.createGunzip();
  // Turn "wrong passphrase / damaged file" into one clear message
  const friendly = (err) => {
    const msg = /auth|unable to authenticate|unsupported state/i.test(err.message) || err.code === "Z_DATA_ERROR"
      ? "The backup could not be decrypted: wrong BACKUP_KEY, or the file is damaged"
      : err.message;
    gunzip.destroy(new Error(msg));
  };
  body.on("error", friendly);
  decipher.on("error", friendly);
  body.pipe(decipher).pipe(gunzip);
  return readline.createInterface({ input: gunzip, crlfDelay: Infinity });
}

/**
 * Reads the whole backup once, checking it can be decrypted and parsed. Calls onDoc(collection, doc) for
 * each document when given. Returns the meta line plus the counts actually found.
 */
async function readBackup(file, passphrase, onDoc) {
  const rl = await openBackup(file, passphrase);
  let meta = null;
  const found = {};
  for await (const line of rl) {
    if (!line) continue;
    if (!meta) {
      const first = JSON.parse(line);
      if (!first.meta || first.meta.format !== FORMAT) throw new Error("This is not a backup file made by this app");
      meta = first.meta;
      continue;
    }
    const { c, d } = EJSON.parse(line, { relaxed: false });
    found[c] = (found[c] || 0) + 1;
    if (onDoc) await onDoc(c, d);
  }
  if (!meta) throw new Error("The backup is empty");
  for (const [name, count] of Object.entries(meta.collections)) {
    if ((found[name] || 0) !== count) throw new Error(`The backup is incomplete: ${name} has ${found[name] || 0} of ${count} records`);
  }
  return { meta, found };
}

/**
 * Restores a backup into `db`. Two passes: first the whole file is decrypted and checked (nothing is
 * written if it is damaged or the key is wrong), then the documents are written.
 * Without `drop`, it refuses to touch a database that already has data in those collections.
 */
async function restoreBackup({ db, file, passphrase, drop = false, batchSize = 500 }) {
  const { meta } = await readBackup(file, passphrase);
  const names = Object.keys(meta.collections);

  const existing = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
  const notEmpty = [];
  for (const name of names) {
    if (existing.includes(name) && (await db.collection(name).countDocuments({}, { limit: 1 })) > 0) notEmpty.push(name);
  }
  if (notEmpty.length && !drop) {
    throw new Error(`The database already has data (${notEmpty.join(", ")}). Restore into an empty database, or pass --drop to replace it.`);
  }
  if (drop) {
    for (const name of names) if (existing.includes(name)) await db.collection(name).drop();
  }

  const batches = {};
  const restored = {};
  const flush = async (name) => {
    const docs = batches[name];
    if (!docs || !docs.length) return;
    batches[name] = [];
    await db.collection(name).insertMany(docs, { ordered: true });
    restored[name] = (restored[name] || 0) + docs.length;
  };
  await readBackup(file, passphrase, async (name, doc) => {
    (batches[name] = batches[name] || []).push(doc);
    if (batches[name].length >= batchSize) await flush(name);
  });
  for (const name of Object.keys(batches)) await flush(name);
  return { meta, restored };
}

// Keeps the newest `keep` backups in `dir` and deletes the rest. Returns the names deleted.
async function pruneBackups(dir, keep) {
  const files = (await fsp.readdir(dir).catch(() => [])).filter((f) => /^backup-\d{8}-\d{6}\.hfbk$/.test(f)).sort();
  const old = files.slice(0, Math.max(0, files.length - keep));
  for (const f of old) await fsp.rm(path.join(dir, f), { force: true });
  return old;
}

module.exports = { createBackup, readBackup, restoreBackup, pruneBackups, backupFileName, HEADER_LEN, TAG_LEN };
