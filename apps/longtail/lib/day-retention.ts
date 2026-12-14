// Whirlpool protocol_fee_rate, little-endian bytes 47–48. Both PUMP/SOL
// accounts in docs/orca-growth.json contain these bytes. Only the final
// 43 minutes are bracketed by these observations, so using the same cut
// for the entire day is an assumption.
const rateBytes = Uint8Array.of(0x14, 0x05);
const protocolBps = new DataView(rateBytes.buffer).getUint16(0, true);

export const dayRetention = {
  lpPercent: (10_000 - protocolBps) / 100,
  startSlot: 481_522_403,
  endSlot: 481_534_296,
} as const;
