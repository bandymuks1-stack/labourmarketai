import React from "react";
import { Redirect, Tabs } from "expo-router";

import { useAuth } from "../../src/auth-context";
import { useLocale } from "../../src/i18n/locale-context";
import { theme } from "../../src/ui/theme";

/**
 * THE NAVIGATION SHELL — one client, four destinations, every context.
 *
 * There is no worker app and no employer app. Splitting them would duplicate
 * the human, which invariant I-1 forbids: a person who logs their own hours in
 * the morning and reviews their team's in the afternoon is one person. The
 * context switcher in Settings changes what these destinations are ABOUT; it
 * never changes which app they are in.
 *
 * The tabs are named after what a person does, not after the product's
 * internals (invariant I-8): "Work journal", not "journal_entries".
 *
 * ## Why the auth check is here as well as at the entry gate
 *
 * A deep link — from a notification, or a shared URL — can open any route in
 * this group directly, without passing through `app/index.tsx`. Without this
 * redirect a signed-out person following a notification would land on a screen
 * that asks the backend for their data, gets nothing under RLS, and renders
 * the emptiness as if it were their record.
 */
export default function ShellLayout() {
  const { state } = useAuth();
  const { t } = useLocale();

  // Only a DETERMINED signed-out state redirects. `unknown` is still loading,
  // and `unavailable` means the check itself failed — bouncing someone to a
  // login screen because their keychain hiccuped is the exact defect this
  // codebase keeps meeting.
  if (state.status === "signed_out") return <Redirect href="/sign-in" />;
  if (state.status === "unavailable") return <Redirect href="/" />;

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: theme.color.surface },
        headerTintColor: theme.color.text,
        tabBarStyle: {
          backgroundColor: theme.color.surface,
          borderTopColor: theme.color.border,
        },
        tabBarActiveTintColor: theme.color.accent,
        tabBarInactiveTintColor: theme.color.textMuted,
        // Labels are the whole affordance here — there are no icons yet — so
        // they must not truncate at the largest accessibility text size.
        tabBarLabelStyle: { fontSize: theme.font.small },
      }}
    >
      {/* tabBarButtonTestID: the signed-in Maestro journey navigates by these
          ids, never by a label that changes with the device language. */}
      <Tabs.Screen
        name="today"
        options={{ title: t("nav.today"), tabBarButtonTestID: "tab-today" }}
      />
      <Tabs.Screen
        name="journal"
        options={{ title: t("nav.journal"), tabBarButtonTestID: "tab-journal" }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: t("nav.profile"), tabBarButtonTestID: "tab-profile" }}
      />
      <Tabs.Screen
        name="settings"
        options={{ title: t("nav.settings"), tabBarButtonTestID: "tab-settings" }}
      />
      {/*
        Log work is an ACTION, not a fifth destination: it is reached from the
        journal and returns there, so `href: null` keeps it out of the tab bar
        while leaving it inside this group — which is what gives it the same
        auth gate every other product screen has. A fifth tab would also be the
        label that finally truncates (defect D-4).
      */}
      <Tabs.Screen
        name="log-work"
        options={{ href: null, title: t("journal.compose.title") }}
      />
      <Tabs.Screen
        name="correct-entry"
        options={{ href: null, title: t("journal.correct.title") }}
      />
      <Tabs.Screen name="add-work" options={{ href: null, title: t("cv.work.title") }} />
      <Tabs.Screen name="add-language" options={{ href: null, title: t("cv.language.title") }} />
      <Tabs.Screen name="add-education" options={{ href: null, title: t("cv.education.title") }} />
      {/* Two more STATIONS reached from Today, for the same reason: */}
      <Tabs.Screen
        name="opportunities"
        options={{ href: null, title: t("opportunities.title") }}
      />
      <Tabs.Screen
        name="availability"
        options={{ href: null, title: t("availability.title") }}
      />
      <Tabs.Screen
        name="offers"
        options={{ href: null, title: t("offers.title") }}
      />
      <Tabs.Screen name="jobs" options={{ href: null, title: t("jobs.title") }} />
      <Tabs.Screen name="need" options={{ href: null, title: t("need.title") }} />
      <Tabs.Screen name="candidates" options={{ href: null, title: t("candidates.title") }} />
      <Tabs.Screen name="agency-offers" options={{ href: null, title: t("agencyOffers.title") }} />
      <Tabs.Screen name="education" options={{ href: null, title: t("education.title") }} />
      <Tabs.Screen name="agency" options={{ href: null, title: t("agency.title") }} />
      <Tabs.Screen name="invite-worker" options={{ href: null, title: t("inviteWorker.title") }} />
      <Tabs.Screen name="absences" options={{ href: null, title: t("absences.title") }} />
      <Tabs.Screen name="sent-proposals" options={{ href: null, title: t("sentProposals.title") }} />
      <Tabs.Screen name="agencies" options={{ href: null, title: t("clientBridge.title") }} />
      <Tabs.Screen name="review" options={{ href: null, title: t("review.title") }} />
      <Tabs.Screen
        name="messages"
        options={{ href: null, title: t("messages.title") }}
      />
      <Tabs.Screen
        name="projects"
        options={{ href: null, title: t("projects.title") }}
      />
      <Tabs.Screen name="calendar" options={{ href: null, title: t("calendar.title") }} />
      <Tabs.Screen
        name="project"
        options={{ href: null, title: t("projects.detailTitle") }}
      />
      <Tabs.Screen
        name="notifications"
        options={{ href: null, title: t("notifications.title") }}
      />
      <Tabs.Screen
        name="conversation"
        options={{ href: null, title: t("messages.conversation") }}
      />
    </Tabs>
  );
}
