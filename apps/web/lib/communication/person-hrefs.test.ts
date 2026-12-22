import type { SupabaseClient } from "@supabase/supabase-js";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/communication/actions", () => ({ addConversationParticipants: vi.fn(), removeConversationParticipant: vi.fn() }));
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ children, ...rest }: { children: ReactNode }) => createElement("a", rest, children),
}));

import { ConversationParticipants } from "@/components/app/conversation-participants";
import { readPersonHrefs } from "./person-hrefs";

const client = (answer: { data: unknown; error: unknown }) => {
  const asked: unknown[] = [];
  const supabase = {
    from: (table: string) => ({
      select: (columns: string) => ({
        in: async (column: string, ids: string[]) => {
          asked.push([table, columns, column, ids]);
          return answer;
        },
      }),
    }),
  } as unknown as SupabaseClient;
  return { supabase, asked };
};

describe("a person in a conversation opens their page", () => {
  it("only for people the viewer's own access returned, reading ids and no names", async () => {
    const { supabase, asked } = client({ data: [{ id: "w-1", profile_id: "p-1" }], error: null });
    const hrefs = await readPersonHrefs(supabase, ["p-1", "p-2", "p-1"]);
    expect([...hrefs]).toEqual([["p-1", "/dashboard/people/w-1"]]);
    expect(asked).toEqual([["workers", "id, profile_id", "profile_id", ["p-1", "p-2"]]]);
  });

  it("a failed read links nobody", async () => {
    const { supabase } = client({ data: null, error: { code: "42501" } });
    expect((await readPersonHrefs(supabase, ["p-1"])).size).toBe(0);
  });

  it("in the participants panel a name without a page stays text", () => {
    const html = renderToStaticMarkup(
      createElement(ConversationParticipants, {
        conversationId: "c",
        locale: "en",
        participants: [
          { profileId: "p-1", name: "Worker 1", isSelf: false, isCreator: false },
          { profileId: "p-2", name: "Worker 2", isSelf: false, isCreator: false },
        ],
        candidates: [],
        personHrefs: { "p-1": "/dashboard/people/w-1" },
      }),
    );
    expect(html).toMatch(/<a href="\/dashboard\/people\/w-1"[^>]*>Worker 1<\/a>/);
    expect(html).toMatch(/<span class="text-text-secondary">Worker 2<\/span>/);
  });
});
