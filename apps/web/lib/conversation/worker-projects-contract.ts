/**
 * The WORKER's own projects, for the chat (owner contract 2026-09-04 §11 —
 * "where people are assigned", from the person's side). Types + constants
 * only (a "use server" module exports async functions alone).
 */
import type { WorkerProjectAsk } from "@/lib/projects/worker-project-asks";

export const WORKER_PROJECTS_CHAT_LIMIT = 5;

export interface WorkerChatProject {
  readonly projectId: string;
  readonly title: string;
  readonly place: string | null;
  readonly assignmentStatus: "active" | "ended";
  /** The manager's open checklist rows for THIS person on this project,
   *  joined with the person's own documents (§12: what the project still
   *  needs from me). Empty when nothing is open or nothing is tracked. */
  readonly asks: readonly WorkerProjectAsk[];
  /** All open rows for the person; `asks` is capped (WORKER_PROJECT_ASK_LIMIT). */
  readonly asksTotal: number;
  /** Whether `asks` / `asksTotal` are a real answer. "ok" = the checklist was
   *  read (empty means nothing is open); "unavailable" = the read failed;
   *  "not_read" = not asked (an ended assignment). Only "ok" may say
   *  "nothing is open". */
  readonly asksRead: "ok" | "unavailable" | "not_read";
  /** `asksTotal` is a lower bound (the checklist read hit its row cap). */
  readonly asksTotalAtLeast: boolean;
  /** The manager's latest instruction for this project (the instructions
   *  page's own read: only threads the person participates in), so the person
   *  can ANSWER it from the chat after recording what was asked. */
  readonly instruction: { readonly conversationId: string; readonly authorName: string | null; readonly text: string } | null;
}

export type WorkerProjectsChatResult =
  | {
      readonly kind: "ok";
      readonly projects: readonly WorkerChatProject[];
      readonly activeCount: number;
      /** Every project the person is or was on, active and ended; `projects`
       *  is capped (WORKER_PROJECTS_CHAT_LIMIT), so a reader that lists them
       *  says when more exist. */
      readonly totalCount: number;
      /** The first ask the person can close by recording a document: the chip. */
      readonly recordable: { readonly documentTypeSlug: string; readonly label: string; readonly projectId: string } | null;
    }
  | { readonly kind: "empty" }
  | { readonly kind: "error" };
