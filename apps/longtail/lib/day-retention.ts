import accounts from "./orca-day.json";

export function accountBytes(encoded: string) {
  return new DataView(
    Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)).buffer
  );
}
// Use both endpoint observations for this frozen scenario. Intermediate
// changes to the protocol share cannot be ruled out from two samples.
const protocolBps = accountBytes(accounts[0].bytes).getUint16(47, true);
if (accountBytes(accounts[2].bytes).getUint16(47, true) !== protocolBps) {
  throw new Error("The saved Orca fee split changed during this replay.");
}

export const dayRetention = {
  lpPercent: (10_000 - protocolBps) / 100,
  startSlot: accounts[0].slot,
  endSlot: accounts[2].slot,
} as const;
