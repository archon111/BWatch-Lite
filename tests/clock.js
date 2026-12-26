// 手动推进虚拟时钟，测试不依赖电脑速度。第一个 ID 为 0，防止误用真假值判断。
export function fakeClock() {
  let now = 0, sequence = 0;
  const jobs = new Map();
  function add(callback, ms, repeat) {
    const id = sequence++;
    jobs.set(id, {callback, at: now + ms, period: repeat ? ms : 0});
    return id;
  }
  return {
    setTimeout: (fn, ms) => add(fn, ms, false),
    setInterval: (fn, ms) => add(fn, ms, true),
    clearTimeout: id => jobs.delete(id),
    clearInterval: id => jobs.delete(id),
    count: () => jobs.size,
    tick(ms) {
      const end = now + ms;
      while (jobs.size) {
        const [id, next] = [...jobs].sort((a,b) => a[1].at - b[1].at)[0];
        if (next.at > end) break;
        now = next.at;
        if (next.period) next.at += next.period;
        else jobs.delete(id);
        next.callback();
      }
      now = end;
    },
  };
}
