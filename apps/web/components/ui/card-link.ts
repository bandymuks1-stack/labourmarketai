/**
 * One card, one press: the class that makes a card's own link (or button)
 * answer a press anywhere on the card. The card itself needs `relative`; any
 * other control on it needs `relative z-20` to stay its own press target.
 */
export const CARD_LINK_CLASS =
  "after:absolute after:inset-0 after:z-10 after:rounded-[inherit] after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-blue";
