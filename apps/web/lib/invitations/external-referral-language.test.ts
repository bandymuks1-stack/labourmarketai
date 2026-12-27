import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createTranslator } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/**
 * THE PERSON'S CHOSEN LANGUAGE CARRIES THROUGH A PARTNER REFERRAL (Nonstop P5).
 *
 * The partner names the language the person chose. The mail is written in it
 * when the product has it; the invite link opens the interface in it when the
 * interface is routed in it (invite page, sign-up and onboarding keep the route
 * locale); otherwise the link opens English and the mail names the languages
 * the interface is available in. Ukrainian gets a Ukrainian mail and the
 * English interface — never Russian.
 */

const APP = join(__dirname, "..", "..");
const { rpc, send, getTranslations } = vi.hoisted(() => ({
  rpc: vi.fn(),
  send: vi.fn<(mail: { to: string; subject: string; text: string }) => Promise<{ status: string }>>(
    async () => ({ status: "sent" }),
  ),
  getTranslations: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/email/transactional", () => ({ isTransactionalEmailConfigured: () => true }));
vi.mock("@/lib/email/send-ledger-store", () => ({ guardedSendTransactionalEmail: send }));
vi.mock("@/lib/invitations/delivery-attempts", () => ({ recordDeliveryAttempt: async () => ({ outcome: "sent" }) }));
vi.mock("next-intl/server", () => ({ getTranslations }));
vi.mock("@/lib/invitations/external-referral-contract", () => ({ toDeclaredContext: () => ({}) }));

import { receiveExternalReferral } from "./external-referral-receive";

/** The real catalog, as getTranslations serves it for a ROUTED locale. */
function catalogTranslator({ locale, namespace }: { locale: string; namespace: string }) {
  const catalog = JSON.parse(readFileSync(join(APP, "messages", `${locale}.json`), "utf8")) as {
    invitations: Record<string, unknown>;
  };
  return createTranslator({ locale, messages: { invitations: catalog.invitations }, namespace } as never);
}

function referral(locale: string | undefined) {
  return {
    source: { slug: "partner", consentVersion: "v1" },
    envelope: { leadId: `L-${locale}`, locale, worker: { contact: { email: "person@example.test", name: null } }, consent: {} },
    origin: "https://labourmarket.ai",
  } as unknown as Parameters<typeof receiveExternalReferral>[0];
}

beforeEach(() => {
  rpc.mockReset();
  send.mockClear();
  getTranslations.mockReset();
  getTranslations.mockImplementation(async (o: { locale: string; namespace: string }) => catalogTranslator(o));
  rpc.mockImplementation(async (fn: string) => {
    if (fn === "receive_external_referral_v1") return { data: { outcome: "created", invitation_id: "inv-1" }, error: null };
    if (fn === "reserve_external_referral_send_v1") return { data: "ok", error: null };
    return { data: "ok", error: null };
  });
});

async function run(locale: string | undefined) {
  const r = await receiveExternalReferral(referral(locale));
  const stored = rpc.mock.calls.find(([fn]) => fn === "receive_external_referral_v1")?.[1] as { p_locale: string };
  const mail = send.mock.calls[0]?.[0] as { subject: string; text: string };
  return { r, stored, mail };
}

const LANGUAGE_LINE = "The LabourMarket.ai interface is available in";

describe("a routed language is followed end to end", () => {
  for (const locale of ["lt", "ru", "pl", "en", "de"]) {
    it(`${locale}: mail, invite page link and stored choice are all ${locale}`, async () => {
      const { r, stored, mail } = await run(locale);
      expect(r).toMatchObject({ outcome: "created", delivery: "sent" });
      if (r.outcome !== "created") throw new Error("not created");
      expect(r.inviteUrl).toMatch(new RegExp(`^https://labourmarket\\.ai/${locale}/invite/`));
      expect(stored.p_locale).toBe(locale);
      expect(getTranslations).toHaveBeenCalledWith({ locale, namespace: "invitations.email" });
      const expected = catalogTranslator({ locale, namespace: "invitations.email" });
      expect(mail.subject).toBe(expected("subject.platform"));
      expect(mail.text).toContain(expected("intro"));
      expect(mail.text).toContain(r.inviteUrl);
      expect(mail.text).toContain(expected("validity", { days: 30 }));
      expect(mail.text).not.toContain(expected("interfaceLanguages", { languages: "" }).slice(0, 20));
    });
  }
});

describe("Ukrainian: the mail is Ukrainian, the interface opens in English (not Russian)", () => {
  it("uk", async () => {
    const { r, stored, mail } = await run("uk");
    if (r.outcome !== "created") throw new Error("not created");
    expect(r.inviteUrl).toMatch(/^https:\/\/labourmarket\.ai\/en\/invite\//);
    expect(stored.p_locale).toBe("uk");
    expect(getTranslations).not.toHaveBeenCalled();
    expect(mail.subject).toBe("Запрошення приєднатися до LabourMarket.ai");
    expect(mail.text).toContain("Вас запрошено через LabourMarket.ai.");
    expect(mail.text).toContain("Інтерфейс LabourMarket.ai доступний такими мовами: Lietuvių, English, Русский, Nederlands, Deutsch, Polski, Svenska, Dansk.");
    expect(mail.text).toContain(r.inviteUrl);
    expect(mail.text).not.toContain("/ru/");
    expect(mail.text).toContain("Посилання дійсне 30 днів.");
  });
});

describe("a language the product does not have: English mail that names the interface languages", () => {
  for (const locale of ["fr", "it", "fi", "no", undefined]) {
    it(String(locale), async () => {
      const { r, stored, mail } = await run(locale);
      if (r.outcome !== "created") throw new Error("not created");
      expect(r.inviteUrl).toMatch(/^https:\/\/labourmarket\.ai\/en\/invite\//);
      expect(stored.p_locale).toBe(locale ?? "en");
      expect(getTranslations).toHaveBeenCalledWith({ locale: "en", namespace: "invitations.email" });
      expect(mail.subject).toBe("Invitation to join LabourMarket.ai");
      expect(mail.text).toContain("The link is valid for 30 days.");
      expect(mail.text).toContain(
        `${LANGUAGE_LINE} Lietuvių, English, Русский, Nederlands, Deutsch, Polski, Svenska, Dansk. The link opens it in English.`,
      );
    });
  }
});
