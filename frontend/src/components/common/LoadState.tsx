import { Button } from "../ui/button";
export function LoadState({
  loading,
  error,
  onRetry,
  subject = "records",
}: {
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  subject?: string;
}) {
  if (error)
    return (
      <div role="alert" className="p-4 text-red-700">
        Unable to load {subject}.{" "}
        {onRetry && (
          <Button variant="outline" onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
    );
  return loading ? (
    <p role="status" className="p-4 text-gray-500">
      Loading {subject}...
    </p>
  ) : null;
}
