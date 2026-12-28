//! src/timers.js · 每个页面、房间或临时视图各持有自己的任务表。同名替换只影响当前所有者。
export function createTimers(clock = globalThis) {
  const jobs = new Map();

  function cancel(name) {
    const job = jobs.get(name);
    if (!job) return;
    jobs.delete(name);
    if (job.repeat) clock.clearInterval(job.id);
    else clock.clearTimeout(job.id);
    // 正在 await 的调用方也要能退出，避免留下永远等待的 Promise。
    job.onCancel?.();
  }

  function start(name, ms, callback, repeat, onCancel) {
    cancel(name);
    const job = { repeat, onCancel };
    const fire = () => {
      if (jobs.get(name) !== job) return;
      if (!repeat) jobs.delete(name);
      callback();
    };
    job.id = repeat ? clock.setInterval(fire, ms) : clock.setTimeout(fire, ms);
    jobs.set(name, job);
  }

  return {
    has: name => jobs.has(name),
    after: (name, ms, fn) => start(name, ms, fn, false),
    every: (name, ms, fn) => start(name, ms, fn, true),
    wait(name, ms) {
      return new Promise(resolve => start(name, ms, () => resolve(true), false, () => resolve(false)));
    },
    cancel,
    clearAll() {
      for (const name of jobs.keys()) cancel(name);
    },
  };
}

//! 关闭开播提醒后，正在观看的房间仍需要检测下播。具体是否发请求由状态检查决定。
export function restartMonitor(timers, seconds, first, poll) {
  const period = Number(seconds);
  const interval = Number.isFinite(period) && period > 0 ? Math.max(15, period) : 30;
  timers.after("initialCheck", 3500, first);
  timers.every("livePoll", interval * 1000, poll);
}
