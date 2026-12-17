import React from "react";
import { Linking, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { CalendarAgendaData } from "../../src/capability-shapes";
import { CONFIG } from "../../src/config";
import { useLocale } from "../../src/i18n/locale-context";
import { traceTestId, useRequestTrace } from "../../src/request-trace";
import { CapabilityGate } from "../../src/screens/capability-gate";
import { Body, Button, Title } from "../../src/ui/primitives";
import { theme } from "../../src/ui/theme";
import { useCapability } from "../../src/use-capability";
import { useReloadOnReturn } from "../../src/use-reload-on-return";

/**
 * MY CALENDAR — the coming days from the ONE calendar, read through
 * `calendar.agenda.get`: the same agenda the web chat answers with (planned
 * and committed work, approved leave, real conflicts, overdue tasks and the
 * nearest deadline), written by the server in the person's language. Read
 * only. The full calendar (views, changes) stays on the website, one tap away.
 */
export default function Screen() {
  const { t, locale } = useLocale();
  const trace = useRequestTrace();
  const read = useCapability<CalendarAgendaData>("calendar.agenda.get");
  useReloadOnReturn(read.reload);
  const readState =
    read.state.status === "failed" ? `failed-${read.state.failure.kind}` : read.state.status;
  const webOrigin = CONFIG === null ? "https://labourmarket.ai" : CONFIG.apiBaseUrl;

  return (
    <SafeAreaView style={styles.safe} edges={["bottom"]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View testID={`calendar-read-${readState}`}>
          <View testID={traceTestId(trace, "calendar.agenda.get")}>
            <Title>{t("calendar.title")}</Title>
          </View>
        </View>
        <CapabilityGate state={read.state} reload={read.reload}>
          {(data) => (
            <View style={styles.list} testID="calendar-loaded">
              {data.text
                .split("\n")
                .filter((line) => line.trim().length > 0)
                .map((line, index) => (
                  <Body key={index}>{line}</Body>
                ))}
            </View>
          )}
        </CapabilityGate>
        <Button
          variant="quiet"
          testID="calendar-open-web"
          label={t("calendar.openOnWeb")}
          onPress={() =>
            void Linking.openURL(`${webOrigin}/${locale}/dashboard/planning`).catch(() => undefined)
          }
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.background },
  content: { padding: theme.space.md, gap: theme.space.md },
  list: { gap: theme.space.xs },
});
