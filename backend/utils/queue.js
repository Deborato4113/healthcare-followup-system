const crypto = require("crypto");
const os = require("os");
const Job = require("../models/Job");

// A small job queue on top of MongoDB (no Redis needed).
//
//   enqueue("reminders", {}, { uniqueKey: "reminders:2026-11-28T10:30" })
//   registerHandler("reminders", async (payload, job) => { ... })
//   startWorker()
//
// Delivery is "at least once": a job whose worker crashes mid-way is picked up again after its lock
// expires. Handlers must therefore be safe to run twice (all of ours claim their work atomically).

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_DONE_MS = 14 * DAY_MS;
const KEEP_FAILED_MS = 90 * DAY_MS;
const DEFAULT_LOCK_MS = 10 * 60 * 1000;

const handlers = new Map();
const workerId = `${os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString("hex")}`;
const listeners = { failed: [] };

function registerHandler(name, fn, { lockMs = DEFAULT_LOCK_MS } = {}) {
  handlers.set(name, { fn, lockMs });
}

// Called with (job) whenever a job gives up for good (used to alert admins)
function onJobFailed(fn) {
  listeners.failed.push(fn);
}

// Waits between retries: 30 s, 1 min, 2 min, 4 min ... up to 1 hour
function backoffMs(attempts) {
  return Math.min(30000 * 2 ** Math.max(0, attempts - 1), 60 * 60 * 1000);
}

/**
 * Adds a job. With a uniqueKey that already exists, nothing is added and null is returned.
 */
async function enqueue(name, payload = {}, { runAt = new Date(), maxAttempts = 5, uniqueKey, clinic } = {}) {
  try {
    return await Job.create({ name, payload, runAt, maxAttempts, uniqueKey, clinic });
  } catch (err) {
    if (err && err.code === 11000) return null; // already queued (or done) under this key
    throw err;
  }
}

// Takes the next due job atomically, so two workers can never take the same one.
async function claimNext(now = new Date()) {
  return Job.findOneAndUpdate(
    {
      $or: [
        { status: "queued", runAt: { $lte: now } },
        { status: "running", lockedUntil: { $lte: now } }, // its worker stopped responding
      ],
    },
    {
      $set: { status: "running", lockedBy: workerId, startedAt: now, lockedUntil: new Date(now.getTime() + DEFAULT_LOCK_MS) },
      $inc: { attempts: 1 },
    },
    { sort: { runAt: 1 }, new: true }
  );
}

async function finish(job, update) {
  // Only the worker that holds the job may finish it (it could have been taken over after a long stall)
  return Job.findOneAndUpdate({ _id: job._id, status: "running", lockedBy: workerId }, update, { new: true });
}

async function fail(job, message, { retry }) {
  const now = new Date();
  const error = String(message || "Unknown error").slice(0, 1000);
  if (retry && job.attempts < job.maxAttempts) {
    return finish(job, {
      $set: { status: "queued", runAt: new Date(now.getTime() + backoffMs(job.attempts)), lastError: error },
      $unset: { lockedUntil: 1, lockedBy: 1 },
    });
  }
  const failed = await finish(job, {
    $set: { status: "failed", finishedAt: now, lastError: error, expireAt: new Date(now.getTime() + KEEP_FAILED_MS) },
    $unset: { lockedUntil: 1, lockedBy: 1 },
  });
  if (failed) {
    for (const fn of listeners.failed) {
      try {
        await fn(failed);
      } catch (err) {
        console.error("[queue] failure listener error:", err.message);
      }
    }
  }
  return failed;
}

/**
 * Runs at most one due job. Returns the finished job document, or null when nothing was due.
 */
async function runNext(now = new Date()) {
  const job = await claimNext(now);
  if (!job) return null;

  const handler = handlers.get(job.name);
  if (!handler) return fail(job, `No handler for job "${job.name}"`, { retry: false });
  if (job.attempts > job.maxAttempts) return fail(job, job.lastError || "The job stopped responding too many times", { retry: false });

  // Give long jobs the lock time their handler asked for
  if (handler.lockMs !== DEFAULT_LOCK_MS) {
    await Job.updateOne({ _id: job._id, lockedBy: workerId }, { $set: { lockedUntil: new Date(Date.now() + handler.lockMs) } });
  }

  try {
    const result = await handler.fn(job.payload || {}, job);
    return finish(job, {
      $set: {
        status: "done",
        finishedAt: new Date(),
        result: result === undefined ? null : result,
        expireAt: new Date(Date.now() + KEEP_DONE_MS),
      },
      $unset: { lockedUntil: 1, lockedBy: 1, lastError: 1 },
    });
  } catch (err) {
    console.error(`[queue] ${job.name} failed (attempt ${job.attempts}/${job.maxAttempts}):`, err.message);
    return fail(job, err.message, { retry: true });
  }
}

// ---- The worker loop ---------------------------------------------------------------
let timer = null;
let stopping = false;
let busy = null;

function startWorker({ pollMs = parseInt(process.env.QUEUE_POLL_MS, 10) || 5000 } = {}) {
  if (timer) return;
  stopping = false;
  const tick = async () => {
    timer = null;
    if (stopping) return;
    busy = (async () => {
      try {
        // Work through everything that is due, then wait for the next poll
        while (!stopping && (await runNext())) {
          /* keep going */
        }
      } catch (err) {
        console.error("[queue] worker error:", err.message);
      }
    })();
    await busy;
    busy = null;
    if (!stopping) timer = setTimeout(tick, pollMs);
  };
  timer = setTimeout(tick, 1000);
  console.log(`[queue] worker ${workerId} started`);
}

// Lets the job in progress finish (used on shutdown)
async function stopWorker() {
  stopping = true;
  if (timer) clearTimeout(timer);
  timer = null;
  if (busy) await busy;
}

/**
 * Puts a failed job back in the queue (admin "retry"). Returns the job, or null if it was not failed.
 */
async function retryJob(id, filter = {}) {
  return Job.findOneAndUpdate(
    { ...filter, _id: id, status: "failed" },
    { $set: { status: "queued", runAt: new Date(), attempts: 0 }, $unset: { finishedAt: 1, expireAt: 1, lockedUntil: 1, lockedBy: 1 } },
    { new: true }
  );
}

module.exports = {
  registerHandler,
  onJobFailed,
  enqueue,
  runNext,
  claimNext,
  startWorker,
  stopWorker,
  retryJob,
  backoffMs,
  handlers,
  workerId,
};
