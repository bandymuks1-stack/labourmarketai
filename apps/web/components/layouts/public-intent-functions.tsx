import { INTENT_ICONS, type RenderedIntent } from "@/components/layouts/intent-icons";
import { NAV_CARD_ICONS } from "@/components/navigation/nav-card-icon";
import { PremiumActionCard } from "@/components/ui/premium-action-card";
import { FUNCTION_ICONS } from "@/lib/navigation/nav-card-icons";

export function PublicIntentFunctions({
  intent, signedIn, accountLabel, signUpLabel, testIdPrefix, onNavigate,
}: {
  intent: RenderedIntent;
  signedIn: boolean;
  accountLabel: string;
  signUpLabel?: string;
  testIdPrefix: string;
  onNavigate: () => void;
}) {
  return (
    <ul aria-label={intent.title} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-2">
      {intent.links.map((link) => {
        const icon = FUNCTION_ICONS[link.id as keyof typeof FUNCTION_ICONS];
        const guestHref = !signedIn ? link.guestHref : undefined;
        return (
          <li key={link.id} className="flex min-w-0">
            <PremiumActionCard
              href={guestHref ?? link.href}
              icon={NAV_CARD_ICONS[icon] ?? INTENT_ICONS[intent.iconKey]}
              label={link.label}
              hint={link.account ? (guestHref && signUpLabel) || accountLabel : undefined}
              hintAlways
              prefetch={link.account ? false : undefined}
              onNavigate={onNavigate}
              testId={`${testIdPrefix}-${intent.id}-${link.id}`}
            />
          </li>
        );
      })}
    </ul>
  );
}
