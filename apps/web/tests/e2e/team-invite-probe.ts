import type { Page } from "@playwright/test";

/** TEMPORARY DIAGNOSTIC (fix/cc/cr0a-team-invite-flake) — NOT FOR MERGE. */
const logs = new WeakMap<Page, string[]>();

const PROBE = () => {
  const w = window as unknown as { __diag: string[]; __diagLast: string };
  w.__diag = [];
  w.__diagLast = "";
  const t0 = performance.now();
  setInterval(() => {
    const panel = document.querySelector('[data-testid="team-brigades-panel"]') as HTMLElement | null;
    const inputs = document.querySelectorAll('[data-testid^="team-invite-email-"]');
    const input = inputs[0] as HTMLElement | undefined;
    const code = document.querySelector('[data-testid="team-invite-link"] code');
    const msg = document.querySelector('[data-testid="team-brigades-msg"]');
    const btn = document.querySelector('[data-testid^="team-invite-member-"]') as HTMLButtonElement | null;
    const sel = document.querySelector('select[id^="team-add-"]') as HTMLSelectElement | null;
    let hiddenBy = "";
    for (let el: HTMLElement | null = panel; el; el = el.parentElement) {
      if (getComputedStyle(el).display === "none") {
        hiddenBy = `${el.tagName}#${el.id}`;
        break;
      }
    }
    const state = [
      `panels=${document.querySelectorAll('[data-testid="team-brigades-panel"]').length}`,
      `hiddenBy=${hiddenBy}`,
      `skeleton=${document.querySelectorAll('[data-testid="dashboard-section-loading"]').length}`,
      `cards=${document.querySelectorAll('[data-testid^="team-brigade-"]').length}`,
      `inputs=${inputs.length}`,
      `inputRects=${input ? input.getClientRects().length : -1}`,
      `link=${code ? (code.textContent ?? "").slice(-12) : ""}`,
      `msg=${msg ? (msg.textContent ?? "").slice(0, 30) : ""}`,
      `btnDisabled=${btn ? btn.disabled : "none"}`,
      `selects=${document.querySelectorAll('select[id^="team-add-"]').length}`,
      `sel=${sel ? sel.value.slice(0, 8) : ""}`,
      `opts=${sel ? sel.options.length : -1}`,
      `url=${location.pathname}${location.search}${location.hash}`,
    ].join(" ");
    if (state !== w.__diagLast) {
      w.__diagLast = state;
      w.__diag.push(`${Math.round(performance.now() - t0)}ms ${state}`);
    }
  }, 50);
};

export async function attachTeamProbe(page: Page): Promise<void> {
  const net: string[] = [];
  logs.set(page, net);
  const t0 = Date.now();
  const stamp = () => `${Date.now() - t0}ms`;
  await page.addInitScript(PROBE);
  page.on("request", (r) => {
    const h = r.headers();
    if (r.method() === "POST" && h["next-action"]) net.push(`${stamp()} -> action ${h["next-action"].slice(0, 10)}`);
    else if (h["rsc"] && !h["next-router-prefetch"]) net.push(`${stamp()} -> rsc ${r.url().slice(-70)}`);
  });
  page.on("requestfinished", async (r) => {
    const h = r.headers();
    if (h["next-action"] || (h["rsc"] && !h["next-router-prefetch"])) {
      const resp = await r.response().catch(() => null);
      net.push(`${stamp()} <- ${h["next-action"] ? "action" : "rsc"} ${resp?.status() ?? "?"} ${r.url().slice(-50)}`);
    }
  });
  page.on("requestfailed", (r) => {
    if (!r.headers()["next-router-prefetch"]) net.push(`${stamp()} xx ${r.method()} ${r.url().slice(-50)} ${r.failure()?.errorText}`);
  });
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) net.push(`${stamp()} navigated ${f.url().slice(-60)}`);
  });
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") net.push(`${stamp()} console.${m.type()} ${m.text().slice(0, 400)}`);
  });
  page.on("pageerror", (e) => net.push(`${stamp()} pageerror ${String(e).slice(0, 400)}`));
}

export async function dumpTeamProbe(page: Page, label: string): Promise<void> {
  const timeline = await page
    .evaluate(() => (window as unknown as { __diag?: string[] }).__diag ?? [])
    .catch((e) => [`(no timeline: ${String(e)})`]);
  const net = logs.get(page) ?? [];
  console.log(["TEAM-PROBE " + label, "timeline:", ...timeline.slice(-80), "events:", ...net.slice(-120)].join("\n  "));
}
