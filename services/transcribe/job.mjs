// One transcription job's subprocesses (ffmpeg, ffprobe, whisper).
//
// The job slot must stay held until every subprocess has really EXITED: a closed
// browser tab must not free the slot while whisper keeps running, or a second
// job would start beside it and both would be OOM-killed inside the memory cap.
// So `run` settles only after the child's `exit` event, and `abort` kills the
// running children; the caller releases the slot after `run` has settled.

import { execFile } from "node:child_process";

export function createJob() {
  const children = new Set();
  return {
    aborted: false,
    children,
    /** Kill every running subprocess; later `run` calls refuse to spawn. */
    abort() {
      this.aborted = true;
      for (const c of children) c.kill("SIGKILL");
    },
  };
}

/**
 * execFile bounded by `timeoutMs`, settled only once the child has exited
 * (a timeout or an abort kills it; the promise still waits for the exit).
 */
export function runInJob(job, cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (job.aborted) {
      reject(Object.assign(new Error("aborted"), { code: "ABORTED" }));
      return;
    }
    let settle = null;
    let exited = false;
    const done = () => { if (settle && exited) settle(); };
    const child = execFile(
      cmd,
      args,
      { timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 32 * 1024 * 1024 },
      (err, stdout, stderr) => {
        settle = err
          ? () => reject(Object.assign(err, { stderr: String(stderr).slice(0, 500) }))
          : () => resolve({ stdout: String(stdout), stderr: String(stderr) });
        done();
      },
    );
    // A child that never started (e.g. ENOENT) has no pid and never emits `exit`.
    if (child.pid === undefined) {
      exited = true;
    } else {
      job.children.add(child);
      child.once("exit", () => {
        job.children.delete(child);
        exited = true;
        done();
      });
    }
  });
}

/**
 * A counting pool of `max` slots. `take()` returns that slot's release function
 * (safe to call more than once) or null when every slot is taken.
 */
export function createSlots(max) {
  let inUse = 0;
  return {
    full: () => inUse >= max,
    inUse: () => inUse,
    take() {
      if (inUse >= max) return null;
      inUse += 1;
      let held = true;
      return () => {
        if (held) {
          held = false;
          inUse -= 1;
        }
      };
    },
  };
}

/**
 * At most ONE slot per key (e.g. one concurrent upload per token subject).
 * `take(key)` returns that key's release function (safe to call more than once)
 * or null while the key already holds its slot.
 */
export function createKeyedSlots() {
  const held = new Set();
  return {
    holds: (key) => held.has(key),
    size: () => held.size,
    take(key) {
      if (held.has(key)) return null;
      held.add(key);
      let mine = true;
      return () => {
        if (mine) {
          mine = false;
          held.delete(key);
        }
      };
    },
  };
}

/**
 * The upload phase of one request: the slots it holds (the subject slot and the upload
 * slot, both bounding the RAM of buffered bodies) until the body is handed to a job or
 * dropped. `end` releases them all, is idempotent, and also runs when the handler ends.
 */
export function createUploadPhase() {
  const held = [];
  return {
    hold(release) { held.push(release); },
    end() { while (held.length) held.pop()(); },
  };
}
