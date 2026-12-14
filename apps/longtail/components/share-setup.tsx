import type { SimulationResult } from "@fabriq/longtail-contracts";
import { Link2 } from "lucide-react";
import { useState } from "react";
import { setupPath } from "../lib/shared-setup";
import type { FormValues } from "../lib/simulation";

export function ShareSetup({
  fields,
  result,
}: {
  fields: FormValues;
  result: SimulationResult;
}) {
  const [copied, setCopied] = useState("");
  const [manual, showManual] = useState("");
  const path = setupPath(result, fields);
  async function copy() {
    const url = new URL(path, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(path);
      showManual("");
    } catch {
      showManual(url);
    }
  }
  return (
    <div className="replay-download">
      <button
        onClick={copy}
        title="Share the deposit, costs, range and UTC window. The recipient chooses when to run it."
        type="button"
      >
        <Link2 aria-hidden size={14} />
        {copied === path ? "Setup copied" : "Copy setup link"}
      </button>
      {manual.endsWith(path) && (
        <input
          aria-label="Setup link"
          onFocus={(e) => e.target.select()}
          readOnly
          value={manual}
        />
      )}
    </div>
  );
}
