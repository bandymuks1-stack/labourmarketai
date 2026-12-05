import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Link, type Href } from "expo-router";

import type {
  ContextListData,
  JournalListData,
  WorkIntelligenceData,
} from "../../src/capability-shapes";
import { useLocale } from "../../src/i18n/locale-context";
import { CapabilityGate } from "../../src/screens/capability-gate";
import { JournalEntryList } from "../../src/screens/journal-entries";
import { TodayFigures } from "../../src/screens/work-figures";
import { Body, Divider, Title } from "../../src/ui/primitives";
import { theme } from "../../src/ui/theme";
import { useCapability } from "../../src/use-capability";
import { useReloadOnReturn } from "../../src/use-reload-on-return";
import { useProfile } from "../../src/profile-provider";

const RECENT_LIMIT = { limit: 5 } as const;
/** The week scope: `periods` still carries every window (today included);
 *  `skills` then describes the last 7 days, which is what the dominant
 *  skill on ŠIANDIEN is about. */
const WEEK_SCOPE = { period: "week" } as const;

/**
 * TODAY (ŠIANDIEN) — who is signed in, what their work adds up to today and
 * this week, and their most recent recorded work.
 *
 * Three reads through the canonical capabilities (`profile.get`,
 * `journal.work_intelligence.get`, `journal.list`), each gated independently
 * so a failing figures read cannot take the person's own name or their
 * entries down with it. The figures are the SAME the website shows — the
 * one work-time rule on the server — and a failed figures read renders as
 * the failure it is, never as 0 h (#1314, SEP-7).
 *
 * Category cards place the existing destinations next to related actions.
 * Each row opens its screen directly.
 */
