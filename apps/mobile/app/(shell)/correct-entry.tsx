import React, { useCallback, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";

import { useAuth } from "../../src/auth-context";
import type { JournalListData } from "../../src/capability-shapes";
import { correctionEntryId } from "../../src/journal-correction-link";
import { useLocale } from "../../src/i18n/locale-context";
import { CapabilityGate } from "../../src/screens/capability-gate";
import { JournalCorrection } from "../../src/screens/journal-correction";
import { NotAvailable, Title } from "../../src/ui/primitives";
import { theme } from "../../src/ui/theme";
import { useCapability } from "../../src/use-capability";
import { useWorkspaceEpoch } from "../../src/workspace-epoch";

/**
 * CORRECT AN ENTRY — reached from an entry in the Work Journal, never a tab.
 *
 * The entry is identified by id and read back through `journal.list` as the
 * caller, so the form starts from the server's record, not from whatever a
 * previous screen happened to hold. An id that is not among the caller's live
 * entries (already corrected, or not theirs) says so instead of offering a
 * form whose save could only be refused.
 */
export default function Screen() {
  const { t } = useLocale();
  const params = useLocalSearchParams<{ entryId?: string | string[]; cursor?: string | string[] }>();
  const entryId = correctionEntryId(params);
  const { state } = useAuth();
  const { epoch } = useWorkspaceEpoch();
  // Hidden tabs stay mounted. Leave the old record and any unsaved preview
  // behind on blur, and read the selected entry afresh on each visit.
  const [focused, setFocused] = useState(false);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));

  return (
    <SafeAreaView style={styles.safe} edges={["bottom"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <View testID="journal-correct-title">
            <Title>{t("journal.correct.title")}</Title>
          </View>
          {entryId === null ? <MissingEntry /> : focused && state.status === "signed_in" ? (
            <SelectedEntry key={JSON.stringify([state.session.userId, epoch, entryId])} entryId={entryId} />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function MissingEntry() {
  const { t } = useLocale();
  return (
    <NotAvailable
      testID="journal-correct-missing"
      title={t("journal.correct.missingTitle")}
      body={t("journal.correct.notFound")}
    />
  );
}

function SelectedEntry({ entryId }: { entryId: string }) {
  const { t } = useLocale();
  const router = useRouter();
  const journal = useCapability<JournalListData>("journal.list", { entryId });
  // This is a hidden tab. Its explicit return destination is the work journal.
  const done = () => router.navigate("/(shell)/journal");
  return (
    <CapabilityGate
      state={journal.state}
      reload={journal.reload}
      refusalText={(code) => code === "no_worker_profile" ? t("profile.noWorkerProfile") : null}
    >
      {(data) => {
        const entry = data.entries.find((e) => e.entryId === entryId);
        return entry ? <JournalCorrection entry={entry} onDone={done} /> : <MissingEntry />;
      }}
    </CapabilityGate>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.background },
  flex: { flex: 1 },
  content: { padding: theme.space.md, gap: theme.space.md },
});
