import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { trpc } from "../utils/trpc";

export function SyncFromLiveButton({
  onSynced,
}: {
  onSynced?: () => void | Promise<void>;
}) {
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  const utils = trpc.useUtils();

  const syncMutation = trpc.deployment.syncFromLive.useMutation({
    onSuccess: async (data) => {
      setIsError(false);
      setStatusMessage(
        data.message || `Synced ${data.totalRows} rows from Live`,
      );

      await utils.invalidate();

      if (onSynced) {
        await onSynced();
      } else {
        window.location.reload();
      }
    },
    onError: (err) => {
      setIsError(true);
      setStatusMessage(err.message || "Could not sync from Live database.");
    },
  });

  function handleClick() {
    if (syncMutation.isPending) return;
    setStatusMessage(null);
    setIsError(false);
    syncMutation.mutate();
  }

  return (
    <div className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={handleClick}
        disabled={syncMutation.isPending}
        className="inline-flex items-center gap-1.5 rounded-full border border-teal-700/30 bg-white px-3.5 py-1.5 text-sm font-medium text-teal-800 shadow-xs transition hover:bg-teal-50 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <RefreshCw
          className={`h-3.5 w-3.5 ${syncMutation.isPending ? "animate-spin" : ""}`}
        />
        <span>{syncMutation.isPending ? "Syncing..." : "Sync from Live"}</span>
      </button>

      {statusMessage ? (
        <span
          className={`text-xs font-medium ${
            isError ? "text-red-600" : "text-emerald-700"
          }`}
        >
          {statusMessage}
        </span>
      ) : null}
    </div>
  );
}