export default function Screen() {
  const { t } = useLocale();
  // The SHARED read (ProfileProvider) — one `profile.get` per session, not
  // one per screen. Today still owns its loading and failure states.
  const profile = useProfile();
  const figures = useCapability<WorkIntelligenceData>(
    "journal.work_intelligence.get",
    WEEK_SCOPE,
  );
  const journal = useCapability<JournalListData>("journal.list", RECENT_LIMIT);
  // The workspace axis (`context.list`), never a guessed role: finding
  // candidates, agency offers and programmes act for an ORGANIZATION, so they
  // leave Today only when the server says the active workspace is personal.
  // Loading or a failed read keeps them — their screens report a refusal.
  const workspaces = useCapability<ContextListData>("context.list");
  const personal =
    workspaces.state.status === "loaded" &&
    workspaces.state.data.workspaces.some((w) => w.active && w.kind === "personal");
  // Tabs stay mounted: a journal entry logged or corrected elsewhere must
  // show here on return, not the figures read before it (Codex on #2916).
  useReloadOnReturn(figures.reload);
  useReloadOnReturn(journal.reload);

  return (
    <SafeAreaView style={styles.safe} edges={["bottom"]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Title>{t("nav.today")}</Title>
        <CapabilityGate state={profile.state} reload={profile.reload}>
          {(data) => (
            <View style={styles.identity}>
              <Body muted>{t("today.signedInAs")}</Body>
              <Body>
                {data.profile.fullName ?? data.profile.email ?? data.profile.id}
              </Body>
            </View>
          )}
        </CapabilityGate>
        <TodayCategory title={t("today.navigation.work")}>
          <TodayDestination
            testID="today-open-journal"
            label={t("today.openJournal")}
            href="/(shell)/journal"
          />
          <TodayDestination
            testID="today-open-projects"
            label={t("today.openProjects")}
            href="/(shell)/projects"
          />
          <TodayDestination
            testID="today-open-calendar"
            label={t("today.openCalendar")}
            href="/(shell)/calendar"
          />
          <TodayDestination
            testID="today-open-profile"
            label={t("today.openProfile")}
            href="/(shell)/profile"
          />
        </TodayCategory>
        <TodayCategory title={t("today.navigation.communication")}>
          <TodayDestination
            testID="today-open-messages"
            label={t("today.openMessages")}
            href="/(shell)/messages"
          />
          <TodayDestination
            testID="today-open-notifications"
            label={t("today.openNotifications")}
            href="/(shell)/notifications"
          />
        </TodayCategory>
        <Divider />
        <Title>{t("today.figuresTitle")}</Title>
        <CapabilityGate
          state={figures.state}
          reload={figures.reload}
          refusalText={(code) =>
            code === "no_worker_profile" ? t("profile.noWorkerProfile") : null
          }
        >
          {(data) => <TodayFigures data={data} />}
        </CapabilityGate>
        <TodayCategory title={t("today.navigation.market")}>
          <TodayDestination
            testID="today-open-jobs"
            label={t("today.openJobs")}
            href="/(shell)/jobs"
          />
          <TodayDestination
            testID="today-open-offers"
            label={t("today.openOffers")}
            href="/(shell)/offers"
          />
          <TodayDestination
            testID="today-open-opportunities"
            label={t("today.openOpportunities")}
            href="/(shell)/opportunities"
          />
        </TodayCategory>
        <TodayCategory title={t("today.navigation.planning")}>
          <TodayDestination
            testID="today-open-absences"
            label={t("absences.title")}
            href="/(shell)/absences"
          />
          <TodayDestination
            testID="today-open-availability"
            label={t("today.openAvailability")}
            href="/(shell)/availability"
          />
          <TodayDestination
            testID="today-open-need"
            label={t("today.openNeed")}
            href="/(shell)/need"
          />
        </TodayCategory>
        {personal ? null : (
          <>
            <TodayCategory title={t("today.navigation.organization")}>
              <TodayDestination
                testID="today-open-candidates"
                label={t("today.openCandidates")}
                href="/(shell)/candidates"
              />
              <TodayDestination
                testID="today-open-agencies"
                label={t("clientBridge.title")}
                href="/(shell)/agencies"
              />
              <TodayDestination
                testID="today-open-agency-offers"
                label={t("agencyOffers.title")}
                href="/(shell)/agency-offers"
              />
              <TodayDestination
                testID="today-open-education"
                label={t("education.title")}
                href="/(shell)/education"
              />
              <TodayDestination
                testID="today-open-review"
                label={t("review.title")}
                href="/(shell)/review"
              />
              <TodayDestination
                testID="today-open-invite-worker"
                label={t("inviteWorker.title")}
                href="/(shell)/invite-worker"
              />
              <TodayDestination
                testID="today-open-agency"
                label={t("agency.title")}
                href="/(shell)/agency"
              />
              <TodayDestination
                testID="today-open-sent-proposals"
                label={t("sentProposals.title")}
                href="/(shell)/sent-proposals"
              />
            </TodayCategory>
          </>
        )}
        <Divider />
        <Title>{t("today.recentWork")}</Title>
        <CapabilityGate
          state={journal.state}
          reload={journal.reload}
          refusalText={(code) =>
            code === "no_worker_profile" ? t("profile.noWorkerProfile") : null
          }
        >
          {(data) => <JournalEntryList entries={data.entries} />}
        </CapabilityGate>
      </ScrollView>
    </SafeAreaView>
  );
}

function TodayCategory({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.category}>
      <Text accessibilityRole="header" style={styles.categoryTitle}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function TodayDestination({
  href,
  label,
  testID,
}: {
  href: Href;
  label: string;
  testID: string;
}) {
  return (
    <Link href={href} push asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={label}
        testID={testID}
        style={({ pressed }) => [styles.destination, pressed && styles.destinationPressed]}
      >
        <Text style={styles.destinationLabel}>{label}</Text>
        <View importantForAccessibility="no" style={styles.chevron} />
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.background },
  content: { padding: theme.space.md, gap: theme.space.md },
  identity: { gap: theme.space.xs },
  category: {
    backgroundColor: theme.color.surface,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.color.border,
    overflow: "hidden",
  },
  categoryTitle: {
    color: theme.color.text,
    fontSize: 18,
    fontWeight: "700",
    padding: theme.space.md,
  },
  destination: {
    minHeight: theme.minTouchTarget,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.md,
    paddingHorizontal: theme.space.md,
    paddingVertical: theme.space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.color.border,
  },
  destinationPressed: { backgroundColor: theme.color.surfaceRaised },
  destinationLabel: {
    flex: 1,
    color: theme.color.text,
    fontSize: theme.font.body,
  },
  chevron: {
    width: theme.space.sm,
    height: theme.space.sm,
    borderRightWidth: 2,
    borderTopWidth: 2,
    borderColor: theme.color.accent,
    transform: [{ rotate: "45deg" }],
  },
});
