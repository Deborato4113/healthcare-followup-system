// A small in-memory stand-in for Mongoose models, so tests run without a MongoDB server.
// Supports the query and update operators this app uses, including dotted paths ("twoFactor.lastStep").
let seq = 0;
const newId = () => (0x507f1f77bcf86cd700000000n + BigInt(++seq)).toString(16).padStart(24, "0");

const get = (doc, path) => path.split(".").reduce((v, k) => (v == null ? undefined : v[k]), doc);
function set(doc, path, value) {
  const keys = path.split(".");
  let o = doc;
  for (const k of keys.slice(0, -1)) o = o[k] = o[k] && typeof o[k] === "object" ? o[k] : {};
  o[keys[keys.length - 1]] = value;
}
function unset(doc, path) {
  const keys = path.split(".");
  const parent = keys.length > 1 ? get(doc, keys.slice(0, -1).join(".")) : doc;
  if (parent) delete parent[keys[keys.length - 1]];
}
const same = (a, b) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : String(a) === String(b));
const isOps = (v) => v && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v) && Object.keys(v).some((k) => k.startsWith("$"));

function cond(val, v) {
  if (v instanceof RegExp) return v.test(String(val ?? ""));
  if (v === null) return val === null || val === undefined;
  if (isOps(v)) {
    if ("$in" in v && !v.$in.some((x) => (Array.isArray(val) ? val.some((y) => same(y, x)) : same(val, x)))) return false;
    if ("$nin" in v && v.$nin.some((x) => (Array.isArray(val) ? val.some((y) => same(y, x)) : same(val, x)))) return false;
    if ("$ne" in v && (v.$ne === null ? val != null : Array.isArray(val) ? val.some((y) => same(y, v.$ne)) : same(val, v.$ne))) return false;
    if ("$gt" in v && !(val != null && val > v.$gt)) return false;
    if ("$gte" in v && !(val != null && val >= v.$gte)) return false;
    if ("$lt" in v && !(val != null && val < v.$lt)) return false;
    if ("$lte" in v && !(val != null && val <= v.$lte)) return false;
    if ("$exists" in v && (val !== undefined) !== v.$exists) return false;
    return true;
  }
  if (Array.isArray(val) && !Array.isArray(v)) return val.some((y) => same(y, v));
  return same(val, v);
}
function matches(doc, q = {}) {
  return Object.entries(q).every(([k, v]) => {
    if (k === "$or") return v.some((alt) => matches(doc, alt));
    if (k === "$and") return v.every((alt) => matches(doc, alt));
    return cond(get(doc, k), v);
  });
}
function applyUpdate(doc, u) {
  const plain = Object.keys(u).every((k) => !k.startsWith("$"));
  if (plain) u = { $set: u };
  for (const [k, v] of Object.entries(u.$set || {})) set(doc, k, v);
  for (const k of Object.keys(u.$unset || {})) unset(doc, k);
  for (const [k, v] of Object.entries(u.$inc || {})) set(doc, k, (get(doc, k) || 0) + v);
  for (const [k, v] of Object.entries(u.$addToSet || {})) {
    const arr = get(doc, k) || [];
    if (!arr.some((x) => same(x, v))) arr.push(v);
    set(doc, k, arr);
  }
  for (const [k, v] of Object.entries(u.$pull || {})) set(doc, k, (get(doc, k) || []).filter((x) => !same(x, v)));
}
const clone = (d) => structuredClone(d);
const registry = {}; // model name -> { Model, rows }, so populate() can follow references

// Replaces the referenced ids at `path` with the matching stored documents (like Mongoose populate)
function populateDoc(o, path) {
  const entry = registry[o.__model];
  const ref = entry && entry.Model.schema.path(path)?.options?.ref;
  const target = ref && registry[ref];
  if (!target) return;
  const id = o[path];
  if (id == null || typeof id === "object") return;
  const hit = target.rows.find((r) => same(r._id, id));
  if (hit) o[path] = clone(hit);
}
const pathsOf = (arg) => (Array.isArray(arg) ? arg : [arg]).map((x) => (typeof x === "string" ? x : x.path));

