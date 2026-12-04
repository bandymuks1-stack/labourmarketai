// Four compact rows fit on a phone alongside the category heading and group links.
export const GOAL_CARD_GROUP_SIZE = 8;

export type GoalCardGroup = {
  page: number;
  range: string;
  firstLabel: string;
  labels: string;
};

export function goalCardGroups(cards: readonly { label: string }[]): GoalCardGroup[] {
  return Array.from({ length: Math.ceil(cards.length / GOAL_CARD_GROUP_SIZE) }, (_, index) => {
    const start = index * GOAL_CARD_GROUP_SIZE;
    const end = Math.min(start + GOAL_CARD_GROUP_SIZE, cards.length);
    return {
      page: index + 1,
      range: end === start + 1 ? String(end) : `${start + 1}–${end}`,
      firstLabel: cards[start].label,
      labels: cards.slice(start, end).map(card => card.label).join(", "),
    };
  });
}

export function goalCardGroupHref(categoryHref: string, page: number): string {
  return page === 1 ? categoryHref : `${categoryHref}&group=${page}`;
}
