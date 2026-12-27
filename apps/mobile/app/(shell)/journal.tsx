import React from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";

import { useAuth } from "../../src/auth-context";
import { useWorkspaceEpoch } from "../../src/workspace-epoch";
import type { JournalListData } from "../../src/capability-shapes";
import { useLocale } from "../../src/i18n/locale-context";
import { traceTestId, useRequestTrace } from "../../src/request-trace";
import { CapabilityGate } from "../../src/screens/capability-gate";
import { JournalEntryList } from "../../src/screens/journal-entries";
import { Body, Button, Title } from "../../src/ui/primitives";
import { theme } from "../../src/ui/theme";
import { useCapability } from "../../src/use-capability";
import { useReloadOnReturn } from "../../src/use-reload-on-return";

const PAGE = { limit: 20 } as const;

/**
 * WORK JOURNAL — the caller's own entries, read through `journal.list`:
 * the same live rows the web journal page shows, under the same RLS.
 *
 * Writing is here too now (`journal.create_draft` → `journal.confirm`, the
 * same pair the web work-log flow uses). The compose button sits ABOVE the
 * read and outside its gate on purpose: a journal that could not be READ this
 * minute is no reason to stop someone recording the work they just did.
 */
export default function Screen() {
  const { state } = useAuth();
  const { epoch } = useWorkspaceEpoch();
  const subject = state.status === "signed_in" ? state.session.userId : state.status;
  return <JournalHistory key={JSON.stringify([subject, epoch])} />;
}

function JournalHistory() {
  // Retain only the server's page boundaries. Always re-read the entries
  // with the current session, including on Back and after a correction.
  const [history, setHistory] = React.useState<string[]>([]);
  return (
    <JournalPage
      key={history.length}
      history={history}
      changePage={setHistory}
    />
  );
}

function JournalPage({
  history,
  changePage,
}: {
  history: string[];
  changePage: (next: string[]) => void;
}) {
  const { t } = useLocale();
  const router = useRouter();
  const cursor = history[history.length - 1];
  const journal = useCapability<JournalListData>("journal.list", cursor ? { ...PAGE, cursor } : PAGE);
  // A new entry or correction lives at the front. Remounting the page
  // resets its scroll position, cancels stale reads and starts at the top.
  const reload = journal.reload;
  const onReturn = React.useCallback(() => {
    if (cursor) changePage([]);
    else reload();
  }, [cursor, changePage, reload]);
  useReloadOnReturn(onReturn);
  // State words only, for the CI journeys (src/request-trace.ts).
  const trace = useRequestTrace();
  const readState =
    journal.state.status === "failed"
      ? `failed-${journal.state.failure.kind}`
      : journal.state.status;

  return (
    <SafeAreaView style={styles.safe} edges={["bottom"]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View testID={`journal-read-${readState}`}>
          <View testID={traceTestId(trace, "journal.list")}>
            <Title>{t("nav.journal")}</Title>
          </View>
        </View>
        <Button
          testID="journal-log-work"
          label={t("journal.logWork")}
          onPress={() => router.push("/(shell)/log-work")}
        />
        {cursor ? (
          <Button
            variant="quiet"
            label={t("journal.newer")}
            testID="journal-newer"
            onPress={() => changePage(history.slice(0, -1))}
          />
        ) : null}
        {history.length > 1 ? (
          <Button
            variant="quiet"
            label={t("journal.latest")}
            testID="journal-latest"
            onPress={() => changePage([])}
          />
        ) : null}
        <CapabilityGate
          state={journal.state}
          reload={journal.reload}
          refusalText={(code) =>
            code === "no_worker_profile" ? t("profile.noWorkerProfile") : null
          }
        >
          {(data) => {
            const older = data.nextCursor;
            return (
              <>
                {data.entries.length === 0 && (cursor || older) ? (
                  <Body muted>{t("journal.pageEmpty")}</Body>
                ) : (
                  <JournalEntryList
                    entries={data.entries}
                    onCorrect={(entry) =>
                      router.push({
                        pathname: "/(shell)/correct-entry",
                        params: { entryId: entry.entryId, cursor: cursor ?? "" },
                      })
                    }
                  />
                )}
                {older && !history.includes(older) ? (
                  <Button
                    variant="quiet"
                    label={t("journal.older")}
                    testID="journal-older"
                    onPress={() => changePage([...history, older])}
                  />
                ) : null}
              </>
            );
          }}
        </CapabilityGate>
        {/* The station the web journal links to: what these entries add up
            to lives on the profile (hours · share · entries per skill). */}
        <Button
          variant="quiet"
          testID="journal-open-profile"
          label={t("journal.openProfile")}
          onPress={() => router.push("/(shell)/profile")}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.background },
  content: { padding: theme.space.md, gap: theme.space.md },
});
