import { WORK_EXPERIENCE_HREF } from "@/lib/worker/editor-anchor";

/**
 * Where a person changes each part of their own CV: the existing editors on
 * the profile and in documents, never a second one here.
 */
export const CV_EDITORS = {
  photo: "/dashboard/profile?tab=details#profile-identity",
  profession: "/dashboard/profile?tab=edit#profile-edit",
  summary: "/dashboard/profile?tab=details#cv-details",
  workFacts: "/dashboard/profile?tab=details#cv-availability",
  history: WORK_EXPERIENCE_HREF,
  skills: "/dashboard/profile?tab=skills#candidate-skills",
  languages: "/dashboard/profile?tab=background#cv-languages",
  education: "/dashboard/profile?tab=background#cv-education",
  achievements: "/dashboard/profile?tab=background#cv-achievements",
  documents: "/dashboard/documents",
} as const;
