// Loaded before every test file: the clock starts at 15:00 on 30 December 2026 in India and runs on from there.
// The sample plant is made for the day and hour it is built, so with the real clock a test could pass today and fail tomorrow.
const RealDate = Date;
const shift = RealDate.parse('2026-12-30T15:00:00+05:30') - RealDate.now();

globalThis.Date = class Date extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now() + shift])); }
  static now() { return RealDate.now() + shift; }
};
