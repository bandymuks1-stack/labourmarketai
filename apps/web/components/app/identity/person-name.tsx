import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";

/**
 * A person's name in a list or tree. With a worker id the viewer can read, it
 * opens that person's page; without one it is plain text, never a dead link.
 */
export function PersonName({
  name,
  workerId,
  className,
  testId,
}: {
  readonly name: string;
  readonly workerId: string | null | undefined;
  readonly className?: string;
  readonly testId?: string;
}) {
  if (!workerId) return <span className={cn("min-w-0 break-words", className)}>{name}</span>;
  return (
    <Link
      href={`/dashboard/people/${workerId}` as "/dashboard"}
      prefetch={false}
      data-testid={testId}
      className={cn(
        "inline-flex min-h-11 min-w-0 items-center break-words underline-offset-4 transition-colors hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan",
        className,
      )}
    >
      {name}
    </Link>
  );
}