const wrap = (d, modelName) => {
  if (!d) return d;
  const o = clone(d);
  const hidden = (name, value) => Object.defineProperty(o, name, { value, enumerable: false, writable: true });
  hidden("__model", modelName);
  hidden("toObject", () => clone(d));
  // save(): write the (possibly changed) fields back to the stored row, keeping populated refs as ids
  hidden("save", async () => {
    for (const [k, v] of Object.entries(o)) d[k] = v && typeof v === "object" && !(v instanceof Date) && v._id && !Array.isArray(v) ? d[k] : clone(v);
    return o;
  });
  hidden("populate", async (arg) => {
    for (const p of pathsOf(arg)) populateDoc(o, p);
    return o;
  });
  return o;
};
function sortRows(rows, s) {
  const [[k, dir]] = Object.entries(s);
  return [...rows].sort((a, b) => (get(a, k) > get(b, k) ? dir : get(a, k) < get(b, k) ? -dir : 0));
}
function query(getRows, single, modelName) {
  let rows = null;
  const ops = [];
  const toPopulate = [];
  const q = {
    select: () => q,
    populate: (arg) => (toPopulate.push(...pathsOf(arg)), q),
    lean: () => q,
    sort: (s) => (ops.push((r) => sortRows(r, s)), q),
    skip: (n) => (ops.push((r) => r.slice(n)), q),
    limit: (n) => (ops.push((r) => r.slice(0, n)), q),
    then: (res, rej) => {
      rows = ops.reduce((r, f) => f(r), getRows());
      const out = (single ? [rows[0]].filter(Boolean) : rows).map((r) => wrap(r, modelName));
      for (const o of out) for (const p of toPopulate) populateDoc(o, p);
      return Promise.resolve(single ? out[0] || null : out).then(res, rej);
    },
  };
  return q;
}

// Fills in schema defaults the way Mongoose would on save (status: "queued", language: "en"...)
function withDefaults(Model, d) {
  const doc = clone(d);
  const filled = new Model(d).toObject({ flattenObjectIds: true, depopulate: true });
  Model.schema.eachPath((p) => {
    if (p === "_id" || p === "__v" || get(doc, p) !== undefined) return;
    const v = get(filled, p);
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) {
      set(doc, p, clone(v));
      return;
    }
    set(doc, p, v instanceof Date ? v : typeof v === "object" ? clone(v) : v);
  });
  return doc;
}

function install(Model, rows, { unique = [] } = {}) {
  const violates = (doc, except) =>
    unique.some((fields) => rows.some((r) => r !== except && fields.every((f) => get(r, f) !== undefined && same(get(r, f), get(doc, f)))));
  const dupError = () => Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
  const name = Model.modelName;
  registry[name] = { Model, rows };
  const wrapM = (d) => wrap(d, name);

  Model.find = (q = {}) => query(() => rows.filter((d) => matches(d, q)), false, name);
  Model.findOne = (q = {}) => query(() => rows.filter((d) => matches(d, q)), true, name);
  Model.findById = (id) => query(() => rows.filter((d) => same(d._id, id)), true, name);
  Model.countDocuments = async (q = {}) => rows.filter((d) => matches(d, q)).length;
  Model.estimatedDocumentCount = async () => rows.length;
  Model.exists = async (q = {}) => (rows.some((d) => matches(d, q)) ? { _id: 1 } : null);
  Model.create = async (d) => {
    const doc = { _id: newId(), createdAt: new Date(), ...withDefaults(Model, d) };
    if (violates(doc)) throw dupError();
    rows.push(doc);
    return wrapM(doc);
  };
  Model.insertMany = async (docs) => {
    const out = [];
    const writeErrors = [];
    docs.forEach((d, index) => {
      const doc = { _id: newId(), createdAt: new Date(), ...withDefaults(Model, d) };
      if (violates(doc)) writeErrors.push({ index });
      else {
        rows.push(doc);
        out.push(wrapM(doc));
      }
    });
    if (writeErrors.length) throw Object.assign(dupError(), { writeErrors, insertedDocs: out });
    return out;
  };
  Model.findOneAndUpdate = (q, u, opts = {}) =>
    query(() => {
      let candidates = rows.filter((d) => matches(d, q));
      if (opts.sort) candidates = sortRows(candidates, opts.sort);
      let doc = candidates[0];
      if (!doc && opts.upsert) {
        // Like MongoDB: start from the plain equality fields of the query, then apply the update
        doc = { _id: newId(), createdAt: new Date() };
        for (const [k, v] of Object.entries(q)) if (!k.startsWith("$") && !isOps(v)) set(doc, k, v);
        for (const [k, v] of Object.entries(u.$setOnInsert || {})) set(doc, k, v);
        rows.push(doc);
      }
      if (!doc) return [];
      const before = clone(doc);
      applyUpdate(doc, u);
      return [opts.new ? doc : before];
    }, true, name);
  Model.updateOne = async (q, u) => {
    const doc = rows.find((d) => matches(d, q));
    if (doc) applyUpdate(doc, u);
    return { matchedCount: doc ? 1 : 0, modifiedCount: doc ? 1 : 0 };
  };
  Model.updateMany = async (q, u) => {
    const hit = rows.filter((d) => matches(d, q));
    hit.forEach((d) => applyUpdate(d, u));
    return { matchedCount: hit.length, modifiedCount: hit.length };
  };
  Model.deleteMany = async (q = {}) => {
    const before = rows.length;
    for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], q)) rows.splice(i, 1);
    return { deletedCount: before - rows.length };
  };
  Model.deleteOne = async (q) => {
    const i = rows.findIndex((d) => matches(d, q));
    if (i >= 0) rows.splice(i, 1);
    return { deletedCount: i >= 0 ? 1 : 0 };
  };
}

module.exports = { install, matches, applyUpdate, newId, get };
