import "server-only";
import { cache } from "react";
import { DashboardAreaDirectory } from "@/components/app/conversation/chat/conversation-header";
import { renderOrganizationDoors } from "@/components/app/organization/organization-doors-server";
import { loadOrganizationDoors, ORGANIZATION_DOOR_ROUTES } from "@/lib/company/organization-doors";
import type { DashboardMenuGroup } from "@/lib/navigation/dashboard-goal";
import { loadSignedInGoalGroups } from "./signed-in-goal-navigation";

// The page and the authenticated shell share one request-local result. Resolve
// the opener too: leaving an async child here can strand the hash target in a
// hidden streamed segment even when the menu itself is already visible.
export const loadDashboardDirectory = cache(async (
  category: "menu" | "organization",
  menuGroup: DashboardMenuGroup | undefined,
) => {
  if (category === "organization") return renderOrganizationDoors({ presentation: "directory" });
  const [goalGroups, organization, opener] = await Promise.all([
    menuGroup === "places" ? undefined : loadSignedInGoalGroups(),
    loadOrganizationDoors(),
    renderOrganizationDoors({
      presentation: "menu",
      className: "max-md:!min-h-11 max-md:flex-row max-md:justify-start max-md:px-2 max-md:py-1 max-md:text-left",
    }),
  ]);
  return (
    <DashboardAreaDirectory
      goalGroups={goalGroups}
      menuGroup={menuGroup}
      organizationRoutes={organization.doors.map(id => ORGANIZATION_DOOR_ROUTES[id])}
    >
      {opener}
    </DashboardAreaDirectory>
  );
});
