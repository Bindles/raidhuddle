/** Maps budget-gate benchmark keys to fields in benchmarks/efficiency.json values. */
export const BENCH_VALUES = [
  ["bench.installRawBytes", "installRawBytes"],
  ["bench.installTransferBytes", "installTransferBytes"],
  ["bench.coldLoadMsMedian", "coldLoadMsMedian"],
  ["bench.jsHeapKB", "jsHeapKB"],
  ["bench.warmSessionBytes", "warmSessionBytes"],
  ["bench.warmSessionRequests", "warmSessionRequests"],
] as const;
