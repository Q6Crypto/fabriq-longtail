import { Download } from "lucide-react";
import { useState } from "react";
import {
  createReplayEvidence,
  type ReplayExport,
} from "../lib/replay-evidence";
import "./replay-download.css";

export function ReplayDownload({
  venue,
  original,
  ...props
}: ReplayExport & { venue?: string; original?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const action = venue === undefined ? "Download replay" : "JSON";
  const caption = original ? "Original JSON" : action;
  const label = busy ? "Preparing…" : caption;
  async function save() {
    setBusy(true);
    setFailed(false);
    try {
      const file = await createReplayEvidence(props, "app");
      const link = document.createElement("a");
      const blob = new Blob([JSON.stringify(file)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = `ranchlab-${props.result.pool.slice(0, 8)}-${props.result.end}-${file.sha256.slice(0, 8)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="replay-download">
      <button
        aria-label={
          venue === undefined ? undefined : `Download ${venue} replay`
        }
        disabled={busy}
        onClick={save}
        title="Save the inputs, sampled account data and results as JSON for offline verification"
        type="button"
      >
        <Download aria-hidden size={14} />
        {label}
      </button>
      {Boolean(failed) && (
        <small role="alert">
          Download unavailable. Retry on a secure connection.
        </small>
      )}
    </div>
  );
}
