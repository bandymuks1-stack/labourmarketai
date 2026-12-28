import type { ActiveLocale } from "@labourmarket/client-core";

/**
 * The mobile client's own message catalogue.
 *
 * Small on purpose. The web app's `messages/*.json` catalogues are large,
 * route-shaped and loaded by `next-intl`; a phone shell needs a few dozen
 * strings, and copying thousands of keys across would be a maintenance
 * liability with no reader. When a screen here starts showing product content,
 * that content arrives already translated from the canonical domain — the
 * request carries `Accept-Language`, and the server owns the wording.
 *
 * PARITY IS ENFORCED BY THE COMPILER. `MessageKey` is derived from the English
 * catalogue and every other locale is typed `Record<MessageKey, string>`, so a
 * missing translation is a typecheck failure, not a string that quietly falls
 * back to English on someone's phone.
 *
 * The eight locales here are exactly the ACTIVE set (doctrine §2.4 / the web
 * app's `activeLocales`). The other three exist in the platform's catalogues but
 * are not offered to anyone yet, on any client.
 */

const en = {
  "app.name": "LabourMarket.ai",

  "nav.today": "Today",
  "nav.journal": "Work journal",
  "nav.profile": "Profile",
  "nav.settings": "Settings",

  "auth.checking": "Checking your session…",
  "auth.signIn.title": "Sign in",
  "auth.signIn.email": "Email",
  "auth.signIn.password": "Password",
  "auth.signIn.submit": "Sign in",
  "auth.signIn.toRegister": "Create an account",
  "auth.register.title": "Create an account",
  "auth.register.submit": "Create account",
  "auth.register.toSignIn": "I already have an account",
  "auth.signIn.forgot": "Forgot your password?",
  "auth.register.legal":
    "By creating an account you accept the terms of service and the privacy policy.",
  "auth.error.rejected": "That email and password did not match.",
  "auth.error.unreachable":
    "We could not reach the server, so we do not know whether those details are right. Check your connection and try again.",
  "auth.error.confirmationRequired":
    "Your account was created. Confirm the link in your email, then sign in.",
  "auth.error.notConfigured":
    "This build has no server configuration, so it cannot sign anyone in.",
  "auth.signOut": "Sign out",

  "account.title": "Privacy & account",
  "account.body":
    "These open in your browser, on the website. Asking for your data, or for your account to be deleted, is done there under Privacy.",
  "account.privacy": "Privacy, your data and deleting your account",
  "account.terms": "Terms of service",
  "account.privacyPolicy": "Privacy policy",
  "account.deletionInfo": "How account deletion works (no sign-in needed)",
  "account.support": "Contact support (info@labourmarket.ai)",
  "account.external": "Browser",
  "account.openFailed": "The link could not be opened on this phone. Nothing was changed.",

  "session.unavailable.title": "We could not check your session",
  "session.unavailable.body":
    "This is not the same as being signed out — your phone's secure storage did not answer. Try again.",
  "session.unavailable.retry": "Try again",

  "route.notFound.title": "That screen is not in this app",
  "route.notFound.body":
    "The link you followed does not lead anywhere here. It may be for the website, or it may be out of date. Nothing was sent anywhere.",
  "route.notFound.action": "Back to the app",

  "crash.title": "The app hit a fault",
  "crash.body":
    "This is a fault in the app itself, not something you did, and nothing was sent anywhere. Try again — if it keeps happening, close the app and reopen it.",

  "config.problem.title": "This build is not configured",
  "config.problem.body":
    "The app cannot start until these values are set. No data has been sent anywhere.",

  "workspace.title": "Acting for",
  "workspace.loading": "Reading your workspaces…",
  "workspace.active": "Active",
  "workspace.switching": "Switching…",
  "workspace.failed.title": "We could not read your workspaces",
  "workspace.failed.body":
    "This is a failed read, not an answer: it does not mean you belong to no organization. Try again in a moment.",
  "workspace.pointerUnavailable":
    "This is worked out from what you belong to, not a choice saved for you, and it cannot be changed here yet.",
  "workspace.switchFailed": "The workspace was not changed. Nothing was moved.",
  "context.loading": "Reading your roles…",
  "context.active": "Active",
  "context.none": "No participation role is recorded on this account yet. That is what we read — not a problem with the app.",
  "context.title": "You are working as",
  "context.unavailable.title": "We cannot list your contexts yet",
  "context.unavailable.body":
    "The app can sign you in, but it cannot yet read which organizations you belong to. Nothing is missing from your account — this client simply cannot ask yet.",
  "context.mode.worker": "Myself",
  "context.mode.company": "Company",
  "context.mode.agency": "Agency",
  "context.mode.customer": "Customer",

  "language.title": "Language",
  "language.preview": "Preview translation",

  "domain.loading": "Asking the server…",
  "domain.retry": "Try again",
  "domain.failedTitle": "We could not load this",
  "domain.unavailable.notConnectedYet": "Not connected yet",
  "domain.unavailable.signInAgain": "Please sign in again.",
  "domain.unavailable.offline": "No connection. Nothing was sent.",
  "domain.unavailable.unexpectedAnswer":
    "The server answered with something this app did not understand.",
  "domain.refused.no_credentials": "Please sign in again.",
  "domain.refused.invalid_token": "Your session has ended. Please sign in again.",
  "domain.refused.no_profile": "This account has no profile yet.",
  "domain.refused.not_authorized":
    "The server declined this request for this account.",
  "domain.refused.rate_limited":
    "The server asked this app to slow down. Try again in a moment.",
  "domain.refused.capability": "The server declined this request.",
  "domain.refused.identity_unavailable":
    "We could not confirm who you are. This is not a refusal — try again.",

  "today.signedInAs": "Signed in as",
  "today.recentWork": "Recent work",
  "today.navigation.work": "My work",
  "today.navigation.communication": "Messages & notifications",
  "today.navigation.market": "Jobs & opportunities",
  "today.navigation.planning": "Planning & time off",
  "today.navigation.organization": "Organization",
  "journal.empty": "No work journal entries recorded yet.",
  "journal.older": "Older entries",
  "journal.newer": "Newer entries",
  "journal.latest": "Latest entries",
  "journal.pageEmpty": "No entries on this page.",
  "journal.logWork": "Log work",
  "journal.compose.title": "Log work",
  "journal.compose.intro":
    "Write what you did, in your own words. Your work journal records exactly what you write.",
  "journal.compose.date": "Date of the work",
  "journal.compose.dateHint": "Year-month-day, for example 2026-09-01",
  "journal.compose.today": "Today",
  "journal.compose.yesterday": "Yesterday",
  "journal.compose.notes": "What you did",
  "journal.compose.notesHint":
    "Your own words. Times and places belong here too.",
  "journal.compose.site": "Site or place (optional)",
  "journal.compose.context": "Work context",
  "journal.compose.contextUnnamed": "Not named",
  "journal.compose.review": "Review before saving",
  "journal.compose.previewTitle": "Check this before it is saved",
  "journal.compose.previewNothingSaved":
    "Nothing has been saved yet. This is exactly what will be recorded.",
  "journal.compose.save": "Save to my work journal",
  "journal.compose.edit": "Change something",
  "journal.compose.chooseContext": "Which work does this belong to?",
  "journal.compose.chooseContextBody":
    "This entry could belong to more than one of your work contexts, so nothing was prepared and nothing was saved. Choose one.",
  "journal.compose.savedTitle": "Saved to your work journal",
  "journal.compose.savedBody":
    "This is now a recorded entry. It is what the server stored.",
  "journal.compose.another": "Log another",
  "journal.compose.backToJournal": "Back to the journal",
  "journal.compose.checkThis": "Check this first",
  "journal.compose.invalidDate":
    "Write the date as year-month-day, for example 2026-09-01. Nothing was sent.",
  "journal.compose.futureDate":
    "The work date cannot be in the future — a journal entry records work that has happened. Nothing was sent.",
  "journal.compose.notesRequired":
    "Write what you did before saving. Nothing was sent.",
  "journal.compose.draftFailedTitle": "We could not prepare this entry",
  "journal.compose.saveFailedTitle": "We could not save this entry",
  "journal.compose.staleDraft":
    "This was not saved: your journal changed after this was prepared, so the check it was based on is out of date. Review it again.",
  "journal.compose.noContext":
    "This account has no active work context, so an entry has nowhere to be recorded. Add where you work on the website first, then log work here.",
  "journal.compose.unsureSaved":
    "The connection dropped after this was sent, so we do not know whether it arrived. Open your work journal to check before writing it again. Trying again cannot create a duplicate.",
  "journal.compose.skillsAdded": "New skills recorded",
  "journal.compose.skillsStrengthened": "Skills with new evidence",
  "journal.compose.skillsClaims": "Capabilities noted from your words",
  "journal.compose.skillsReview": "Waiting for your review",
  "journal.compose.noCvChange":
    "Nothing new was added to your Living CV from this entry.",
  "journal.compose.skillsPartial":
    "Part of the Living CV update did not finish. The entry itself is saved.",
  "journal.compose.skillsFailed":
    "The Living CV update did not run this time. The entry itself is saved.",
  "journal.compose.reviewOnWeb":
    "What is waiting for review is confirmed on the website.",
  "profile.skillsEmpty": "No skills recorded yet.",
  "journal.correct.action":
    "Correct this entry",
  "journal.correct.title":
    "Correct an entry",
  "journal.correct.intro":
    "Change what is wrong — the words, the day or the site. The previous version stays in your history; your totals count the corrected one.",
  "journal.correct.nothingChanged":
    "Nothing was changed yet. Edit the words, the day or the site first.",
  "journal.correct.previewTitle":
    "Check the correction before it is saved",
  "journal.correct.before":
    "Now",
  "journal.correct.after":
    "After the correction",
  "journal.correct.hours":
    "Hours",
  "journal.correct.output":
    "Output",
  "journal.correct.wasConfirmed":
    "A manager confirmed this entry. That confirmation stays on the earlier version; the corrected version is saved as not yet confirmed.",
  "journal.correct.save":
    "Save the correction",
  "journal.correct.savedTitle":
    "Correction saved",
  "journal.correct.savedBody":
    "Your journal and your totals now show the corrected version.",
  "journal.correct.savedConfirmedBody":
    "The corrected version is saved and waits for a manager's confirmation; the earlier confirmed version stays in your history.",
  "journal.correct.draftFailedTitle":
    "We could not prepare this correction",
  "journal.correct.saveFailedTitle":
    "We could not save this correction",
  "journal.correct.unsureSaved":
    "The correction was sent but no answer came back, so we cannot tell whether it was saved. Trying again is safe: a correction that already landed is refused, never saved twice.",
  "journal.correct.staleDraft":
    "This was not saved: your journal changed after the correction was prepared. Review it again.",
  "journal.correct.superseded":
    "This entry was already corrected or removed. Open the journal again and correct the current version.",
  "journal.correct.notFound":
    "This entry is not among your latest journal entries. It may have been corrected already.",
  "journal.correct.conflict":
    "The new words state one duration for the whole entry, but the entry also records an output, and both need the same field. State the time per activity, or correct this entry on the website.",
  "journal.correct.missingTitle":
    "This entry cannot be corrected here",
  "today.openMessages":
    "Messages",
  "messages.title":
    "Messages",
  "messages.conversation":
    "Conversation",
  "messages.intro":
    "Your conversations inside LabourMarket.ai. Messages stay in the app — nothing is sent by email or SMS. New messages show when you open this screen.",
  "messages.none":
    "You have no conversations yet.",
  "messages.untitled":
    "Conversation",
  "messages.threadEmpty":
    "No messages in this conversation yet.",
  "messages.fromMe":
    "You",
  "messages.fromThem":
    "Them",
  "messages.replyLabel":
    "Your reply",
  "messages.review":
    "Review before sending",
  "messages.emptyBody":
    "Write a message first.",
  "messages.previewTitle":
    "Check this before it is sent",
  "messages.previewNothingSent":
    "Nothing has been sent yet. This is exactly the text the other person will see.",
  "messages.send":
    "Send",
  "messages.sentTitle":
    "Sent",
  "messages.sentBody":
    "Your message is in the conversation.",
  "messages.sentUnverified":
    "The server accepted your message, but reading it back did not match. Open the conversation again to check it.",
  "messages.writeAnother":
    "Write another message",
  "messages.draftFailedTitle":
    "We could not prepare this message",
  "messages.sendFailedTitle":
    "We could not send this message",
  "messages.unsureSent":
    "The message was sent but no answer came back, so we cannot tell whether it arrived. Open the conversation again before sending it a second time.",
  "messages.staleDraft":
    "Not sent: a new message arrived in this conversation after you prepared yours. Read it, then review your reply again.",
  "messages.notFound":
    "This conversation is not one of yours, or it no longer exists.",
  "messages.noPermission":
    "You may not write in this conversation.",
  "today.openNotifications":
    "Notifications",
  "notifications.title":
    "Notifications",
  "notifications.intro":
    "What happened in your work, newest first. Opening one marks it read. Notifications are not pushed to your phone — they show here when you open this screen.",
  "notifications.none":
    "You have no notifications.",
  "notifications.unread":
    "New",
  "notifications.markAll":
    "Mark all as read",
  "notifications.markFailedTitle":
    "We could not mark this as read",
  "notifications.type.unknown":
    "A notification",
  "notifications.type.event_absence_approved":
    "Your absence was approved",
  "notifications.type.event_absence_rejected":
    "Your absence was rejected",
  "notifications.type.event_absence_requested":
    "An absence was filed for you",
  "notifications.type.event_booking_accepted":
    "Your booking proposal was accepted",
  "notifications.type.event_booking_declined":
    "Your booking proposal was declined",
  "notifications.type.event_booking_proposed":
    "You received a booking proposal",
  "notifications.type.event_booking_withdrawn":
    "The booking proposal was withdrawn",
  "notifications.type.event_demand_interest_expressed":
    "A worker expressed interest in your demand",
  "notifications.type.event_demand_interest_reviewed":
    "A company marked your interest as reviewed",
  "notifications.type.event_document_ack_assigned":
    "You were asked to confirm you have read a document.",
  "notifications.type.event_document_ack_completed":
    "A document you sent for confirmation was confirmed.",
  "notifications.type.event_document_expiring":
    "A document's validity is ending soon.",
  "notifications.type.event_engagement_created":
    "A new engagement was created",
  "notifications.type.event_engagement_ended":
    "The engagement was ended",
  "notifications.type.event_history_link_offered":
    "An organization offered to connect your recorded work history to your account",
  "notifications.type.event_invitation_accepted":
    "Somebody accepted your invitation",
  "notifications.type.event_job_alert":
    "A new job fits what you are looking for",
  "notifications.type.event_journal_review_decided":
    "Your journal entry was reviewed",
  "notifications.type.event_journal_review_decided_approved":
    "Your journal entry was confirmed",
  "notifications.type.event_journal_review_decided_changes_requested":
    "Changes were requested on your journal entry",
  "notifications.type.event_journal_review_decided_rejected":
    "Your journal entry was rejected",
  "notifications.type.event_message_received":
    "You have a new message",
  "notifications.type.event_saved_search_match":
    "A search you saved has new results",
  "notifications.type.event_weekly_digest":
    "Your weekly work and opportunities summary is ready",
  "notifications.type.event_weekly_digest_journal":
    "Your week’s work journal summary is ready",
  "notifications.type.event_weekly_digest_profile_completion":
    "To see jobs that fit you, confirm what work you do",
  "notifications.type.event_work_task_assigned":
    "A task was assigned to you",
  "notifications.type.event_workflow_decided":
    "Your approval request has been decided",
  "notifications.type.event_workflow_delegated":
    "An approval round was handed over to you",
  "notifications.type.event_workflow_escalated":
    "An approval round passed its deadline",
  "notifications.type.event_workflow_step_pending":
    "An approval request is waiting for your decision",
  "today.openCalendar": "My calendar",
  "calendar.title": "My calendar",
  "calendar.openOnWeb": "Open the full calendar on the website",
  "today.openProjects":
    "My projects",
  "projects.title":
    "My projects",
  "projects.detailTitle":
    "Project",
  "projects.none":
    "You are not assigned to any project.",
  "projects.active":
    "Active",
  "projects.ended":
    "Ended",
  "projects.asksCount":
    "Still needed from you",
  "projects.moreOnWeb":
    "Only your first projects are shown here. The website lists all of them.",
  "projects.notFound":
    "This project is not one of yours, or it is not among the projects shown here.",
  "projects.asksTitle":
    "Still needed from you",
  "projects.asksShownOf":
    "Shown here / still open in all — the full list is on the website",
  "projects.asksUnavailable":
    "What is still needed from you could not be read just now. Try again, or open the project on the website.",
  "projects.asksNotRead":
    "This assignment has ended. What was asked of you on it is on the project's web page.",
  "projects.asksIncomplete":
    "More is open across your projects than the app can list, so this project's part may not be shown. Its web page has the full list.",
  "projects.asksNone":
    "Nothing is open for you on this project.",
  "projects.ask.needed":
    "Needed",
  "projects.ask.missing":
    "Missing",
  "projects.ask.rejected":
    "Rejected — needs a new one",
  "projects.ask.expired":
    "Expired",
  "projects.instructionTitle":
    "Latest instruction",
  "projects.answerInstruction":
    "Answer in Messages",
  "projects.webDetail":
    "The full project page — stages, documents and the team — is on the website.",
  "messages.threadNotShown":
    "The conversation is not on screen yet. Wait for it to load, read it, then review your reply.",
  "messages.newBeforeReview":
    "A new message arrived in this conversation. It is now shown above — read it, then review your reply again.",
  "profile.noWorkerProfile": "This account has no worker profile yet.",
  "profile.figuresTitle": "Skills, with your recorded hours",
  "profile.groupManagerConfirmed": "Confirmed by a manager",
  "profile.groupJournalBacked": "Backed by your work journal",
  "profile.groupDeclared": "Declared by you",
  "profile.figuresUnavailable":
    "Hours, share and entries could not be read this time. The skills below are still your recorded skills — nothing is shown as 0.",
  "profile.figuresLegend":
    "Hours · share of the hours attributed to a skill · entries, all time. The same figures as the website.",
  "profile.figuresNotRead": "figures could not be read",
  "profile.noFigures": "no recorded hours",
  "profile.involvedUnattributed": "involved; time not attributed to this skill alone",
  "profile.hoursShort": "h",
  "profile.entriesLabel": "entries",
  "profile.selfStatedMissing":
    "Capabilities you noted in your own words are not carried to this screen yet; the website shows them under your skills.",
  "profile.openJournal": "Open your work journal",
  "cv.workTitle": "Work history",
  "cv.workEmpty": "No work history yet.",
  "cv.workUntitled": "Work",
  "cv.now": "now",
  "cv.addWork": "Add work",
  "cv.languagesTitle": "Languages",
  "cv.languagesEmpty": "No languages yet.",
  "cv.levelNative": "Native",
  "cv.addLanguage": "Add a language",
  "cv.save": "Save",
  "cv.cancel": "Back",
  "cv.saveFailedTitle": "We could not save this",
  "cv.work.title": "Add work",
  "cv.work.titleLabel": "What was the work?",
  "cv.work.startLabel": "Start year",
  "cv.work.endLabel": "End year",
  "cv.work.ongoing": "I still work here",
  "cv.work.titleRequired": "Write what the work was, at least 3 characters. Nothing was saved.",
  "cv.work.yearInvalid": "Enter the start year as four digits. Nothing was saved.",
  "cv.work.endInvalid": "Enter an end year, not before the start year, or mark that you still work here. Nothing was saved.",
  "cv.language.title": "Add a language",
  "cv.language.languageLabel": "Language",
  "cv.language.levelLabel": "Level",
  "cv.language.chooseBoth": "Choose a language and a level. Nothing was saved.",
  "cv.educationTitle": "Education",
  "cv.educationEmpty": "No education yet.",
  "cv.addEducation": "Add education",
  "cv.education.title": "Add education",
  "cv.education.institutionLabel": "School or institution",
  "cv.education.programLabel": "Programme or field",
  "cv.education.typeLabel": "Type",
  "cv.education.ongoing": "I still study here",
  "cv.education.institutionRequired": "Write the name of the school or institution, at least 2 characters. Nothing was saved.",
  "cv.education.typeRequired": "Choose the type of education. Nothing was saved.",
  "cv.education.yearsInvalid": "Enter years as four digits, the end not before the start. Nothing was saved.",
  "today.openCandidates": "Find candidates",
  "candidates.title": "Find candidates",
  "candidates.noNeeds": "No open needs yet.",
  "candidates.untitledNeed": "Need",
  "candidates.interested": "Interested",
  "candidates.shortlisted": "Shortlisted",
  "candidates.open": "Show candidates",
  "candidates.allNeeds": "All needs",
  "candidates.found": "Candidates",
  "candidates.none": "No candidates for this need yet.",
  "candidates.onShortlist": "On the shortlist",
  "candidates.confirmTitle": "Add to the shortlist?",
  "candidates.confirmBody": "Only your organization sees its shortlist. Nothing is sent to the person.",
  "candidates.confirm": "Add",
  "candidates.shortlist": "Shortlist",
  "candidates.notStructured": "This need has nothing to match on yet. Add the work type or skills to it on the web.",
  "booking.propose": "Propose a booking",
  "booking.cannotContact": "Contact is not possible yet.",
  "booking.startLabel": "Start date",
  "booking.endLabel": "End date",
  "booking.noteLabel": "Note to the person",
  "booking.review": "Review",
  "booking.dateInvalid": "Enter dates as YYYY-MM-DD, the end not before the start. Nothing was sent.",
  "booking.confirmTitle": "Send this booking proposal?",
  "booking.confirmBody": "The person sees it in their offers and answers there.",
  "booking.confirm": "Send",
  "booking.sent": "Proposal sent.",
  "booking.failedTitle": "We could not send this proposal",
  "needs.close": "Close need",
  "needs.reopen": "Reopen need",
  "needs.closeTitle": "Close this need?",
  "needs.closeBody": "It leaves the worker board. Its candidates and shortlist are kept.",
  "needs.reopenTitle": "Reopen this need?",
  "needs.reopenBody": "It returns to the worker board.",
  "needs.closedLabel": "Closed",
  "candidates.match.strong": "Strong fit",
  "candidates.match.possible": "Possible fit",
  "candidates.match.weak": "Weak fit",
  "candidates.match.insufficient_data": "Not enough data",
  "cv.educationType.primary": "Primary school",
  "cv.educationType.secondary": "Secondary school",
  "cv.educationType.vocational": "Vocational",
  "cv.educationType.college": "College",
  "cv.educationType.university_bachelor": "University (Bachelor)",
  "cv.educationType.university_master": "University (Master)",
  "cv.educationType.doctorate": "Doctorate",
  "cv.educationType.course_certificate": "Course / certificate",
  "cv.educationType.other": "Other",
  "journal.openProfile": "See what these entries add up to on your profile",

  "today.figuresTitle": "Your work in numbers",
  "today.periodToday": "Today",
  "today.periodWeek": "Last 7 days",
  "today.hoursLabel": "Hours",
  "today.daysUnitLabel": "recorded in days",
  "today.entriesLabel": "Entries",
  "today.daysLabel": "Days",
  "today.confirmedLabel": "Confirmed by a manager, h",
  "today.periodEmpty": "Nothing recorded in this window.",
  "today.periodMissing": "The server sent no figure for this window.",
  "today.dominantTitle": "Largest share of your hours, last 7 days",
  "today.dominantShare": "of the hours attributed to a skill",
  "today.dominantNone":
    "No hours attributed to a single skill in the last 7 days.",
  "today.coverageTruncated":
    "These figures rest on the last entries read — older entries are not included.",
  "today.figuresScope":
    "From your own work journal entries, by the same rule as the website. Calendar days end today (UTC).",
  "today.openJournal": "Open your work journal",
  "today.openProfile": "Open your profile and skills",
  "today.openNeed": "Post a need for people",
  "need.title": "Post a need",
  "need.intro": "A worker-need for the organization you are acting for. You review it before it is created; workers who may see it find it on their board.",
  "need.descriptionLabel": "What do you need?",
  "need.descriptionHint": "In your own words — the work, when, how many people.",
  "need.roleLabel": "Role",
  "need.locationLabel": "Place",
  "need.teamSizeLabel": "How many people",
  "need.teamSizeHint": "A whole number",
  "need.urgencyLabel": "How urgent",
  "need.urgency.flexible": "Flexible",
  "need.urgency.this_week": "This week",
  "need.urgency.urgent": "Urgent",
  "need.descriptionRequired": "Write at least a few words about what you need. Nothing was sent.",
  "need.teamSizeInvalid": "The number of people must be a whole number from 1 upwards. Nothing was sent.",
  "need.review": "Review before creating",
  "need.cancel": "Back",
  "need.previewTitle": "Check before you create it",
  "need.previewBody": "Nothing has been created yet.",
  "need.actingFor": "For",
  "need.confirm": "Create the need",
  "need.edit": "Edit",
  "need.sentTitle": "Created",
  "need.sentBody": "The need is now open for the organization. You can follow it on the website.",
  "need.done": "Back to Today",
  "need.overLimit": "This organization has reached the active-position limit of its plan. Nothing was created — close a need or change the plan on the website.",
  "need.draftFailedTitle": "We could not prepare this need",
  "need.sendFailedTitle": "We could not create this need",
  "today.openJobs": "Browse open jobs",
  "jobs.title": "Jobs",
  "jobs.intro": "The public job board — the same listings as the website. Details such as the employer and how to apply open on the web page as you.",
  "jobs.queryLabel": "Search",
  "jobs.queryHint": "An occupation or a word from the title, in any language",
  "jobs.search": "Search jobs",
  "jobs.total": "Jobs",
  "jobs.page": "page",
  "jobs.none": "No jobs match this search right now.",
  "jobs.prev": "Previous page",
  "jobs.next": "Next page",
  "jobs.openWeb": "Open the full listing",
  "jobs.positions": "Positions",
  "jobs.compensation": "Pay",
  "jobs.published": "Published",
  "jobs.untitled": "Job",
  "jobs.notProvisioned": "The job board is not enabled on this environment.",
  "jobs.unavailable": "The job board did not answer in time. That is not the same as no jobs — try again.",
  "jobs.linkedNotFound": "That job is no longer on the board (it may have closed).",
  "today.openOpportunities": "See needs open to you",
  "today.openAvailability": "Who on your roster is free",
  "opportunities.title": "Opportunities",
  "opportunities.intro": "Needs that are visible to you right now. Expressing interest shows it to the need's owner on their own view — nothing leaves the platform.",
  "opportunities.noneVisible": "No needs are visible to you right now. When an organization you are connected to opens one, it appears here.",
  "opportunities.express": "I am interested",
  "opportunities.noteLabel": "A note for them (optional)",
  "opportunities.noteHint": "A sentence about why or when — they read it as written.",
  "opportunities.draft": "Review before sending",
  "opportunities.previewTitle": "Check before you send",
  "opportunities.previewBody": "Nothing has been sent yet.",
  "opportunities.alreadyExpressed": "You have already expressed interest in this need; sending again refreshes it.",
  "today.openOffers": "Offers and invitations for you",
  "offers.title": "Offers",
  "offers.reviewNotice": "If you accept, a manager of {organization} can read the work you record for them and sign it off. Until they do, it stays your own entry.",
  "offers.as": "As",
  "offers.relationship.collaborator": "Collaborator",
  "offers.relationship.consultant": "Consultant",
  "offers.relationship.employee": "Employee",
  "offers.relationship.freelancer": "Freelancer",
  "offers.relationship.manager": "Manager",
  "offers.relationship.owner": "Owner",
  "offers.relationship.student": "Student",
  "offers.relationship.unemployed": "Unemployed",
  "offers.relationship.volunteer": "Volunteer",
  "offers.relationship.intern": "Intern",
  "offers.relationship.external_manager": "External manager (client)",
  "offers.relationship.other": "Other relationship",
  "offers.intro": "Job proposals and invitations addressed to you. Nothing changes until you confirm your answer.",
  "offers.bookingsHeading": "Job proposals",
  "offers.invitationsHeading": "Invitations",
  "offers.noBookings": "No job proposals are waiting for your answer.",
  "offers.noInvitations": "No invitations are waiting for your answer.",
  "offers.untitledBooking": "Job proposal",
  "offers.untitledInvitation": "Invitation",
  "offers.from": "From",
  "offers.dates": "Dates",
  "offers.answerBy": "Answer by",
  "offers.termsChanged": "The company changed the terms. You had agreed to: {previous}. Decide again on the new dates.",
  "offers.accept": "Accept",
  "offers.decline": "Decline",
  "offers.previewAcceptBooking": "Accept this job proposal?",
  "offers.previewDeclineBooking": "Decline this job proposal?",
  "offers.previewAcceptInvitation": "Accept this invitation?",
  "offers.previewBody": "This is a real answer: the other side sees it. Nothing has been sent yet.",
  "offers.confirm": "Confirm my answer",
  "offers.cancel": "Back",
  "offers.doneTitle": "Your answer is recorded",
  "offers.doneBody": "The other side can see it now.",
  "offers.backToList": "Back to offers",
  "offers.prepareFailedTitle": "This answer could not be prepared",
  "offers.confirmFailedTitle": "Your answer was not recorded",
  "offers.clash": "These dates clash with work you already accepted. Open the proposal on the website to see the clash and decide there.",
  "offers.changed": "This offer has changed or was already answered. Go back to see the current list.",
  "opportunities.confirm": "Send",
  "opportunities.cancel": "Back",
  "opportunities.sentTitle": "Sent",
  "opportunities.sentBody": "The owner of this need can now see your interest on their own view.",
  "opportunities.sentStatus": "Status",
  "opportunities.another": "Back to the list",
  "opportunities.notVisible": "That need is no longer visible to you (it may have closed).",
  "opportunities.draftFailedTitle": "We could not prepare this",
  "opportunities.sendFailedTitle": "We could not send this",
  "availability.title": "Who is free",
  "availability.intro": "Your active roster over the next 7 days. Committed is not unavailable: an overlap is a warning, not a refusal.",
  "availability.actingFor": "Acting for",
  "availability.window": "Window",
  "availability.rosterTotal": "Roster members",
  "availability.state.free": "free",
  "availability.state.committed": "committed",
  "availability.state.unavailable": "unavailable",
  "availability.notFreeUntil": "not free until",
  "availability.committedTo": "committed to",
  "availability.overridable": "an authorized person may override",
  "availability.sourcesPartial": "Not every source answered: absences or commitments could not be read, so nobody here is reported as free with certainty.",
  "availability.personalWorkspace": "You are in your personal space. Switch to an organization workspace in Settings to see its roster.",
  "availability.noOrganization": "This account belongs to no organization, so there is no roster to report on.",
  "availability.noRoster": "This organization has no active roster members, so there is nobody to report on.",
  "availability.noCompanyContext": "This workspace cannot act as an employer, so there is no roster to report on.",
  "agencyOffers.title": "Agency offers",
  "agencyOffers.none": "Nobody has offered candidates, a brigade or a company for your open needs yet.",
  "agencyOffers.candidatesIntro": "Candidates agencies offered for your needs:",
  "agencyOffers.teamsIntro": "Brigades and companies offered for your needs:",
  "agencyOffers.candidatesUnavailable": "Agency-offered candidates could not be read in full right now.",
  "agencyOffers.teamsUnavailable": "Brigade and company offers could not be read in full right now.",
  "agencyOffers.teamStatusAgreed": "agreed in principle",
  "agencyOffers.accept": "Accept",
  "agencyOffers.decline": "Decline",
  "agencyOffers.agree": "Agree in principle",
  "agencyOffers.accepted": "Accepted. A booking proposal was sent to the candidate — you will see their answer here.",
  "agencyOffers.declined": "Declined. The agency will see your decision.",
  "agencyOffers.failed": "The decision could not be saved — the offer may already be closed. Check the candidates list.",
  "agencyOffers.teamAgreed": "Agreed in principle — not a signed contract. Settle the terms in the conversation, then assign the team to a project.",
  "agencyOffers.teamDeclined": "Declined. The offering company will see your answer.",
  "agencyOffers.termsByOther": "Proposed by the other side",
  "agencyOffers.termsCapacity": "People",
  "agencyOffers.termsRate": "Rate",
  "agencyOffers.termsPeriod": "Period",
  "agencyOffers.termsPlace": "Place of work",
  "agencyOffers.termsScope": "Scope of work",
  "agencyOffers.termsConditions": "Conditions and responsibilities",
  "agencyOffers.termsAgreeNote": "Agreeing means agreed in principle — not a signed contract.",
  "agencyOffers.termsChanged": "The other side has just proposed new terms. Review the latest version, then answer.",
  "agencyOffers.termsAwaitOther": "These are your own terms — the other side answers them.",
  "education.title": "Programmes & cohorts",
  "education.none": "No programmes yet. Let's start with the first one.",
  "education.membersNotForRole": "Group membership is not available to your role. Only the institution's own owner, admin or manager can assign learners.",
  "education.noLearners": "No accepted learners yet. Invite a learner — you can assign them once they accept.",
  "education.createProgramme": "Create a programme",
  "education.createCohort": "Create a cohort",
  "education.assignLearner": "Assign a learner",
  "education.inviteLearner": "Invite a learner",
  "education.programmeCreated": "Programme created. You can now create a cohort or invite learners.",
  "education.cohortCreated": "Cohort created. You can assign learners.",
  "education.assignDone": "Learner assigned to the cohort.",
  "education.inviteDone": "The invitation e-mail went out. The learner joins your institution once they accept.",
  "education.programmeName": "Programme name",
  "education.programmeNamePlaceholder": "e.g. Welding course",
  "education.cohortName": "Cohort name",
  "education.cohortNamePlaceholder": "e.g. Autumn 2026",
  "education.cohortStarts": "Starts (date)",
  "education.cohortEnds": "Ends (date)",
  "education.learnerEmail": "Learner's e-mail",
  "education.learnerEmailPlaceholder": "name@mail.com",
  "education.learnerName": "Name (optional)",
  "education.confirm": "Confirm",
  "education.invalid": "Check the name, the e-mail and the dates (YYYY-MM-DD).",
  "education.notInstitution": "Programmes and cohorts are for training providers.",
  "education.review": "Review",
  "candidates.notFit": "Not a fit",
  "candidates.notFitReasonTitle": "Why not a fit?",
  "candidates.notFitReasonPlaceholder": "Write a short reason, e.g.: lacks experience with this kind of work.",
  "candidates.notFitReasonRequired": "Marking “Not a fit” needs a short reason.",
  "need.countryLabel": "Country where the work is",
  "need.countryPlaceholder": "e.g. Sweden or SE",
  "need.countryRequired": "Choose the country where the work takes place.",
  "agency.title": "Propose a candidate",
  "agency.proposeTitle": "Propose a candidate",
  "agency.notAgency": "This workspace is not a staffing agency, so client invitations do not apply here. Agency actions live in an agency workspace.",
  "agency.sharedIntro": "Requests your clients shared:",
  "agency.sharedNone": "No client has shared a request yet. Once a connected client shares one, it appears here.",
  "agency.proposalsIntro": "Your proposals:",
  "agency.proposalsNone": "No proposals yet. Once a client shares a need, you can propose a roster worker.",
  "agency.rosterEmpty": "Your roster is empty, so there is nobody to propose yet. Invite a candidate first.",
  "agency.proposeDone": "The proposal is recorded — the client sees it on their request and can accept or decline.",
  "agency.proposeFor": "Propose a candidate",
  "agency.rosterWorker": "Roster worker",
  "agency.noteLabel": "Note (optional)",
  "agency.notePlaceholder": "E.g. 5 years' experience, can start Monday",
  "agency.confirm": "Confirm",
  "inviteWorker.title": "Invite a worker",
  "sentProposals.title": "Proposals you sent",
  "sentProposals.empty": "No proposals sent yet. When you propose a booking to a worker, it appears here together with their answer.",
  "sentProposals.noDate": "No start date set",
  "sentProposals.noRole": "Work engagement",
  "sentProposals.withdraw": "Withdraw proposal",
  "sentProposals.withdrawn": "Withdrawn",
  "sentProposals.reasonTitle": "Reason (optional)",
  "sentProposals.noteLabel": "Note (optional)",
  "sentProposals.confirmWithdraw": "Confirm withdrawal",
  "sentProposals.reasonNotStored": "Your answer was saved. The reason couldn't be saved this time.",
  "sentProposals.reschedule": "Change dates",
  "sentProposals.rescheduleAccepted": "Change dates (worker decides again)",
  "sentProposals.reopenHint": "The worker already accepted. New dates reopen the proposal: the worker must accept again. The previous agreement stays in the history.",
  "sentProposals.startDate": "New start date",
  "sentProposals.endDate": "New end date (optional)",
  "sentProposals.save": "Save new dates",
  "sentProposals.reopened": "New dates sent. The worker must accept again.",
  "sentProposals.sameDates": "These are the accepted dates — nothing changed.",
  "sentProposals.saved": "Dates updated. The worker sees the new dates.",
  "sentProposals.status.proposed": "Proposed",
  "sentProposals.status.accepted": "Accepted",
  "sentProposals.status.declined": "Declined",
  "sentProposals.status.withdrawn": "Withdrawn",
  "sentProposals.status.expired": "Expired",
  "sentProposals.reason.position_filled": "The position is already filled",
  "sentProposals.reason.need_changed": "Our need changed",
  "sentProposals.reason.dates_changed": "The dates changed",
  "sentProposals.reason.other": "Other",
  "inviteWorker.email": "Worker e-mail",
  "inviteWorker.emailPlaceholder": "name@example.com",
  "inviteWorker.note": "Note (optional)",
  "inviteWorker.notePlaceholder": "E.g. start in October, site in Kaunas",
  "inviteWorker.done": "The invitation is recorded. No e-mail is sent — the person signs in with that address and accepts; then they appear in your roster.",
  "inviteWorker.exists": "This person is already invited or already on your roster — nothing new was recorded.",
  "absences.title": "Leave & absence",
  "absences.myTitle": "My leave & absence",
  "absences.myEmpty": "No requests yet.",
  "absences.noWorker": "This account has no worker profile yet, so there is nothing to request.",
  "absences.requestHeading": "Request time off",
  "absences.typeLabel": "Type",
  "absences.startLabel": "Start date",
  "absences.endLabel": "End date",
  "absences.noteLabel": "Note",
  "absences.notePlaceholder": "Optional note for your manager",
  "absences.requestButton": "Request",
  "absences.cancel": "Cancel",
  "absences.managerTitle": "Requests to review",
  "absences.managerEmpty": "No pending requests from your workers.",
  "absences.unknownWorker": "Worker",
  "absences.approve": "Approve",
  "absences.reject": "Reject",
  "absences.outcomeRequested": "Request submitted.",
  "absences.outcomeCancelled": "Request cancelled.",
  "absences.outcomeApproved": "Approved.",
  "absences.outcomeRejected": "Rejected.",
  "absences.type.annual_leave": "Annual leave",
  "absences.type.sickness": "Sick leave",
  "absences.type.unpaid": "Unpaid leave",
  "absences.type.training": "Training",
  "absences.type.other": "Other",
  "absences.status.requested": "Requested",
  "absences.status.approved": "Approved",
  "absences.status.rejected": "Rejected",
  "absences.status.cancelled": "Cancelled",
  "agencyInvite.title": "Invite a client",
  "agencyInvite.email": "Client e-mail",
  "agencyInvite.emailPlaceholder": "name@company.com",
  "agencyInvite.done": "The invitation is created and waits for the client to accept. Once the client accepts and shares a need, you can propose candidates.",
  "clientBridge.title": "Staffing agencies",
  "clientBridge.invitesIntro": "Agencies inviting you to work together:",
  "clientBridge.none": "No agency invitation is waiting and nothing is left to share. Manage partners on the partners page.",
  "clientBridge.shareIntro": "Needs you could share with a connected agency:",
  "clientBridge.accept": "Accept",
  "clientBridge.decline": "Decline",
  "clientBridge.share": "Share",
  "clientBridge.accepted": "Connected. You can now share needs with this agency and receive its candidates.",
  "clientBridge.declined": "Declined. The agency will see your decision.",
  "clientBridge.shared": "Shared. The agency sees this need and can propose candidates for it.",
  "review.title": "Entries to confirm",
  "review.approve": "Approve",
  "review.requestChanges": "Request changes",
  "review.reject": "Reject",
  "review.noteApprove": "Note (optional)",
  "review.noteChanges": "What needs changing?",
  "review.noteReject": "Reason for rejection",
  "review.empty": "Nothing to review right now",
  "review.confirm": "Confirm",
  "review.cancel": "Cancel",
} as const;

export type MessageKey = keyof typeof en;

type Catalogue = Record<MessageKey, string>;

const lt: Catalogue = {
  "app.name": "LabourMarket.ai",

  "nav.today": "Šiandien",
  "nav.journal": "Darbo dienoraštis",
  "nav.profile": "Profilis",
  "nav.settings": "Nustatymai",

  "auth.checking": "Tikriname jūsų seansą…",
  "auth.signIn.title": "Prisijungti",
  "auth.signIn.email": "El. paštas",
  "auth.signIn.password": "Slaptažodis",
  "auth.signIn.submit": "Prisijungti",
  "auth.signIn.toRegister": "Sukurti paskyrą",
  "auth.register.title": "Sukurti paskyrą",
  "auth.register.submit": "Sukurti paskyrą",
  "auth.register.toSignIn": "Jau turiu paskyrą",
  "auth.signIn.forgot": "Pamiršote slaptažodį?",
  "auth.register.legal":
    "Sukurti paskyrą reiškia sutikti su naudojimo sąlygomis ir privatumo politika.",
  "auth.error.rejected": "Toks el. paštas ir slaptažodis nesutampa.",
  "auth.error.unreachable":
    "Nepavyko pasiekti serverio, todėl nežinome, ar duomenys teisingi. Patikrinkite ryšį ir bandykite dar kartą.",
  "auth.error.confirmationRequired":
    "Paskyra sukurta. Patvirtinkite nuorodą el. laiške ir tada prisijunkite.",
  "auth.error.notConfigured":
    "Ši versija neturi serverio konfigūracijos, todėl prijungti negali.",
  "auth.signOut": "Atsijungti",

  "account.title": "Privatumas ir paskyra",
  "account.body":
    "Šios nuorodos atidaromos naršyklėje, svetainėje. Savo duomenų arba paskyros ištrynimo prašymas pateikiamas ten, skiltyje „Privatumas“.",
  "account.privacy": "Privatumas, jūsų duomenys ir paskyros ištrynimas",
  "account.terms": "Naudojimo sąlygos",
  "account.privacyPolicy": "Privatumo politika",
  "account.deletionInfo": "Kaip ištrinama paskyra (prisijungti nereikia)",
  "account.support": "Susisiekti su pagalba (info@labourmarket.ai)",
  "account.external": "Naršyklė",
  "account.openFailed": "Nuorodos šiame telefone atidaryti nepavyko. Niekas nepakeista.",

  "session.unavailable.title": "Nepavyko patikrinti jūsų seanso",
  "session.unavailable.body":
    "Tai nereiškia, kad atsijungėte — telefono saugykla neatsakė. Bandykite dar kartą.",
  "session.unavailable.retry": "Bandyti dar kartą",

  "route.notFound.title": "Tokio ekrano šioje programėlėje nėra",
  "route.notFound.body":
    "Nuoroda, kuria atėjote, čia niekur neveda. Ji gali būti skirta svetainei arba būti pasenusi. Niekas niekur nebuvo išsiųsta.",
  "route.notFound.action": "Grįžti į programėlę",

  "crash.title": "Programėlėje įvyko klaida",
  "crash.body":
    "Tai pačios programėlės klaida, ne jūsų veiksmas, ir niekas niekur nebuvo išsiųsta. Bandykite dar kartą — jei kartojasi, uždarykite programėlę ir atidarykite iš naujo.",

  "config.problem.title": "Ši versija nesukonfigūruota",
  "config.problem.body":
    "Programa negali pasileisti, kol nenustatytos šios reikšmės. Jokie duomenys niekur nebuvo išsiųsti.",

  "workspace.title": "Veikiate kaip",
  "workspace.loading": "Skaitome jūsų darbo erdves…",
  "workspace.active": "Aktyvi",
  "workspace.switching": "Keičiama…",
  "workspace.failed.title": "Nepavyko perskaityti jūsų darbo erdvių",
  "workspace.failed.body":
    "Tai nepavykęs skaitymas, o ne atsakymas: tai nereiškia, kad nepriklausote jokiai organizacijai. Pabandykite po akimirkos.",
  "workspace.pointerUnavailable":
    "Tai apskaičiuota iš to, kam priklausote, o ne jūsų išsaugotas pasirinkimas, ir kol kas čia to pakeisti negalima.",
  "workspace.switchFailed": "Darbo erdvė nepakeista. Niekas neperkelta.",
  "context.loading": "Skaitome jūsų roles…",
  "context.active": "Aktyvi",
  "context.none": "Šioje paskyroje kol kas neįrašyta nė viena dalyvavimo rolė. Tai perskaitėme — ne programėlės klaida.",
  "context.title": "Dirbate kaip",
  "context.unavailable.title": "Kol kas negalime parodyti jūsų kontekstų",
  "context.unavailable.body":
    "Programa gali jus prijungti, bet dar negali nuskaityti, kurioms organizacijoms priklausote. Jūsų paskyroje nieko netrūksta — tiesiog ši programa dar negali to paklausti.",
  "context.mode.worker": "Aš pats",
  "context.mode.company": "Įmonė",
  "context.mode.agency": "Agentūra",
  "context.mode.customer": "Užsakovas",

  "language.title": "Kalba",
  "language.preview": "Peržiūros vertimas",

  "domain.loading": "Klausiame serverio…",
  "domain.retry": "Bandyti dar kartą",
  "domain.failedTitle": "Nepavyko įkelti",
  "domain.unavailable.notConnectedYet": "Dar neprijungta",
  "domain.unavailable.signInAgain": "Prisijunkite iš naujo.",
  "domain.unavailable.offline": "Nėra ryšio. Niekas nebuvo išsiųsta.",
  "domain.unavailable.unexpectedAnswer":
    "Serveris atsakė tuo, ko ši programa nesuprato.",
  "domain.refused.no_credentials": "Prisijunkite iš naujo.",
  "domain.refused.invalid_token": "Jūsų seansas baigėsi. Prisijunkite iš naujo.",
  "domain.refused.no_profile": "Ši paskyra dar neturi profilio.",
  "domain.refused.not_authorized":
    "Serveris atmetė šią užklausą šiai paskyrai.",
  "domain.refused.rate_limited":
    "Serveris paprašė programos sulėtėti. Bandykite po akimirkos.",
  "domain.refused.capability": "Serveris atmetė šią užklausą.",
  "domain.refused.identity_unavailable":
    "Nepavyko patvirtinti, kas esate. Tai nėra atsisakymas — bandykite dar kartą.",

  "today.signedInAs": "Prisijungta kaip",
  "today.recentWork": "Naujausi darbai",
  "today.navigation.work": "Mano darbas",
  "today.navigation.communication": "Žinutės ir pranešimai",
  "today.navigation.market": "Darbo pasiūlymai ir galimybės",
  "today.navigation.planning": "Planavimas ir neatvykimai",
  "today.navigation.organization": "Organizacija",
  "journal.empty": "Darbo dienoraštyje dar nėra įrašų.",
  "journal.older": "Senesni įrašai",
  "journal.newer": "Naujesni įrašai",
  "journal.latest": "Naujausi įrašai",
  "journal.pageEmpty": "Šiame puslapyje įrašų nėra.",
  "journal.logWork": "Įrašyti darbą",
  "journal.compose.title": "Įrašyti darbą",
  "journal.compose.intro":
    "Aprašykite savais žodžiais, ką nuveikėte. Darbo dienoraštis užfiksuos būtent tai, ką parašysite.",
  "journal.compose.date": "Darbo data",
  "journal.compose.dateHint": "Metai-mėnuo-diena, pavyzdžiui 2026-09-01",
  "journal.compose.today": "Šiandien",
  "journal.compose.yesterday": "Vakar",
  "journal.compose.notes": "Ką nuveikėte",
  "journal.compose.notesHint":
    "Savais žodžiais. Laikas ir vietos rašomi taip pat čia.",
  "journal.compose.site": "Objektas arba vieta (nebūtina)",
  "journal.compose.context": "Darbo kontekstas",
  "journal.compose.contextUnnamed": "Nenurodyta",
  "journal.compose.review": "Peržiūrėti prieš įrašant",
  "journal.compose.previewTitle": "Patikrinkite prieš įrašant",
  "journal.compose.previewNothingSaved":
    "Kol kas niekas neįrašyta. Bus užfiksuota būtent tai.",
  "journal.compose.save": "Įrašyti į darbo dienoraštį",
  "journal.compose.edit": "Pakeisti",
  "journal.compose.chooseContext": "Kuriam darbui tai priklauso?",
  "journal.compose.chooseContextBody":
    "Šis įrašas gali priklausyti daugiau nei vienam jūsų darbo kontekstui, todėl niekas neparuošta ir niekas neįrašyta. Pasirinkite vieną.",
  "journal.compose.savedTitle": "Įrašyta į darbo dienoraštį",
  "journal.compose.savedBody":
    "Tai jau užfiksuotas įrašas. Serveris išsaugojo būtent tai.",
  "journal.compose.another": "Įrašyti dar vieną",
  "journal.compose.backToJournal": "Grįžti į dienoraštį",
  "journal.compose.checkThis": "Pirmiausia patikrinkite",
  "journal.compose.invalidDate":
    "Datą rašykite metai-mėnuo-diena, pavyzdžiui 2026-09-01. Niekas nebuvo išsiųsta.",
  "journal.compose.futureDate":
    "Darbo data negali būti ateityje — žurnalo įrašas fiksuoja darbą, kuris jau įvyko. Niekas nebuvo išsiųsta.",
  "journal.compose.notesRequired":
    "Prieš įrašant aprašykite, ką nuveikėte. Niekas nebuvo išsiųsta.",
  "journal.compose.draftFailedTitle": "Nepavyko paruošti šio įrašo",
  "journal.compose.saveFailedTitle": "Nepavyko įrašyti šio įrašo",
  "journal.compose.staleDraft":
    "Neįrašyta: po paruošimo jūsų dienoraštis pasikeitė, todėl patikra nebegalioja. Peržiūrėkite dar kartą.",
  "journal.compose.noContext":
    "Ši paskyra neturi aktyvaus darbo konteksto, todėl įrašui nėra kur atsidurti. Pirmiausia svetainėje nurodykite, kur dirbate, o tada įrašykite darbą čia.",
  "journal.compose.unsureSaved":
    "Ryšys nutrūko jau išsiuntus, todėl nežinome, ar įrašas pasiekė serverį. Prieš rašant iš naujo atsidarykite darbo dienoraštį ir patikrinkite. Bandymas dar kartą dublikato nesukurs.",
  "journal.compose.skillsAdded": "Nauji užfiksuoti įgūdžiai",
  "journal.compose.skillsStrengthened": "Įgūdžiai su naujais įrodymais",
  "journal.compose.skillsClaims": "Iš jūsų žodžių pastebėti gebėjimai",
  "journal.compose.skillsReview": "Laukia jūsų peržiūros",
  "journal.compose.noCvChange":
    "Iš šio įrašo į gyvąjį CV nieko naujo nepridėta.",
  "journal.compose.skillsPartial":
    "Dalis gyvojo CV atnaujinimo nebaigta. Pats įrašas išsaugotas.",
  "journal.compose.skillsFailed":
    "Šįkart gyvojo CV atnaujinimas nebuvo atliktas. Pats įrašas išsaugotas.",
  "journal.compose.reviewOnWeb":
    "Tai, kas laukia peržiūros, patvirtinama svetainėje.",
  "profile.skillsEmpty": "Įgūdžių dar neužfiksuota.",
  "journal.correct.action":
    "Taisyti šį įrašą",
  "journal.correct.title":
    "Taisyti įrašą",
  "journal.correct.intro":
    "Pakeiskite tai, kas neteisinga – žodžius, dieną ar vietą. Ankstesnė versija lieka jūsų istorijoje; sumos skaičiuoja pataisytą.",
  "journal.correct.nothingChanged":
    "Kol kas niekas nepakeista. Pirmiausia pataisykite žodžius, dieną ar vietą.",
  "journal.correct.previewTitle":
    "Patikrinkite pataisymą prieš įrašant",
  "journal.correct.before":
    "Dabar",
  "journal.correct.after":
    "Po pataisymo",
  "journal.correct.hours":
    "Valandos",
  "journal.correct.output":
    "Atlikta",
  "journal.correct.wasConfirmed":
    "Šį įrašą patvirtino vadovas. Patvirtinimas lieka ankstesnei versijai; pataisyta versija įrašoma kaip dar nepatvirtinta.",
  "journal.correct.save":
    "Įrašyti pataisymą",
  "journal.correct.savedTitle":
    "Pataisymas įrašytas",
  "journal.correct.savedBody":
    "Jūsų dienoraštis ir sumos dabar rodo pataisytą versiją.",
  "journal.correct.savedConfirmedBody":
    "Pataisyta versija įrašyta ir laukia vadovo patvirtinimo; ankstesnė patvirtinta versija lieka jūsų istorijoje.",
  "journal.correct.draftFailedTitle":
    "Nepavyko paruošti pataisymo",
  "journal.correct.saveFailedTitle":
    "Nepavyko įrašyti pataisymo",
  "journal.correct.unsureSaved":
    "Pataisymas išsiųstas, bet atsakymas negrįžo, todėl nežinome, ar jis įrašytas. Bandyti dar kartą saugu: jau įrašytas pataisymas atmetamas, dvigubai neįrašomas.",
  "journal.correct.staleDraft":
    "Neįrašyta: po pataisymo paruošimo jūsų dienoraštis pasikeitė. Peržiūrėkite dar kartą.",
  "journal.correct.superseded":
    "Šis įrašas jau pataisytas arba pašalintas. Atidarykite dienoraštį iš naujo ir taisykite dabartinę versiją.",
  "journal.correct.notFound":
    "Šio įrašo nėra tarp naujausių jūsų dienoraščio įrašų. Galbūt jis jau pataisytas.",
  "journal.correct.conflict":
    "Nauji žodžiai nurodo vieną trukmę visam įrašui, bet įraše dar yra atliktas kiekis, o abiem reikia to paties lauko. Nurodykite laiką kiekvienai veiklai arba pataisykite įrašą svetainėje.",
  "journal.correct.missingTitle":
    "Šio įrašo čia pataisyti negalima",
  "today.openMessages":
    "Žinutės",
  "messages.title":
    "Žinutės",
  "messages.conversation":
    "Pokalbis",
  "messages.intro":
    "Jūsų pokalbiai LabourMarket.ai viduje. Žinutės lieka programėlėje – nieko nesiunčiame el. paštu ar SMS. Naujos žinutės matomos atidarius šį ekraną.",
  "messages.none":
    "Kol kas neturite pokalbių.",
  "messages.untitled":
    "Pokalbis",
  "messages.threadEmpty":
    "Šiame pokalbyje dar nėra žinučių.",
  "messages.fromMe":
    "Jūs",
  "messages.fromThem":
    "Pašnekovas",
  "messages.replyLabel":
    "Jūsų atsakymas",
  "messages.review":
    "Peržiūrėti prieš siunčiant",
  "messages.emptyBody":
    "Pirmiausia parašykite žinutę.",
  "messages.previewTitle":
    "Patikrinkite prieš siunčiant",
  "messages.previewNothingSent":
    "Kol kas niekas neišsiųsta. Būtent šį tekstą matys kitas žmogus.",
  "messages.send":
    "Siųsti",
  "messages.sentTitle":
    "Išsiųsta",
  "messages.sentBody":
    "Jūsų žinutė yra pokalbyje.",
  "messages.sentUnverified":
    "Serveris žinutę priėmė, bet nuskaityta ji nesutapo. Atidarykite pokalbį iš naujo ir patikrinkite.",
  "messages.writeAnother":
    "Rašyti kitą žinutę",
  "messages.draftFailedTitle":
    "Nepavyko paruošti žinutės",
  "messages.sendFailedTitle":
    "Nepavyko išsiųsti žinutės",
  "messages.unsureSent":
    "Žinutė išsiųsta, bet atsakymas negrįžo, todėl nežinome, ar ji pasiekė. Prieš siunčiant antrą kartą, atidarykite pokalbį iš naujo.",
  "messages.staleDraft":
    "Neišsiųsta: jums ruošiant atsakymą, pokalbyje atsirado nauja žinutė. Perskaitykite ją ir peržiūrėkite atsakymą dar kartą.",
  "messages.notFound":
    "Šis pokalbis nėra jūsų arba jo nebėra.",
  "messages.noPermission":
    "Šiame pokalbyje rašyti negalite.",
  "today.openNotifications":
    "Pranešimai",
  "notifications.title":
    "Pranešimai",
  "notifications.intro":
    "Kas nutiko jūsų darbe – naujausi viršuje. Atidarius pranešimas pažymimas kaip perskaitytas. Pranešimai į telefoną nesiunčiami – jie matomi čia, atidarius šį ekraną.",
  "notifications.none":
    "Pranešimų neturite.",
  "notifications.unread":
    "Nauja",
  "notifications.markAll":
    "Pažymėti visus kaip perskaitytus",
  "notifications.markFailedTitle":
    "Nepavyko pažymėti kaip perskaityto",
  "notifications.type.unknown":
    "Pranešimas",
  "notifications.type.event_absence_approved":
    "Jūsų neatvykimas patvirtintas",
  "notifications.type.event_absence_rejected":
    "Jūsų neatvykimas atmestas",
  "notifications.type.event_absence_requested":
    "Jums užregistruotas neatvykimas",
  "notifications.type.event_booking_accepted":
    "Jūsų rezervacijos pasiūlymas priimtas",
  "notifications.type.event_booking_declined":
    "Jūsų rezervacijos pasiūlymas atmestas",
  "notifications.type.event_booking_proposed":
    "Gavote rezervacijos pasiūlymą",
  "notifications.type.event_booking_withdrawn":
    "Rezervacijos pasiūlymas atšauktas",
  "notifications.type.event_demand_interest_expressed":
    "Darbuotojas pareiškė susidomėjimą jūsų poreikiu",
  "notifications.type.event_demand_interest_reviewed":
    "Įmonė pažymėjo jūsų susidomėjimą kaip peržiūrėtą",
  "notifications.type.event_document_ack_assigned":
    "Jūsų paprašyta patvirtinti, kad perskaitėte dokumentą.",
  "notifications.type.event_document_ack_completed":
    "Dokumentas, kurį siuntėte patvirtinti, buvo patvirtintas.",
  "notifications.type.event_document_expiring":
    "Netrukus baigsis dokumento galiojimas.",
  "notifications.type.event_engagement_created":
    "Sukurtas naujas bendradarbiavimas",
  "notifications.type.event_engagement_ended":
    "Darbo santykis baigtas",
  "notifications.type.event_history_link_offered":
    "Organizacija pasiūlė susieti jūsų užfiksuotą darbo istoriją su jūsų paskyra",
  "notifications.type.event_invitation_accepted":
    "Kažkas priėmė jūsų kvietimą",
  "notifications.type.event_job_alert":
    "Atsirado naujas darbas pagal jūsų paieškos kriterijus",
  "notifications.type.event_journal_review_decided":
    "Jūsų darbo žurnalo įrašas peržiūrėtas",
  "notifications.type.event_journal_review_decided_approved":
    "Jūsų darbo žurnalo įrašas patvirtintas",
  "notifications.type.event_journal_review_decided_changes_requested":
    "Paprašyta pakeisti jūsų darbo žurnalo įrašą",
  "notifications.type.event_journal_review_decided_rejected":
    "Jūsų darbo žurnalo įrašas atmestas",
  "notifications.type.event_message_received":
    "Gavote naują žinutę",
  "notifications.type.event_saved_search_match":
    "Jūsų išsaugotoje paieškoje yra naujų rezultatų",
  "notifications.type.event_weekly_digest":
    "Paruošta jūsų savaitės darbo ir galimybių apžvalga",
  "notifications.type.event_weekly_digest_journal":
    "Paruošta jūsų savaitės darbo žurnalo apžvalga",
  "notifications.type.event_weekly_digest_profile_completion":
    "Norint pamatyti jums tinkamus darbus, patvirtinkite, kokį darbą dirbate",
  "notifications.type.event_work_task_assigned":
    "Jums priskirta užduotis",
  "notifications.type.event_workflow_decided":
    "Dėl jūsų tvirtinimo prašymo priimtas sprendimas",
  "notifications.type.event_workflow_delegated":
    "Jums perduotas tvirtinimo etapas",
  "notifications.type.event_workflow_escalated":
    "Tvirtinimo etapas viršijo terminą",
  "notifications.type.event_workflow_step_pending":
    "Tvirtinimo prašymas laukia jūsų sprendimo",
  "today.openCalendar": "Mano kalendorius",
  "calendar.title": "Mano kalendorius",
  "calendar.openOnWeb": "Atidaryti visą kalendorių svetainėje",
  "today.openProjects":
    "Mano projektai",
  "projects.title":
    "Mano projektai",
  "projects.detailTitle":
    "Projektas",
  "projects.none":
    "Jums nepriskirtas joks projektas.",
  "projects.active":
    "Aktyvus",
  "projects.ended":
    "Baigtas",
  "projects.asksCount":
    "Dar reikia iš jūsų",
  "projects.moreOnWeb":
    "Čia rodomi tik pirmieji jūsų projektai. Svetainėje matysite visus.",
  "projects.notFound":
    "Šis projektas nėra jūsų arba jo nėra tarp čia rodomų projektų.",
  "projects.asksTitle":
    "Dar reikia iš jūsų",
  "projects.asksShownOf":
    "Rodoma čia / iš viso dar atvira – visas sąrašas svetainėje",
  "projects.asksUnavailable":
    "Šiuo metu nepavyko nuskaityti, ko dar reikia iš jūsų. Bandykite dar kartą arba atidarykite projektą svetainėje.",
  "projects.asksNotRead":
    "Šis priskyrimas baigtas. Kas jame buvo prašyta iš jūsų, matysite projekto puslapyje svetainėje.",
  "projects.asksIncomplete":
    "Jūsų projektuose atvira daugiau, nei programėlė gali išvardyti, todėl šio projekto dalis gali būti neparodyta. Visas sąrašas – projekto puslapyje svetainėje.",
  "projects.asksNone":
    "Šiame projekte jums nieko neliko atlikti.",
  "projects.ask.needed":
    "Reikia",
  "projects.ask.missing":
    "Trūksta",
  "projects.ask.rejected":
    "Atmesta – reikia naujo",
  "projects.ask.expired":
    "Nebegalioja",
  "projects.instructionTitle":
    "Naujausias nurodymas",
  "projects.answerInstruction":
    "Atsakyti žinutėse",
  "projects.webDetail":
    "Visas projekto puslapis – etapai, dokumentai ir komanda – yra svetainėje.",
  "messages.threadNotShown":
    "Pokalbis dar neparodytas. Palaukite, kol jis įsikels, perskaitykite jį ir tada peržiūrėkite savo atsakymą.",
  "messages.newBeforeReview":
    "Šiame pokalbyje atėjo nauja žinutė. Ji jau rodoma aukščiau – perskaitykite ją ir dar kartą peržiūrėkite savo atsakymą.",
  "profile.noWorkerProfile": "Ši paskyra dar neturi darbuotojo profilio.",
  "profile.figuresTitle": "Įgūdžiai su jūsų užrašytomis valandomis",
  "profile.groupManagerConfirmed": "Vadovo patvirtinta",
  "profile.groupJournalBacked": "Paremta jūsų darbo dienoraščiu",
  "profile.groupDeclared": "Jūsų nurodyta",
  "profile.figuresUnavailable":
    "Valandų, dalies ir įrašų šį kartą perskaityti nepavyko. Įgūdžiai žemiau vis tiek yra jūsų užfiksuoti įgūdžiai — niekas nerodoma kaip 0.",
  "profile.figuresLegend":
    "Valandos · dalis iš įgūdžiams priskirtų valandų · įrašai, per visą laiką. Tie patys skaičiai kaip svetainėje.",
  "profile.figuresNotRead": "skaičių perskaityti nepavyko",
  "profile.noFigures": "užrašytų valandų nėra",
  "profile.involvedUnattributed": "dalyvavo; laikas nepriskirtas vien šiam įgūdžiui",
  "profile.hoursShort": "val.",
  "profile.entriesLabel": "įr.",
  "profile.selfStatedMissing":
    "Gebėjimai, kuriuos užrašėte savais žodžiais, į šį ekraną dar neperkeliami; svetainė juos rodo prie jūsų įgūdžių.",
  "profile.openJournal": "Atidaryti darbo dienoraštį",
  "cv.workTitle": "Darbo patirtis",
  "cv.workEmpty": "Darbo patirties dar nėra.",
  "cv.workUntitled": "Darbas",
  "cv.now": "dabar",
  "cv.addWork": "Pridėti darbą",
  "cv.languagesTitle": "Kalbos",
  "cv.languagesEmpty": "Kalbų dar nėra.",
  "cv.levelNative": "Gimtoji",
  "cv.addLanguage": "Pridėti kalbą",
  "cv.save": "Išsaugoti",
  "cv.cancel": "Atgal",
  "cv.saveFailedTitle": "Nepavyko išsaugoti",
  "cv.work.title": "Pridėti darbą",
  "cv.work.titleLabel": "Koks tai buvo darbas?",
  "cv.work.startLabel": "Pradžios metai",
  "cv.work.endLabel": "Pabaigos metai",
  "cv.work.ongoing": "Vis dar dirbu čia",
  "cv.work.titleRequired": "Parašykite, koks tai buvo darbas, bent 3 simboliai. Niekas neišsaugota.",
  "cv.work.yearInvalid": "Įveskite pradžios metus keturiais skaitmenimis. Niekas neišsaugota.",
  "cv.work.endInvalid": "Įveskite pabaigos metus, ne ankstesnius už pradžios, arba pažymėkite, kad vis dar dirbate. Niekas neišsaugota.",
  "cv.language.title": "Pridėti kalbą",
  "cv.language.languageLabel": "Kalba",
  "cv.language.levelLabel": "Lygis",
  "cv.language.chooseBoth": "Pasirinkite kalbą ir lygį. Niekas neišsaugota.",
  "cv.educationTitle": "Išsilavinimas",
  "cv.educationEmpty": "Išsilavinimo dar nėra.",
  "cv.addEducation": "Pridėti išsilavinimą",
  "cv.education.title": "Pridėti išsilavinimą",
  "cv.education.institutionLabel": "Mokykla ar įstaiga",
  "cv.education.programLabel": "Programa ar sritis",
  "cv.education.typeLabel": "Tipas",
  "cv.education.ongoing": "Vis dar mokausi čia",
  "cv.education.institutionRequired": "Parašykite mokyklos ar įstaigos pavadinimą, bent 2 simboliai. Niekas neišsaugota.",
  "cv.education.typeRequired": "Pasirinkite išsilavinimo tipą. Niekas neišsaugota.",
  "cv.education.yearsInvalid": "Įveskite metus keturiais skaitmenimis, pabaiga ne ankstesnė už pradžią. Niekas neišsaugota.",
  "today.openCandidates": "Rasti kandidatų",
  "candidates.title": "Rasti kandidatų",
  "candidates.noNeeds": "Atvirų poreikių dar nėra.",
  "candidates.untitledNeed": "Poreikis",
  "candidates.interested": "Susidomėję",
  "candidates.shortlisted": "Atrinkti",
  "candidates.open": "Rodyti kandidatus",
  "candidates.allNeeds": "Visi poreikiai",
  "candidates.found": "Kandidatai",
  "candidates.none": "Šiam poreikiui kandidatų dar nėra.",
  "candidates.onShortlist": "Atrinktųjų sąraše",
  "candidates.confirmTitle": "Įtraukti į atrinktųjų sąrašą?",
  "candidates.confirmBody": "Atrinktųjų sąrašą mato tik jūsų organizacija. Žmogui niekas nesiunčiama.",
  "candidates.confirm": "Įtraukti",
  "candidates.shortlist": "Atrinkti",
  "candidates.notStructured": "Šis poreikis dar neturi duomenų atitikimui. Pridėkite darbo tipą ar įgūdžius svetainėje.",
  "booking.propose": "Pasiūlyti užsakymą",
  "booking.cannotContact": "Susisiekti dar negalima.",
  "booking.startLabel": "Pradžios data",
  "booking.endLabel": "Pabaigos data",
  "booking.noteLabel": "Pastaba žmogui",
  "booking.review": "Peržiūrėti",
  "booking.dateInvalid": "Įveskite datas formatu MMMM-MM-DD, pabaiga ne ankstesnė už pradžią. Niekas neišsiųsta.",
  "booking.confirmTitle": "Išsiųsti šį užsakymo pasiūlymą?",
  "booking.confirmBody": "Žmogus jį matys savo pasiūlymuose ir ten atsakys.",
  "booking.confirm": "Siųsti",
  "booking.sent": "Pasiūlymas išsiųstas.",
  "booking.failedTitle": "Nepavyko išsiųsti šio pasiūlymo",
  "needs.close": "Uždaryti poreikį",
  "needs.reopen": "Atnaujinti poreikį",
  "needs.closeTitle": "Uždaryti šį poreikį?",
  "needs.closeBody": "Jis dings iš darbuotojų lentos. Kandidatai ir atrinktųjų sąrašas išliks.",
  "needs.reopenTitle": "Atnaujinti šį poreikį?",
  "needs.reopenBody": "Jis grįš į darbuotojų lentą.",
  "needs.closedLabel": "Uždarytas",
  "candidates.match.strong": "Stipri atitiktis",
  "candidates.match.possible": "Galima atitiktis",
  "candidates.match.weak": "Silpna atitiktis",
  "candidates.match.insufficient_data": "Per mažai duomenų",
  "cv.educationType.primary": "Pradinis",
  "cv.educationType.secondary": "Vidurinis",
  "cv.educationType.vocational": "Profesinis",
  "cv.educationType.college": "Kolegija",
  "cv.educationType.university_bachelor": "Universitetas (bakalauras)",
  "cv.educationType.university_master": "Universitetas (magistras)",
  "cv.educationType.doctorate": "Doktorantūra",
  "cv.educationType.course_certificate": "Kursai / pažymėjimas",
  "cv.educationType.other": "Kita",
  "journal.openProfile": "Kiek šie įrašai sudaro — jūsų profilyje",

  "today.figuresTitle": "Jūsų veikla skaičiais",
  "today.periodToday": "Šiandien",
  "today.periodWeek": "Paskutinės 7 dienos",
  "today.hoursLabel": "Valandos",
  "today.daysUnitLabel": "užrašyta dienomis",
  "today.entriesLabel": "Įrašai",
  "today.daysLabel": "Dienos",
  "today.confirmedLabel": "Vadovo patvirtinta, val.",
  "today.periodEmpty": "Šiame lange nieko neužrašyta.",
  "today.periodMissing": "Serveris šiam langui skaičiaus neatsiuntė.",
  "today.dominantTitle": "Didžiausia jūsų valandų dalis per 7 dienas",
  "today.dominantShare": "iš įgūdžiams priskirtų valandų",
  "today.dominantNone":
    "Per paskutines 7 dienas nė vienam įgūdžiui valandos nepriskirtos.",
  "today.coverageTruncated":
    "Šie skaičiai remiasi paskutiniais perskaitytais įrašais — senesni įrašai neįtraukti.",
  "today.figuresScope":
    "Iš jūsų darbo dienoraščio įrašų, pagal tą pačią taisyklę kaip svetainėje. Kalendorinės dienos baigiasi šiandien (UTC).",
  "today.openJournal": "Atidaryti darbo dienoraštį",
  "today.openProfile": "Atidaryti profilį ir įgūdžius",
  "today.openNeed": "Paskelbti poreikį žmonėms",
  "need.title": "Paskelbti poreikį",
  "need.intro": "Darbuotojų poreikis organizacijai, už kurią veikiate. Prieš sukuriant peržiūrite; darbuotojai, kurie gali jį matyti, randa jį savo lentoje.",
  "need.descriptionLabel": "Ko reikia?",
  "need.descriptionHint": "Savais žodžiais — koks darbas, kada, kiek žmonių.",
  "need.roleLabel": "Vaidmuo",
  "need.locationLabel": "Vieta",
  "need.teamSizeLabel": "Kiek žmonių",
  "need.teamSizeHint": "Sveikas skaičius",
  "need.urgencyLabel": "Kaip skubu",
  "need.urgency.flexible": "Lanksčiai",
  "need.urgency.this_week": "Šią savaitę",
  "need.urgency.urgent": "Skubu",
  "need.descriptionRequired": "Parašykite bent kelis žodžius apie tai, ko reikia. Niekas neišsiųsta.",
  "need.teamSizeInvalid": "Žmonių skaičius turi būti sveikas skaičius nuo 1. Niekas neišsiųsta.",
  "need.review": "Peržiūrėti prieš kuriant",
  "need.cancel": "Atgal",
  "need.previewTitle": "Patikrinkite prieš sukuriant",
  "need.previewBody": "Dar niekas nesukurta.",
  "need.actingFor": "Kam",
  "need.confirm": "Sukurti poreikį",
  "need.edit": "Taisyti",
  "need.sentTitle": "Sukurta",
  "need.sentBody": "Poreikis dabar atviras organizacijai. Sekti galite svetainėje.",
  "need.done": "Grįžti į Šiandien",
  "need.overLimit": "Ši organizacija pasiekė savo plano aktyvių pozicijų ribą. Niekas nesukurta — uždarykite poreikį arba pakeiskite planą svetainėje.",
  "need.draftFailedTitle": "Nepavyko paruošti šio poreikio",
  "need.sendFailedTitle": "Nepavyko sukurti šio poreikio",
  "today.openJobs": "Naršyti atvirus darbus",
  "jobs.title": "Darbai",
  "jobs.intro": "Viešas darbo skelbimų sąrašas — tie patys skelbimai kaip svetainėje. Darbdavys ir kaip kandidatuoti atsidaro svetainėje jūsų vardu.",
  "jobs.queryLabel": "Paieška",
  "jobs.queryHint": "Profesija arba žodis iš pavadinimo, bet kuria kalba",
  "jobs.search": "Ieškoti darbų",
  "jobs.total": "Darbai",
  "jobs.page": "puslapis",
  "jobs.none": "Šiuo metu pagal šią paiešką darbų nėra.",
  "jobs.prev": "Ankstesnis puslapis",
  "jobs.next": "Kitas puslapis",
  "jobs.openWeb": "Atidaryti visą skelbimą",
  "jobs.positions": "Vietos",
  "jobs.compensation": "Atlygis",
  "jobs.published": "Paskelbta",
  "jobs.untitled": "Darbas",
  "jobs.notProvisioned": "Darbo skelbimų sąrašas šioje aplinkoje neįjungtas.",
  "jobs.unavailable": "Darbo skelbimų sąrašas neatsakė laiku. Tai nereiškia, kad darbų nėra — pabandykite dar kartą.",
  "jobs.linkedNotFound": "Šio skelbimo sąraše nebėra (galbūt jis uždarytas).",
  "today.openOpportunities": "Jums atviri poreikiai",
  "today.openAvailability": "Kas iš jūsų komandos laisvas",
  "opportunities.title": "Galimybės",
  "opportunities.intro": "Poreikiai, kuriuos matote dabar. Susidomėjimas parodomas poreikio savininkui jo paties rodinyje — niekas neišeina už platformos ribų.",
  "opportunities.noneVisible": "Šiuo metu jums nematomas joks poreikis. Kai su jumis susieta organizacija atvers poreikį, jis atsiras čia.",
  "opportunities.express": "Man įdomu",
  "opportunities.noteLabel": "Žinutė jiems (nebūtina)",
  "opportunities.noteHint": "Sakinys apie tai, kodėl arba kada — jie skaito taip, kaip parašyta.",
  "opportunities.draft": "Peržiūrėti prieš siunčiant",
  "opportunities.previewTitle": "Patikrinkite prieš siunčiant",
  "opportunities.previewBody": "Dar niekas neišsiųsta.",
  "opportunities.alreadyExpressed": "Susidomėjimą šiuo poreikiu jau išreiškėte; siunčiant dar kartą jis atnaujinamas.",
  "today.openOffers": "Jums skirti pasiūlymai ir kvietimai",
  "offers.title": "Pasiūlymai",
  "offers.reviewNotice": "Jei sutiksite, {organization} vadovas galės skaityti jūsų šiai įmonei užfiksuotą darbą, jį peržiūrėti ir pažymėti. Kol to nepadaro, tai lieka jūsų įrašas.",
  "offers.as": "Kaip",
  "offers.relationship.collaborator": "Bendradarbis",
  "offers.relationship.consultant": "Konsultantas",
  "offers.relationship.employee": "Darbuotojas",
  "offers.relationship.freelancer": "Laisvai samdomas",
  "offers.relationship.manager": "Vadovas",
  "offers.relationship.owner": "Savininkas",
  "offers.relationship.student": "Studentas",
  "offers.relationship.unemployed": "Bedarbis",
  "offers.relationship.volunteer": "Savanoris",
  "offers.relationship.intern": "Praktikantas",
  "offers.relationship.external_manager": "Išorinis vadovas (užsakovo)",
  "offers.relationship.other": "Kitas ryšys",
  "offers.intro": "Jums skirti darbo pasiūlymai ir kvietimai. Niekas nepasikeičia, kol nepatvirtinate savo atsakymo.",
  "offers.bookingsHeading": "Darbo pasiūlymai",
  "offers.invitationsHeading": "Kvietimai",
  "offers.noBookings": "Nėra darbo pasiūlymų, laukiančių jūsų atsakymo.",
  "offers.noInvitations": "Nėra kvietimų, laukiančių jūsų atsakymo.",
  "offers.untitledBooking": "Darbo pasiūlymas",
  "offers.untitledInvitation": "Kvietimas",
  "offers.from": "Nuo",
  "offers.dates": "Datos",
  "offers.answerBy": "Atsakyti iki",
  "offers.termsChanged": "Įmonė pakeitė sąlygas. Anksčiau sutikote: {previous}. Nuspręskite dėl naujų datų iš naujo.",
  "offers.accept": "Priimti",
  "offers.decline": "Atsisakyti",
  "offers.previewAcceptBooking": "Priimti šį darbo pasiūlymą?",
  "offers.previewDeclineBooking": "Atsisakyti šio darbo pasiūlymo?",
  "offers.previewAcceptInvitation": "Priimti šį kvietimą?",
  "offers.previewBody": "Tai tikras atsakymas: kita pusė jį matys. Kol kas niekas neišsiųsta.",
  "offers.confirm": "Patvirtinti atsakymą",
  "offers.cancel": "Atgal",
  "offers.doneTitle": "Jūsų atsakymas užfiksuotas",
  "offers.doneBody": "Kita pusė jį jau mato.",
  "offers.backToList": "Atgal į pasiūlymus",
  "offers.prepareFailedTitle": "Šio atsakymo nepavyko paruošti",
  "offers.confirmFailedTitle": "Jūsų atsakymas neužfiksuotas",
  "offers.clash": "Šios datos kertasi su jau priimtu darbu. Atidarykite pasiūlymą svetainėje, peržiūrėkite susikirtimą ir nuspręskite ten.",
  "offers.changed": "Šis pasiūlymas pasikeitė arba į jį jau atsakyta. Grįžkite atgal ir peržiūrėkite dabartinį sąrašą.",
  "opportunities.confirm": "Siųsti",
  "opportunities.cancel": "Atgal",
  "opportunities.sentTitle": "Išsiųsta",
  "opportunities.sentBody": "Šio poreikio savininkas dabar mato jūsų susidomėjimą savo rodinyje.",
  "opportunities.sentStatus": "Būsena",
  "opportunities.another": "Grįžti į sąrašą",
  "opportunities.notVisible": "Šio poreikio nebematote (galbūt jis uždarytas).",
  "opportunities.draftFailedTitle": "Nepavyko paruošti",
  "opportunities.sendFailedTitle": "Nepavyko išsiųsti",
  "availability.title": "Kas laisvas",
  "availability.intro": "Jūsų aktyvi komanda artimiausias 7 dienas. Įsipareigojęs nereiškia neprieinamas: persidengimas yra įspėjimas, ne atsisakymas.",
  "availability.actingFor": "Veikiama už",
  "availability.window": "Langas",
  "availability.rosterTotal": "Komandos nariai",
  "availability.state.free": "laisvas",
  "availability.state.committed": "įsipareigojęs",
  "availability.state.unavailable": "neprieinamas",
  "availability.notFreeUntil": "nelaisvas iki",
  "availability.committedTo": "įsipareigojęs",
  "availability.overridable": "įgaliotas asmuo gali nuspręsti kitaip",
  "availability.sourcesPartial": "Atsakė ne visi šaltiniai: nepavyko perskaityti nebuvimų arba įsipareigojimų, todėl niekas čia nerodomas kaip tikrai laisvas.",
  "availability.personalWorkspace": "Esate savo asmeninėje erdvėje. Nustatymuose perjunkite į organizacijos erdvę, kad matytumėte jos komandą.",
  "availability.noOrganization": "Ši paskyra nepriklauso jokiai organizacijai, todėl nėra komandos, apie kurią pranešti.",
  "availability.noRoster": "Ši organizacija neturi aktyvių komandos narių, todėl nėra apie ką pranešti.",
  "availability.noCompanyContext": "Ši erdvė negali veikti kaip darbdavys, todėl nėra komandos, apie kurią pranešti.",
  "agencyOffers.title": "Agentūrų pasiūlymai",
  "agencyOffers.none": "Jūsų atviriems poreikiams dar niekas nepasiūlė kandidatų, brigados ar įmonės.",
  "agencyOffers.candidatesIntro": "Agentūrų pasiūlyti kandidatai jūsų poreikiams:",
  "agencyOffers.teamsIntro": "Brigados ir įmonės, pasiūliusios save jūsų poreikiams:",
  "agencyOffers.candidatesUnavailable": "Agentūrų pasiūlytų kandidatų dabar nepavyko perskaityti iki galo.",
  "agencyOffers.teamsUnavailable": "Brigadų ir įmonių pasiūlymų dabar nepavyko perskaityti iki galo.",
  "agencyOffers.teamStatusAgreed": "sutarta iš esmės",
  "agencyOffers.accept": "Priimti",
  "agencyOffers.decline": "Atmesti",
  "agencyOffers.agree": "Sutarti iš esmės",
  "agencyOffers.accepted": "Priimta. Kandidatui išsiųstas rezervacijos pasiūlymas — kai jis atsakys, pamatysite čia.",
  "agencyOffers.declined": "Atmesta. Agentūra matys jūsų sprendimą.",
  "agencyOffers.failed": "Sprendimo išsaugoti nepavyko — pasiūlymas gal jau uždarytas. Patikrinkite kandidatų sąraše.",
  "agencyOffers.teamAgreed": "Sutarta iš esmės — tai dar ne pasirašyta sutartis. Sąlygas suderinkite pokalbyje, tada priskirkite komandą projektui.",
  "agencyOffers.teamDeclined": "Atmesta. Pasiūliusi įmonė matys jūsų atsakymą.",
  "agencyOffers.termsByOther": "Pasiūlė kita pusė",
  "agencyOffers.termsCapacity": "Žmonių",
  "agencyOffers.termsRate": "Įkainis",
  "agencyOffers.termsPeriod": "Laikotarpis",
  "agencyOffers.termsPlace": "Darbų vieta",
  "agencyOffers.termsScope": "Darbų apimtis",
  "agencyOffers.termsConditions": "Sąlygos ir atsakomybės",
  "agencyOffers.termsAgreeNote": "Sutikimas reiškia sutarimą iš esmės — tai ne pasirašyta sutartis.",
  "agencyOffers.termsChanged": "Kita pusė ką tik pasiūlė naujas sąlygas. Peržiūrėkite naujausią versiją ir tada atsakykite.",
  "agencyOffers.termsAwaitOther": "Tai jūsų sąlygos — atsako kita pusė.",
  "education.title": "Programos ir grupės",
  "education.none": "Programų dar nėra. Pradėkime nuo pirmosios.",
  "education.membersNotForRole": "Grupės narystė jūsų rolei nepasiekiama. Besimokančiuosius priskirti gali tik pačios įstaigos savininkas, administratorius ar vadovas.",
  "education.noLearners": "Priimtų studentų dar nėra. Pakvieskite studentą — priskirti galėsite, kai jis priims pakvietimą.",
  "education.createProgramme": "Sukurti programą",
  "education.createCohort": "Sukurti grupę",
  "education.assignLearner": "Priskirti studentą",
  "education.inviteLearner": "Pakviesti besimokantįjį",
  "education.programmeCreated": "Programa sukurta. Dabar galite sukurti grupę arba pakviesti studentus.",
  "education.cohortCreated": "Grupė sukurta. Galite priskirti studentus.",
  "education.assignDone": "Studentas priskirtas grupei.",
  "education.inviteDone": "Kvietimo laiškas išsiųstas. Studentas prisijungs prie jūsų įstaigos, kai jį priims.",
  "education.programmeName": "Programos pavadinimas",
  "education.programmeNamePlaceholder": "pvz., Suvirintojų kursas",
  "education.cohortName": "Grupės pavadinimas",
  "education.cohortNamePlaceholder": "pvz., 2026 ruduo",
  "education.cohortStarts": "Pradžia (data)",
  "education.cohortEnds": "Pabaiga (data)",
  "education.learnerEmail": "Studento el. paštas",
  "education.learnerEmailPlaceholder": "vardas@pastas.lt",
  "education.learnerName": "Vardas (nebūtina)",
  "education.confirm": "Patvirtinti",
  "education.invalid": "Patikrinkite pavadinimą, el. paštą ir datas (MMMM-MM-DD).",
  "education.notInstitution": "Programos ir grupės skirtos mokymo įstaigoms.",
  "education.review": "Peržiūrėti",
  "candidates.notFit": "Netinka",
  "candidates.notFitReasonTitle": "Kodėl netinka?",
  "candidates.notFitReasonPlaceholder": "Trumpai įrašykite priežastį, pvz.: trūksta patirties su šiuo darbu.",
  "candidates.notFitReasonRequired": "Žymint „Netinka“ reikia trumpos priežasties.",
  "need.countryLabel": "Šalis, kurioje bus dirbama",
  "need.countryPlaceholder": "Pvz., Švedija arba SE",
  "need.countryRequired": "Pasirinkite šalį, kurioje bus dirbama.",
  "agency.title": "Pasiūlyti kandidatą",
  "agency.proposeTitle": "Pasiūlyti kandidatą",
  "agency.notAgency": "Ši erdvė nėra personalo agentūra, todėl klientų kvietimų čia nėra. Agentūros veiksmus rasite agentūros erdvėje.",
  "agency.sharedIntro": "Klientų pasidalinti poreikiai:",
  "agency.sharedNone": "Kol kas nė vienas klientas nepasidalino poreikiu. Kai prijungtas klientas pasidalins, jis atsiras čia.",
  "agency.proposalsIntro": "Jūsų pasiūlymų būsena:",
  "agency.proposalsNone": "Pasiūlymų dar nėra. Kai klientas pasidalins poreikiu, galėsite pasiūlyti komandos narį.",
  "agency.rosterEmpty": "Jūsų komandoje dar nėra nė vieno žmogaus, todėl siūlyti nėra ko. Pirmiausia pakvieskite kandidatą.",
  "agency.proposeDone": "Pasiūlymas įrašytas — klientas jį matys prie savo poreikio ir galės priimti arba atmesti.",
  "agency.proposeFor": "Pasiūlyti kandidatą",
  "agency.rosterWorker": "Komandos narys",
  "agency.noteLabel": "Pastaba (nebūtina)",
  "agency.notePlaceholder": "Pvz., 5 m. patirtis, gali pradėti pirmadienį",
  "agency.confirm": "Patvirtinti",
  "inviteWorker.title": "Pakviesti darbuotoją",
  "sentProposals.title": "Jūsų išsiųsti pasiūlymai",
  "sentProposals.empty": "Dar neišsiuntėte pasiūlymų. Kai pasiūlysite rezervaciją darbuotojui, ji atsiras čia kartu su jo atsakymu.",
  "sentProposals.noDate": "Pradžios data nenurodyta",
  "sentProposals.noRole": "Darbo susitarimas",
  "sentProposals.withdraw": "Atšaukti pasiūlymą",
  "sentProposals.withdrawn": "Atšaukta",
  "sentProposals.reasonTitle": "Priežastis (nebūtina)",
  "sentProposals.noteLabel": "Pastaba (nebūtina)",
  "sentProposals.confirmWithdraw": "Patvirtinti atšaukimą",
  "sentProposals.reasonNotStored": "Jūsų atsakymas išsaugotas. Priežasties šį kartą išsaugoti nepavyko.",
  "sentProposals.reschedule": "Keisti datas",
  "sentProposals.rescheduleAccepted": "Keisti datas (darbuotojas spręs iš naujo)",
  "sentProposals.reopenHint": "Darbuotojas jau sutiko. Naujos datos vėl atveria pasiūlymą: darbuotojas turės sutikti iš naujo. Ankstesnis susitarimas lieka istorijoje.",
  "sentProposals.startDate": "Nauja pradžios data",
  "sentProposals.endDate": "Nauja pabaigos data (nebūtina)",
  "sentProposals.save": "Išsaugoti naujas datas",
  "sentProposals.reopened": "Naujos datos išsiųstos. Darbuotojas turės sutikti iš naujo.",
  "sentProposals.sameDates": "Tai jau sutartos datos — niekas nepasikeitė.",
  "sentProposals.saved": "Datos atnaujintos. Darbuotojas matys naujas datas.",
  "sentProposals.status.proposed": "Pasiūlyta",
  "sentProposals.status.accepted": "Priimta",
  "sentProposals.status.declined": "Atmesta",
  "sentProposals.status.withdrawn": "Atšaukta",
  "sentProposals.status.expired": "Nebegalioja",
  "sentProposals.reason.position_filled": "Vieta jau užimta",
  "sentProposals.reason.need_changed": "Pasikeitė poreikis",
  "sentProposals.reason.dates_changed": "Pasikeitė datos",
  "sentProposals.reason.other": "Kita",
  "inviteWorker.email": "Darbuotojo el. paštas",
  "inviteWorker.emailPlaceholder": "vardas@pastas.lt",
  "inviteWorker.note": "Pastaba (nebūtina)",
  "inviteWorker.notePlaceholder": "Pvz., pradžia nuo spalio, objektas Kaune",
  "inviteWorker.done": "Kvietimas įrašytas. Laiškas nesiunčiamas — žmogus turi prisijungti šiuo el. paštu ir priimti kvietimą; tada jis atsiras jūsų komandoje.",
  "inviteWorker.exists": "Šis žmogus jau pakviestas arba jau yra jūsų komandoje — nieko naujo neįrašyta.",
  "absences.title": "Atostogos ir nebuvimas",
  "absences.myTitle": "Mano atostogos ir nebuvimas",
  "absences.myEmpty": "Prašymų dar nėra.",
  "absences.noWorker": "Ši paskyra dar neturi darbuotojo profilio, todėl nėra ko prašyti.",
  "absences.requestHeading": "Pateikti prašymą",
  "absences.typeLabel": "Tipas",
  "absences.startLabel": "Pradžios data",
  "absences.endLabel": "Pabaigos data",
  "absences.noteLabel": "Pastaba",
  "absences.notePlaceholder": "Neprivaloma pastaba vadovui",
  "absences.requestButton": "Pateikti",
  "absences.cancel": "Atšaukti",
  "absences.managerTitle": "Prašymai peržiūrai",
  "absences.managerEmpty": "Nėra laukiančių jūsų darbuotojų prašymų.",
  "absences.unknownWorker": "Darbuotojas",
  "absences.approve": "Patvirtinti",
  "absences.reject": "Atmesti",
  "absences.outcomeRequested": "Prašymas pateiktas.",
  "absences.outcomeCancelled": "Prašymas atšauktas.",
  "absences.outcomeApproved": "Patvirtinta.",
  "absences.outcomeRejected": "Atmesta.",
  "absences.type.annual_leave": "Kasmetinės atostogos",
  "absences.type.sickness": "Nedarbingumas",
  "absences.type.unpaid": "Neapmokamos atostogos",
  "absences.type.training": "Mokymai",
  "absences.type.other": "Kita",
  "absences.status.requested": "Pateiktas",
  "absences.status.approved": "Patvirtintas",
  "absences.status.rejected": "Atmestas",
  "absences.status.cancelled": "Atšauktas",
  "agencyInvite.title": "Pakviesti klientą",
  "agencyInvite.email": "Kliento el. paštas",
  "agencyInvite.emailPlaceholder": "vardas@imone.lt",
  "agencyInvite.done": "Pakvietimas sukurtas ir laukia kliento patvirtinimo. Kai klientas priims ryšį ir pasidalins poreikiu, galėsite siūlyti kandidatus.",
  "clientBridge.title": "Personalo agentūros",
  "clientBridge.invitesIntro": "Agentūros, kviečiančios bendradarbiauti:",
  "clientBridge.none": "Laukiančių agentūrų kvietimų nėra ir nėra kuo pasidalinti. Partnerius tvarkykite partnerių puslapyje.",
  "clientBridge.shareIntro": "Poreikiai, kuriais galite pasidalinti su prijungta agentūra:",
  "clientBridge.accept": "Priimti",
  "clientBridge.decline": "Atmesti",
  "clientBridge.share": "Pasidalinti",
  "clientBridge.accepted": "Sujungta. Dabar galite dalintis poreikiais su šia agentūra ir gauti jos kandidatus.",
  "clientBridge.declined": "Atmesta. Agentūra matys jūsų sprendimą.",
  "clientBridge.shared": "Pasidalinta. Agentūra mato šį poreikį ir gali siūlyti jam kandidatus.",
  "review.title": "Įrašai, laukiantys patvirtinimo",
  "review.approve": "Patvirtinti",
  "review.requestChanges": "Prašyti pataisymų",
  "review.reject": "Atmesti",
  "review.noteApprove": "Pastaba (nebūtina)",
  "review.noteChanges": "Ką reikia pataisyti?",
  "review.noteReject": "Atmetimo priežastis",
  "review.empty": "Šiuo metu nėra ko peržiūrėti",
  "review.confirm": "Patvirtinti",
  "review.cancel": "Atšaukti",
};

const ru: Catalogue = {
  "app.name": "LabourMarket.ai",

  "nav.today": "Сегодня",
  "nav.journal": "Дневник работы",
  "nav.profile": "Профиль",
  "nav.settings": "Настройки",

  "auth.checking": "Проверяем вашу сессию…",
  "auth.signIn.title": "Вход",
  "auth.signIn.email": "Электронная почта",
  "auth.signIn.password": "Пароль",
  "auth.signIn.submit": "Войти",
  "auth.signIn.toRegister": "Создать аккаунт",
  "auth.register.title": "Создать аккаунт",
  "auth.register.submit": "Создать аккаунт",
  "auth.register.toSignIn": "У меня уже есть аккаунт",
  "auth.signIn.forgot": "Забыли пароль?",
  "auth.register.legal":
    "Создавая аккаунт, вы принимаете условия использования и политику конфиденциальности.",
  "auth.error.rejected": "Такая почта и пароль не совпадают.",
  "auth.error.unreachable":
    "Не удалось связаться с сервером, поэтому мы не знаем, верны ли данные. Проверьте соединение и попробуйте снова.",
  "auth.error.confirmationRequired":
    "Аккаунт создан. Подтвердите ссылку в письме, затем войдите.",
  "auth.error.notConfigured":
    "В этой сборке нет настроек сервера, поэтому вход невозможен.",
  "auth.signOut": "Выйти",

  "account.title": "Конфиденциальность и аккаунт",
  "account.body":
    "Эти ссылки открываются в браузере, на сайте. Запросить свои данные или удаление аккаунта можно там, в разделе «Конфиденциальность».",
  "account.privacy": "Конфиденциальность, ваши данные и удаление аккаунта",
  "account.terms": "Условия использования",
  "account.privacyPolicy": "Политика конфиденциальности",
  "account.deletionInfo": "Как удаляется аккаунт (вход не нужен)",
  "account.support": "Связаться с поддержкой (info@labourmarket.ai)",
  "account.external": "Браузер",
  "account.openFailed": "Не удалось открыть ссылку на этом телефоне. Ничего не изменено.",

  "session.unavailable.title": "Не удалось проверить вашу сессию",
  "session.unavailable.body":
    "Это не значит, что вы вышли, — защищённое хранилище телефона не ответило. Попробуйте снова.",
  "session.unavailable.retry": "Попробовать снова",

  "route.notFound.title": "Такого экрана в приложении нет",
  "route.notFound.body":
    "Ссылка, по которой вы перешли, здесь никуда не ведёт. Возможно, она предназначена для сайта или устарела. Никуда ничего не отправлено.",
  "route.notFound.action": "Вернуться в приложение",

  "crash.title": "В приложении произошёл сбой",
  "crash.body":
    "Это сбой самого приложения, а не ваша ошибка, и никуда ничего не отправлено. Попробуйте снова — если повторяется, закройте приложение и откройте заново.",

  "config.problem.title": "Эта сборка не настроена",
  "config.problem.body":
    "Приложение не запустится, пока не заданы эти значения. Никакие данные никуда не отправлялись.",

  "workspace.title": "Действуете от имени",
  "workspace.loading": "Читаем ваши рабочие пространства…",
  "workspace.active": "Активное",
  "workspace.switching": "Переключаем…",
  "workspace.failed.title": "Не удалось прочитать ваши рабочие пространства",
  "workspace.failed.body":
    "Это неудавшееся чтение, а не ответ: оно не означает, что вы не состоите ни в одной организации. Попробуйте через мгновение.",
  "workspace.pointerUnavailable":
    "Это выведено из того, где вы состоите, а не сохранённый вами выбор, и изменить это здесь пока нельзя.",
  "workspace.switchFailed": "Рабочее пространство не изменено. Ничего не перенесено.",
  "context.loading": "Читаем ваши роли…",
  "context.active": "Активная",
  "context.none": "В этой учётной записи пока не записана ни одна роль участия. Это то, что мы прочитали, а не сбой приложения.",
  "context.title": "Вы работаете как",
  "context.unavailable.title": "Пока мы не можем показать ваши контексты",
  "context.unavailable.body":
    "Приложение может вас авторизовать, но пока не может прочитать, к каким организациям вы относитесь. В вашем аккаунте ничего не пропало — это приложение просто ещё не может об этом спросить.",
  "context.mode.worker": "Я сам",
  "context.mode.company": "Компания",
  "context.mode.agency": "Агентство",
  "context.mode.customer": "Заказчик",

  "language.title": "Язык",
  "language.preview": "Предварительный перевод",

  "domain.loading": "Спрашиваем сервер…",
  "domain.retry": "Попробовать снова",
  "domain.failedTitle": "Не удалось загрузить",
  "domain.unavailable.notConnectedYet": "Пока не подключено",
  "domain.unavailable.signInAgain": "Войдите снова.",
  "domain.unavailable.offline": "Нет соединения. Ничего не отправлено.",
  "domain.unavailable.unexpectedAnswer":
    "Сервер ответил тем, чего это приложение не поняло.",
  "domain.refused.no_credentials": "Войдите снова.",
  "domain.refused.invalid_token": "Ваша сессия закончилась. Войдите снова.",
  "domain.refused.no_profile": "У этого аккаунта пока нет профиля.",
  "domain.refused.not_authorized":
    "Сервер отклонил этот запрос для этого аккаунта.",
  "domain.refused.rate_limited":
    "Сервер попросил приложение замедлиться. Попробуйте чуть позже.",
  "domain.refused.capability": "Сервер отклонил этот запрос.",
  "domain.refused.identity_unavailable":
    "Не удалось подтвердить, кто вы. Это не отказ — попробуйте снова.",

  "today.signedInAs": "Вы вошли как",
  "today.recentWork": "Недавняя работа",
  "today.navigation.work": "Моя работа",
  "today.navigation.communication": "Сообщения и уведомления",
  "today.navigation.market": "Вакансии и возможности",
  "today.navigation.planning": "Планирование и отсутствие",
  "today.navigation.organization": "Организация",
  "journal.empty": "В дневнике работы пока нет записей.",
  "journal.older": "Более ранние записи",
  "journal.newer": "Более новые записи",
  "journal.latest": "Последние записи",
  "journal.pageEmpty": "На этой странице нет записей.",
  "journal.logWork": "Записать работу",
  "journal.compose.title": "Записать работу",
  "journal.compose.intro":
    "Опишите своими словами, что вы сделали. Дневник работы сохранит именно то, что вы напишете.",
  "journal.compose.date": "Дата работы",
  "journal.compose.dateHint": "Год-месяц-день, например 2026-09-01",
  "journal.compose.today": "Сегодня",
  "journal.compose.yesterday": "Вчера",
  "journal.compose.notes": "Что вы сделали",
  "journal.compose.notesHint":
    "Своими словами. Время и места пишите здесь же.",
  "journal.compose.site": "Объект или место (необязательно)",
  "journal.compose.context": "Рабочий контекст",
  "journal.compose.contextUnnamed": "Не указан",
  "journal.compose.review": "Проверить перед сохранением",
  "journal.compose.previewTitle": "Проверьте это перед сохранением",
  "journal.compose.previewNothingSaved":
    "Пока ничего не сохранено. Записано будет именно это.",
  "journal.compose.save": "Сохранить в дневник работы",
  "journal.compose.edit": "Изменить",
  "journal.compose.chooseContext": "К какой работе это относится?",
  "journal.compose.chooseContextBody":
    "Эта запись может относиться более чем к одному вашему рабочему контексту, поэтому ничего не подготовлено и ничего не сохранено. Выберите один.",
  "journal.compose.savedTitle": "Сохранено в дневник работы",
  "journal.compose.savedBody":
    "Это уже сохранённая запись. Сервер сохранил именно это.",
  "journal.compose.another": "Записать ещё",
  "journal.compose.backToJournal": "Вернуться в дневник",
  "journal.compose.checkThis": "Сначала проверьте",
  "journal.compose.invalidDate":
    "Укажите дату как год-месяц-день, например 2026-09-01. Ничего не отправлено.",
  "journal.compose.futureDate":
    "Дата работы не может быть в будущем — запись в журнале фиксирует уже выполненную работу. Ничего не отправлено.",
  "journal.compose.notesRequired":
    "Опишите, что вы сделали, прежде чем сохранять. Ничего не отправлено.",
  "journal.compose.draftFailedTitle": "Не удалось подготовить эту запись",
  "journal.compose.saveFailedTitle": "Не удалось сохранить эту запись",
  "journal.compose.staleDraft":
    "Не сохранено: после подготовки ваш дневник изменился, и проверка устарела. Проверьте ещё раз.",
  "journal.compose.noContext":
    "У этого аккаунта нет активного рабочего контекста, поэтому записи некуда попасть. Сначала укажите на сайте, где вы работаете, затем записывайте работу здесь.",
  "journal.compose.unsureSaved":
    "Связь пропала уже после отправки, поэтому мы не знаем, дошла ли запись. Откройте дневник работы и проверьте, прежде чем писать заново. Повторная попытка не создаст дубликат.",
  "journal.compose.skillsAdded": "Новые записанные навыки",
  "journal.compose.skillsStrengthened": "Навыки с новым подтверждением",
  "journal.compose.skillsClaims": "Способности, отмеченные из ваших слов",
  "journal.compose.skillsReview": "Ждёт вашей проверки",
  "journal.compose.noCvChange":
    "Из этой записи в живое CV ничего нового не добавлено.",
  "journal.compose.skillsPartial":
    "Часть обновления живого CV не завершилась. Сама запись сохранена.",
  "journal.compose.skillsFailed":
    "Обновление живого CV в этот раз не выполнялось. Сама запись сохранена.",
  "journal.compose.reviewOnWeb":
    "То, что ждёт проверки, подтверждается на сайте.",
  "profile.skillsEmpty": "Навыки пока не записаны.",
  "journal.correct.action":
    "Исправить эту запись",
  "journal.correct.title":
    "Исправить запись",
  "journal.correct.intro":
    "Измените то, что неверно, — текст, день или место. Прежняя версия остаётся в истории; итоги считают исправленную.",
  "journal.correct.nothingChanged":
    "Пока ничего не изменено. Сначала исправьте текст, день или место.",
  "journal.correct.previewTitle":
    "Проверьте исправление перед сохранением",
  "journal.correct.before":
    "Сейчас",
  "journal.correct.after":
    "После исправления",
  "journal.correct.hours":
    "Часы",
  "journal.correct.output":
    "Выполнено",
  "journal.correct.wasConfirmed":
    "Эту запись подтвердил руководитель. Подтверждение остаётся у прежней версии; исправленная сохраняется как ещё не подтверждённая.",
  "journal.correct.save":
    "Сохранить исправление",
  "journal.correct.savedTitle":
    "Исправление сохранено",
  "journal.correct.savedBody":
    "Журнал и итоги теперь показывают исправленную версию.",
  "journal.correct.savedConfirmedBody":
    "Исправленная версия сохранена и ждёт подтверждения руководителя; прежняя подтверждённая версия остаётся в истории.",
  "journal.correct.draftFailedTitle":
    "Не удалось подготовить исправление",
  "journal.correct.saveFailedTitle":
    "Не удалось сохранить исправление",
  "journal.correct.unsureSaved":
    "Исправление отправлено, но ответ не пришёл, поэтому неизвестно, сохранено ли оно. Повторить безопасно: уже сохранённое исправление будет отклонено, а не сохранено дважды.",
  "journal.correct.staleDraft":
    "Не сохранено: журнал изменился после подготовки исправления. Проверьте ещё раз.",
  "journal.correct.superseded":
    "Эта запись уже исправлена или удалена. Откройте журнал снова и исправьте текущую версию.",
  "journal.correct.notFound":
    "Этой записи нет среди ваших последних записей журнала. Возможно, она уже исправлена.",
  "journal.correct.conflict":
    "Новый текст указывает одну длительность на всю запись, но в записи есть и объём работы, а обоим нужно одно и то же поле. Укажите время по каждому виду работ или исправьте запись на сайте.",
  "journal.correct.missingTitle":
    "Эту запись здесь исправить нельзя",
  "today.openMessages":
    "Сообщения",
  "messages.title":
    "Сообщения",
  "messages.conversation":
    "Разговор",
  "messages.intro":
    "Ваши разговоры внутри LabourMarket.ai. Сообщения остаются в приложении — ничего не отправляется по e-mail или SMS. Новые сообщения видны при открытии этого экрана.",
  "messages.none":
    "У вас пока нет разговоров.",
  "messages.untitled":
    "Разговор",
  "messages.threadEmpty":
    "В этом разговоре пока нет сообщений.",
  "messages.fromMe":
    "Вы",
  "messages.fromThem":
    "Собеседник",
  "messages.replyLabel":
    "Ваш ответ",
  "messages.review":
    "Проверить перед отправкой",
  "messages.emptyBody":
    "Сначала напишите сообщение.",
  "messages.previewTitle":
    "Проверьте перед отправкой",
  "messages.previewNothingSent":
    "Пока ничего не отправлено. Именно этот текст увидит собеседник.",
  "messages.send":
    "Отправить",
  "messages.sentTitle":
    "Отправлено",
  "messages.sentBody":
    "Ваше сообщение в разговоре.",
  "messages.sentUnverified":
    "Сервер принял сообщение, но при обратном чтении текст не совпал. Откройте разговор снова и проверьте.",
  "messages.writeAnother":
    "Написать ещё",
  "messages.draftFailedTitle":
    "Не удалось подготовить сообщение",
  "messages.sendFailedTitle":
    "Не удалось отправить сообщение",
  "messages.unsureSent":
    "Сообщение отправлено, но ответ не пришёл, поэтому неизвестно, дошло ли оно. Перед повторной отправкой откройте разговор снова.",
  "messages.staleDraft":
    "Не отправлено: пока вы готовили ответ, в разговоре появилось новое сообщение. Прочитайте его и проверьте ответ ещё раз.",
  "messages.notFound":
    "Этот разговор не ваш или больше не существует.",
  "messages.noPermission":
    "Вы не можете писать в этом разговоре.",
  "today.openNotifications":
    "Уведомления",
  "notifications.title":
    "Уведомления",
  "notifications.intro":
    "Что произошло в вашей работе, новые сверху. При открытии уведомление отмечается прочитанным. Уведомления не приходят на телефон — они видны здесь, когда вы открываете этот экран.",
  "notifications.none":
    "У вас нет уведомлений.",
  "notifications.unread":
    "Новое",
  "notifications.markAll":
    "Отметить все прочитанными",
  "notifications.markFailedTitle":
    "Не удалось отметить как прочитанное",
  "notifications.type.unknown":
    "Уведомление",
  "notifications.type.event_absence_approved":
    "Ваше отсутствие одобрено",
  "notifications.type.event_absence_rejected":
    "Ваше отсутствие отклонено",
  "notifications.type.event_absence_requested":
    "Для вас зарегистрировано отсутствие",
  "notifications.type.event_booking_accepted":
    "Ваше предложение бронирования принято",
  "notifications.type.event_booking_declined":
    "Ваше предложение бронирования отклонено",
  "notifications.type.event_booking_proposed":
    "Вы получили предложение бронирования",
  "notifications.type.event_booking_withdrawn":
    "Предложение о бронировании отозвано",
  "notifications.type.event_demand_interest_expressed":
    "Работник проявил интерес к вашей заявке",
  "notifications.type.event_demand_interest_reviewed":
    "Компания отметила ваш интерес как рассмотренный",
  "notifications.type.event_document_ack_assigned":
    "Вас попросили подтвердить, что вы прочитали документ.",
  "notifications.type.event_document_ack_completed":
    "Документ, отправленный вами на подтверждение, был подтверждён.",
  "notifications.type.event_document_expiring":
    "Срок действия документа скоро закончится.",
  "notifications.type.event_engagement_created":
    "Создано новое сотрудничество",
  "notifications.type.event_engagement_ended":
    "Рабочие отношения завершены",
  "notifications.type.event_history_link_offered":
    "Организация предложила связать зафиксированную историю вашей работы с вашим аккаунтом",
  "notifications.type.event_invitation_accepted":
    "Кто-то принял ваше приглашение",
  "notifications.type.event_job_alert":
    "Появилась новая работа, подходящая под ваш запрос",
  "notifications.type.event_journal_review_decided":
    "Запись в вашем журнале проверена",
  "notifications.type.event_journal_review_decided_approved":
    "Запись в вашем журнале подтверждена",
  "notifications.type.event_journal_review_decided_changes_requested":
    "По записи в вашем журнале запрошены изменения",
  "notifications.type.event_journal_review_decided_rejected":
    "Запись в вашем журнале отклонена",
  "notifications.type.event_message_received":
    "У вас новое сообщение",
  "notifications.type.event_saved_search_match":
    "В сохранённом поиске есть новые результаты",
  "notifications.type.event_weekly_digest":
    "Ваш еженедельный обзор работы и возможностей готов",
  "notifications.type.event_weekly_digest_journal":
    "Готов обзор вашего рабочего журнала за неделю",
  "notifications.type.event_weekly_digest_profile_completion":
    "Чтобы показать подходящие вакансии, подтвердите, какую работу вы выполняете",
  "notifications.type.event_work_task_assigned":
    "Вам назначена задача",
  "notifications.type.event_workflow_decided":
    "По вашему запросу на согласование принято решение",
  "notifications.type.event_workflow_delegated":
    "Вам передан этап согласования",
  "notifications.type.event_workflow_escalated":
    "Этап согласования превысил срок",
  "notifications.type.event_workflow_step_pending":
    "Запрос на согласование ждёт вашего решения",
  "today.openCalendar": "Мой календарь",
  "calendar.title": "Мой календарь",
  "calendar.openOnWeb": "Открыть весь календарь на сайте",
  "today.openProjects":
    "Мои проекты",
  "projects.title":
    "Мои проекты",
  "projects.detailTitle":
    "Проект",
  "projects.none":
    "У вас нет назначенных проектов.",
  "projects.active":
    "Активный",
  "projects.ended":
    "Завершён",
  "projects.asksCount":
    "Ещё нужно от вас",
  "projects.moreOnWeb":
    "Здесь показаны только первые ваши проекты. На сайте видны все.",
  "projects.notFound":
    "Этот проект не ваш или его нет среди показанных здесь.",
  "projects.asksTitle":
    "Ещё нужно от вас",
  "projects.asksShownOf":
    "Показано здесь / всего открыто — полный список на сайте",
  "projects.asksUnavailable":
    "Сейчас не удалось прочитать, что ещё нужно от вас. Попробуйте ещё раз или откройте проект на сайте.",
  "projects.asksNotRead":
    "Это назначение завершено. Что по нему требовалось от вас, видно на странице проекта на сайте.",
  "projects.asksIncomplete":
    "В ваших проектах открыто больше, чем приложение может показать, поэтому часть этого проекта может быть не видна. Полный список — на странице проекта на сайте.",
  "projects.asksNone":
    "По этому проекту от вас ничего не требуется.",
  "projects.ask.needed":
    "Нужно",
  "projects.ask.missing":
    "Отсутствует",
  "projects.ask.rejected":
    "Отклонено — нужен новый",
  "projects.ask.expired":
    "Истёк срок",
  "projects.instructionTitle":
    "Последнее указание",
  "projects.answerInstruction":
    "Ответить в сообщениях",
  "projects.webDetail":
    "Полная страница проекта — этапы, документы и команда — на сайте.",
  "messages.threadNotShown":
    "Разговор ещё не показан. Дождитесь загрузки, прочитайте его, затем проверьте свой ответ.",
  "messages.newBeforeReview":
    "В этом разговоре пришло новое сообщение. Оно уже показано выше — прочитайте его и проверьте свой ответ ещё раз.",
  "profile.noWorkerProfile": "У этого аккаунта пока нет профиля работника.",
  "profile.figuresTitle": "Навыки с вашими записанными часами",
  "profile.groupManagerConfirmed": "Подтверждено руководителем",
  "profile.groupJournalBacked": "Подкреплено вашим дневником работы",
  "profile.groupDeclared": "Указано вами",
  "profile.figuresUnavailable":
    "Часы, долю и записи в этот раз прочитать не удалось. Навыки ниже по-прежнему ваши записанные навыки — ничего не показывается как 0.",
  "profile.figuresLegend":
    "Часы · доля от часов, отнесённых к навыкам · записи, за всё время. Те же цифры, что и на сайте.",
  "profile.figuresNotRead": "цифры прочитать не удалось",
  "profile.noFigures": "записанных часов нет",
  "profile.involvedUnattributed": "участвовал; время не отнесено только к этому навыку",
  "profile.hoursShort": "ч",
  "profile.entriesLabel": "зап.",
  "profile.selfStatedMissing":
    "Умения, которые вы записали своими словами, на этот экран пока не переносятся; сайт показывает их рядом с вашими навыками.",
  "profile.openJournal": "Открыть дневник работы",
  "cv.workTitle": "Опыт работы",
  "cv.workEmpty": "Опыта работы пока нет.",
  "cv.workUntitled": "Работа",
  "cv.now": "сейчас",
  "cv.addWork": "Добавить работу",
  "cv.languagesTitle": "Языки",
  "cv.languagesEmpty": "Языков пока нет.",
  "cv.levelNative": "Родной",
  "cv.addLanguage": "Добавить язык",
  "cv.save": "Сохранить",
  "cv.cancel": "Назад",
  "cv.saveFailedTitle": "Не удалось сохранить",
  "cv.work.title": "Добавить работу",
  "cv.work.titleLabel": "Что это была за работа?",
  "cv.work.startLabel": "Год начала",
  "cv.work.endLabel": "Год окончания",
  "cv.work.ongoing": "Я работаю здесь сейчас",
  "cv.work.titleRequired": "Напишите, что это была за работа, не менее 3 символов. Ничего не сохранено.",
  "cv.work.yearInvalid": "Введите год начала четырьмя цифрами. Ничего не сохранено.",
  "cv.work.endInvalid": "Введите год окончания, не раньше года начала, или отметьте, что работаете здесь сейчас. Ничего не сохранено.",
  "cv.language.title": "Добавить язык",
  "cv.language.languageLabel": "Язык",
  "cv.language.levelLabel": "Уровень",
  "cv.language.chooseBoth": "Выберите язык и уровень. Ничего не сохранено.",
  "cv.educationTitle": "Образование",
  "cv.educationEmpty": "Образования пока нет.",
  "cv.addEducation": "Добавить образование",
  "cv.education.title": "Добавить образование",
  "cv.education.institutionLabel": "Учебное заведение",
  "cv.education.programLabel": "Программа или специальность",
  "cv.education.typeLabel": "Тип",
  "cv.education.ongoing": "Я учусь здесь сейчас",
  "cv.education.institutionRequired": "Напишите название учебного заведения, не менее 2 символов. Ничего не сохранено.",
  "cv.education.typeRequired": "Выберите тип образования. Ничего не сохранено.",
  "cv.education.yearsInvalid": "Введите годы четырьмя цифрами, окончание не раньше начала. Ничего не сохранено.",
  "today.openCandidates": "Найти кандидатов",
  "candidates.title": "Найти кандидатов",
  "candidates.noNeeds": "Открытых потребностей пока нет.",
  "candidates.untitledNeed": "Потребность",
  "candidates.interested": "Заинтересованы",
  "candidates.shortlisted": "В шорт-листе",
  "candidates.open": "Показать кандидатов",
  "candidates.allNeeds": "Все потребности",
  "candidates.found": "Кандидаты",
  "candidates.none": "Для этой потребности кандидатов пока нет.",
  "candidates.onShortlist": "В шорт-листе",
  "candidates.confirmTitle": "Добавить в шорт-лист?",
  "candidates.confirmBody": "Шорт-лист видит только ваша организация. Человеку ничего не отправляется.",
  "candidates.confirm": "Добавить",
  "candidates.shortlist": "В шорт-лист",
  "candidates.notStructured": "Для этой потребности пока не с чем сравнивать. Добавьте тип работы или навыки на сайте.",
  "booking.propose": "Предложить бронирование",
  "booking.cannotContact": "Связаться пока нельзя.",
  "booking.startLabel": "Дата начала",
  "booking.endLabel": "Дата окончания",
  "booking.noteLabel": "Записка для человека",
  "booking.review": "Проверить",
  "booking.dateInvalid": "Введите даты в формате ГГГГ-ММ-ДД, окончание не раньше начала. Ничего не отправлено.",
  "booking.confirmTitle": "Отправить это предложение?",
  "booking.confirmBody": "Человек увидит его в своих предложениях и ответит там.",
  "booking.confirm": "Отправить",
  "booking.sent": "Предложение отправлено.",
  "booking.failedTitle": "Не удалось отправить это предложение",
  "needs.close": "Закрыть потребность",
  "needs.reopen": "Открыть заново",
  "needs.closeTitle": "Закрыть эту потребность?",
  "needs.closeBody": "Она исчезнет с доски для работников. Кандидаты и шорт-лист сохранятся.",
  "needs.reopenTitle": "Открыть эту потребность заново?",
  "needs.reopenBody": "Она вернётся на доску для работников.",
  "needs.closedLabel": "Закрыта",
  "candidates.match.strong": "Сильное соответствие",
  "candidates.match.possible": "Возможное соответствие",
  "candidates.match.weak": "Слабое соответствие",
  "candidates.match.insufficient_data": "Недостаточно данных",
  "cv.educationType.primary": "Начальное",
  "cv.educationType.secondary": "Среднее",
  "cv.educationType.vocational": "Профессиональное",
  "cv.educationType.college": "Колледж",
  "cv.educationType.university_bachelor": "Университет (бакалавр)",
  "cv.educationType.university_master": "Университет (магистр)",
  "cv.educationType.doctorate": "Докторантура",
  "cv.educationType.course_certificate": "Курсы / сертификат",
  "cv.educationType.other": "Другое",
  "journal.openProfile": "Что складывается из этих записей — в вашем профиле",

  "today.figuresTitle": "Ваша работа в цифрах",
  "today.periodToday": "Сегодня",
  "today.periodWeek": "Последние 7 дней",
  "today.hoursLabel": "Часы",
  "today.daysUnitLabel": "записано в днях",
  "today.entriesLabel": "Записи",
  "today.daysLabel": "Дни",
  "today.confirmedLabel": "Подтверждено руководителем, ч",
  "today.periodEmpty": "В этом окне ничего не записано.",
  "today.periodMissing": "Сервер не прислал цифру для этого окна.",
  "today.dominantTitle": "Наибольшая доля ваших часов за 7 дней",
  "today.dominantShare": "от часов, отнесённых к навыкам",
  "today.dominantNone":
    "За последние 7 дней ни одному навыку часы не отнесены.",
  "today.coverageTruncated":
    "Эти цифры опираются на последние прочитанные записи — более старые не включены.",
  "today.figuresScope":
    "Из ваших собственных записей дневника работы, по тому же правилу, что и на сайте. Календарные дни заканчиваются сегодня (UTC).",
  "today.openJournal": "Открыть дневник работы",
  "today.openProfile": "Открыть профиль и навыки",
  "today.openNeed": "Опубликовать потребность в людях",
  "need.title": "Опубликовать потребность",
  "need.intro": "Потребность в работниках для организации, от имени которой вы действуете. Вы проверяете её перед созданием; работники, которым она видна, находят её на своей доске.",
  "need.descriptionLabel": "Что нужно?",
  "need.descriptionHint": "Своими словами — какая работа, когда, сколько человек.",
  "need.roleLabel": "Роль",
  "need.locationLabel": "Место",
  "need.teamSizeLabel": "Сколько человек",
  "need.teamSizeHint": "Целое число",
  "need.urgencyLabel": "Насколько срочно",
  "need.urgency.flexible": "Гибко",
  "need.urgency.this_week": "На этой неделе",
  "need.urgency.urgent": "Срочно",
  "need.descriptionRequired": "Напишите хотя бы несколько слов о том, что нужно. Ничего не отправлено.",
  "need.teamSizeInvalid": "Число людей должно быть целым числом от 1. Ничего не отправлено.",
  "need.review": "Проверить перед созданием",
  "need.cancel": "Назад",
  "need.previewTitle": "Проверьте перед созданием",
  "need.previewBody": "Пока ничего не создано.",
  "need.actingFor": "Для",
  "need.confirm": "Создать потребность",
  "need.edit": "Изменить",
  "need.sentTitle": "Создано",
  "need.sentBody": "Потребность теперь открыта для организации. Следить за ней можно на сайте.",
  "need.done": "Назад к «Сегодня»",
  "need.overLimit": "Эта организация достигла лимита активных позиций своего плана. Ничего не создано — закройте потребность или измените план на сайте.",
  "need.draftFailedTitle": "Не удалось подготовить эту потребность",
  "need.sendFailedTitle": "Не удалось создать эту потребность",
  "today.openJobs": "Открытые вакансии",
  "jobs.title": "Вакансии",
  "jobs.intro": "Публичная доска вакансий — те же объявления, что и на сайте. Работодатель и способ отклика открываются на веб-странице от вашего имени.",
  "jobs.queryLabel": "Поиск",
  "jobs.queryHint": "Профессия или слово из названия, на любом языке",
  "jobs.search": "Искать вакансии",
  "jobs.total": "Вакансии",
  "jobs.page": "страница",
  "jobs.none": "Сейчас по этому запросу вакансий нет.",
  "jobs.prev": "Предыдущая страница",
  "jobs.next": "Следующая страница",
  "jobs.openWeb": "Открыть полное объявление",
  "jobs.positions": "Мест",
  "jobs.compensation": "Оплата",
  "jobs.published": "Опубликовано",
  "jobs.untitled": "Вакансия",
  "jobs.notProvisioned": "Доска вакансий в этой среде не включена.",
  "jobs.unavailable": "Доска вакансий не ответила вовремя. Это не значит, что вакансий нет — попробуйте ещё раз.",
  "jobs.linkedNotFound": "Этой вакансии больше нет на доске (возможно, закрыта).",
  "today.openOpportunities": "Открытые для вас потребности",
  "today.openAvailability": "Кто из вашей команды свободен",
  "opportunities.title": "Возможности",
  "opportunities.intro": "Потребности, которые видны вам сейчас. Интерес показывается владельцу потребности в его собственном представлении — за пределы платформы ничего не уходит.",
  "opportunities.noneVisible": "Сейчас вам не видна ни одна потребность. Когда связанная с вами организация откроет её, она появится здесь.",
  "opportunities.express": "Мне интересно",
  "opportunities.noteLabel": "Сообщение для них (необязательно)",
  "opportunities.noteHint": "Одно предложение о том, почему или когда — они читают его как написано.",
  "opportunities.draft": "Проверить перед отправкой",
  "opportunities.previewTitle": "Проверьте перед отправкой",
  "opportunities.previewBody": "Пока ничего не отправлено.",
  "opportunities.alreadyExpressed": "Вы уже выразили интерес к этой потребности; повторная отправка обновит его.",
  "today.openOffers": "Предложения и приглашения для вас",
  "offers.title": "Предложения",
  "offers.reviewNotice": "Если вы примете приглашение, руководитель {organization} сможет читать записанную вами для него работу и подписывать её. Пока он этого не сделал, это остаётся вашей собственной записью.",
  "offers.as": "В качестве",
  "offers.relationship.collaborator": "Соисполнитель",
  "offers.relationship.consultant": "Консультант",
  "offers.relationship.employee": "Сотрудник",
  "offers.relationship.freelancer": "Фрилансер",
  "offers.relationship.manager": "Руководитель",
  "offers.relationship.owner": "Владелец",
  "offers.relationship.student": "Студент",
  "offers.relationship.unemployed": "Безработный",
  "offers.relationship.volunteer": "Волонтёр",
  "offers.relationship.intern": "Стажёр",
  "offers.relationship.external_manager": "Внешний руководитель (заказчик)",
  "offers.relationship.other": "Другая связь",
  "offers.intro": "Предложения работы и приглашения, адресованные вам. Ничего не меняется, пока вы не подтвердите ответ.",
  "offers.bookingsHeading": "Предложения работы",
  "offers.invitationsHeading": "Приглашения",
  "offers.noBookings": "Нет предложений работы, ожидающих вашего ответа.",
  "offers.noInvitations": "Нет приглашений, ожидающих вашего ответа.",
  "offers.untitledBooking": "Предложение работы",
  "offers.untitledInvitation": "Приглашение",
  "offers.from": "От",
  "offers.dates": "Даты",
  "offers.answerBy": "Ответить до",
  "offers.termsChanged": "Компания изменила условия. Ранее вы согласились на: {previous}. Решите заново по новым датам.",
  "offers.accept": "Принять",
  "offers.decline": "Отклонить",
  "offers.previewAcceptBooking": "Принять это предложение работы?",
  "offers.previewDeclineBooking": "Отклонить это предложение работы?",
  "offers.previewAcceptInvitation": "Принять это приглашение?",
  "offers.previewBody": "Это настоящий ответ: другая сторона его увидит. Пока ничего не отправлено.",
  "offers.confirm": "Подтвердить ответ",
  "offers.cancel": "Назад",
  "offers.doneTitle": "Ваш ответ записан",
  "offers.doneBody": "Другая сторона уже его видит.",
  "offers.backToList": "Назад к предложениям",
  "offers.prepareFailedTitle": "Не удалось подготовить ответ",
  "offers.confirmFailedTitle": "Ваш ответ не записан",
  "offers.clash": "Эти даты пересекаются с уже принятой работой. Откройте предложение на сайте, посмотрите пересечение и решите там.",
  "offers.changed": "Это предложение изменилось или на него уже ответили. Вернитесь, чтобы увидеть актуальный список.",
  "opportunities.confirm": "Отправить",
  "opportunities.cancel": "Назад",
  "opportunities.sentTitle": "Отправлено",
  "opportunities.sentBody": "Владелец этой потребности теперь видит ваш интерес в своём представлении.",
  "opportunities.sentStatus": "Статус",
  "opportunities.another": "Назад к списку",
  "opportunities.notVisible": "Эта потребность вам больше не видна (возможно, закрыта).",
  "opportunities.draftFailedTitle": "Не удалось подготовить",
  "opportunities.sendFailedTitle": "Не удалось отправить",
  "availability.title": "Кто свободен",
  "availability.intro": "Ваша активная команда на ближайшие 7 дней. «Занят» не значит «недоступен»: пересечение — это предупреждение, а не отказ.",
  "availability.actingFor": "От имени",
  "availability.window": "Период",
  "availability.rosterTotal": "Участники команды",
  "availability.state.free": "свободен",
  "availability.state.committed": "занят",
  "availability.state.unavailable": "недоступен",
  "availability.notFreeUntil": "не свободен до",
  "availability.committedTo": "занят на",
  "availability.overridable": "уполномоченное лицо может решить иначе",
  "availability.sourcesPartial": "Ответили не все источники: не удалось прочитать отсутствия или обязательства, поэтому никто здесь не показан как точно свободный.",
  "availability.personalWorkspace": "Вы в личном пространстве. Переключитесь на пространство организации в настройках, чтобы видеть её команду.",
  "availability.noOrganization": "Эта учётная запись не принадлежит ни одной организации, поэтому команды нет.",
  "availability.noRoster": "В этой организации нет активных участников команды, поэтому отчитываться не о ком.",
  "availability.noCompanyContext": "Это пространство не может выступать работодателем, поэтому команды нет.",
  "agencyOffers.title": "Предложения агентств",
  "agencyOffers.none": "Для ваших открытых потребностей ещё никто не предложил кандидатов, бригаду или компанию.",
  "agencyOffers.candidatesIntro": "Кандидаты, предложенные агентствами по вашим потребностям:",
  "agencyOffers.teamsIntro": "Бригады и компании, предложившие себя для ваших потребностей:",
  "agencyOffers.candidatesUnavailable": "Сейчас не удалось полностью прочитать кандидатов, предложенных агентствами.",
  "agencyOffers.teamsUnavailable": "Сейчас не удалось полностью прочитать предложения бригад и компаний.",
  "agencyOffers.teamStatusAgreed": "согласовано в принципе",
  "agencyOffers.accept": "Принять",
  "agencyOffers.decline": "Отклонить",
  "agencyOffers.agree": "Согласовать в принципе",
  "agencyOffers.accepted": "Принято. Кандидату отправлено предложение бронирования — его ответ появится здесь.",
  "agencyOffers.declined": "Отклонено. Агентство увидит ваше решение.",
  "agencyOffers.failed": "Не удалось сохранить решение — возможно, предложение уже закрыто. Проверьте список кандидатов.",
  "agencyOffers.teamAgreed": "Согласовано в принципе — это ещё не подписанный договор. Обсудите условия в переписке, затем назначьте бригаду на проект.",
  "agencyOffers.teamDeclined": "Отклонено. Предложившая компания увидит ваш ответ.",
  "agencyOffers.termsByOther": "Предложено другой стороной",
  "agencyOffers.termsCapacity": "Людей",
  "agencyOffers.termsRate": "Ставка",
  "agencyOffers.termsPeriod": "Период",
  "agencyOffers.termsPlace": "Место работ",
  "agencyOffers.termsScope": "Объём работ",
  "agencyOffers.termsConditions": "Условия и ответственность",
  "agencyOffers.termsAgreeNote": "Согласие означает согласовано в принципе — не подписанный договор.",
  "agencyOffers.termsChanged": "Другая сторона только что предложила новые условия. Посмотрите последнюю версию, затем ответьте.",
  "agencyOffers.termsAwaitOther": "Это ваши собственные условия — отвечает другая сторона.",
  "education.title": "Программы и группы",
  "education.none": "Программ пока нет. Начнём с первой.",
  "education.membersNotForRole": "Членство в группе недоступно для вашей роли. Назначать учащихся может только собственный владелец, администратор или руководитель учреждения.",
  "education.noLearners": "Принятых студентов пока нет. Пригласите студента — назначить можно будет после принятия приглашения.",
  "education.createProgramme": "Создать программу",
  "education.createCohort": "Создать группу",
  "education.assignLearner": "Назначить студента",
  "education.inviteLearner": "Пригласить учащегося",
  "education.programmeCreated": "Программа создана. Теперь можно создать группу или пригласить студентов.",
  "education.cohortCreated": "Группа создана. Можно назначать студентов.",
  "education.assignDone": "Студент назначен в группу.",
  "education.inviteDone": "Приглашение отправлено. Студент присоединится к вашему учреждению, когда примет его.",
  "education.programmeName": "Название программы",
  "education.programmeNamePlaceholder": "напр., Курс сварщиков",
  "education.cohortName": "Название группы",
  "education.cohortNamePlaceholder": "напр., Осень 2026",
  "education.cohortStarts": "Начало (дата)",
  "education.cohortEnds": "Окончание (дата)",
  "education.learnerEmail": "E-mail студента",
  "education.learnerEmailPlaceholder": "imya@pochta.ru",
  "education.learnerName": "Имя (необязательно)",
  "education.confirm": "Подтвердить",
  "education.invalid": "Проверьте название, e-mail и даты (ГГГГ-ММ-ДД).",
  "education.notInstitution": "Программы и группы доступны учебным организациям.",
  "education.review": "Проверить",
  "candidates.notFit": "Не подходит",
  "candidates.notFitReasonTitle": "Почему не подходит?",
  "candidates.notFitReasonPlaceholder": "Коротко укажите причину, например: не хватает опыта в этой работе.",
  "candidates.notFitReasonRequired": "Для отметки «Не подходит» нужна короткая причина.",
  "need.countryLabel": "Страна, где будет работа",
  "need.countryPlaceholder": "напр., Швеция или SE",
  "need.countryRequired": "Выберите страну, где будет выполняться работа.",
  "agency.title": "Предложить кандидата",
  "agency.proposeTitle": "Предложить кандидата",
  "agency.notAgency": "Это пространство — не кадровое агентство, поэтому приглашения клиентов здесь не действуют. Действия агентства доступны в пространстве агентства.",
  "agency.sharedIntro": "Запросы, которыми поделились клиенты:",
  "agency.sharedNone": "Пока ни один клиент не поделился запросом. Как только подключённый клиент поделится, он появится здесь.",
  "agency.proposalsIntro": "Статус ваших предложений:",
  "agency.proposalsNone": "Предложений пока нет. Когда клиент поделится запросом, вы сможете предложить работника из команды.",
  "agency.rosterEmpty": "В вашей команде пока никого нет, поэтому предложить некого. Сначала пригласите кандидата.",
  "agency.proposeDone": "Предложение записано — клиент увидит его в своём запросе и сможет принять или отклонить.",
  "agency.proposeFor": "Предложить кандидата",
  "agency.rosterWorker": "Работник из команды",
  "agency.noteLabel": "Заметка (необязательно)",
  "agency.notePlaceholder": "Напр., опыт 5 лет, может начать в понедельник",
  "agency.confirm": "Подтвердить",
  "inviteWorker.title": "Пригласить работника",
  "sentProposals.title": "Отправленные предложения",
  "sentProposals.empty": "Вы ещё не отправляли предложений. Когда вы предложите бронирование работнику, оно появится здесь вместе с ответом.",
  "sentProposals.noDate": "Дата начала не указана",
  "sentProposals.noRole": "Рабочая договорённость",
  "sentProposals.withdraw": "Отозвать предложение",
  "sentProposals.withdrawn": "Отозвано",
  "sentProposals.reasonTitle": "Причина (необязательно)",
  "sentProposals.noteLabel": "Заметка (необязательно)",
  "sentProposals.confirmWithdraw": "Подтвердить отзыв",
  "sentProposals.reasonNotStored": "Ваш ответ сохранён. Причину на этот раз сохранить не удалось.",
  "sentProposals.reschedule": "Изменить даты",
  "sentProposals.rescheduleAccepted": "Изменить даты (работник решит заново)",
  "sentProposals.reopenHint": "Работник уже согласился. Новые даты снова открывают предложение: работнику нужно согласиться заново. Прежняя договорённость остаётся в истории.",
  "sentProposals.startDate": "Новая дата начала",
  "sentProposals.endDate": "Новая дата окончания (необязательно)",
  "sentProposals.save": "Сохранить новые даты",
  "sentProposals.reopened": "Новые даты отправлены. Работнику нужно согласиться заново.",
  "sentProposals.sameDates": "Это уже согласованные даты — ничего не изменилось.",
  "sentProposals.saved": "Даты обновлены. Работник увидит новые даты.",
  "sentProposals.status.proposed": "Предложено",
  "sentProposals.status.accepted": "Принято",
  "sentProposals.status.declined": "Отклонено",
  "sentProposals.status.withdrawn": "Отозвано",
  "sentProposals.status.expired": "Истекло",
  "sentProposals.reason.position_filled": "Место уже занято",
  "sentProposals.reason.need_changed": "Потребность изменилась",
  "sentProposals.reason.dates_changed": "Даты изменились",
  "sentProposals.reason.other": "Другое",
  "inviteWorker.email": "E-mail работника",
  "inviteWorker.emailPlaceholder": "ivan@pochta.ru",
  "inviteWorker.note": "Заметка (необязательно)",
  "inviteWorker.notePlaceholder": "Напр., старт в октябре, объект в Каунасе",
  "inviteWorker.done": "Приглашение записано. Письмо не отправляется — человек входит с этим e-mail и принимает приглашение; после этого он появится в вашей команде.",
  "inviteWorker.exists": "Этот человек уже приглашён или уже в вашей команде — ничего нового не записано.",
  "absences.title": "Отпуска и отсутствия",
  "absences.myTitle": "Мои отпуска и отсутствия",
  "absences.myEmpty": "Заявок пока нет.",
  "absences.noWorker": "У этого аккаунта пока нет профиля работника, поэтому нечего запрашивать.",
  "absences.requestHeading": "Подать заявку",
  "absences.typeLabel": "Тип",
  "absences.startLabel": "Дата начала",
  "absences.endLabel": "Дата окончания",
  "absences.noteLabel": "Примечание",
  "absences.notePlaceholder": "Необязательное примечание для руководителя",
  "absences.requestButton": "Подать",
  "absences.cancel": "Отменить",
  "absences.managerTitle": "Заявки на рассмотрение",
  "absences.managerEmpty": "Нет ожидающих заявок от ваших работников.",
  "absences.unknownWorker": "Работник",
  "absences.approve": "Одобрить",
  "absences.reject": "Отклонить",
  "absences.outcomeRequested": "Заявка отправлена.",
  "absences.outcomeCancelled": "Заявка отменена.",
  "absences.outcomeApproved": "Одобрено.",
  "absences.outcomeRejected": "Отклонено.",
  "absences.type.annual_leave": "Ежегодный отпуск",
  "absences.type.sickness": "Больничный",
  "absences.type.unpaid": "Отпуск без оплаты",
  "absences.type.training": "Обучение",
  "absences.type.other": "Другое",
  "absences.status.requested": "Подана",
  "absences.status.approved": "Одобрена",
  "absences.status.rejected": "Отклонена",
  "absences.status.cancelled": "Отменена",
  "agencyInvite.title": "Пригласить клиента",
  "agencyInvite.email": "E-mail клиента",
  "agencyInvite.emailPlaceholder": "ivan@kompania.ru",
  "agencyInvite.done": "Приглашение создано и ждёт подтверждения клиента. Когда клиент примет связь и поделится запросом, вы сможете предлагать кандидатов.",
  "clientBridge.title": "Кадровые агентства",
  "clientBridge.invitesIntro": "Агентства, приглашающие к сотрудничеству:",
  "clientBridge.none": "Нет ожидающих приглашений агентств и нечем делиться. Управляйте партнёрами на странице партнёров.",
  "clientBridge.shareIntro": "Запросы, которыми можно поделиться с подключённым агентством:",
  "clientBridge.accept": "Принять",
  "clientBridge.decline": "Отклонить",
  "clientBridge.share": "Поделиться",
  "clientBridge.accepted": "Подключено. Теперь вы можете делиться запросами с этим агентством и получать его кандидатов.",
  "clientBridge.declined": "Отклонено. Агентство увидит ваше решение.",
  "clientBridge.shared": "Отправлено. Агентство видит этот запрос и может предлагать кандидатов.",
  "review.title": "Записи на подтверждение",
  "review.approve": "Одобрить",
  "review.requestChanges": "Запросить изменения",
  "review.reject": "Отклонить",
  "review.noteApprove": "Заметка (необязательно)",
  "review.noteChanges": "Что нужно изменить?",
  "review.noteReject": "Причина отклонения",
  "review.empty": "Сейчас нечего проверять",
  "review.confirm": "Подтвердить",
  "review.cancel": "Отмена",
};

const nl: Catalogue = {
  "app.name": "LabourMarket.ai",

  "nav.today": "Vandaag",
  "nav.journal": "Werkdagboek",
  "nav.profile": "Profiel",
  "nav.settings": "Instellingen",

  "auth.checking": "We controleren uw sessie…",
  "auth.signIn.title": "Inloggen",
  "auth.signIn.email": "E-mailadres",
  "auth.signIn.password": "Wachtwoord",
  "auth.signIn.submit": "Inloggen",
  "auth.signIn.toRegister": "Account aanmaken",
  "auth.register.title": "Account aanmaken",
  "auth.register.submit": "Account aanmaken",
  "auth.register.toSignIn": "Ik heb al een account",
  "auth.signIn.forgot": "Wachtwoord vergeten?",
  "auth.register.legal":
    "Door een account aan te maken, ga je akkoord met de gebruiksvoorwaarden en het privacybeleid.",
  "auth.error.rejected": "Dit e-mailadres en wachtwoord komen niet overeen.",
  "auth.error.unreachable":
    "We konden de server niet bereiken, dus we weten niet of deze gegevens kloppen. Controleer uw verbinding en probeer het opnieuw.",
  "auth.error.confirmationRequired":
    "Uw account is aangemaakt. Bevestig de link in uw e-mail en log daarna in.",
  "auth.error.notConfigured":
    "Deze versie heeft geen serverconfiguratie en kan daarom niemand inloggen.",
  "auth.signOut": "Uitloggen",

  "account.title": "Privacy en account",
  "account.body":
    "Deze links openen in uw browser, op de website. Uw gegevens opvragen of uw account laten verwijderen doet u daar, onder Privacy.",
  "account.privacy": "Privacy, uw gegevens en uw account verwijderen",
  "account.terms": "Gebruiksvoorwaarden",
  "account.privacyPolicy": "Privacybeleid",
  "account.deletionInfo": "Hoe het verwijderen van een account werkt (inloggen niet nodig)",
  "account.support": "Contact met support (info@labourmarket.ai)",
  "account.external": "Browser",
  "account.openFailed": "De link kon op deze telefoon niet worden geopend. Er is niets gewijzigd.",

  "session.unavailable.title": "We konden uw sessie niet controleren",
  "session.unavailable.body":
    "Dit betekent niet dat u bent uitgelogd — de beveiligde opslag van uw telefoon gaf geen antwoord. Probeer het opnieuw.",
  "session.unavailable.retry": "Opnieuw proberen",

  "route.notFound.title": "Dat scherm bestaat niet in deze app",
  "route.notFound.body":
    "De link die u volgde leidt hier nergens heen. Misschien is hij voor de website bedoeld, of is hij verouderd. Er is niets verstuurd.",
  "route.notFound.action": "Terug naar de app",

  "crash.title": "De app liep vast",
  "crash.body":
    "Dit is een fout in de app zelf, niet iets wat u deed, en er is niets verstuurd. Probeer het opnieuw — als het blijft gebeuren, sluit de app en open hem opnieuw.",

  "config.problem.title": "Deze versie is niet geconfigureerd",
  "config.problem.body":
    "De app kan niet starten totdat deze waarden zijn ingesteld. Er zijn geen gegevens verstuurd.",

  "workspace.title": "Handelt namens",
  "workspace.loading": "Uw werkruimtes worden gelezen…",
  "workspace.active": "Actief",
  "workspace.switching": "Wisselen…",
  "workspace.failed.title": "We konden uw werkruimtes niet lezen",
  "workspace.failed.body":
    "Dit is een mislukte leesactie, geen antwoord: het betekent niet dat u bij geen enkele organisatie hoort. Probeer het zo opnieuw.",
  "workspace.pointerUnavailable":
    "Dit is afgeleid uit waar u bij hoort, niet een keuze die voor u is bewaard, en het kan hier nog niet gewijzigd worden.",
  "workspace.switchFailed": "De werkruimte is niet gewijzigd. Er is niets verplaatst.",
  "context.loading": "Uw rollen worden gelezen…",
  "context.active": "Actief",
  "context.none": "Voor dit account is nog geen deelnamerol vastgelegd. Dat is wat we gelezen hebben — geen fout in de app.",
  "context.title": "U werkt als",
  "context.unavailable.title": "We kunnen uw contexten nog niet tonen",
  "context.unavailable.body":
    "De app kan u inloggen, maar kan nog niet lezen bij welke organisaties u hoort. Er ontbreekt niets in uw account — deze client kan het alleen nog niet opvragen.",
  "context.mode.worker": "Mijzelf",
  "context.mode.company": "Bedrijf",
  "context.mode.agency": "Bureau",
  "context.mode.customer": "Opdrachtgever",

  "language.title": "Taal",
  "language.preview": "Voorlopige vertaling",

  "domain.loading": "We vragen het aan de server…",
  "domain.retry": "Opnieuw proberen",
  "domain.failedTitle": "Dit kon niet worden geladen",
  "domain.unavailable.notConnectedYet": "Nog niet verbonden",
  "domain.unavailable.signInAgain": "Log opnieuw in.",
  "domain.unavailable.offline": "Geen verbinding. Er is niets verstuurd.",
  "domain.unavailable.unexpectedAnswer":
    "De server gaf een antwoord dat deze app niet begreep.",
  "domain.refused.no_credentials": "Log opnieuw in.",
  "domain.refused.invalid_token": "Uw sessie is verlopen. Log opnieuw in.",
  "domain.refused.no_profile": "Dit account heeft nog geen profiel.",
  "domain.refused.not_authorized":
    "De server weigerde dit verzoek voor dit account.",
  "domain.refused.rate_limited":
    "De server vroeg deze app om te vertragen. Probeer het zo opnieuw.",
  "domain.refused.capability": "De server weigerde dit verzoek.",
  "domain.refused.identity_unavailable":
    "We konden niet bevestigen wie u bent. Dit is geen weigering — probeer het opnieuw.",

  "today.signedInAs": "Ingelogd als",
  "today.recentWork": "Recent werk",
  "today.navigation.work": "Mijn werk",
  "today.navigation.communication": "Berichten en meldingen",
  "today.navigation.market": "Vacatures en mogelijkheden",
  "today.navigation.planning": "Planning en afwezigheid",
  "today.navigation.organization": "Organisatie",
  "journal.empty": "Nog geen werkdagboek-items vastgelegd.",
  "journal.older": "Oudere vermeldingen",
  "journal.newer": "Nieuwere vermeldingen",
  "journal.latest": "Nieuwste vermeldingen",
  "journal.pageEmpty": "Geen vermeldingen op deze pagina.",
  "journal.logWork": "Werk vastleggen",
  "journal.compose.title": "Werk vastleggen",
  "journal.compose.intro":
    "Schrijf in uw eigen woorden op wat u heeft gedaan. Uw werkdagboek legt precies dat vast.",
  "journal.compose.date": "Datum van het werk",
  "journal.compose.dateHint": "Jaar-maand-dag, bijvoorbeeld 2026-09-01",
  "journal.compose.today": "Vandaag",
  "journal.compose.yesterday": "Gisteren",
  "journal.compose.notes": "Wat u heeft gedaan",
  "journal.compose.notesHint":
    "In uw eigen woorden. Tijden en plaatsen horen hier ook.",
  "journal.compose.site": "Locatie of plek (optioneel)",
  "journal.compose.context": "Werkcontext",
  "journal.compose.contextUnnamed": "Niet benoemd",
  "journal.compose.review": "Controleren voor het opslaan",
  "journal.compose.previewTitle": "Controleer dit voordat het wordt opgeslagen",
  "journal.compose.previewNothingSaved":
    "Er is nog niets opgeslagen. Dit is precies wat wordt vastgelegd.",
  "journal.compose.save": "Opslaan in mijn werkdagboek",
  "journal.compose.edit": "Iets wijzigen",
  "journal.compose.chooseContext": "Bij welk werk hoort dit?",
  "journal.compose.chooseContextBody":
    "Dit item kan bij meer dan één van uw werkcontexten horen, dus er is niets voorbereid en niets opgeslagen. Kies er één.",
  "journal.compose.savedTitle": "Opgeslagen in uw werkdagboek",
  "journal.compose.savedBody":
    "Dit is nu een vastgelegd item. Dit is wat de server heeft opgeslagen.",
  "journal.compose.another": "Nog een vastleggen",
  "journal.compose.backToJournal": "Terug naar het dagboek",
  "journal.compose.checkThis": "Controleer dit eerst",
  "journal.compose.invalidDate":
    "Schrijf de datum als jaar-maand-dag, bijvoorbeeld 2026-09-01. Er is niets verstuurd.",
  "journal.compose.futureDate":
    "De werkdatum kan niet in de toekomst liggen — een journaalpost legt werk vast dat al is gebeurd. Er is niets verstuurd.",
  "journal.compose.notesRequired":
    "Schrijf op wat u heeft gedaan voordat u opslaat. Er is niets verstuurd.",
  "journal.compose.draftFailedTitle": "We konden dit item niet voorbereiden",
  "journal.compose.saveFailedTitle": "We konden dit item niet opslaan",
  "journal.compose.staleDraft":
    "Niet opgeslagen: uw dagboek is veranderd nadat dit was voorbereid, dus de controle is verouderd. Controleer het opnieuw.",
  "journal.compose.noContext":
    "Dit account heeft geen actieve werkcontext, dus een item kan nergens worden vastgelegd. Geef eerst op de website aan waar u werkt en leg hier daarna werk vast.",
  "journal.compose.unsureSaved":
    "De verbinding viel weg nadat dit was verstuurd, dus we weten niet of het is aangekomen. Open uw werkdagboek om te controleren voordat u het opnieuw schrijft. Opnieuw proberen kan geen dubbel item maken.",
  "journal.compose.skillsAdded": "Nieuw vastgelegde vaardigheden",
  "journal.compose.skillsStrengthened": "Vaardigheden met nieuw bewijs",
  "journal.compose.skillsClaims": "Capaciteiten opgemerkt uit uw woorden",
  "journal.compose.skillsReview": "Wacht op uw beoordeling",
  "journal.compose.noCvChange":
    "Uit dit item is niets nieuws aan uw Living CV toegevoegd.",
  "journal.compose.skillsPartial":
    "Een deel van de Living CV-update is niet afgerond. Het item zelf is opgeslagen.",
  "journal.compose.skillsFailed":
    "De Living CV-update is deze keer niet uitgevoerd. Het item zelf is opgeslagen.",
  "journal.compose.reviewOnWeb":
    "Wat op beoordeling wacht, bevestigt u op de website.",
  "profile.skillsEmpty": "Nog geen vaardigheden vastgelegd.",
  "journal.correct.action":
    "Deze invoer corrigeren",
  "journal.correct.title":
    "Invoer corrigeren",
  "journal.correct.intro":
    "Wijzig wat niet klopt: de tekst, de dag of de locatie. De vorige versie blijft in uw geschiedenis; uw totalen tellen de gecorrigeerde.",
  "journal.correct.nothingChanged":
    "Er is nog niets gewijzigd. Pas eerst de tekst, de dag of de locatie aan.",
  "journal.correct.previewTitle":
    "Controleer de correctie voordat die wordt opgeslagen",
  "journal.correct.before":
    "Nu",
  "journal.correct.after":
    "Na de correctie",
  "journal.correct.hours":
    "Uren",
  "journal.correct.output":
    "Productie",
  "journal.correct.wasConfirmed":
    "Een leidinggevende heeft deze invoer bevestigd. Die bevestiging blijft bij de vorige versie; de gecorrigeerde versie wordt opgeslagen als nog niet bevestigd.",
  "journal.correct.save":
    "Correctie opslaan",
  "journal.correct.savedTitle":
    "Correctie opgeslagen",
  "journal.correct.savedBody":
    "Uw logboek en uw totalen tonen nu de gecorrigeerde versie.",
  "journal.correct.savedConfirmedBody":
    "De gecorrigeerde versie is opgeslagen en wacht op bevestiging door een leidinggevende; de eerder bevestigde versie blijft in uw geschiedenis.",
  "journal.correct.draftFailedTitle":
    "We konden deze correctie niet voorbereiden",
  "journal.correct.saveFailedTitle":
    "We konden deze correctie niet opslaan",
  "journal.correct.unsureSaved":
    "De correctie is verstuurd maar er kwam geen antwoord, dus we weten niet of ze is opgeslagen. Opnieuw proberen is veilig: een correctie die al is opgeslagen wordt geweigerd, nooit dubbel opgeslagen.",
  "journal.correct.staleDraft":
    "Niet opgeslagen: uw logboek is gewijzigd nadat de correctie was voorbereid. Bekijk het opnieuw.",
  "journal.correct.superseded":
    "Deze invoer is al gecorrigeerd of verwijderd. Open het logboek opnieuw en corrigeer de huidige versie.",
  "journal.correct.notFound":
    "Deze invoer staat niet bij uw laatste logboekinvoer. Misschien is ze al gecorrigeerd.",
  "journal.correct.conflict":
    "De nieuwe tekst noemt één duur voor de hele invoer, maar de invoer bevat ook een productie, en beide hebben hetzelfde veld nodig. Geef de tijd per activiteit op, of corrigeer deze invoer op de website.",
  "journal.correct.missingTitle":
    "Deze invoer kan hier niet worden gecorrigeerd",
  "today.openMessages":
    "Berichten",
  "messages.title":
    "Berichten",
  "messages.conversation":
    "Gesprek",
  "messages.intro":
    "Uw gesprekken binnen LabourMarket.ai. Berichten blijven in de app — er wordt niets per e-mail of sms verstuurd. Nieuwe berichten ziet u als u dit scherm opent.",
  "messages.none":
    "U heeft nog geen gesprekken.",
  "messages.untitled":
    "Gesprek",
  "messages.threadEmpty":
    "Nog geen berichten in dit gesprek.",
  "messages.fromMe":
    "U",
  "messages.fromThem":
    "De ander",
  "messages.replyLabel":
    "Uw antwoord",
  "messages.review":
    "Bekijken voor verzenden",
  "messages.emptyBody":
    "Schrijf eerst een bericht.",
  "messages.previewTitle":
    "Controleer dit voordat het wordt verstuurd",
  "messages.previewNothingSent":
    "Er is nog niets verstuurd. Dit is precies de tekst die de ander ziet.",
  "messages.send":
    "Versturen",
  "messages.sentTitle":
    "Verstuurd",
  "messages.sentBody":
    "Uw bericht staat in het gesprek.",
  "messages.sentUnverified":
    "De server heeft uw bericht aangenomen, maar bij het teruglezen kwam het niet overeen. Open het gesprek opnieuw om het te controleren.",
  "messages.writeAnother":
    "Nog een bericht schrijven",
  "messages.draftFailedTitle":
    "We konden dit bericht niet voorbereiden",
  "messages.sendFailedTitle":
    "We konden dit bericht niet versturen",
  "messages.unsureSent":
    "Het bericht is verstuurd maar er kwam geen antwoord, dus we weten niet of het is aangekomen. Open het gesprek opnieuw voordat u het nog eens verstuurt.",
  "messages.staleDraft":
    "Niet verstuurd: er kwam een nieuw bericht in dit gesprek nadat u het uwe had voorbereid. Lees het en bekijk uw antwoord opnieuw.",
  "messages.notFound":
    "Dit gesprek is niet van u of bestaat niet meer.",
  "messages.noPermission":
    "U mag niet in dit gesprek schrijven.",
  "today.openNotifications":
    "Meldingen",
  "notifications.title":
    "Meldingen",
  "notifications.intro":
    "Wat er in uw werk is gebeurd, nieuwste eerst. Openen markeert een melding als gelezen. Meldingen worden niet naar uw telefoon gepusht — ze staan hier wanneer u dit scherm opent.",
  "notifications.none":
    "U heeft geen meldingen.",
  "notifications.unread":
    "Nieuw",
  "notifications.markAll":
    "Alles als gelezen markeren",
  "notifications.markFailedTitle":
    "We konden dit niet als gelezen markeren",
  "notifications.type.unknown":
    "Een melding",
  "notifications.type.event_absence_approved":
    "Uw afwezigheid is goedgekeurd",
  "notifications.type.event_absence_rejected":
    "Uw afwezigheid is afgewezen",
  "notifications.type.event_absence_requested":
    "Er is een afwezigheid voor u geregistreerd",
  "notifications.type.event_booking_accepted":
    "Uw boekingsvoorstel is geaccepteerd",
  "notifications.type.event_booking_declined":
    "Uw boekingsvoorstel is afgewezen",
  "notifications.type.event_booking_proposed":
    "U heeft een boekingsvoorstel ontvangen",
  "notifications.type.event_booking_withdrawn":
    "Het boekingsvoorstel is ingetrokken",
  "notifications.type.event_demand_interest_expressed":
    "Een werknemer heeft interesse getoond in uw aanvraag",
  "notifications.type.event_demand_interest_reviewed":
    "Een bedrijf heeft uw interesse als bekeken gemarkeerd",
  "notifications.type.event_document_ack_assigned":
    "U bent gevraagd te bevestigen dat u een document heeft gelezen.",
  "notifications.type.event_document_ack_completed":
    "Een document dat u ter bevestiging stuurde, is bevestigd.",
  "notifications.type.event_document_expiring":
    "De geldigheid van een document loopt binnenkort af.",
  "notifications.type.event_engagement_created":
    "Er is een nieuwe samenwerking aangemaakt",
  "notifications.type.event_engagement_ended":
    "De samenwerking is beëindigd",
  "notifications.type.event_history_link_offered":
    "Een organisatie biedt aan uw geregistreerde werkgeschiedenis aan uw account te koppelen",
  "notifications.type.event_invitation_accepted":
    "Iemand heeft uw uitnodiging aangenomen",
  "notifications.type.event_job_alert":
    "Er is een nieuwe baan die bij uw zoekopdracht past",
  "notifications.type.event_journal_review_decided":
    "Uw journaalitem is beoordeeld",
  "notifications.type.event_journal_review_decided_approved":
    "Uw journaalitem is bevestigd",
  "notifications.type.event_journal_review_decided_changes_requested":
    "Er zijn wijzigingen gevraagd voor uw journaalitem",
  "notifications.type.event_journal_review_decided_rejected":
    "Uw journaalitem is afgewezen",
  "notifications.type.event_message_received":
    "U heeft een nieuw bericht",
  "notifications.type.event_saved_search_match":
    "Een opgeslagen zoekopdracht heeft nieuwe resultaten",
  "notifications.type.event_weekly_digest":
    "Uw wekelijkse samenvatting van werk en kansen staat klaar",
  "notifications.type.event_weekly_digest_journal":
    "Het weekoverzicht van uw werkjournaal is klaar",
  "notifications.type.event_weekly_digest_profile_completion":
    "Om u passende banen te tonen, bevestig welk werk u doet",
  "notifications.type.event_work_task_assigned":
    "Er is een taak aan u toegewezen",
  "notifications.type.event_workflow_decided":
    "Over uw goedkeuringsverzoek is beslist",
  "notifications.type.event_workflow_delegated":
    "Een goedkeuringsronde is aan u overgedragen",
  "notifications.type.event_workflow_escalated":
    "Een goedkeuringsronde heeft haar termijn overschreden",
  "notifications.type.event_workflow_step_pending":
    "Een goedkeuringsverzoek wacht op uw beslissing",
  "today.openCalendar": "Mijn agenda",
  "calendar.title": "Mijn agenda",
  "calendar.openOnWeb": "Open de volledige agenda op de website",
  "today.openProjects":
    "Mijn projecten",
  "projects.title":
    "Mijn projecten",
  "projects.detailTitle":
    "Project",
  "projects.none":
    "U bent aan geen enkel project toegewezen.",
  "projects.active":
    "Actief",
  "projects.ended":
    "Beëindigd",
  "projects.asksCount":
    "Nog nodig van u",
  "projects.moreOnWeb":
    "Hier staan alleen uw eerste projecten. De website toont ze allemaal.",
  "projects.notFound":
    "Dit project is niet van u, of het staat niet bij de projecten die hier worden getoond.",
  "projects.asksTitle":
    "Nog nodig van u",
  "projects.asksShownOf":
    "Hier getoond / in totaal nog open — de volledige lijst staat op de website",
  "projects.asksUnavailable":
    "Wat er nog van u nodig is, kon nu niet worden gelezen. Probeer het opnieuw of open het project op de website.",
  "projects.asksNotRead":
    "Deze toewijzing is beëindigd. Wat er daarbij van u werd gevraagd, staat op de projectpagina op de website.",
  "projects.asksIncomplete":
    "Er staat in uw projecten meer open dan de app kan tonen, dus het deel van dit project wordt mogelijk niet getoond. De projectpagina op de website heeft de volledige lijst.",
  "projects.asksNone":
    "Voor u staat er op dit project niets open.",
  "projects.ask.needed":
    "Nodig",
  "projects.ask.missing":
    "Ontbreekt",
  "projects.ask.rejected":
    "Afgewezen — er is een nieuwe nodig",
  "projects.ask.expired":
    "Verlopen",
  "projects.instructionTitle":
    "Laatste instructie",
  "projects.answerInstruction":
    "Antwoorden in Berichten",
  "projects.webDetail":
    "De volledige projectpagina — fasen, documenten en het team — staat op de website.",
  "messages.threadNotShown":
    "Het gesprek staat nog niet op het scherm. Wacht tot het geladen is, lees het en bekijk dan uw antwoord.",
  "messages.newBeforeReview":
    "Er is een nieuw bericht in dit gesprek binnengekomen. Het staat nu hierboven — lees het en bekijk uw antwoord opnieuw.",
  "profile.noWorkerProfile": "Dit account heeft nog geen werkersprofiel.",
  "profile.figuresTitle": "Vaardigheden, met uw vastgelegde uren",
  "profile.groupManagerConfirmed": "Bevestigd door een leidinggevende",
  "profile.groupJournalBacked": "Onderbouwd door uw werkdagboek",
  "profile.groupDeclared": "Door u opgegeven",
  "profile.figuresUnavailable":
    "Uren, aandeel en items konden deze keer niet worden gelezen. De vaardigheden hieronder zijn nog steeds uw vastgelegde vaardigheden — niets wordt als 0 getoond.",
  "profile.figuresLegend":
    "Uren · aandeel van de aan een vaardigheid toegekende uren · items, alle tijd. Dezelfde cijfers als op de website.",
  "profile.figuresNotRead": "cijfers konden niet worden gelezen",
  "profile.noFigures": "geen vastgelegde uren",
  "profile.involvedUnattributed": "betrokken; tijd niet alleen aan deze vaardigheid toegeschreven",
  "profile.hoursShort": "u",
  "profile.entriesLabel": "items",
  "profile.selfStatedMissing":
    "Vaardigheden die u in uw eigen woorden noteerde, komen nog niet op dit scherm; de website toont ze bij uw vaardigheden.",
  "profile.openJournal": "Werkdagboek openen",
  "cv.workTitle": "Werkervaring",
  "cv.workEmpty": "Nog geen werkervaring.",
  "cv.workUntitled": "Werk",
  "cv.now": "nu",
  "cv.addWork": "Werk toevoegen",
  "cv.languagesTitle": "Talen",
  "cv.languagesEmpty": "Nog geen talen.",
  "cv.levelNative": "Moedertaal",
  "cv.addLanguage": "Taal toevoegen",
  "cv.save": "Opslaan",
  "cv.cancel": "Terug",
  "cv.saveFailedTitle": "We konden dit niet opslaan",
  "cv.work.title": "Werk toevoegen",
  "cv.work.titleLabel": "Wat voor werk was het?",
  "cv.work.startLabel": "Beginjaar",
  "cv.work.endLabel": "Eindjaar",
  "cv.work.ongoing": "Ik werk hier nog",
  "cv.work.titleRequired": "Schrijf wat het werk was, minstens 3 tekens. Er is niets opgeslagen.",
  "cv.work.yearInvalid": "Vul het beginjaar in met vier cijfers. Er is niets opgeslagen.",
  "cv.work.endInvalid": "Vul een eindjaar in, niet vóór het beginjaar, of geef aan dat u hier nog werkt. Er is niets opgeslagen.",
  "cv.language.title": "Taal toevoegen",
  "cv.language.languageLabel": "Taal",
  "cv.language.levelLabel": "Niveau",
  "cv.language.chooseBoth": "Kies een taal en een niveau. Er is niets opgeslagen.",
  "cv.educationTitle": "Opleiding",
  "cv.educationEmpty": "Nog geen opleiding.",
  "cv.addEducation": "Opleiding toevoegen",
  "cv.education.title": "Opleiding toevoegen",
  "cv.education.institutionLabel": "School of instelling",
  "cv.education.programLabel": "Opleiding of vakgebied",
  "cv.education.typeLabel": "Soort",
  "cv.education.ongoing": "Ik studeer hier nog",
  "cv.education.institutionRequired": "Vul de naam van de school of instelling in, minstens 2 tekens. Er is niets opgeslagen.",
  "cv.education.typeRequired": "Kies de soort opleiding. Er is niets opgeslagen.",
  "cv.education.yearsInvalid": "Vul jaren in met vier cijfers, het einde niet vóór het begin. Er is niets opgeslagen.",
  "today.openCandidates": "Kandidaten zoeken",
  "candidates.title": "Kandidaten zoeken",
  "candidates.noNeeds": "Nog geen open behoeften.",
  "candidates.untitledNeed": "Behoefte",
  "candidates.interested": "Geïnteresseerd",
  "candidates.shortlisted": "Op de shortlist",
  "candidates.open": "Kandidaten tonen",
  "candidates.allNeeds": "Alle behoeften",
  "candidates.found": "Kandidaten",
  "candidates.none": "Nog geen kandidaten voor deze behoefte.",
  "candidates.onShortlist": "Op de shortlist",
  "candidates.confirmTitle": "Aan de shortlist toevoegen?",
  "candidates.confirmBody": "Alleen uw organisatie ziet haar shortlist. Er wordt niets naar de persoon gestuurd.",
  "candidates.confirm": "Toevoegen",
  "candidates.shortlist": "Op shortlist",
  "candidates.notStructured": "Deze behoefte heeft nog niets om op te matchen. Voeg op de website het soort werk of de vaardigheden toe.",
  "booking.propose": "Boeking voorstellen",
  "booking.cannotContact": "Contact is nog niet mogelijk.",
  "booking.startLabel": "Startdatum",
  "booking.endLabel": "Einddatum",
  "booking.noteLabel": "Bericht aan de persoon",
  "booking.review": "Bekijken",
  "booking.dateInvalid": "Vul datums in als JJJJ-MM-DD, het einde niet vóór het begin. Er is niets verstuurd.",
  "booking.confirmTitle": "Dit boekingsvoorstel versturen?",
  "booking.confirmBody": "De persoon ziet het bij zijn aanbiedingen en antwoordt daar.",
  "booking.confirm": "Versturen",
  "booking.sent": "Voorstel verstuurd.",
  "booking.failedTitle": "We konden dit voorstel niet versturen",
  "needs.close": "Behoefte sluiten",
  "needs.reopen": "Behoefte heropenen",
  "needs.closeTitle": "Deze behoefte sluiten?",
  "needs.closeBody": "Ze verdwijnt van het werkbord. De kandidaten en de shortlist blijven bewaard.",
  "needs.reopenTitle": "Deze behoefte heropenen?",
  "needs.reopenBody": "Ze komt terug op het werkbord.",
  "needs.closedLabel": "Gesloten",
  "candidates.match.strong": "Sterke fit",
  "candidates.match.possible": "Mogelijke fit",
  "candidates.match.weak": "Zwakke fit",
  "candidates.match.insufficient_data": "Niet genoeg data",
  "cv.educationType.primary": "Basisschool",
  "cv.educationType.secondary": "Middelbare school",
  "cv.educationType.vocational": "Vakopleiding (mbo)",
  "cv.educationType.college": "Hogeschool",
  "cv.educationType.university_bachelor": "Universiteit (bachelor)",
  "cv.educationType.university_master": "Universiteit (master)",
  "cv.educationType.doctorate": "Doctoraat",
  "cv.educationType.course_certificate": "Cursus / certificaat",
  "cv.educationType.other": "Overig",
  "journal.openProfile": "Wat deze items samen opleveren — op uw profiel",

  "today.figuresTitle": "Uw werk in cijfers",
  "today.periodToday": "Vandaag",
  "today.periodWeek": "Laatste 7 dagen",
  "today.hoursLabel": "Uren",
  "today.daysUnitLabel": "vastgelegd in dagen",
  "today.entriesLabel": "Items",
  "today.daysLabel": "Dagen",
  "today.confirmedLabel": "Bevestigd door een leidinggevende, u",
  "today.periodEmpty": "Niets vastgelegd in dit venster.",
  "today.periodMissing": "De server stuurde geen cijfer voor dit venster.",
  "today.dominantTitle": "Grootste aandeel van uw uren, laatste 7 dagen",
  "today.dominantShare": "van de aan een vaardigheid toegekende uren",
  "today.dominantNone":
    "In de laatste 7 dagen zijn geen uren aan één vaardigheid toegekend.",
  "today.coverageTruncated":
    "Deze cijfers berusten op de laatst gelezen items — oudere items zijn niet meegenomen.",
  "today.figuresScope":
    "Uit uw eigen werkdagboek-items, volgens dezelfde regel als de website. Kalenderdagen eindigen vandaag (UTC).",
  "today.openJournal": "Werkdagboek openen",
  "today.openProfile": "Profiel en vaardigheden openen",
  "today.openNeed": "Een behoefte aan mensen plaatsen",
  "need.title": "Behoefte plaatsen",
  "need.intro": "Een behoefte aan werkkrachten voor de organisatie namens welke u handelt. U controleert die voordat hij wordt aangemaakt; werkers die hem mogen zien, vinden hem op hun bord.",
  "need.descriptionLabel": "Wat heeft u nodig?",
  "need.descriptionHint": "In uw eigen woorden — het werk, wanneer, hoeveel mensen.",
  "need.roleLabel": "Rol",
  "need.locationLabel": "Plaats",
  "need.teamSizeLabel": "Hoeveel mensen",
  "need.teamSizeHint": "Een heel getal",
  "need.urgencyLabel": "Hoe dringend",
  "need.urgency.flexible": "Flexibel",
  "need.urgency.this_week": "Deze week",
  "need.urgency.urgent": "Dringend",
  "need.descriptionRequired": "Schrijf minstens een paar woorden over wat u nodig heeft. Er is niets verstuurd.",
  "need.teamSizeInvalid": "Het aantal mensen moet een heel getal vanaf 1 zijn. Er is niets verstuurd.",
  "need.review": "Controleren voor aanmaken",
  "need.cancel": "Terug",
  "need.previewTitle": "Controleer voordat u het aanmaakt",
  "need.previewBody": "Er is nog niets aangemaakt.",
  "need.actingFor": "Voor",
  "need.confirm": "Behoefte aanmaken",
  "need.edit": "Bewerken",
  "need.sentTitle": "Aangemaakt",
  "need.sentBody": "De behoefte staat nu open voor de organisatie. U kunt hem volgen op de website.",
  "need.done": "Terug naar Vandaag",
  "need.overLimit": "Deze organisatie heeft de limiet van actieve posities van haar plan bereikt. Er is niets aangemaakt — sluit een behoefte of wijzig het plan op de website.",
  "need.draftFailedTitle": "We konden deze behoefte niet voorbereiden",
  "need.sendFailedTitle": "We konden deze behoefte niet aanmaken",
  "today.openJobs": "Open vacatures bekijken",
  "jobs.title": "Vacatures",
  "jobs.intro": "Het openbare vacaturebord — dezelfde vacatures als op de website. De werkgever en hoe u reageert openen op de webpagina als uzelf.",
  "jobs.queryLabel": "Zoeken",
  "jobs.queryHint": "Een beroep of een woord uit de titel, in elke taal",
  "jobs.search": "Vacatures zoeken",
  "jobs.total": "Vacatures",
  "jobs.page": "pagina",
  "jobs.none": "Er zijn nu geen vacatures die bij deze zoekopdracht passen.",
  "jobs.prev": "Vorige pagina",
  "jobs.next": "Volgende pagina",
  "jobs.openWeb": "Volledige vacature openen",
  "jobs.positions": "Plaatsen",
  "jobs.compensation": "Loon",
  "jobs.published": "Gepubliceerd",
  "jobs.untitled": "Vacature",
  "jobs.notProvisioned": "Het vacaturebord is in deze omgeving niet ingeschakeld.",
  "jobs.unavailable": "Het vacaturebord antwoordde niet op tijd. Dat is niet hetzelfde als geen vacatures — probeer het opnieuw.",
  "jobs.linkedNotFound": "Die vacature staat niet meer op het bord (mogelijk gesloten).",
  "today.openOpportunities": "Behoeften die voor u openstaan",
  "today.openAvailability": "Wie van uw team is vrij",
  "opportunities.title": "Kansen",
  "opportunities.intro": "Behoeften die u nu kunt zien. Interesse tonen laat het de eigenaar van de behoefte in zijn eigen weergave zien — er verlaat niets het platform.",
  "opportunities.noneVisible": "Er is nu geen behoefte voor u zichtbaar. Zodra een organisatie waarmee u verbonden bent er een opent, verschijnt die hier.",
  "opportunities.express": "Ik heb interesse",
  "opportunities.noteLabel": "Een bericht voor hen (optioneel)",
  "opportunities.noteHint": "Eén zin over waarom of wanneer — zij lezen het zoals geschreven.",
  "opportunities.draft": "Controleren voor verzenden",
  "opportunities.previewTitle": "Controleer voor u verzendt",
  "opportunities.previewBody": "Er is nog niets verzonden.",
  "opportunities.alreadyExpressed": "U heeft al interesse getoond in deze behoefte; opnieuw verzenden vernieuwt die.",
  "today.openOffers": "Aanbiedingen en uitnodigingen voor u",
  "offers.title": "Aanbiedingen",
  "offers.reviewNotice": "Als u accepteert, kan een leidinggevende van {organization} het werk lezen dat u voor hen vastlegt en het aftekenen. Tot die tijd blijft het uw eigen vermelding.",
  "offers.as": "Als",
  "offers.relationship.collaborator": "Samenwerkingspartner",
  "offers.relationship.consultant": "Consultant",
  "offers.relationship.employee": "Werknemer",
  "offers.relationship.freelancer": "Freelancer",
  "offers.relationship.manager": "Manager",
  "offers.relationship.owner": "Eigenaar",
  "offers.relationship.student": "Student",
  "offers.relationship.unemployed": "Werkzoekend",
  "offers.relationship.volunteer": "Vrijwilliger",
  "offers.relationship.intern": "Stagiair",
  "offers.relationship.external_manager": "Externe manager (opdrachtgever)",
  "offers.relationship.other": "Andere relatie",
  "offers.intro": "Werkvoorstellen en uitnodigingen die aan u gericht zijn. Er verandert niets totdat u uw antwoord bevestigt.",
  "offers.bookingsHeading": "Werkvoorstellen",
  "offers.invitationsHeading": "Uitnodigingen",
  "offers.noBookings": "Er wachten geen werkvoorstellen op uw antwoord.",
  "offers.noInvitations": "Er wachten geen uitnodigingen op uw antwoord.",
  "offers.untitledBooking": "Werkvoorstel",
  "offers.untitledInvitation": "Uitnodiging",
  "offers.from": "Van",
  "offers.dates": "Data",
  "offers.answerBy": "Antwoorden vóór",
  "offers.termsChanged": "Het bedrijf heeft de voorwaarden gewijzigd. U ging akkoord met: {previous}. Beslis opnieuw over de nieuwe data.",
  "offers.accept": "Accepteren",
  "offers.decline": "Afwijzen",
  "offers.previewAcceptBooking": "Dit werkvoorstel accepteren?",
  "offers.previewDeclineBooking": "Dit werkvoorstel afwijzen?",
  "offers.previewAcceptInvitation": "Deze uitnodiging accepteren?",
  "offers.previewBody": "Dit is een echt antwoord: de andere kant ziet het. Er is nog niets verstuurd.",
  "offers.confirm": "Mijn antwoord bevestigen",
  "offers.cancel": "Terug",
  "offers.doneTitle": "Uw antwoord is vastgelegd",
  "offers.doneBody": "De andere kant ziet het nu.",
  "offers.backToList": "Terug naar aanbiedingen",
  "offers.prepareFailedTitle": "Dit antwoord kon niet worden voorbereid",
  "offers.confirmFailedTitle": "Uw antwoord is niet vastgelegd",
  "offers.clash": "Deze data overlappen met werk dat u al heeft geaccepteerd. Open het voorstel op de website om de overlap te zien en daar te beslissen.",
  "offers.changed": "Dit aanbod is gewijzigd of al beantwoord. Ga terug om de huidige lijst te zien.",
  "opportunities.confirm": "Verzenden",
  "opportunities.cancel": "Terug",
  "opportunities.sentTitle": "Verzonden",
  "opportunities.sentBody": "De eigenaar van deze behoefte ziet uw interesse nu in zijn eigen weergave.",
  "opportunities.sentStatus": "Status",
  "opportunities.another": "Terug naar de lijst",
  "opportunities.notVisible": "Die behoefte is niet meer zichtbaar voor u (mogelijk gesloten).",
  "opportunities.draftFailedTitle": "We konden dit niet voorbereiden",
  "opportunities.sendFailedTitle": "We konden dit niet verzenden",
  "availability.title": "Wie is vrij",
  "availability.intro": "Uw actieve team voor de komende 7 dagen. Toegezegd is niet onbeschikbaar: een overlap is een waarschuwing, geen weigering.",
  "availability.actingFor": "Namens",
  "availability.window": "Periode",
  "availability.rosterTotal": "Teamleden",
  "availability.state.free": "vrij",
  "availability.state.committed": "toegezegd",
  "availability.state.unavailable": "niet beschikbaar",
  "availability.notFreeUntil": "niet vrij tot",
  "availability.committedTo": "toegezegd aan",
  "availability.overridable": "een bevoegd persoon kan anders beslissen",
  "availability.sourcesPartial": "Niet elke bron antwoordde: afwezigheden of toezeggingen konden niet worden gelezen, dus niemand hier wordt met zekerheid als vrij gemeld.",
  "availability.personalWorkspace": "U bent in uw persoonlijke ruimte. Schakel in Instellingen over naar een organisatieruimte om het team te zien.",
  "availability.noOrganization": "Dit account hoort bij geen enkele organisatie, dus er is geen team om over te rapporteren.",
  "availability.noRoster": "Deze organisatie heeft geen actieve teamleden, dus er is niemand om over te rapporteren.",
  "availability.noCompanyContext": "Deze ruimte kan niet als werkgever optreden, dus er is geen team om over te rapporteren.",
  "agencyOffers.title": "Aanbiedingen van bureaus",
  "agencyOffers.none": "Nog niemand heeft kandidaten, een ploeg of een bedrijf aangeboden voor uw open behoeften.",
  "agencyOffers.candidatesIntro": "Kandidaten die bureaus voor uw behoeften hebben aangeboden:",
  "agencyOffers.teamsIntro": "Ploegen en bedrijven die zich voor uw behoeften hebben aangeboden:",
  "agencyOffers.candidatesUnavailable": "Door bureaus aangeboden kandidaten konden nu niet volledig worden gelezen.",
  "agencyOffers.teamsUnavailable": "De aanbiedingen van brigades en bedrijven konden nu niet volledig worden gelezen.",
  "agencyOffers.teamStatusAgreed": "in principe akkoord",
  "agencyOffers.accept": "Accepteren",
  "agencyOffers.decline": "Afwijzen",
  "agencyOffers.agree": "In principe akkoord",
  "agencyOffers.accepted": "Geaccepteerd. De kandidaat kreeg een boekingsvoorstel — zijn antwoord ziet u hier.",
  "agencyOffers.declined": "Afgewezen. Het bureau ziet uw beslissing.",
  "agencyOffers.failed": "De beslissing kon niet worden opgeslagen — het aanbod is misschien al gesloten. Controleer de kandidatenlijst.",
  "agencyOffers.teamAgreed": "In principe akkoord — nog geen getekend contract. Spreek de voorwaarden af in het gesprek en wijs het team daarna toe aan een project.",
  "agencyOffers.teamDeclined": "Afgewezen. Het aanbiedende bedrijf ziet uw antwoord.",
  "agencyOffers.termsByOther": "Door de andere partij voorgesteld",
  "agencyOffers.termsCapacity": "Mensen",
  "agencyOffers.termsRate": "Tarief",
  "agencyOffers.termsPeriod": "Periode",
  "agencyOffers.termsPlace": "Werklocatie",
  "agencyOffers.termsScope": "Omvang van het werk",
  "agencyOffers.termsConditions": "Voorwaarden en verantwoordelijkheden",
  "agencyOffers.termsAgreeNote": "Akkoord betekent in principe akkoord — geen getekend contract.",
  "agencyOffers.termsChanged": "De andere partij heeft zojuist nieuwe voorwaarden voorgesteld. Bekijk de nieuwste versie en antwoord dan.",
  "agencyOffers.termsAwaitOther": "Dit zijn uw eigen voorwaarden — de andere partij antwoordt.",
  "education.title": "Opleidingen en groepen",
  "education.none": "Nog geen opleidingen. Laten we met de eerste beginnen.",
  "education.membersNotForRole": "Groepslidmaatschap is niet beschikbaar voor uw rol. Alleen de eigen eigenaar, beheerder of manager van de instelling kan lerenden toewijzen.",
  "education.noLearners": "Nog geen geaccepteerde leerlingen. Nodig een leerling uit — toewijzen kan zodra hij of zij accepteert.",
  "education.createProgramme": "Opleiding aanmaken",
  "education.createCohort": "Groep aanmaken",
  "education.assignLearner": "Leerling toewijzen",
  "education.inviteLearner": "Een cursist uitnodigen",
  "education.programmeCreated": "Opleiding aangemaakt. U kunt nu een groep aanmaken of leerlingen uitnodigen.",
  "education.cohortCreated": "Groep aangemaakt. U kunt leerlingen toewijzen.",
  "education.assignDone": "Leerling toegewezen aan de groep.",
  "education.inviteDone": "Uitnodiging verzonden. De leerling sluit zich bij uw instelling aan zodra hij of zij accepteert.",
  "education.programmeName": "Naam van de opleiding",
  "education.programmeNamePlaceholder": "bijv. Lascursus",
  "education.cohortName": "Naam van de groep",
  "education.cohortNamePlaceholder": "bijv. Najaar 2026",
  "education.cohortStarts": "Start (datum)",
  "education.cohortEnds": "Einde (datum)",
  "education.learnerEmail": "E-mail van de leerling",
  "education.learnerEmailPlaceholder": "naam@mail.nl",
  "education.learnerName": "Naam (optioneel)",
  "education.confirm": "Bevestigen",
  "education.invalid": "Controleer de naam, het e-mailadres en de datums (JJJJ-MM-DD).",
  "education.notInstitution": "Opleidingen en groepen zijn voor opleidingsinstellingen.",
  "education.review": "Bekijken",
  "candidates.notFit": "Geen fit",
  "candidates.notFitReasonTitle": "Waarom geen fit?",
  "candidates.notFitReasonPlaceholder": "Schrijf een korte reden, bijv.: mist ervaring met dit soort werk.",
  "candidates.notFitReasonRequired": "Voor “Geen fit” is een korte reden nodig.",
  "need.countryLabel": "Land waar het werk plaatsvindt",
  "need.countryPlaceholder": "bijv. Zweden of SE",
  "need.countryRequired": "Kies het land waar het werk plaatsvindt.",
  "agency.title": "Kandidaat voorstellen",
  "agency.proposeTitle": "Kandidaat voorstellen",
  "agency.notAgency": "Deze werkruimte is geen uitzendbureau, dus klantuitnodigingen gelden hier niet. Bureau-acties horen bij een bureau-werkruimte.",
  "agency.sharedIntro": "Aanvragen die uw klanten hebben gedeeld:",
  "agency.sharedNone": "Nog geen klant heeft een aanvraag gedeeld. Zodra een gekoppelde klant er een deelt, verschijnt die hier.",
  "agency.proposalsIntro": "De status van uw voorstellen:",
  "agency.proposalsNone": "Nog geen voorstellen. Zodra een klant een aanvraag deelt, kunt u een teamlid voorstellen.",
  "agency.rosterEmpty": "Uw team is nog leeg, dus er is niemand om voor te stellen. Nodig eerst een kandidaat uit.",
  "agency.proposeDone": "Het voorstel is vastgelegd — de klant ziet het bij zijn aanvraag en kan het accepteren of afwijzen.",
  "agency.proposeFor": "Kandidaat voorstellen",
  "agency.rosterWorker": "Teamlid",
  "agency.noteLabel": "Notitie (optioneel)",
  "agency.notePlaceholder": "Bijv. 5 jaar ervaring, kan maandag beginnen",
  "agency.confirm": "Bevestigen",
  "inviteWorker.title": "Medewerker uitnodigen",
  "sentProposals.title": "Voorstellen die u heeft verstuurd",
  "sentProposals.empty": "U heeft nog geen voorstellen verstuurd. Wanneer u een werker een boeking voorstelt, verschijnt die hier samen met het antwoord.",
  "sentProposals.noDate": "Geen startdatum ingesteld",
  "sentProposals.noRole": "Werkafspraak",
  "sentProposals.withdraw": "Voorstel intrekken",
  "sentProposals.withdrawn": "Ingetrokken",
  "sentProposals.reasonTitle": "Reden (optioneel)",
  "sentProposals.noteLabel": "Notitie (optioneel)",
  "sentProposals.confirmWithdraw": "Intrekken bevestigen",
  "sentProposals.reasonNotStored": "Uw antwoord is opgeslagen. De reden kon deze keer niet worden opgeslagen.",
  "sentProposals.reschedule": "Datums wijzigen",
  "sentProposals.rescheduleAccepted": "Data wijzigen (werknemer beslist opnieuw)",
  "sentProposals.reopenHint": "De werknemer heeft al geaccepteerd. Nieuwe data heropenen het voorstel: de werknemer moet opnieuw accepteren. De vorige afspraak blijft in de geschiedenis.",
  "sentProposals.startDate": "Nieuwe startdatum",
  "sentProposals.endDate": "Nieuwe einddatum (optioneel)",
  "sentProposals.save": "Nieuwe datums opslaan",
  "sentProposals.reopened": "Nieuwe data verstuurd. De werknemer moet opnieuw accepteren.",
  "sentProposals.sameDates": "Dit zijn de geaccepteerde data — er is niets gewijzigd.",
  "sentProposals.saved": "Datums bijgewerkt. De werknemer ziet de nieuwe datums.",
  "sentProposals.status.proposed": "Voorgesteld",
  "sentProposals.status.accepted": "Geaccepteerd",
  "sentProposals.status.declined": "Geweigerd",
  "sentProposals.status.withdrawn": "Ingetrokken",
  "sentProposals.status.expired": "Verlopen",
  "sentProposals.reason.position_filled": "De plek is al ingevuld",
  "sentProposals.reason.need_changed": "De behoefte is veranderd",
  "sentProposals.reason.dates_changed": "De datums zijn veranderd",
  "sentProposals.reason.other": "Anders",
  "inviteWorker.email": "E-mail van de medewerker",
  "inviteWorker.emailPlaceholder": "naam@voorbeeld.nl",
  "inviteWorker.note": "Notitie (optioneel)",
  "inviteWorker.notePlaceholder": "Bijv. start in oktober, locatie Kaunas",
  "inviteWorker.done": "De uitnodiging is vastgelegd. Er wordt geen e-mail verstuurd — de persoon logt in met dat adres en accepteert; daarna staat hij in uw team.",
  "inviteWorker.exists": "Deze persoon is al uitgenodigd of staat al in uw team — er is niets nieuws vastgelegd.",
  "absences.title": "Verlof & afwezigheid",
  "absences.myTitle": "Mijn verlof & afwezigheid",
  "absences.myEmpty": "Nog geen aanvragen.",
  "absences.noWorker": "Dit account heeft nog geen werknemersprofiel, dus er is niets aan te vragen.",
  "absences.requestHeading": "Verlof aanvragen",
  "absences.typeLabel": "Type",
  "absences.startLabel": "Startdatum",
  "absences.endLabel": "Einddatum",
  "absences.noteLabel": "Notitie",
  "absences.notePlaceholder": "Optionele notitie voor uw manager",
  "absences.requestButton": "Aanvragen",
  "absences.cancel": "Annuleren",
  "absences.managerTitle": "Aanvragen ter beoordeling",
  "absences.managerEmpty": "Geen openstaande aanvragen van uw werknemers.",
  "absences.unknownWorker": "Werknemer",
  "absences.approve": "Goedkeuren",
  "absences.reject": "Afwijzen",
  "absences.outcomeRequested": "Aanvraag ingediend.",
  "absences.outcomeCancelled": "Aanvraag geannuleerd.",
  "absences.outcomeApproved": "Goedgekeurd.",
  "absences.outcomeRejected": "Afgewezen.",
  "absences.type.annual_leave": "Jaarlijks verlof",
  "absences.type.sickness": "Ziekteverlof",
  "absences.type.unpaid": "Onbetaald verlof",
  "absences.type.training": "Opleiding",
  "absences.type.other": "Overig",
  "absences.status.requested": "Aangevraagd",
  "absences.status.approved": "Goedgekeurd",
  "absences.status.rejected": "Afgewezen",
  "absences.status.cancelled": "Geannuleerd",
  "agencyInvite.title": "Klant uitnodigen",
  "agencyInvite.email": "E-mail van de klant",
  "agencyInvite.emailPlaceholder": "naam@bedrijf.nl",
  "agencyInvite.done": "De uitnodiging is aangemaakt en wacht op acceptatie door de klant. Zodra de klant accepteert en een aanvraag deelt, kunt u kandidaten voorstellen.",
  "clientBridge.title": "Uitzendbureaus",
  "clientBridge.invitesIntro": "Bureaus die u uitnodigen om samen te werken:",
  "clientBridge.none": "Er wacht geen uitnodiging van een bureau en er is niets meer te delen. Beheer partners op de partnerpagina.",
  "clientBridge.shareIntro": "Behoeften die u met een gekoppeld bureau kunt delen:",
  "clientBridge.accept": "Accepteren",
  "clientBridge.decline": "Afwijzen",
  "clientBridge.share": "Delen",
  "clientBridge.accepted": "Verbonden. U kunt nu behoeften met dit bureau delen en zijn kandidaten ontvangen.",
  "clientBridge.declined": "Afgewezen. Het bureau ziet uw beslissing.",
  "clientBridge.shared": "Gedeeld. Het bureau ziet deze behoefte en kan er kandidaten voor voorstellen.",
  "review.title": "Items om te bevestigen",
  "review.approve": "Goedkeuren",
  "review.requestChanges": "Wijzigingen vragen",
  "review.reject": "Afwijzen",
  "review.noteApprove": "Notitie (optioneel)",
  "review.noteChanges": "Wat moet er worden gewijzigd?",
  "review.noteReject": "Reden voor afwijzing",
  "review.empty": "Momenteel niets te beoordelen",
  "review.confirm": "Bevestigen",
  "review.cancel": "Annuleren",
};

const de: Catalogue = {
  "app.name": "LabourMarket.ai",

  "nav.today": "Heute",
  "nav.journal": "Arbeitstagebuch",
  "nav.profile": "Profil",
  "nav.settings": "Einstellungen",

  "auth.checking": "Wir prüfen Ihre Sitzung…",
  "auth.signIn.title": "Anmelden",
  "auth.signIn.email": "E-Mail",
  "auth.signIn.password": "Passwort",
  "auth.signIn.submit": "Anmelden",
  "auth.signIn.toRegister": "Konto erstellen",
  "auth.register.title": "Konto erstellen",
  "auth.register.submit": "Konto erstellen",
  "auth.register.toSignIn": "Ich habe bereits ein Konto",
  "auth.signIn.forgot": "Passwort vergessen?",
  "auth.register.legal":
    "Mit dem Erstellen eines Kontos akzeptieren Sie die Nutzungsbedingungen und die Datenschutzerklärung.",
  "auth.error.rejected": "Diese E-Mail und dieses Passwort passen nicht zusammen.",
  "auth.error.unreachable":
    "Wir konnten den Server nicht erreichen und wissen daher nicht, ob die Angaben stimmen. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.",
  "auth.error.confirmationRequired":
    "Ihr Konto wurde erstellt. Bestätigen Sie den Link in Ihrer E-Mail und melden Sie sich dann an.",
  "auth.error.notConfigured":
    "Diese Version hat keine Serverkonfiguration und kann daher niemanden anmelden.",
  "auth.signOut": "Abmelden",

  "account.title": "Datenschutz und Konto",
  "account.body":
    "Diese Links öffnen sich in Ihrem Browser, auf der Website. Ihre Daten anfordern oder Ihr Konto löschen lassen können Sie dort unter „Datenschutz“.",
  "account.privacy": "Datenschutz, Ihre Daten und das Löschen Ihres Kontos",
  "account.terms": "Nutzungsbedingungen",
  "account.privacyPolicy": "Datenschutzerklärung",
  "account.deletionInfo": "So funktioniert die Kontolöschung (ohne Anmeldung)",
  "account.support": "Support kontaktieren (info@labourmarket.ai)",
  "account.external": "Browser",
  "account.openFailed": "Der Link konnte auf diesem Telefon nicht geöffnet werden. Es wurde nichts geändert.",

  "session.unavailable.title": "Wir konnten Ihre Sitzung nicht prüfen",
  "session.unavailable.body":
    "Das heißt nicht, dass Sie abgemeldet sind — der sichere Speicher Ihres Telefons hat nicht geantwortet. Versuchen Sie es erneut.",
  "session.unavailable.retry": "Erneut versuchen",

  "route.notFound.title": "Diesen Bildschirm gibt es in dieser App nicht",
  "route.notFound.body":
    "Der Link, dem Sie gefolgt sind, führt hier nirgendwohin. Vielleicht gehört er zur Website, vielleicht ist er veraltet. Es wurde nichts gesendet.",
  "route.notFound.action": "Zurück zur App",

  "crash.title": "Die App ist auf einen Fehler gestoßen",
  "crash.body":
    "Das ist ein Fehler in der App selbst und nicht Ihrer, und es wurde nichts gesendet. Versuchen Sie es erneut — wenn es weiter passiert, schließen Sie die App und öffnen Sie sie neu.",

  "config.problem.title": "Diese Version ist nicht konfiguriert",
  "config.problem.body":
    "Die App kann erst starten, wenn diese Werte gesetzt sind. Es wurden keine Daten gesendet.",

  "workspace.title": "Handelt für",
  "workspace.loading": "Ihre Arbeitsbereiche werden gelesen…",
  "workspace.active": "Aktiv",
  "workspace.switching": "Wird gewechselt…",
  "workspace.failed.title": "Wir konnten Ihre Arbeitsbereiche nicht lesen",
  "workspace.failed.body":
    "Das ist ein fehlgeschlagener Lesevorgang, keine Antwort: Es bedeutet nicht, dass Sie zu keiner Organisation gehören. Versuchen Sie es gleich noch einmal.",
  "workspace.pointerUnavailable":
    "Das ist daraus abgeleitet, wo Sie dazugehören, und keine für Sie gespeicherte Wahl; ändern lässt es sich hier noch nicht.",
  "workspace.switchFailed": "Der Arbeitsbereich wurde nicht geändert. Es wurde nichts verschoben.",
  "context.loading": "Ihre Rollen werden gelesen…",
  "context.active": "Aktiv",
  "context.none": "Für dieses Konto ist noch keine Teilnahmerolle erfasst. Das haben wir gelesen — kein Fehler der App.",
  "context.title": "Sie arbeiten als",
  "context.unavailable.title": "Wir können Ihre Kontexte noch nicht anzeigen",
  "context.unavailable.body":
    "Die App kann Sie anmelden, aber noch nicht lesen, zu welchen Organisationen Sie gehören. In Ihrem Konto fehlt nichts — dieser Client kann nur noch nicht danach fragen.",
  "context.mode.worker": "Ich selbst",
  "context.mode.company": "Unternehmen",
  "context.mode.agency": "Agentur",
  "context.mode.customer": "Auftraggeber",

  "language.title": "Sprache",
  "language.preview": "Vorläufige Übersetzung",

  "domain.loading": "Wir fragen den Server…",
  "domain.retry": "Erneut versuchen",
  "domain.failedTitle": "Konnte nicht geladen werden",
  "domain.unavailable.notConnectedYet": "Noch nicht verbunden",
  "domain.unavailable.signInAgain": "Bitte melden Sie sich erneut an.",
  "domain.unavailable.offline": "Keine Verbindung. Es wurde nichts gesendet.",
  "domain.unavailable.unexpectedAnswer":
    "Der Server hat mit etwas geantwortet, das diese App nicht verstanden hat.",
  "domain.refused.no_credentials": "Bitte melden Sie sich erneut an.",
  "domain.refused.invalid_token":
    "Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.",
  "domain.refused.no_profile": "Dieses Konto hat noch kein Profil.",
  "domain.refused.not_authorized":
    "Der Server hat diese Anfrage für dieses Konto abgelehnt.",
  "domain.refused.rate_limited":
    "Der Server hat diese App gebeten, langsamer zu machen. Versuchen Sie es gleich erneut.",
  "domain.refused.capability": "Der Server hat diese Anfrage abgelehnt.",
  "domain.refused.identity_unavailable":
    "Wir konnten nicht bestätigen, wer Sie sind. Das ist keine Ablehnung — versuchen Sie es erneut.",

  "today.signedInAs": "Angemeldet als",
  "today.recentWork": "Aktuelle Arbeit",
  "today.navigation.work": "Meine Arbeit",
  "today.navigation.communication": "Nachrichten und Mitteilungen",
  "today.navigation.market": "Stellen und Möglichkeiten",
  "today.navigation.planning": "Planung und Abwesenheiten",
  "today.navigation.organization": "Organisation",
  "journal.empty": "Noch keine Einträge im Arbeitstagebuch.",
  "journal.older": "Ältere Einträge",
  "journal.newer": "Neuere Einträge",
  "journal.latest": "Neueste Einträge",
  "journal.pageEmpty": "Auf dieser Seite gibt es keine Einträge.",
  "journal.logWork": "Arbeit erfassen",
  "journal.compose.title": "Arbeit erfassen",
  "journal.compose.intro":
    "Schreiben Sie in Ihren eigenen Worten, was Sie getan haben. Ihr Arbeitstagebuch hält genau das fest.",
  "journal.compose.date": "Datum der Arbeit",
  "journal.compose.dateHint": "Jahr-Monat-Tag, zum Beispiel 2026-09-01",
  "journal.compose.today": "Heute",
  "journal.compose.yesterday": "Gestern",
  "journal.compose.notes": "Was Sie getan haben",
  "journal.compose.notesHint":
    "In Ihren eigenen Worten. Zeiten und Orte gehören ebenfalls hierher.",
  "journal.compose.site": "Baustelle oder Ort (optional)",
  "journal.compose.context": "Arbeitskontext",
  "journal.compose.contextUnnamed": "Nicht benannt",
  "journal.compose.review": "Vor dem Speichern prüfen",
  "journal.compose.previewTitle": "Prüfen Sie das, bevor es gespeichert wird",
  "journal.compose.previewNothingSaved":
    "Es wurde noch nichts gespeichert. Genau das wird erfasst.",
  "journal.compose.save": "In mein Arbeitstagebuch speichern",
  "journal.compose.edit": "Etwas ändern",
  "journal.compose.chooseContext": "Zu welcher Arbeit gehört das?",
  "journal.compose.chooseContextBody":
    "Dieser Eintrag könnte zu mehr als einem Ihrer Arbeitskontexte gehören, deshalb wurde nichts vorbereitet und nichts gespeichert. Wählen Sie einen aus.",
  "journal.compose.savedTitle": "In Ihrem Arbeitstagebuch gespeichert",
  "journal.compose.savedBody":
    "Das ist jetzt ein erfasster Eintrag. Genau das hat der Server gespeichert.",
  "journal.compose.another": "Noch einen erfassen",
  "journal.compose.backToJournal": "Zurück zum Tagebuch",
  "journal.compose.checkThis": "Bitte zuerst prüfen",
  "journal.compose.invalidDate":
    "Schreiben Sie das Datum als Jahr-Monat-Tag, zum Beispiel 2026-09-01. Es wurde nichts gesendet.",
  "journal.compose.futureDate":
    "Das Arbeitsdatum kann nicht in der Zukunft liegen — ein Journaleintrag hält bereits geleistete Arbeit fest. Es wurde nichts gesendet.",
  "journal.compose.notesRequired":
    "Schreiben Sie vor dem Speichern, was Sie getan haben. Es wurde nichts gesendet.",
  "journal.compose.draftFailedTitle":
    "Wir konnten diesen Eintrag nicht vorbereiten",
  "journal.compose.saveFailedTitle":
    "Wir konnten diesen Eintrag nicht speichern",
  "journal.compose.staleDraft":
    "Nicht gespeichert: Ihr Tagebuch hat sich geändert, nachdem dies vorbereitet wurde, deshalb ist die Prüfung veraltet. Prüfen Sie es erneut.",
  "journal.compose.noContext":
    "Dieses Konto hat keinen aktiven Arbeitskontext, deshalb hat ein Eintrag keinen Ort. Geben Sie zuerst auf der Website an, wo Sie arbeiten, und erfassen Sie Arbeit dann hier.",
  "journal.compose.unsureSaved":
    "Die Verbindung brach ab, nachdem dies gesendet wurde, deshalb wissen wir nicht, ob es angekommen ist. Öffnen Sie Ihr Arbeitstagebuch und prüfen Sie es, bevor Sie es erneut schreiben. Ein erneuter Versuch kann keinen doppelten Eintrag erzeugen.",
  "journal.compose.skillsAdded": "Neu erfasste Fähigkeiten",
  "journal.compose.skillsStrengthened": "Fähigkeiten mit neuem Nachweis",
  "journal.compose.skillsClaims": "Aus Ihren Worten notierte Fähigkeiten",
  "journal.compose.skillsReview": "Wartet auf Ihre Prüfung",
  "journal.compose.noCvChange":
    "Aus diesem Eintrag wurde Ihrem Living CV nichts Neues hinzugefügt.",
  "journal.compose.skillsPartial":
    "Ein Teil der Living-CV-Aktualisierung wurde nicht abgeschlossen. Der Eintrag selbst ist gespeichert.",
  "journal.compose.skillsFailed":
    "Die Living-CV-Aktualisierung lief diesmal nicht. Der Eintrag selbst ist gespeichert.",
  "journal.compose.reviewOnWeb":
    "Was auf Prüfung wartet, wird auf der Website bestätigt.",
  "profile.skillsEmpty": "Noch keine Fähigkeiten erfasst.",
  "journal.correct.action":
    "Diesen Eintrag korrigieren",
  "journal.correct.title":
    "Eintrag korrigieren",
  "journal.correct.intro":
    "Ändern Sie, was nicht stimmt – den Text, den Tag oder den Ort. Die vorige Fassung bleibt in Ihrem Verlauf; Ihre Summen zählen die korrigierte.",
  "journal.correct.nothingChanged":
    "Noch nichts geändert. Bearbeiten Sie zuerst den Text, den Tag oder den Ort.",
  "journal.correct.previewTitle":
    "Korrektur vor dem Speichern prüfen",
  "journal.correct.before":
    "Jetzt",
  "journal.correct.after":
    "Nach der Korrektur",
  "journal.correct.hours":
    "Stunden",
  "journal.correct.output":
    "Leistung",
  "journal.correct.wasConfirmed":
    "Eine Führungskraft hat diesen Eintrag bestätigt. Die Bestätigung bleibt bei der vorigen Fassung; die korrigierte Fassung wird als noch nicht bestätigt gespeichert.",
  "journal.correct.save":
    "Korrektur speichern",
  "journal.correct.savedTitle":
    "Korrektur gespeichert",
  "journal.correct.savedBody":
    "Ihr Arbeitsjournal und Ihre Summen zeigen jetzt die korrigierte Fassung.",
  "journal.correct.savedConfirmedBody":
    "Die korrigierte Fassung ist gespeichert und wartet auf die Bestätigung einer Führungskraft; die zuvor bestätigte Fassung bleibt in Ihrem Verlauf.",
  "journal.correct.draftFailedTitle":
    "Diese Korrektur konnte nicht vorbereitet werden",
  "journal.correct.saveFailedTitle":
    "Diese Korrektur konnte nicht gespeichert werden",
  "journal.correct.unsureSaved":
    "Die Korrektur wurde gesendet, aber es kam keine Antwort, daher wissen wir nicht, ob sie gespeichert wurde. Ein erneuter Versuch ist sicher: Eine bereits gespeicherte Korrektur wird abgelehnt, nie doppelt gespeichert.",
  "journal.correct.staleDraft":
    "Nicht gespeichert: Ihr Journal hat sich geändert, nachdem die Korrektur vorbereitet wurde. Bitte erneut prüfen.",
  "journal.correct.superseded":
    "Dieser Eintrag wurde bereits korrigiert oder entfernt. Öffnen Sie das Journal erneut und korrigieren Sie die aktuelle Fassung.",
  "journal.correct.notFound":
    "Dieser Eintrag ist nicht unter Ihren neuesten Journaleinträgen. Vielleicht wurde er bereits korrigiert.",
  "journal.correct.conflict":
    "Der neue Text nennt eine Dauer für den ganzen Eintrag, der Eintrag enthält aber auch eine Leistungsmenge, und beide brauchen dasselbe Feld. Geben Sie die Zeit je Tätigkeit an oder korrigieren Sie den Eintrag auf der Website.",
  "journal.correct.missingTitle":
    "Dieser Eintrag kann hier nicht korrigiert werden",
  "today.openMessages":
    "Nachrichten",
  "messages.title":
    "Nachrichten",
  "messages.conversation":
    "Unterhaltung",
  "messages.intro":
    "Ihre Unterhaltungen in LabourMarket.ai. Nachrichten bleiben in der App – nichts wird per E-Mail oder SMS versendet. Neue Nachrichten erscheinen, wenn Sie diese Seite öffnen.",
  "messages.none":
    "Sie haben noch keine Unterhaltungen.",
  "messages.untitled":
    "Unterhaltung",
  "messages.threadEmpty":
    "In dieser Unterhaltung gibt es noch keine Nachrichten.",
  "messages.fromMe":
    "Sie",
  "messages.fromThem":
    "Gegenüber",
  "messages.replyLabel":
    "Ihre Antwort",
  "messages.review":
    "Vor dem Senden prüfen",
  "messages.emptyBody":
    "Schreiben Sie zuerst eine Nachricht.",
  "messages.previewTitle":
    "Vor dem Senden prüfen",
  "messages.previewNothingSent":
    "Noch wurde nichts gesendet. Genau diesen Text sieht die andere Person.",
  "messages.send":
    "Senden",
  "messages.sentTitle":
    "Gesendet",
  "messages.sentBody":
    "Ihre Nachricht ist in der Unterhaltung.",
  "messages.sentUnverified":
    "Der Server hat Ihre Nachricht angenommen, aber beim Zurücklesen stimmte sie nicht überein. Öffnen Sie die Unterhaltung erneut, um sie zu prüfen.",
  "messages.writeAnother":
    "Weitere Nachricht schreiben",
  "messages.draftFailedTitle":
    "Diese Nachricht konnte nicht vorbereitet werden",
  "messages.sendFailedTitle":
    "Diese Nachricht konnte nicht gesendet werden",
  "messages.unsureSent":
    "Die Nachricht wurde gesendet, aber es kam keine Antwort, daher wissen wir nicht, ob sie angekommen ist. Öffnen Sie die Unterhaltung erneut, bevor Sie sie noch einmal senden.",
  "messages.staleDraft":
    "Nicht gesendet: Nachdem Sie Ihre Antwort vorbereitet haben, kam eine neue Nachricht in diese Unterhaltung. Lesen Sie sie und prüfen Sie Ihre Antwort erneut.",
  "messages.notFound":
    "Diese Unterhaltung gehört nicht Ihnen oder existiert nicht mehr.",
  "messages.noPermission":
    "Sie dürfen in dieser Unterhaltung nicht schreiben.",
  "today.openNotifications":
    "Benachrichtigungen",
  "notifications.title":
    "Benachrichtigungen",
  "notifications.intro":
    "Was in Ihrer Arbeit passiert ist, neueste zuerst. Beim Öffnen wird eine Benachrichtigung als gelesen markiert. Benachrichtigungen werden nicht auf Ihr Telefon gepusht – sie erscheinen hier, wenn Sie diese Seite öffnen.",
  "notifications.none":
    "Sie haben keine Benachrichtigungen.",
  "notifications.unread":
    "Neu",
  "notifications.markAll":
    "Alle als gelesen markieren",
  "notifications.markFailedTitle":
    "Konnte nicht als gelesen markiert werden",
  "notifications.type.unknown":
    "Eine Benachrichtigung",
  "notifications.type.event_absence_approved":
    "Ihre Abwesenheit wurde genehmigt",
  "notifications.type.event_absence_rejected":
    "Ihre Abwesenheit wurde abgelehnt",
  "notifications.type.event_absence_requested":
    "Für Sie wurde eine Abwesenheit eingetragen",
  "notifications.type.event_booking_accepted":
    "Ihr Buchungsvorschlag wurde angenommen",
  "notifications.type.event_booking_declined":
    "Ihr Buchungsvorschlag wurde abgelehnt",
  "notifications.type.event_booking_proposed":
    "Sie haben einen Buchungsvorschlag erhalten",
  "notifications.type.event_booking_withdrawn":
    "Der Buchungsvorschlag wurde zurückgezogen",
  "notifications.type.event_demand_interest_expressed":
    "Eine Arbeitskraft hat Interesse an Ihrem Bedarf bekundet",
  "notifications.type.event_demand_interest_reviewed":
    "Ein Unternehmen hat Ihr Interesse als geprüft markiert",
  "notifications.type.event_document_ack_assigned":
    "Sie wurden gebeten zu bestätigen, dass Sie ein Dokument gelesen haben.",
  "notifications.type.event_document_ack_completed":
    "Ein von Ihnen zur Bestätigung gesendetes Dokument wurde bestätigt.",
  "notifications.type.event_document_expiring":
    "Die Gültigkeit eines Dokuments endet bald.",
  "notifications.type.event_engagement_created":
    "Ein neues Engagement wurde erstellt",
  "notifications.type.event_engagement_ended":
    "Das Arbeitsverhältnis wurde beendet",
  "notifications.type.event_history_link_offered":
    "Eine Organisation bietet an, Ihre erfasste Arbeitshistorie mit Ihrem Konto zu verbinden",
  "notifications.type.event_invitation_accepted":
    "Jemand hat Ihre Einladung angenommen",
  "notifications.type.event_job_alert":
    "Eine neue Stelle passt zu Ihrer Suche",
  "notifications.type.event_journal_review_decided":
    "Ihr Journaleintrag wurde geprüft",
  "notifications.type.event_journal_review_decided_approved":
    "Ihr Journaleintrag wurde bestätigt",
  "notifications.type.event_journal_review_decided_changes_requested":
    "Für Ihren Journaleintrag wurden Änderungen angefordert",
  "notifications.type.event_journal_review_decided_rejected":
    "Ihr Journaleintrag wurde abgelehnt",
  "notifications.type.event_message_received":
    "Sie haben eine neue Nachricht",
  "notifications.type.event_saved_search_match":
    "Eine gespeicherte Suche hat neue Ergebnisse",
  "notifications.type.event_weekly_digest":
    "Ihre wöchentliche Übersicht zu Arbeit und Chancen ist bereit",
  "notifications.type.event_weekly_digest_journal":
    "Die Wochenübersicht Ihres Arbeitsjournals ist fertig",
  "notifications.type.event_weekly_digest_profile_completion":
    "Damit wir Ihnen passende Jobs zeigen können, bestätigen Sie, welche Arbeit Sie machen",
  "notifications.type.event_work_task_assigned":
    "Ihnen wurde eine Aufgabe zugewiesen",
  "notifications.type.event_workflow_decided":
    "Über Ihre Freigabeanfrage wurde entschieden",
  "notifications.type.event_workflow_delegated":
    "Eine Freigaberunde wurde an Sie übergeben",
  "notifications.type.event_workflow_escalated":
    "Eine Freigaberunde hat ihre Frist überschritten",
  "notifications.type.event_workflow_step_pending":
    "Eine Freigabeanfrage wartet auf Ihre Entscheidung",
  "today.openCalendar": "Mein Kalender",
  "calendar.title": "Mein Kalender",
  "calendar.openOnWeb": "Den ganzen Kalender auf der Website öffnen",
  "today.openProjects":
    "Meine Projekte",
  "projects.title":
    "Meine Projekte",
  "projects.detailTitle":
    "Projekt",
  "projects.none":
    "Sie sind keinem Projekt zugewiesen.",
  "projects.active":
    "Aktiv",
  "projects.ended":
    "Beendet",
  "projects.asksCount":
    "Noch von Ihnen benötigt",
  "projects.moreOnWeb":
    "Hier werden nur Ihre ersten Projekte angezeigt. Die Website zeigt alle.",
  "projects.notFound":
    "Dieses Projekt gehört nicht zu Ihren oder ist nicht unter den hier gezeigten Projekten.",
  "projects.asksTitle":
    "Noch von Ihnen benötigt",
  "projects.asksShownOf":
    "Hier angezeigt / insgesamt noch offen – die vollständige Liste finden Sie auf der Website",
  "projects.asksUnavailable":
    "Was noch von Ihnen benötigt wird, konnte gerade nicht gelesen werden. Versuchen Sie es erneut oder öffnen Sie das Projekt auf der Website.",
  "projects.asksNotRead":
    "Dieser Einsatz ist beendet. Was dabei von Ihnen verlangt wurde, steht auf der Projektseite der Website.",
  "projects.asksIncomplete":
    "In Ihren Projekten ist mehr offen, als die App anzeigen kann; der Teil dieses Projekts wird daher möglicherweise nicht gezeigt. Die vollständige Liste steht auf der Projektseite der Website.",
  "projects.asksNone":
    "Für Sie ist in diesem Projekt nichts offen.",
  "projects.ask.needed":
    "Benötigt",
  "projects.ask.missing":
    "Fehlt",
  "projects.ask.rejected":
    "Abgelehnt – ein neues wird benötigt",
  "projects.ask.expired":
    "Abgelaufen",
  "projects.instructionTitle":
    "Letzte Anweisung",
  "projects.answerInstruction":
    "In Nachrichten antworten",
  "projects.webDetail":
    "Die vollständige Projektseite – Phasen, Dokumente und Team – finden Sie auf der Website.",
  "messages.threadNotShown":
    "Das Gespräch wird noch nicht angezeigt. Warten Sie, bis es geladen ist, lesen Sie es und prüfen Sie dann Ihre Antwort.",
  "messages.newBeforeReview":
    "In diesem Gespräch ist eine neue Nachricht eingegangen. Sie wird jetzt oben angezeigt – lesen Sie sie und prüfen Sie Ihre Antwort erneut.",
  "profile.noWorkerProfile": "Dieses Konto hat noch kein Arbeiterprofil.",
  "profile.figuresTitle": "Fähigkeiten mit Ihren erfassten Stunden",
  "profile.groupManagerConfirmed": "Von einer Führungskraft bestätigt",
  "profile.groupJournalBacked": "Durch Ihr Arbeitstagebuch belegt",
  "profile.groupDeclared": "Von Ihnen angegeben",
  "profile.figuresUnavailable":
    "Stunden, Anteil und Einträge konnten diesmal nicht gelesen werden. Die Fähigkeiten unten sind weiterhin Ihre erfassten Fähigkeiten — nichts wird als 0 gezeigt.",
  "profile.figuresLegend":
    "Stunden · Anteil an den einer Fähigkeit zugeordneten Stunden · Einträge, gesamt. Dieselben Zahlen wie auf der Website.",
  "profile.figuresNotRead": "Zahlen konnten nicht gelesen werden",
  "profile.noFigures": "keine erfassten Stunden",
  "profile.involvedUnattributed": "beteiligt; Zeit nicht allein dieser Fähigkeit zugeordnet",
  "profile.hoursShort": "Std.",
  "profile.entriesLabel": "Einträge",
  "profile.selfStatedMissing":
    "Fähigkeiten, die Sie in eigenen Worten notiert haben, erreichen diesen Bildschirm noch nicht; die Website zeigt sie bei Ihren Fähigkeiten.",
  "profile.openJournal": "Arbeitstagebuch öffnen",
  "cv.workTitle": "Berufserfahrung",
  "cv.workEmpty": "Noch keine Berufserfahrung.",
  "cv.workUntitled": "Arbeit",
  "cv.now": "heute",
  "cv.addWork": "Arbeit hinzufügen",
  "cv.languagesTitle": "Sprachen",
  "cv.languagesEmpty": "Noch keine Sprachen.",
  "cv.levelNative": "Muttersprache",
  "cv.addLanguage": "Sprache hinzufügen",
  "cv.save": "Speichern",
  "cv.cancel": "Zurück",
  "cv.saveFailedTitle": "Wir konnten das nicht speichern",
  "cv.work.title": "Arbeit hinzufügen",
  "cv.work.titleLabel": "Was war die Arbeit?",
  "cv.work.startLabel": "Startjahr",
  "cv.work.endLabel": "Endjahr",
  "cv.work.ongoing": "Ich arbeite hier noch",
  "cv.work.titleRequired": "Schreiben Sie, was die Arbeit war, mindestens 3 Zeichen. Es wurde nichts gespeichert.",
  "cv.work.yearInvalid": "Geben Sie das Startjahr vierstellig ein. Es wurde nichts gespeichert.",
  "cv.work.endInvalid": "Geben Sie ein Endjahr ein, nicht vor dem Startjahr, oder markieren Sie, dass Sie hier noch arbeiten. Es wurde nichts gespeichert.",
  "cv.language.title": "Sprache hinzufügen",
  "cv.language.languageLabel": "Sprache",
  "cv.language.levelLabel": "Niveau",
  "cv.language.chooseBoth": "Wählen Sie eine Sprache und ein Niveau. Es wurde nichts gespeichert.",
  "cv.educationTitle": "Ausbildung",
  "cv.educationEmpty": "Noch keine Ausbildung.",
  "cv.addEducation": "Ausbildung hinzufügen",
  "cv.education.title": "Ausbildung hinzufügen",
  "cv.education.institutionLabel": "Schule oder Einrichtung",
  "cv.education.programLabel": "Studiengang oder Fachrichtung",
  "cv.education.typeLabel": "Art",
  "cv.education.ongoing": "Ich lerne hier noch",
  "cv.education.institutionRequired": "Geben Sie den Namen der Schule oder Einrichtung ein, mindestens 2 Zeichen. Es wurde nichts gespeichert.",
  "cv.education.typeRequired": "Wählen Sie die Art der Ausbildung. Es wurde nichts gespeichert.",
  "cv.education.yearsInvalid": "Geben Sie Jahre vierstellig ein, das Ende nicht vor dem Beginn. Es wurde nichts gespeichert.",
  "today.openCandidates": "Kandidaten finden",
  "candidates.title": "Kandidaten finden",
  "candidates.noNeeds": "Noch keine offenen Bedarfe.",
  "candidates.untitledNeed": "Bedarf",
  "candidates.interested": "Interessiert",
  "candidates.shortlisted": "Auf der Shortlist",
  "candidates.open": "Kandidaten anzeigen",
  "candidates.allNeeds": "Alle Bedarfe",
  "candidates.found": "Kandidaten",
  "candidates.none": "Noch keine Kandidaten für diesen Bedarf.",
  "candidates.onShortlist": "Auf der Shortlist",
  "candidates.confirmTitle": "Zur Shortlist hinzufügen?",
  "candidates.confirmBody": "Nur Ihre Organisation sieht ihre Shortlist. Der Person wird nichts gesendet.",
  "candidates.confirm": "Hinzufügen",
  "candidates.shortlist": "Auf die Shortlist",
  "candidates.notStructured": "Für diesen Bedarf gibt es noch nichts zum Abgleichen. Fügen Sie auf der Website die Art der Arbeit oder die Fähigkeiten hinzu.",
  "booking.propose": "Buchung vorschlagen",
  "booking.cannotContact": "Kontakt ist noch nicht möglich.",
  "booking.startLabel": "Startdatum",
  "booking.endLabel": "Enddatum",
  "booking.noteLabel": "Notiz an die Person",
  "booking.review": "Prüfen",
  "booking.dateInvalid": "Geben Sie Daten als JJJJ-MM-TT ein, das Ende nicht vor dem Beginn. Es wurde nichts gesendet.",
  "booking.confirmTitle": "Diesen Buchungsvorschlag senden?",
  "booking.confirmBody": "Die Person sieht ihn bei ihren Angeboten und antwortet dort.",
  "booking.confirm": "Senden",
  "booking.sent": "Vorschlag gesendet.",
  "booking.failedTitle": "Wir konnten diesen Vorschlag nicht senden",
  "needs.close": "Bedarf schließen",
  "needs.reopen": "Bedarf wieder öffnen",
  "needs.closeTitle": "Diesen Bedarf schließen?",
  "needs.closeBody": "Er verschwindet von der Stellenwand. Kandidaten und Shortlist bleiben erhalten.",
  "needs.reopenTitle": "Diesen Bedarf wieder öffnen?",
  "needs.reopenBody": "Er kehrt auf die Stellenwand zurück.",
  "needs.closedLabel": "Geschlossen",
  "candidates.match.strong": "Starke Eignung",
  "candidates.match.possible": "Mögliche Eignung",
  "candidates.match.weak": "Schwache Eignung",
  "candidates.match.insufficient_data": "Nicht genug Daten",
  "cv.educationType.primary": "Grundschule",
  "cv.educationType.secondary": "Sekundarschule",
  "cv.educationType.vocational": "Berufsausbildung",
  "cv.educationType.college": "Fachhochschule",
  "cv.educationType.university_bachelor": "Universität (Bachelor)",
  "cv.educationType.university_master": "Universität (Master)",
  "cv.educationType.doctorate": "Promotion",
  "cv.educationType.course_certificate": "Kurs / Zertifikat",
  "cv.educationType.other": "Sonstiges",
  "journal.openProfile": "Was diese Einträge ergeben — in Ihrem Profil",

  "today.figuresTitle": "Ihre Arbeit in Zahlen",
  "today.periodToday": "Heute",
  "today.periodWeek": "Letzte 7 Tage",
  "today.hoursLabel": "Stunden",
  "today.daysUnitLabel": "in Tagen erfasst",
  "today.entriesLabel": "Einträge",
  "today.daysLabel": "Tage",
  "today.confirmedLabel": "Von einer Führungskraft bestätigt, Std.",
  "today.periodEmpty": "In diesem Zeitfenster nichts erfasst.",
  "today.periodMissing": "Der Server hat für dieses Zeitfenster keine Zahl gesendet.",
  "today.dominantTitle": "Größter Anteil Ihrer Stunden, letzte 7 Tage",
  "today.dominantShare": "der einer Fähigkeit zugeordneten Stunden",
  "today.dominantNone":
    "In den letzten 7 Tagen wurden keiner einzelnen Fähigkeit Stunden zugeordnet.",
  "today.coverageTruncated":
    "Diese Zahlen beruhen auf den zuletzt gelesenen Einträgen — ältere Einträge sind nicht enthalten.",
  "today.figuresScope":
    "Aus Ihren eigenen Arbeitstagebuch-Einträgen, nach derselben Regel wie die Website. Kalendertage enden heute (UTC).",
  "today.openJournal": "Arbeitstagebuch öffnen",
  "today.openProfile": "Profil und Fähigkeiten öffnen",
  "today.openNeed": "Einen Personalbedarf melden",
  "need.title": "Bedarf melden",
  "need.intro": "Ein Personalbedarf für die Organisation, für die Sie handeln. Sie prüfen ihn vor dem Anlegen; Arbeitskräfte, die ihn sehen dürfen, finden ihn auf ihrem Board.",
  "need.descriptionLabel": "Was brauchen Sie?",
  "need.descriptionHint": "In Ihren eigenen Worten — die Arbeit, wann, wie viele Personen.",
  "need.roleLabel": "Rolle",
  "need.locationLabel": "Ort",
  "need.teamSizeLabel": "Wie viele Personen",
  "need.teamSizeHint": "Eine ganze Zahl",
  "need.urgencyLabel": "Wie dringend",
  "need.urgency.flexible": "Flexibel",
  "need.urgency.this_week": "Diese Woche",
  "need.urgency.urgent": "Dringend",
  "need.descriptionRequired": "Schreiben Sie wenigstens ein paar Worte dazu, was Sie brauchen. Es wurde nichts gesendet.",
  "need.teamSizeInvalid": "Die Personenzahl muss eine ganze Zahl ab 1 sein. Es wurde nichts gesendet.",
  "need.review": "Vor dem Anlegen prüfen",
  "need.cancel": "Zurück",
  "need.previewTitle": "Prüfen Sie, bevor Sie es anlegen",
  "need.previewBody": "Es wurde noch nichts angelegt.",
  "need.actingFor": "Für",
  "need.confirm": "Bedarf anlegen",
  "need.edit": "Bearbeiten",
  "need.sentTitle": "Angelegt",
  "need.sentBody": "Der Bedarf ist jetzt für die Organisation offen. Sie können ihn auf der Website verfolgen.",
  "need.done": "Zurück zu Heute",
  "need.overLimit": "Diese Organisation hat die Grenze aktiver Positionen ihres Plans erreicht. Es wurde nichts angelegt — schließen Sie einen Bedarf oder ändern Sie den Plan auf der Website.",
  "need.draftFailedTitle": "Wir konnten diesen Bedarf nicht vorbereiten",
  "need.sendFailedTitle": "Wir konnten diesen Bedarf nicht anlegen",
  "today.openJobs": "Offene Stellen durchsuchen",
  "jobs.title": "Stellen",
  "jobs.intro": "Die öffentliche Stellenbörse — dieselben Anzeigen wie auf der Website. Arbeitgeber und Bewerbungsweg öffnen sich auf der Webseite in Ihrem Namen.",
  "jobs.queryLabel": "Suche",
  "jobs.queryHint": "Ein Beruf oder ein Wort aus dem Titel, in jeder Sprache",
  "jobs.search": "Stellen suchen",
  "jobs.total": "Stellen",
  "jobs.page": "Seite",
  "jobs.none": "Zu dieser Suche gibt es derzeit keine Stellen.",
  "jobs.prev": "Vorherige Seite",
  "jobs.next": "Nächste Seite",
  "jobs.openWeb": "Vollständige Anzeige öffnen",
  "jobs.positions": "Stellen",
  "jobs.compensation": "Vergütung",
  "jobs.published": "Veröffentlicht",
  "jobs.untitled": "Stelle",
  "jobs.notProvisioned": "Die Stellenbörse ist in dieser Umgebung nicht aktiviert.",
  "jobs.unavailable": "Die Stellenbörse hat nicht rechtzeitig geantwortet. Das heißt nicht, dass es keine Stellen gibt — versuchen Sie es erneut.",
  "jobs.linkedNotFound": "Diese Stelle ist nicht mehr auf der Börse (möglicherweise geschlossen).",
  "today.openOpportunities": "Bedarfe, die Ihnen offenstehen",
  "today.openAvailability": "Wer aus Ihrem Team ist frei",
  "opportunities.title": "Möglichkeiten",
  "opportunities.intro": "Bedarfe, die Sie gerade sehen können. Interesse zu bekunden zeigt es dem Eigentümer des Bedarfs in seiner eigenen Ansicht — nichts verlässt die Plattform.",
  "opportunities.noneVisible": "Derzeit ist für Sie kein Bedarf sichtbar. Sobald eine mit Ihnen verbundene Organisation einen öffnet, erscheint er hier.",
  "opportunities.express": "Ich bin interessiert",
  "opportunities.noteLabel": "Eine Nachricht an sie (optional)",
  "opportunities.noteHint": "Ein Satz dazu, warum oder wann — sie lesen ihn so, wie er geschrieben ist.",
  "opportunities.draft": "Vor dem Senden prüfen",
  "opportunities.previewTitle": "Prüfen Sie, bevor Sie senden",
  "opportunities.previewBody": "Es wurde noch nichts gesendet.",
  "opportunities.alreadyExpressed": "Sie haben für diesen Bedarf bereits Interesse bekundet; erneutes Senden aktualisiert es.",
  "today.openOffers": "Angebote und Einladungen für Sie",
  "offers.title": "Angebote",
  "offers.reviewNotice": "Wenn Sie annehmen, kann eine Führungskraft von {organization} die Arbeit lesen, die Sie für sie erfassen, und sie abzeichnen. Bis dahin bleibt es Ihr eigener Eintrag.",
  "offers.as": "Als",
  "offers.relationship.collaborator": "Mitwirkender",
  "offers.relationship.consultant": "Berater",
  "offers.relationship.employee": "Angestellter",
  "offers.relationship.freelancer": "Freiberufler",
  "offers.relationship.manager": "Manager",
  "offers.relationship.owner": "Inhaber",
  "offers.relationship.student": "Student",
  "offers.relationship.unemployed": "Arbeitslos",
  "offers.relationship.volunteer": "Freiwilliger",
  "offers.relationship.intern": "Praktikant/in",
  "offers.relationship.external_manager": "Externer Vorgesetzter (Auftraggeber)",
  "offers.relationship.other": "Andere Beziehung",
  "offers.intro": "Arbeitsangebote und Einladungen an Sie. Nichts ändert sich, bis Sie Ihre Antwort bestätigen.",
  "offers.bookingsHeading": "Arbeitsangebote",
  "offers.invitationsHeading": "Einladungen",
  "offers.noBookings": "Keine Arbeitsangebote warten auf Ihre Antwort.",
  "offers.noInvitations": "Keine Einladungen warten auf Ihre Antwort.",
  "offers.untitledBooking": "Arbeitsangebot",
  "offers.untitledInvitation": "Einladung",
  "offers.from": "Von",
  "offers.dates": "Zeitraum",
  "offers.answerBy": "Antworten bis",
  "offers.termsChanged": "Das Unternehmen hat die Bedingungen geändert. Sie hatten zugestimmt: {previous}. Entscheiden Sie neu über die neuen Daten.",
  "offers.accept": "Annehmen",
  "offers.decline": "Ablehnen",
  "offers.previewAcceptBooking": "Dieses Arbeitsangebot annehmen?",
  "offers.previewDeclineBooking": "Dieses Arbeitsangebot ablehnen?",
  "offers.previewAcceptInvitation": "Diese Einladung annehmen?",
  "offers.previewBody": "Das ist eine echte Antwort: Die andere Seite sieht sie. Noch wurde nichts gesendet.",
  "offers.confirm": "Antwort bestätigen",
  "offers.cancel": "Zurück",
  "offers.doneTitle": "Ihre Antwort ist erfasst",
  "offers.doneBody": "Die andere Seite sieht sie jetzt.",
  "offers.backToList": "Zurück zu den Angeboten",
  "offers.prepareFailedTitle": "Diese Antwort konnte nicht vorbereitet werden",
  "offers.confirmFailedTitle": "Ihre Antwort wurde nicht erfasst",
  "offers.clash": "Dieser Zeitraum überschneidet sich mit bereits angenommener Arbeit. Öffnen Sie das Angebot auf der Website, um die Überschneidung zu sehen und dort zu entscheiden.",
  "offers.changed": "Dieses Angebot hat sich geändert oder wurde bereits beantwortet. Gehen Sie zurück, um die aktuelle Liste zu sehen.",
  "opportunities.confirm": "Senden",
  "opportunities.cancel": "Zurück",
  "opportunities.sentTitle": "Gesendet",
  "opportunities.sentBody": "Der Eigentümer dieses Bedarfs sieht Ihr Interesse jetzt in seiner eigenen Ansicht.",
  "opportunities.sentStatus": "Status",
  "opportunities.another": "Zurück zur Liste",
  "opportunities.notVisible": "Dieser Bedarf ist für Sie nicht mehr sichtbar (möglicherweise geschlossen).",
  "opportunities.draftFailedTitle": "Wir konnten das nicht vorbereiten",
  "opportunities.sendFailedTitle": "Wir konnten das nicht senden",
  "availability.title": "Wer ist frei",
  "availability.intro": "Ihr aktives Team für die nächsten 7 Tage. Zugesagt heißt nicht nicht verfügbar: eine Überschneidung ist eine Warnung, keine Ablehnung.",
  "availability.actingFor": "Handelnd für",
  "availability.window": "Zeitraum",
  "availability.rosterTotal": "Teammitglieder",
  "availability.state.free": "frei",
  "availability.state.committed": "zugesagt",
  "availability.state.unavailable": "nicht verfügbar",
  "availability.notFreeUntil": "nicht frei bis",
  "availability.committedTo": "zugesagt für",
  "availability.overridable": "eine befugte Person kann anders entscheiden",
  "availability.sourcesPartial": "Nicht jede Quelle hat geantwortet: Abwesenheiten oder Zusagen konnten nicht gelesen werden, daher wird hier niemand mit Sicherheit als frei gemeldet.",
  "availability.personalWorkspace": "Sie sind in Ihrem persönlichen Bereich. Wechseln Sie in den Einstellungen zu einem Organisationsbereich, um dessen Team zu sehen.",
  "availability.noOrganization": "Dieses Konto gehört zu keiner Organisation, daher gibt es kein Team, über das berichtet werden kann.",
  "availability.noRoster": "Diese Organisation hat keine aktiven Teammitglieder, daher gibt es niemanden, über den berichtet werden kann.",
  "availability.noCompanyContext": "Dieser Bereich kann nicht als Arbeitgeber handeln, daher gibt es kein Team, über das berichtet werden kann.",
  "agencyOffers.title": "Agenturangebote",
  "agencyOffers.none": "Für Ihren offenen Bedarf hat noch niemand Kandidaten, ein Team oder ein Unternehmen angeboten.",
  "agencyOffers.candidatesIntro": "Von Agenturen vorgeschlagene Kandidaten für Ihre Bedarfe:",
  "agencyOffers.teamsIntro": "Teams und Unternehmen, die sich für Ihren Bedarf angeboten haben:",
  "agencyOffers.candidatesUnavailable": "Die von Agenturen vorgeschlagenen Kandidaten konnten gerade nicht vollständig gelesen werden.",
  "agencyOffers.teamsUnavailable": "Die Angebote von Brigaden und Firmen konnten gerade nicht vollständig gelesen werden.",
  "agencyOffers.teamStatusAgreed": "grundsätzlich vereinbart",
  "agencyOffers.accept": "Annehmen",
  "agencyOffers.decline": "Ablehnen",
  "agencyOffers.agree": "Grundsätzlich zustimmen",
  "agencyOffers.accepted": "Angenommen. Dem Kandidaten wurde ein Buchungsvorschlag gesendet — seine Antwort sehen Sie hier.",
  "agencyOffers.declined": "Abgelehnt. Die Agentur sieht Ihre Entscheidung.",
  "agencyOffers.failed": "Die Entscheidung konnte nicht gespeichert werden — das Angebot ist vielleicht schon geschlossen. Prüfen Sie die Kandidatenliste.",
  "agencyOffers.teamAgreed": "Grundsätzlich vereinbart — noch kein unterschriebener Vertrag. Klären Sie die Bedingungen im Gespräch und weisen Sie das Team dann einem Projekt zu.",
  "agencyOffers.teamDeclined": "Abgelehnt. Das anbietende Unternehmen sieht Ihre Antwort.",
  "agencyOffers.termsByOther": "Von der anderen Seite vorgeschlagen",
  "agencyOffers.termsCapacity": "Personen",
  "agencyOffers.termsRate": "Preis",
  "agencyOffers.termsPeriod": "Zeitraum",
  "agencyOffers.termsPlace": "Arbeitsort",
  "agencyOffers.termsScope": "Leistungsumfang",
  "agencyOffers.termsConditions": "Bedingungen und Verantwortlichkeiten",
  "agencyOffers.termsAgreeNote": "Zustimmung heißt grundsätzlich vereinbart — kein unterschriebener Vertrag.",
  "agencyOffers.termsChanged": "Die andere Seite hat gerade neue Bedingungen vorgeschlagen. Prüfen Sie die neueste Version und antworten Sie dann.",
  "agencyOffers.termsAwaitOther": "Das sind Ihre eigenen Bedingungen — die andere Seite antwortet.",
  "education.title": "Programme & Kohorten",
  "education.none": "Noch keine Programme. Beginnen wir mit dem ersten.",
  "education.membersNotForRole": "Gruppenmitgliedschaft ist für Ihre Rolle nicht verfügbar. Nur Inhaber, Admin oder Leitung der Einrichtung selbst können Lernende zuordnen.",
  "education.noLearners": "Noch keine angenommenen Lernenden. Laden Sie einen Lernenden ein — zuweisen können Sie ihn nach der Annahme.",
  "education.createProgramme": "Programm anlegen",
  "education.createCohort": "Gruppe anlegen",
  "education.assignLearner": "Lernenden zuweisen",
  "education.inviteLearner": "Lernende einladen",
  "education.programmeCreated": "Programm angelegt. Sie können jetzt eine Gruppe anlegen oder Lernende einladen.",
  "education.cohortCreated": "Gruppe angelegt. Sie können Lernende zuweisen.",
  "education.assignDone": "Lernender der Gruppe zugewiesen.",
  "education.inviteDone": "Einladung gesendet. Der Lernende tritt Ihrer Einrichtung bei, sobald er annimmt.",
  "education.programmeName": "Programmname",
  "education.programmeNamePlaceholder": "z. B. Schweißerkurs",
  "education.cohortName": "Gruppenname",
  "education.cohortNamePlaceholder": "z. B. Herbst 2026",
  "education.cohortStarts": "Beginn (Datum)",
  "education.cohortEnds": "Ende (Datum)",
  "education.learnerEmail": "E-Mail des Lernenden",
  "education.learnerEmailPlaceholder": "name@mail.de",
  "education.learnerName": "Name (freiwillig)",
  "education.confirm": "Bestätigen",
  "education.invalid": "Bitte prüfen Sie Namen, E-Mail und Daten (JJJJ-MM-TT).",
  "education.notInstitution": "Programme und Gruppen sind für Bildungsanbieter.",
  "education.review": "Prüfen",
  "candidates.notFit": "Passt nicht",
  "candidates.notFitReasonTitle": "Warum passt es nicht?",
  "candidates.notFitReasonPlaceholder": "Kurze Begründung, z. B.: fehlende Erfahrung mit dieser Arbeit.",
  "candidates.notFitReasonRequired": "Für „Passt nicht“ ist eine kurze Begründung nötig.",
  "need.countryLabel": "Land, in dem gearbeitet wird",
  "need.countryPlaceholder": "z. B. Schweden oder SE",
  "need.countryRequired": "Wählen Sie das Land, in dem gearbeitet wird.",
  "agency.title": "Kandidaten vorschlagen",
  "agency.proposeTitle": "Kandidaten vorschlagen",
  "agency.notAgency": "Dieser Arbeitsbereich ist keine Personalagentur, daher gibt es hier keine Kundeneinladungen. Agenturaktionen gehören in einen Agentur-Arbeitsbereich.",
  "agency.sharedIntro": "Von Ihren Kunden geteilte Anfragen:",
  "agency.sharedNone": "Noch kein Kunde hat eine Anfrage geteilt. Sobald ein verbundener Kunde eine teilt, erscheint sie hier.",
  "agency.proposalsIntro": "Stand Ihrer Vorschläge:",
  "agency.proposalsNone": "Noch keine Vorschläge. Sobald ein Kunde einen Bedarf teilt, können Sie ein Teammitglied vorschlagen.",
  "agency.rosterEmpty": "Ihr Team ist noch leer, daher gibt es niemanden vorzuschlagen. Laden Sie zuerst einen Kandidaten ein.",
  "agency.proposeDone": "Der Vorschlag ist erfasst — der Kunde sieht ihn bei seiner Anfrage und kann annehmen oder ablehnen.",
  "agency.proposeFor": "Kandidaten vorschlagen",
  "agency.rosterWorker": "Teammitglied",
  "agency.noteLabel": "Notiz (optional)",
  "agency.notePlaceholder": "Z. B. 5 Jahre Erfahrung, kann am Montag anfangen",
  "agency.confirm": "Bestätigen",
  "inviteWorker.title": "Mitarbeiter einladen",
  "sentProposals.title": "Von Ihnen gesendete Vorschläge",
  "sentProposals.empty": "Sie haben noch keine Vorschläge gesendet. Wenn Sie einer Arbeitskraft eine Buchung vorschlagen, erscheint sie hier zusammen mit der Antwort.",
  "sentProposals.noDate": "Kein Startdatum festgelegt",
  "sentProposals.noRole": "Arbeitsvereinbarung",
  "sentProposals.withdraw": "Vorschlag zurückziehen",
  "sentProposals.withdrawn": "Zurückgezogen",
  "sentProposals.reasonTitle": "Grund (optional)",
  "sentProposals.noteLabel": "Notiz (optional)",
  "sentProposals.confirmWithdraw": "Zurückziehen bestätigen",
  "sentProposals.reasonNotStored": "Ihre Antwort wurde gespeichert. Der Grund konnte diesmal nicht gespeichert werden.",
  "sentProposals.reschedule": "Termine ändern",
  "sentProposals.rescheduleAccepted": "Daten ändern (Arbeitskraft entscheidet neu)",
  "sentProposals.reopenHint": "Die Arbeitskraft hat bereits zugestimmt. Neue Daten öffnen den Vorschlag erneut: Sie muss erneut zustimmen. Die frühere Vereinbarung bleibt im Verlauf.",
  "sentProposals.startDate": "Neues Startdatum",
  "sentProposals.endDate": "Neues Enddatum (optional)",
  "sentProposals.save": "Neue Termine speichern",
  "sentProposals.reopened": "Neue Daten gesendet. Die Arbeitskraft muss erneut zustimmen.",
  "sentProposals.sameDates": "Das sind die vereinbarten Daten — nichts wurde geändert.",
  "sentProposals.saved": "Termine aktualisiert. Die Arbeitskraft sieht die neuen Termine.",
  "sentProposals.status.proposed": "Vorgeschlagen",
  "sentProposals.status.accepted": "Angenommen",
  "sentProposals.status.declined": "Abgelehnt",
  "sentProposals.status.withdrawn": "Zurückgezogen",
  "sentProposals.status.expired": "Abgelaufen",
  "sentProposals.reason.position_filled": "Die Stelle ist bereits besetzt",
  "sentProposals.reason.need_changed": "Der Bedarf hat sich geändert",
  "sentProposals.reason.dates_changed": "Die Termine haben sich geändert",
  "sentProposals.reason.other": "Sonstiges",
  "inviteWorker.email": "E-Mail des Mitarbeiters",
  "inviteWorker.emailPlaceholder": "name@beispiel.de",
  "inviteWorker.note": "Notiz (optional)",
  "inviteWorker.notePlaceholder": "Z. B. Start im Oktober, Baustelle in Kaunas",
  "inviteWorker.done": "Die Einladung ist erfasst. Es wird keine E-Mail versendet — die Person meldet sich mit dieser Adresse an und nimmt an; danach erscheint sie in Ihrem Team.",
  "inviteWorker.exists": "Diese Person ist bereits eingeladen oder bereits in Ihrem Team — nichts Neues wurde erfasst.",
  "absences.title": "Urlaub & Abwesenheit",
  "absences.myTitle": "Mein Urlaub & Abwesenheit",
  "absences.myEmpty": "Noch keine Anträge.",
  "absences.noWorker": "Dieses Konto hat noch kein Mitarbeiterprofil, daher gibt es nichts zu beantragen.",
  "absences.requestHeading": "Abwesenheit beantragen",
  "absences.typeLabel": "Typ",
  "absences.startLabel": "Startdatum",
  "absences.endLabel": "Enddatum",
  "absences.noteLabel": "Notiz",
  "absences.notePlaceholder": "Optionale Notiz für Ihren Manager",
  "absences.requestButton": "Beantragen",
  "absences.cancel": "Stornieren",
  "absences.managerTitle": "Anträge zur Prüfung",
  "absences.managerEmpty": "Keine offenen Anträge Ihrer Mitarbeiter.",
  "absences.unknownWorker": "Mitarbeiter",
  "absences.approve": "Genehmigen",
  "absences.reject": "Ablehnen",
  "absences.outcomeRequested": "Antrag eingereicht.",
  "absences.outcomeCancelled": "Antrag storniert.",
  "absences.outcomeApproved": "Genehmigt.",
  "absences.outcomeRejected": "Abgelehnt.",
  "absences.type.annual_leave": "Jahresurlaub",
  "absences.type.sickness": "Krankheit",
  "absences.type.unpaid": "Unbezahlter Urlaub",
  "absences.type.training": "Schulung",
  "absences.type.other": "Sonstiges",
  "absences.status.requested": "Beantragt",
  "absences.status.approved": "Genehmigt",
  "absences.status.rejected": "Abgelehnt",
  "absences.status.cancelled": "Storniert",
  "agencyInvite.title": "Kunden einladen",
  "agencyInvite.email": "E-Mail des Kunden",
  "agencyInvite.emailPlaceholder": "name@firma.de",
  "agencyInvite.done": "Die Einladung ist erstellt und wartet auf die Annahme des Kunden. Sobald der Kunde annimmt und einen Bedarf teilt, können Sie Kandidaten vorschlagen.",
  "clientBridge.title": "Personalagenturen",
  "clientBridge.invitesIntro": "Agenturen, die Sie zur Zusammenarbeit einladen:",
  "clientBridge.none": "Keine Agentureinladung wartet und nichts ist mehr zu teilen. Partner verwalten Sie auf der Partnerseite.",
  "clientBridge.shareIntro": "Bedarfe, die Sie mit einer verbundenen Agentur teilen können:",
  "clientBridge.accept": "Annehmen",
  "clientBridge.decline": "Ablehnen",
  "clientBridge.share": "Teilen",
  "clientBridge.accepted": "Verbunden. Sie können nun Bedarfe mit dieser Agentur teilen und ihre Kandidaten erhalten.",
  "clientBridge.declined": "Abgelehnt. Die Agentur sieht Ihre Entscheidung.",
  "clientBridge.shared": "Geteilt. Die Agentur sieht diesen Bedarf und kann Kandidaten dafür vorschlagen.",
  "review.title": "Zu bestätigende Einträge",
  "review.approve": "Genehmigen",
  "review.requestChanges": "Änderungen anfordern",
  "review.reject": "Ablehnen",
  "review.noteApprove": "Notiz (optional)",
  "review.noteChanges": "Was muss geändert werden?",
  "review.noteReject": "Grund für die Ablehnung",
  "review.empty": "Derzeit nichts zu überprüfen",
  "review.confirm": "Bestätigen",
  "review.cancel": "Abbrechen",
};

const pl: Catalogue = {
  "app.name": "LabourMarket.ai",

  "nav.today": "Dziś",
  "nav.journal": "Dziennik pracy",
  "nav.profile": "Profil",
  "nav.settings": "Ustawienia",

  "auth.checking": "Sprawdzamy sesję…",
  "auth.signIn.title": "Zaloguj się",
  "auth.signIn.email": "E-mail",
  "auth.signIn.password": "Hasło",
  "auth.signIn.submit": "Zaloguj się",
  "auth.signIn.toRegister": "Załóż konto",
  "auth.register.title": "Załóż konto",
  "auth.register.submit": "Załóż konto",
  "auth.register.toSignIn": "Mam już konto",
  "auth.signIn.forgot": "Nie pamiętają Państwo hasła?",
  "auth.register.legal":
    "Tworząc konto, akceptujesz warunki korzystania z usługi i politykę prywatności.",
  "auth.error.rejected": "Ten e-mail i hasło do siebie nie pasują.",
  "auth.error.unreachable":
    "Nie udało się połączyć z serwerem, więc nie wiemy, czy te dane są poprawne. Proszę sprawdzić połączenie i spróbować ponownie.",
  "auth.error.confirmationRequired":
    "Konto zostało utworzone. Proszę potwierdzić link w e-mailu, a potem się zalogować.",
  "auth.error.notConfigured":
    "Ta wersja nie ma konfiguracji serwera, więc nie może nikogo zalogować.",
  "auth.signOut": "Wyloguj się",

  "session.unavailable.title": "Nie udało się sprawdzić sesji",
  "session.unavailable.body":
    "To nie to samo co wylogowanie — bezpieczna pamięć telefonu nie odpowiedziała. Proszę spróbować ponownie.",
  "session.unavailable.retry": "Spróbuj ponownie",

  "route.notFound.title": "Tego ekranu nie ma w tej aplikacji",
  "route.notFound.body":
    "Link, który tu prowadzi, nigdzie w tej aplikacji nie trafia. Może należeć do strony internetowej albo być nieaktualny. Nic nigdzie nie zostało wysłane.",
  "route.notFound.action": "Wróć do aplikacji",

  "crash.title": "W aplikacji wystąpił błąd",
  "crash.body":
    "To błąd samej aplikacji, a nie Państwa działanie, i nic nigdzie nie zostało wysłane. Proszę spróbować ponownie — jeśli to się powtarza, proszę zamknąć aplikację i otworzyć ją od nowa.",

  "config.problem.title": "Ta wersja nie jest skonfigurowana",
  "config.problem.body":
    "Aplikacja nie uruchomi się, dopóki te wartości nie zostaną ustawione. Żadne dane nigdzie nie zostały wysłane.",

  "workspace.title": "Działają Państwo w imieniu",
  "workspace.loading": "Wczytujemy przestrzenie robocze…",
  "workspace.active": "Aktywna",
  "workspace.switching": "Przełączanie…",
  "workspace.failed.title": "Nie udało się odczytać przestrzeni roboczych",
  "workspace.failed.body":
    "To nieudany odczyt, a nie odpowiedź: nie oznacza, że nie należą Państwo do żadnej organizacji. Proszę spróbować za chwilę.",
  "workspace.pointerUnavailable":
    "To jest wyliczane z tego, do czego Państwo należą, a nie zapisany wybór, i nie da się tego tutaj jeszcze zmienić.",
  "workspace.switchFailed": "Przestrzeń robocza nie została zmieniona. Nic nie zostało przeniesione.",
  "context.loading": "Wczytujemy role…",
  "context.active": "Aktywna",
  "context.none": "Na tym koncie nie zapisano jeszcze żadnej roli uczestnictwa. Tyle odczytaliśmy — to nie błąd aplikacji.",
  "context.title": "Pracują Państwo jako",
  "context.unavailable.title": "Nie możemy jeszcze pokazać kontekstów pracy",
  "context.unavailable.body":
    "Aplikacja potrafi Państwa zalogować, ale nie potrafi jeszcze odczytać, do których organizacji Państwo należą. W koncie niczego nie brakuje — ten klient po prostu nie umie jeszcze o to zapytać.",
  "context.mode.worker": "Ja",
  "context.mode.company": "Firma",
  "context.mode.agency": "Agencja",
  "context.mode.customer": "Zleceniodawca",

  "language.title": "Język",
  "language.preview": "Tłumaczenie poglądowe",

  "domain.loading": "Pytamy serwer…",
  "domain.retry": "Spróbuj ponownie",
  "domain.failedTitle": "Nie udało się tego wczytać",
  "domain.unavailable.notConnectedYet": "Jeszcze niepołączone",
  "domain.unavailable.signInAgain": "Zaloguj się ponownie.",
  "domain.unavailable.offline": "Brak połączenia. Nic nie zostało wysłane.",
  "domain.unavailable.unexpectedAnswer":
    "Serwer odpowiedział czymś, czego ta aplikacja nie zrozumiała.",
  "domain.refused.no_credentials": "Zaloguj się ponownie.",
  "domain.refused.invalid_token":
    "Sesja wygasła. Proszę zalogować się ponownie.",
  "domain.refused.no_profile": "To konto nie ma jeszcze profilu.",
  "domain.refused.not_authorized":
    "Serwer odrzucił to żądanie dla tego konta.",
  "domain.refused.rate_limited":
    "Serwer poprosił aplikację o zwolnienie tempa. Proszę spróbować za chwilę.",
  "domain.refused.capability": "Serwer odrzucił to żądanie.",
  "domain.refused.identity_unavailable":
    "Nie udało się potwierdzić tożsamości. To nie jest odmowa — proszę spróbować ponownie.",

  "today.signedInAs": "Zalogowano jako",
  "today.recentWork": "Ostatnie prace",
  "today.navigation.work": "Moja praca",
  "today.navigation.communication": "Wiadomości i powiadomienia",
  "today.navigation.market": "Oferty pracy i możliwości",
  "today.navigation.planning": "Planowanie i nieobecności",
  "today.navigation.organization": "Organizacja",
  "journal.empty": "W Dzienniku pracy nie ma jeszcze żadnych wpisów.",
  "journal.older": "Starsze wpisy",
  "journal.newer": "Nowsze wpisy",
  "journal.latest": "Najnowsze wpisy",
  "journal.pageEmpty": "Na tej stronie nie ma wpisów.",
  "journal.logWork": "Zapisz pracę",
  "journal.compose.title": "Zapisz pracę",
  "journal.compose.intro":
    "Proszę opisać swoją pracę własnymi słowami. Dziennik pracy zapisuje dokładnie to, co Państwo napiszą.",
  "journal.compose.date": "Data pracy",
  "journal.compose.dateHint": "Rok-miesiąc-dzień, na przykład 2026-09-01",
  "journal.compose.today": "Dziś",
  "journal.compose.yesterday": "Wczoraj",
  "journal.compose.notes": "Co zostało zrobione",
  "journal.compose.notesHint":
    "Własnymi słowami. Godziny i miejsca też należą tutaj.",
  "journal.compose.site": "Budowa lub miejsce (opcjonalnie)",
  "journal.compose.context": "Kontekst pracy",
  "journal.compose.contextUnnamed": "Nie podano",
  "journal.compose.review": "Sprawdź przed zapisaniem",
  "journal.compose.previewTitle": "Sprawdź to, zanim zostanie zapisane",
  "journal.compose.previewNothingSaved":
    "Nic jeszcze nie zostało zapisane. Dokładnie to zostanie zarejestrowane.",
  "journal.compose.save": "Zapisz w moim Dzienniku pracy",
  "journal.compose.edit": "Zmień coś",
  "journal.compose.chooseContext": "Do której pracy to należy?",
  "journal.compose.chooseContextBody":
    "Ten wpis mógłby należeć do więcej niż jednego kontekstu pracy, więc nic nie zostało przygotowane ani zapisane. Proszę wybrać jeden.",
  "journal.compose.savedTitle": "Zapisano w Dzienniku pracy",
  "journal.compose.savedBody":
    "To jest już zarejestrowany wpis. Dokładnie to zapisał serwer.",
  "journal.compose.another": "Zapisz kolejny wpis",
  "journal.compose.backToJournal": "Wróć do dziennika",
  "journal.compose.checkThis": "Najpierw to sprawdź",
  "journal.compose.invalidDate":
    "Proszę zapisać datę jako rok-miesiąc-dzień, na przykład 2026-09-01. Nic nie zostało wysłane.",
  "journal.compose.futureDate":
    "Data pracy nie może być w przyszłości — wpis w dzienniku zapisuje pracę, która już się odbyła. Nic nie zostało wysłane.",
  "journal.compose.notesRequired":
    "Przed zapisaniem proszę opisać, co zostało zrobione. Nic nie zostało wysłane.",
  "journal.compose.draftFailedTitle": "Nie udało się przygotować tego wpisu",
  "journal.compose.saveFailedTitle": "Nie udało się zapisać tego wpisu",
  "journal.compose.staleDraft":
    "Nie zapisano: dziennik zmienił się po przygotowaniu tego wpisu, więc sprawdzenie, na którym się opierał, jest nieaktualne. Proszę przejrzeć go jeszcze raz.",
  "journal.compose.noContext":
    "To konto nie ma aktywnego kontekstu pracy, więc wpis nie ma gdzie zostać zarejestrowany. Proszę najpierw wskazać na stronie internetowej, gdzie Państwo pracują, a potem zapisywać pracę tutaj.",
  "journal.compose.unsureSaved":
    "Połączenie zerwało się już po wysłaniu, więc nie wiemy, czy wpis dotarł. Zanim napiszą go Państwo ponownie, proszę otworzyć Dziennik pracy i sprawdzić. Ponowna próba nie utworzy duplikatu.",
  "journal.compose.skillsAdded": "Nowo zapisane umiejętności",
  "journal.compose.skillsStrengthened": "Umiejętności z nowym dowodem",
  "journal.compose.skillsClaims": "Kompetencje zauważone w Państwa słowach",
  "journal.compose.skillsReview": "Czeka na Państwa sprawdzenie",
  "journal.compose.noCvChange":
    "Z tego wpisu nie dodano nic nowego do Living CV.",
  "journal.compose.skillsPartial":
    "Część aktualizacji Living CV nie została ukończona. Sam wpis jest zapisany.",
  "journal.compose.skillsFailed":
    "Aktualizacja Living CV tym razem nie została wykonana. Sam wpis jest zapisany.",
  "journal.compose.reviewOnWeb":
    "To, co czeka na sprawdzenie, potwierdza się na stronie internetowej.",
  "profile.skillsEmpty": "Nie zapisano jeszcze żadnych umiejętności.",
  "journal.correct.action":
    "Popraw ten wpis",
  "journal.correct.title":
    "Popraw wpis",
  "journal.correct.intro":
    "Zmień to, co jest błędne — treść, dzień lub miejsce. Poprzednia wersja zostaje w historii; sumy liczą poprawioną.",
  "journal.correct.nothingChanged":
    "Nic jeszcze nie zmieniono. Najpierw popraw treść, dzień lub miejsce.",
  "journal.correct.previewTitle":
    "Sprawdź poprawkę przed zapisaniem",
  "journal.correct.before":
    "Teraz",
  "journal.correct.after":
    "Po poprawce",
  "journal.correct.hours":
    "Godziny",
  "journal.correct.output":
    "Wykonano",
  "journal.correct.wasConfirmed":
    "Ten wpis potwierdził kierownik. Potwierdzenie zostaje przy poprzedniej wersji; poprawiona wersja zostaje zapisana jako jeszcze niepotwierdzona.",
  "journal.correct.save":
    "Zapisz poprawkę",
  "journal.correct.savedTitle":
    "Poprawka zapisana",
  "journal.correct.savedBody":
    "Dziennik i sumy pokazują teraz poprawioną wersję.",
  "journal.correct.savedConfirmedBody":
    "Poprawiona wersja jest zapisana i czeka na potwierdzenie kierownika; poprzednia potwierdzona wersja zostaje w historii.",
  "journal.correct.draftFailedTitle":
    "Nie udało się przygotować poprawki",
  "journal.correct.saveFailedTitle":
    "Nie udało się zapisać poprawki",
  "journal.correct.unsureSaved":
    "Poprawka została wysłana, ale nie wróciła odpowiedź, więc nie wiemy, czy została zapisana. Ponowna próba jest bezpieczna: poprawka, która już została zapisana, zostanie odrzucona, a nie zapisana dwa razy.",
  "journal.correct.staleDraft":
    "Nie zapisano: dziennik zmienił się po przygotowaniu poprawki. Proszę sprawdzić ją ponownie.",
  "journal.correct.superseded":
    "Ten wpis został już poprawiony lub usunięty. Proszę otworzyć dziennik ponownie i poprawić bieżącą wersję.",
  "journal.correct.notFound":
    "Tego wpisu nie ma wśród najnowszych wpisów w dzienniku. Możliwe, że został już poprawiony.",
  "journal.correct.conflict":
    "Nowa treść podaje jeden czas dla całego wpisu, ale wpis zawiera też ilość wykonanej pracy, a oba wymagają tego samego pola. Proszę podać czas dla każdej czynności albo poprawić wpis na stronie.",
  "journal.correct.missingTitle":
    "Tego wpisu nie można tu poprawić",
  "today.openMessages":
    "Wiadomości",
  "messages.title":
    "Wiadomości",
  "messages.conversation":
    "Rozmowa",
  "messages.intro":
    "Rozmowy w LabourMarket.ai. Wiadomości zostają w aplikacji — nic nie jest wysyłane e-mailem ani SMS-em. Nowe wiadomości widać po otwarciu tego ekranu.",
  "messages.none":
    "Nie ma jeszcze żadnych rozmów.",
  "messages.untitled":
    "Rozmowa",
  "messages.threadEmpty":
    "W tej rozmowie nie ma jeszcze wiadomości.",
  "messages.fromMe":
    "Ty",
  "messages.fromThem":
    "Rozmówca",
  "messages.replyLabel":
    "Odpowiedź",
  "messages.review":
    "Sprawdź przed wysłaniem",
  "messages.emptyBody":
    "Proszę najpierw napisać wiadomość.",
  "messages.previewTitle":
    "Sprawdź przed wysłaniem",
  "messages.previewNothingSent":
    "Nic jeszcze nie wysłano. Dokładnie ten tekst zobaczy druga osoba.",
  "messages.send":
    "Wyślij",
  "messages.sentTitle":
    "Wysłano",
  "messages.sentBody":
    "Wiadomość jest w rozmowie.",
  "messages.sentUnverified":
    "Serwer przyjął wiadomość, ale po odczytaniu nie zgadzała się. Proszę otworzyć rozmowę ponownie, aby ją sprawdzić.",
  "messages.writeAnother":
    "Napisz kolejną wiadomość",
  "messages.draftFailedTitle":
    "Nie udało się przygotować wiadomości",
  "messages.sendFailedTitle":
    "Nie udało się wysłać wiadomości",
  "messages.unsureSent":
    "Wiadomość została wysłana, ale nie wróciła odpowiedź, więc nie wiemy, czy dotarła. Zanim wyślą ją Państwo ponownie, proszę otworzyć rozmowę jeszcze raz.",
  "messages.staleDraft":
    "Nie wysłano: po przygotowaniu odpowiedzi w rozmowie pojawiła się nowa wiadomość. Proszę ją przeczytać i sprawdzić odpowiedź ponownie.",
  "messages.notFound":
    "Ta rozmowa nie należy do Państwa albo już nie istnieje.",
  "messages.noPermission":
    "Nie mogą Państwo pisać w tej rozmowie.",
  "today.openNotifications":
    "Powiadomienia",
  "notifications.title":
    "Powiadomienia",
  "notifications.intro":
    "Co wydarzyło się w Państwa pracy, najnowsze na górze. Otwarcie oznacza powiadomienie jako przeczytane. Powiadomienia nie są wysyłane na telefon — widać je tutaj po otwarciu tego ekranu.",
  "notifications.none":
    "Brak powiadomień.",
  "notifications.unread":
    "Nowe",
  "notifications.markAll":
    "Oznacz wszystkie jako przeczytane",
  "notifications.markFailedTitle":
    "Nie udało się oznaczyć jako przeczytane",
  "notifications.type.unknown":
    "Powiadomienie",
  "notifications.type.event_absence_approved":
    "Nieobecność została zatwierdzona",
  "notifications.type.event_absence_rejected":
    "Nieobecność została odrzucona",
  "notifications.type.event_absence_requested":
    "Zgłoszono nieobecność dla Państwa",
  "notifications.type.event_booking_accepted":
    "Propozycja rezerwacji została przyjęta",
  "notifications.type.event_booking_declined":
    "Propozycja rezerwacji została odrzucona",
  "notifications.type.event_booking_proposed":
    "Otrzymali Państwo propozycję rezerwacji",
  "notifications.type.event_booking_withdrawn":
    "Propozycja rezerwacji została wycofana",
  "notifications.type.event_demand_interest_expressed":
    "Pracownik wyraził zainteresowanie Państwa zapotrzebowaniem",
  "notifications.type.event_demand_interest_reviewed":
    "Firma oznaczyła Państwa zainteresowanie jako rozpatrzone",
  "notifications.type.event_document_ack_assigned":
    "Poproszono Państwa o potwierdzenie, że zapoznano się z dokumentem.",
  "notifications.type.event_document_ack_completed":
    "Dokument wysłany przez Państwa do potwierdzenia został potwierdzony.",
  "notifications.type.event_document_expiring":
    "Ważność dokumentu wkrótce się kończy.",
  "notifications.type.event_engagement_created":
    "Utworzono nową współpracę",
  "notifications.type.event_engagement_ended":
    "Współpraca została zakończona",
  "notifications.type.event_history_link_offered":
    "Organizacja zaproponowała powiązanie zarejestrowanej historii Państwa pracy z kontem",
  "notifications.type.event_invitation_accepted":
    "Ktoś przyjął Państwa zaproszenie",
  "notifications.type.event_job_alert":
    "Pojawiła się nowa oferta pasująca do Państwa kryteriów",
  "notifications.type.event_journal_review_decided":
    "Wpis w dzienniku został sprawdzony",
  "notifications.type.event_journal_review_decided_approved":
    "Wpis w dzienniku został potwierdzony",
  "notifications.type.event_journal_review_decided_changes_requested":
    "Poproszono o zmiany we wpisie w dzienniku",
  "notifications.type.event_journal_review_decided_rejected":
    "Wpis w dzienniku został odrzucony",
  "notifications.type.event_message_received":
    "Nowa wiadomość",
  "notifications.type.event_saved_search_match":
    "Zapisane wyszukiwanie ma nowe wyniki",
  "notifications.type.event_weekly_digest":
    "Tygodniowe podsumowanie pracy i możliwości jest gotowe",
  "notifications.type.event_weekly_digest_journal":
    "Podsumowanie dziennika pracy z tego tygodnia jest gotowe",
  "notifications.type.event_weekly_digest_profile_completion":
    "Aby pokazać pasujące oferty, proszę potwierdzić, jaką pracę Państwo wykonują",
  "notifications.type.event_work_task_assigned":
    "Przypisano Państwu zadanie",
  "notifications.type.event_workflow_decided":
    "Podjęto decyzję w sprawie Państwa wniosku o zatwierdzenie",
  "notifications.type.event_workflow_delegated":
    "Przekazano Państwu etap zatwierdzania",
  "notifications.type.event_workflow_escalated":
    "Etap zatwierdzania przekroczył termin",
  "notifications.type.event_workflow_step_pending":
    "Wniosek o zatwierdzenie czeka na Państwa decyzję",
  "today.openCalendar": "Mój kalendarz",
  "calendar.title": "Mój kalendarz",
  "calendar.openOnWeb": "Otwórz pełny kalendarz na stronie",
  "today.openProjects":
    "Moje projekty",
  "projects.title":
    "Moje projekty",
  "projects.detailTitle":
    "Projekt",
  "projects.none":
    "Brak przypisanych projektów.",
  "projects.active":
    "Aktywny",
  "projects.ended":
    "Zakończony",
  "projects.asksCount":
    "Jeszcze potrzebne od Państwa",
  "projects.moreOnWeb":
    "Tutaj widać tylko pierwsze projekty. Na stronie widać wszystkie.",
  "projects.notFound":
    "Ten projekt nie należy do Państwa albo nie ma go wśród pokazanych tutaj.",
  "projects.asksTitle":
    "Jeszcze potrzebne od Państwa",
  "projects.asksShownOf":
    "Pokazane tutaj / łącznie otwarte — pełna lista jest na stronie internetowej",
  "projects.asksUnavailable":
    "Nie udało się teraz odczytać, co jeszcze jest potrzebne od Państwa. Proszę spróbować ponownie albo otworzyć projekt na stronie internetowej.",
  "projects.asksNotRead":
    "To przypisanie się zakończyło. Co było w nim od Państwa wymagane, widać na stronie projektu.",
  "projects.asksIncomplete":
    "W Państwa projektach otwartych jest więcej, niż aplikacja może pokazać, więc część tego projektu może nie być widoczna. Pełna lista jest na stronie projektu.",
  "projects.asksNone":
    "W tym projekcie nic nie czeka na Państwa.",
  "projects.ask.needed":
    "Potrzebne",
  "projects.ask.missing":
    "Brakuje",
  "projects.ask.rejected":
    "Odrzucone — potrzebny nowy",
  "projects.ask.expired":
    "Wygasło",
  "projects.instructionTitle":
    "Najnowsze polecenie",
  "projects.answerInstruction":
    "Odpowiedz w wiadomościach",
  "projects.webDetail":
    "Pełna strona projektu — etapy, dokumenty i zespół — jest na stronie internetowej.",
  "messages.threadNotShown":
    "Rozmowa nie jest jeszcze widoczna. Proszę poczekać, aż się wczyta, przeczytać ją, a potem sprawdzić odpowiedź.",
  "messages.newBeforeReview":
    "W tej rozmowie pojawiła się nowa wiadomość. Jest teraz widoczna powyżej — przeczytaj ją i sprawdź swoją odpowiedź jeszcze raz.",
  "profile.noWorkerProfile": "To konto nie ma jeszcze profilu pracownika.",
  "profile.figuresTitle": "Umiejętności wraz z zapisanymi godzinami",
  "profile.groupManagerConfirmed": "Potwierdzone przez kierownika",
  "profile.groupJournalBacked": "Poparte Dziennikiem pracy",
  "profile.groupDeclared": "Zadeklarowane przez Państwa",
  "profile.figuresUnavailable":
    "Godzin, udziału i wpisów nie udało się tym razem odczytać. Umiejętności poniżej nadal są Państwa zapisanymi umiejętnościami — nic nie jest pokazywane jako 0.",
  "profile.figuresLegend":
    "Godziny · udział w godzinach przypisanych do umiejętności · wpisy, od początku. Te same liczby co na stronie internetowej.",
  "profile.figuresNotRead": "nie udało się odczytać liczb",
  "profile.noFigures": "brak zapisanych godzin",
  "profile.involvedUnattributed": "udział; czas nieprzypisany wyłącznie tej umiejętności",
  "profile.hoursShort": "godz.",
  "profile.entriesLabel": "wpisy",
  "profile.selfStatedMissing":
    "Kompetencje zapisane przez Państwa własnymi słowami nie trafiają jeszcze na ten ekran; strona internetowa pokazuje je przy umiejętnościach.",
  "profile.openJournal": "Otwórz Dziennik pracy",
  "cv.workTitle": "Doświadczenie zawodowe",
  "cv.workEmpty": "Brak doświadczenia zawodowego.",
  "cv.workUntitled": "Praca",
  "cv.now": "obecnie",
  "cv.addWork": "Dodaj pracę",
  "cv.languagesTitle": "Języki",
  "cv.languagesEmpty": "Brak języków.",
  "cv.levelNative": "Ojczysty",
  "cv.addLanguage": "Dodaj język",
  "cv.save": "Zapisz",
  "cv.cancel": "Wstecz",
  "cv.saveFailedTitle": "Nie udało się zapisać",
  "cv.work.title": "Dodaj pracę",
  "cv.work.titleLabel": "Na czym polegała praca?",
  "cv.work.startLabel": "Rok rozpoczęcia",
  "cv.work.endLabel": "Rok zakończenia",
  "cv.work.ongoing": "Nadal tu pracuję",
  "cv.work.titleRequired": "Proszę opisać pracę, co najmniej 3 znaki. Nic nie zostało zapisane.",
  "cv.work.yearInvalid": "Proszę podać rok rozpoczęcia w postaci czterech cyfr. Nic nie zostało zapisane.",
  "cv.work.endInvalid": "Proszę podać rok zakończenia, nie wcześniejszy niż rok rozpoczęcia, albo zaznaczyć, że nadal tu Państwo pracują. Nic nie zostało zapisane.",
  "cv.language.title": "Dodaj język",
  "cv.language.languageLabel": "Język",
  "cv.language.levelLabel": "Poziom",
  "cv.language.chooseBoth": "Proszę wybrać język i poziom. Nic nie zostało zapisane.",
  "cv.educationTitle": "Wykształcenie",
  "cv.educationEmpty": "Brak wykształcenia.",
  "cv.addEducation": "Dodaj wykształcenie",
  "cv.education.title": "Dodaj wykształcenie",
  "cv.education.institutionLabel": "Szkoła lub instytucja",
  "cv.education.programLabel": "Kierunek lub dziedzina",
  "cv.education.typeLabel": "Rodzaj",
  "cv.education.ongoing": "Nadal się tu uczę",
  "cv.education.institutionRequired": "Proszę podać nazwę szkoły lub instytucji, co najmniej 2 znaki. Nic nie zostało zapisane.",
  "cv.education.typeRequired": "Proszę wybrać rodzaj wykształcenia. Nic nie zostało zapisane.",
  "cv.education.yearsInvalid": "Proszę podać lata w postaci czterech cyfr, koniec nie wcześniej niż początek. Nic nie zostało zapisane.",
  "today.openCandidates": "Znajdź kandydatów",
  "candidates.title": "Znajdź kandydatów",
  "candidates.noNeeds": "Brak otwartych zapotrzebowań.",
  "candidates.untitledNeed": "Zapotrzebowanie",
  "candidates.interested": "Zainteresowani",
  "candidates.shortlisted": "Na krótkiej liście",
  "candidates.open": "Pokaż kandydatów",
  "candidates.allNeeds": "Wszystkie zapotrzebowania",
  "candidates.found": "Kandydaci",
  "candidates.none": "Brak kandydatów dla tego zapotrzebowania.",
  "candidates.onShortlist": "Na krótkiej liście",
  "candidates.confirmTitle": "Dodać do krótkiej listy?",
  "candidates.confirmBody": "Krótką listę widzi tylko Państwa organizacja. Nic nie jest wysyłane do tej osoby.",
  "candidates.confirm": "Dodaj",
  "candidates.shortlist": "Na krótką listę",
  "candidates.notStructured": "To zapotrzebowanie nie ma jeszcze danych do dopasowania. Proszę dodać rodzaj pracy lub umiejętności na stronie.",
  "booking.propose": "Zaproponuj rezerwację",
  "booking.cannotContact": "Kontakt nie jest jeszcze możliwy.",
  "booking.startLabel": "Data rozpoczęcia",
  "booking.endLabel": "Data zakończenia",
  "booking.noteLabel": "Notatka dla tej osoby",
  "booking.review": "Sprawdź",
  "booking.dateInvalid": "Proszę podać daty w formacie RRRR-MM-DD, koniec nie wcześniej niż początek. Nic nie zostało wysłane.",
  "booking.confirmTitle": "Wysłać tę propozycję rezerwacji?",
  "booking.confirmBody": "Ta osoba zobaczy ją w swoich ofertach i tam odpowie.",
  "booking.confirm": "Wyślij",
  "booking.sent": "Propozycja wysłana.",
  "booking.failedTitle": "Nie udało się wysłać tej propozycji",
  "needs.close": "Zamknij zapotrzebowanie",
  "needs.reopen": "Otwórz ponownie",
  "needs.closeTitle": "Zamknąć to zapotrzebowanie?",
  "needs.closeBody": "Zniknie z tablicy dla pracowników. Kandydaci i krótka lista zostaną zachowani.",
  "needs.reopenTitle": "Otworzyć ponownie to zapotrzebowanie?",
  "needs.reopenBody": "Wróci na tablicę dla pracowników.",
  "needs.closedLabel": "Zamknięte",
  "candidates.match.strong": "Silne dopasowanie",
  "candidates.match.possible": "Możliwe dopasowanie",
  "candidates.match.weak": "Słabe dopasowanie",
  "candidates.match.insufficient_data": "Za mało danych",
  "cv.educationType.primary": "Szkoła podstawowa",
  "cv.educationType.secondary": "Szkoła średnia",
  "cv.educationType.vocational": "Szkoła zawodowa",
  "cv.educationType.college": "Kolegium / studium",
  "cv.educationType.university_bachelor": "Studia licencjackie",
  "cv.educationType.university_master": "Studia magisterskie",
  "cv.educationType.doctorate": "Doktorat",
  "cv.educationType.course_certificate": "Kurs / certyfikat",
  "cv.educationType.other": "Inne",
  "journal.openProfile": "Zobacz w profilu, co dają te wpisy",

  "today.figuresTitle": "Praca w liczbach",
  "today.periodToday": "Dziś",
  "today.periodWeek": "Ostatnie 7 dni",
  "today.hoursLabel": "Godziny",
  "today.daysUnitLabel": "zapisane w dniach",
  "today.entriesLabel": "Wpisy",
  "today.daysLabel": "Dni",
  "today.confirmedLabel": "Potwierdzone przez kierownika, godz.",
  "today.periodEmpty": "W tym okresie nic nie zapisano.",
  "today.periodMissing": "Serwer nie przysłał liczby dla tego okresu.",
  "today.dominantTitle": "Największy udział godzin, ostatnie 7 dni",
  "today.dominantShare": "godzin przypisanych do umiejętności",
  "today.dominantNone":
    "W ostatnich 7 dniach żadnej pojedynczej umiejętności nie przypisano godzin.",
  "today.coverageTruncated":
    "Te liczby opierają się na ostatnio odczytanych wpisach — starsze wpisy nie są uwzględnione.",
  "today.figuresScope":
    "Z Państwa własnych wpisów w Dzienniku pracy, według tej samej zasady co strona internetowa. Dni kalendarzowe kończą się dzisiaj (UTC).",
  "today.openJournal": "Otwórz Dziennik pracy",
  "today.openProfile": "Otwórz profil i umiejętności",
  "today.openNeed": "Zgłoś zapotrzebowanie na ludzi",
  "need.title": "Zgłoś zapotrzebowanie",
  "need.intro": "Zapotrzebowanie na pracowników dla organizacji, w imieniu której Państwo działają. Sprawdzają je Państwo przed utworzeniem; pracownicy, którzy mogą je zobaczyć, znajdą je na swojej tablicy.",
  "need.descriptionLabel": "Czego Państwo potrzebują?",
  "need.descriptionHint": "Własnymi słowami — jaka praca, kiedy, ile osób.",
  "need.roleLabel": "Rola",
  "need.locationLabel": "Miejsce",
  "need.teamSizeLabel": "Ile osób",
  "need.teamSizeHint": "Liczba całkowita",
  "need.urgencyLabel": "Jak pilne",
  "need.urgency.flexible": "Elastycznie",
  "need.urgency.this_week": "W tym tygodniu",
  "need.urgency.urgent": "Pilne",
  "need.descriptionRequired": "Proszę napisać przynajmniej kilka słów o tym, czego Państwo potrzebują. Nic nie zostało wysłane.",
  "need.teamSizeInvalid": "Liczba osób musi być liczbą całkowitą od 1. Nic nie zostało wysłane.",
  "need.review": "Sprawdź przed utworzeniem",
  "need.cancel": "Wstecz",
  "need.previewTitle": "Proszę sprawdzić przed utworzeniem",
  "need.previewBody": "Nic jeszcze nie zostało utworzone.",
  "need.actingFor": "Dla",
  "need.confirm": "Utwórz zapotrzebowanie",
  "need.edit": "Edytuj",
  "need.sentTitle": "Utworzono",
  "need.sentBody": "Zapotrzebowanie jest teraz otwarte dla organizacji. Można je śledzić na stronie.",
  "need.done": "Wróć do Dziś",
  "need.overLimit": "Ta organizacja osiągnęła limit aktywnych pozycji swojego planu. Nic nie zostało utworzone — zamknij zapotrzebowanie lub zmień plan na stronie.",
  "need.draftFailedTitle": "Nie udało się przygotować tego zapotrzebowania",
  "need.sendFailedTitle": "Nie udało się utworzyć tego zapotrzebowania",
  "today.openJobs": "Przeglądaj otwarte oferty",
  "jobs.title": "Oferty pracy",
  "jobs.intro": "Publiczna tablica ofert — te same ogłoszenia co na stronie. Pracodawca i sposób aplikowania otwierają się na stronie w Państwa imieniu.",
  "jobs.queryLabel": "Szukaj",
  "jobs.queryHint": "Zawód lub słowo z tytułu, w dowolnym języku",
  "jobs.search": "Szukaj ofert",
  "jobs.total": "Oferty",
  "jobs.page": "strona",
  "jobs.none": "Obecnie nie ma ofert pasujących do tego wyszukiwania.",
  "jobs.prev": "Poprzednia strona",
  "jobs.next": "Następna strona",
  "jobs.openWeb": "Otwórz pełne ogłoszenie",
  "jobs.positions": "Miejsca",
  "jobs.compensation": "Wynagrodzenie",
  "jobs.published": "Opublikowano",
  "jobs.untitled": "Oferta",
  "jobs.notProvisioned": "Tablica ofert nie jest włączona w tym środowisku.",
  "jobs.unavailable": "Tablica ofert nie odpowiedziała na czas. To nie znaczy, że nie ma ofert — spróbuj ponownie.",
  "jobs.linkedNotFound": "Tej oferty nie ma już na tablicy (mogła zostać zamknięta).",
  "today.openOpportunities": "Potrzeby otwarte dla Państwa",
  "today.openAvailability": "Kto z zespołu jest wolny",
  "opportunities.title": "Możliwości",
  "opportunities.intro": "Potrzeby, które Państwo teraz widzą. Wyrażenie zainteresowania pokazuje je właścicielowi potrzeby w jego własnym widoku — nic nie opuszcza platformy.",
  "opportunities.noneVisible": "Obecnie nie widzą Państwo żadnej potrzeby. Gdy powiązana z Państwem organizacja ją otworzy, pojawi się tutaj.",
  "opportunities.express": "Jestem zainteresowany",
  "opportunities.noteLabel": "Wiadomość dla nich (opcjonalnie)",
  "opportunities.noteHint": "Jedno zdanie o tym, dlaczego lub kiedy — przeczytają je tak, jak zostało napisane.",
  "opportunities.draft": "Sprawdź przed wysłaniem",
  "opportunities.previewTitle": "Proszę sprawdzić przed wysłaniem",
  "opportunities.previewBody": "Nic jeszcze nie zostało wysłane.",
  "opportunities.alreadyExpressed": "Zainteresowanie tą potrzebą zostało już wyrażone; ponowne wysłanie je odświeży.",
  "today.openOffers": "Oferty i zaproszenia dla Państwa",
  "offers.title": "Oferty",
  "offers.reviewNotice": "Jeśli Państwo zaakceptują, przełożony w {organization} będzie mógł czytać pracę, którą Państwo dla niego zapisują, i ją zatwierdzić. Do tego czasu pozostaje to Państwa własny wpis.",
  "offers.as": "Jako",
  "offers.relationship.collaborator": "współpracownik",
  "offers.relationship.consultant": "konsultant",
  "offers.relationship.employee": "pracownik",
  "offers.relationship.freelancer": "zleceniobiorca",
  "offers.relationship.manager": "kierownik",
  "offers.relationship.owner": "właściciel",
  "offers.relationship.student": "student",
  "offers.relationship.unemployed": "bezrobotny",
  "offers.relationship.volunteer": "wolontariusz",
  "offers.relationship.intern": "Praktykant",
  "offers.relationship.external_manager": "Kierownik zewnętrzny (zleceniodawca)",
  "offers.relationship.other": "Inny związek",
  "offers.intro": "Propozycje pracy i zaproszenia skierowane do Państwa. Nic się nie zmienia, dopóki nie potwierdzą Państwo odpowiedzi.",
  "offers.bookingsHeading": "Propozycje pracy",
  "offers.invitationsHeading": "Zaproszenia",
  "offers.noBookings": "Żadna propozycja pracy nie czeka na Państwa odpowiedź.",
  "offers.noInvitations": "Żadne zaproszenie nie czeka na Państwa odpowiedź.",
  "offers.untitledBooking": "Propozycja pracy",
  "offers.untitledInvitation": "Zaproszenie",
  "offers.from": "Od",
  "offers.dates": "Daty",
  "offers.answerBy": "Odpowiedz do",
  "offers.termsChanged": "Firma zmieniła warunki. Wcześniej zgodzili się Państwo na: {previous}. Proszę zdecydować ponownie co do nowych dat.",
  "offers.accept": "Przyjmij",
  "offers.decline": "Odrzuć",
  "offers.previewAcceptBooking": "Przyjąć tę propozycję pracy?",
  "offers.previewDeclineBooking": "Odrzucić tę propozycję pracy?",
  "offers.previewAcceptInvitation": "Przyjąć to zaproszenie?",
  "offers.previewBody": "To prawdziwa odpowiedź: druga strona ją zobaczy. Nic jeszcze nie zostało wysłane.",
  "offers.confirm": "Potwierdź odpowiedź",
  "offers.cancel": "Wstecz",
  "offers.doneTitle": "Odpowiedź została zapisana",
  "offers.doneBody": "Druga strona już ją widzi.",
  "offers.backToList": "Wróć do ofert",
  "offers.prepareFailedTitle": "Nie udało się przygotować odpowiedzi",
  "offers.confirmFailedTitle": "Odpowiedź nie została zapisana",
  "offers.clash": "Te daty pokrywają się z już przyjętą pracą. Proszę otworzyć propozycję na stronie, aby zobaczyć kolizję i tam zdecydować.",
  "offers.changed": "Ta oferta się zmieniła lub została już rozpatrzona. Proszę wrócić, aby zobaczyć aktualną listę.",
  "opportunities.confirm": "Wyślij",
  "opportunities.cancel": "Wstecz",
  "opportunities.sentTitle": "Wysłano",
  "opportunities.sentBody": "Właściciel tej potrzeby widzi teraz Państwa zainteresowanie w swoim widoku.",
  "opportunities.sentStatus": "Status",
  "opportunities.another": "Wróć do listy",
  "opportunities.notVisible": "Ta potrzeba nie jest już dla Państwa widoczna (mogła zostać zamknięta).",
  "opportunities.draftFailedTitle": "Nie udało się przygotować",
  "opportunities.sendFailedTitle": "Nie udało się wysłać",
  "availability.title": "Kto jest wolny",
  "availability.intro": "Aktywny zespół na najbliższe 7 dni. Zajęty nie znaczy niedostępny: nakładanie się to ostrzeżenie, nie odmowa.",
  "availability.actingFor": "W imieniu",
  "availability.window": "Okres",
  "availability.rosterTotal": "Członkowie zespołu",
  "availability.state.free": "wolny",
  "availability.state.committed": "zajęty",
  "availability.state.unavailable": "niedostępny",
  "availability.notFreeUntil": "niewolny do",
  "availability.committedTo": "zajęty przy",
  "availability.overridable": "upoważniona osoba może zdecydować inaczej",
  "availability.sourcesPartial": "Nie wszystkie źródła odpowiedziały: nie udało się odczytać nieobecności lub zobowiązań, więc nikt tutaj nie jest z pewnością pokazany jako wolny.",
  "availability.personalWorkspace": "Są Państwo w przestrzeni osobistej. Aby zobaczyć zespół, proszę przełączyć się w Ustawieniach na przestrzeń organizacji.",
  "availability.noOrganization": "To konto nie należy do żadnej organizacji, więc nie ma zespołu, o którym można raportować.",
  "availability.noRoster": "Ta organizacja nie ma aktywnych członków zespołu, więc nie ma o kim raportować.",
  "availability.noCompanyContext": "Ta przestrzeń nie może działać jako pracodawca, więc nie ma zespołu, o którym można raportować.",
  "account.title": "Prywatność i konto",
  "account.body":
    "Te strony otwierają się w przeglądarce, na stronie internetowej. Prośbę o dostęp do danych lub o usunięcie konta składa się tam, w sekcji Prywatność.",
  "account.privacy": "Prywatność, dane i usunięcie konta",
  "account.terms": "Warunki korzystania z usługi",
  "account.privacyPolicy": "Polityka prywatności",
  "account.deletionInfo": "Jak działa usuwanie konta (bez logowania)",
  "account.support": "Skontaktuj się z pomocą (info@labourmarket.ai)",
  "account.external": "Przeglądarka",
  "account.openFailed": "Nie udało się otworzyć linku na tym telefonie. Nic nie zostało zmienione.",
  "agencyOffers.title": "Oferty agencji",
  "agencyOffers.none": "Nikt jeszcze nie zaoferował kandydatów, brygady ani firmy do Państwa otwartych potrzeb.",
  "agencyOffers.candidatesIntro": "Kandydaci zaproponowani przez agencje do Państwa potrzeb:",
  "agencyOffers.teamsIntro": "Brygady i firmy, które zaoferowały się do Państwa potrzeb:",
  "agencyOffers.candidatesUnavailable": "Nie udało się teraz w pełni odczytać kandydatów zaproponowanych przez agencje.",
  "agencyOffers.teamsUnavailable": "Nie udało się teraz w pełni odczytać ofert brygad i firm.",
  "agencyOffers.teamStatusAgreed": "uzgodnione wstępnie",
  "agencyOffers.accept": "Przyjmij",
  "agencyOffers.decline": "Odrzuć",
  "agencyOffers.agree": "Uzgodnij wstępnie",
  "agencyOffers.accepted": "Przyjęto. Kandydat otrzymał propozycję rezerwacji — jego odpowiedź zobaczą Państwo tutaj.",
  "agencyOffers.declined": "Odrzucono. Agencja zobaczy Państwa decyzję.",
  "agencyOffers.failed": "Nie udało się zapisać decyzji — oferta mogła już zostać zamknięta. Proszę sprawdzić listę kandydatów.",
  "agencyOffers.teamAgreed": "Uzgodnione wstępnie — to jeszcze nie podpisana umowa. Proszę ustalić warunki w rozmowie, a potem przypisać zespół do projektu.",
  "agencyOffers.teamDeclined": "Odrzucono. Oferująca firma zobaczy Państwa odpowiedź.",
  "agencyOffers.termsByOther": "Zaproponowane przez drugą stronę",
  "agencyOffers.termsCapacity": "Osób",
  "agencyOffers.termsRate": "Stawka",
  "agencyOffers.termsPeriod": "Okres",
  "agencyOffers.termsPlace": "Miejsce pracy",
  "agencyOffers.termsScope": "Zakres prac",
  "agencyOffers.termsConditions": "Warunki i odpowiedzialność",
  "agencyOffers.termsAgreeNote": "Zgoda oznacza uzgodnienie wstępne — nie podpisaną umowę.",
  "agencyOffers.termsChanged": "Druga strona właśnie zaproponowała nowe warunki. Proszę sprawdzić najnowszą wersję, a potem odpowiedzieć.",
  "agencyOffers.termsAwaitOther": "To Państwa własne warunki — odpowiada druga strona.",
  "education.title": "Programy i grupy",
  "education.none": "Nie ma jeszcze programów. Zacznijmy od pierwszego.",
  "education.membersNotForRole": "Członkostwo w grupie nie jest dostępne dla Państwa roli. Uczących się może przypisać tylko właściciel, administrator lub kierownik samej placówki.",
  "education.noLearners": "Nie ma jeszcze przyjętych uczniów. Proszę zaprosić ucznia — przypisać go będzie można po przyjęciu zaproszenia.",
  "education.createProgramme": "Utwórz program",
  "education.createCohort": "Utwórz grupę",
  "education.assignLearner": "Przypisz ucznia",
  "education.inviteLearner": "Zaproś ucznia",
  "education.programmeCreated": "Program utworzony. Mogą Państwo teraz utworzyć grupę lub zaprosić uczniów.",
  "education.cohortCreated": "Grupa utworzona. Mogą Państwo przypisywać uczniów.",
  "education.assignDone": "Uczeń przypisany do grupy.",
  "education.inviteDone": "Zaproszenie wysłane. Uczeń dołączy do Państwa placówki, gdy je przyjmie.",
  "education.programmeName": "Nazwa programu",
  "education.programmeNamePlaceholder": "np. Kurs spawania",
  "education.cohortName": "Nazwa grupy",
  "education.cohortNamePlaceholder": "np. Jesień 2026",
  "education.cohortStarts": "Początek (data)",
  "education.cohortEnds": "Koniec (data)",
  "education.learnerEmail": "E-mail ucznia",
  "education.learnerEmailPlaceholder": "imie@poczta.pl",
  "education.learnerName": "Imię (opcjonalnie)",
  "education.confirm": "Potwierdź",
  "education.invalid": "Proszę sprawdzić nazwę, e-mail i daty (RRRR-MM-DD).",
  "education.notInstitution": "Programy i grupy są dla placówek szkoleniowych.",
  "education.review": "Sprawdź",
  "candidates.notFit": "Niedopasowany",
  "candidates.notFitReasonTitle": "Dlaczego nie pasuje?",
  "candidates.notFitReasonPlaceholder": "Proszę napisać krótki powód, np.: brak doświadczenia w tego rodzaju pracy.",
  "candidates.notFitReasonRequired": "Oznaczenie „Niedopasowany” wymaga krótkiego powodu.",
  "need.countryLabel": "Kraj, w którym będzie praca",
  "need.countryPlaceholder": "np. Szwecja lub SE",
  "need.countryRequired": "Proszę wybrać kraj, w którym będzie wykonywana praca.",
  "agency.title": "Zaproponuj kandydata",
  "agency.proposeTitle": "Zaproponuj kandydata",
  "agency.notAgency": "Ta przestrzeń nie jest agencją zatrudnienia, więc zaproszenia dla klientów tu nie obowiązują. Działania agencji dostępne są w przestrzeni agencji.",
  "agency.sharedIntro": "Wnioski udostępnione przez Państwa klientów:",
  "agency.sharedNone": "Żaden klient nie udostępnił jeszcze wniosku. Gdy połączony klient go udostępni, pojawi się tutaj.",
  "agency.proposalsIntro": "Państwa propozycje:",
  "agency.proposalsNone": "Brak propozycji. Gdy klient udostępni potrzebę, będą Państwo mogli zaproponować pracownika z listy.",
  "agency.rosterEmpty": "Państwa lista pracowników jest pusta, więc nie ma kogo zaproponować. Najpierw proszę zaprosić kandydata.",
  "agency.proposeDone": "Propozycja została zapisana — klient widzi ją przy swoim wniosku i może ją zaakceptować lub odrzucić.",
  "agency.proposeFor": "Zaproponuj kandydata",
  "agency.rosterWorker": "Pracownik z listy",
  "agency.noteLabel": "Uwaga (opcjonalnie)",
  "agency.notePlaceholder": "Np. 5 lat doświadczenia, może zacząć w poniedziałek",
  "agency.confirm": "Potwierdź",
  "inviteWorker.title": "Zaproś pracownika",
  "sentProposals.title": "Wysłane przez Państwa propozycje",
  "sentProposals.empty": "Jeszcze nie wysłano żadnych propozycji. Gdy zaproponują Państwo rezerwację pracownikowi, pojawi się tutaj razem z jego odpowiedzią.",
  "sentProposals.noDate": "Nie ustawiono daty rozpoczęcia",
  "sentProposals.noRole": "Zaangażowanie w pracę",
  "sentProposals.withdraw": "Wycofaj propozycję",
  "sentProposals.withdrawn": "Wycofano",
  "sentProposals.reasonTitle": "Powód (opcjonalnie)",
  "sentProposals.noteLabel": "Notatka (opcjonalnie)",
  "sentProposals.confirmWithdraw": "Potwierdź wycofanie",
  "sentProposals.reasonNotStored": "Państwa odpowiedź została zapisana. Tym razem nie udało się zapisać powodu.",
  "sentProposals.reschedule": "Zmień daty",
  "sentProposals.rescheduleAccepted": "Zmień daty (pracownik zdecyduje ponownie)",
  "sentProposals.reopenHint": "Pracownik już zaakceptował. Nowe daty ponownie otwierają propozycję: pracownik musi zaakceptować ją ponownie. Poprzednie uzgodnienie zostaje w historii.",
  "sentProposals.startDate": "Nowa data rozpoczęcia",
  "sentProposals.endDate": "Nowa data zakończenia (opcjonalnie)",
  "sentProposals.save": "Zapisz nowe daty",
  "sentProposals.reopened": "Nowe daty wysłane. Pracownik musi zaakceptować ponownie.",
  "sentProposals.sameDates": "To są już uzgodnione daty — nic się nie zmieniło.",
  "sentProposals.saved": "Daty zaktualizowane. Pracownik widzi nowe daty.",
  "sentProposals.status.proposed": "Zaproponowano",
  "sentProposals.status.accepted": "Zaakceptowano",
  "sentProposals.status.declined": "Odrzucono",
  "sentProposals.status.withdrawn": "Wycofano",
  "sentProposals.status.expired": "Wygasło",
  "sentProposals.reason.position_filled": "Stanowisko zostało już obsadzone",
  "sentProposals.reason.need_changed": "Nasze zapotrzebowanie się zmieniło",
  "sentProposals.reason.dates_changed": "Daty się zmieniły",
  "sentProposals.reason.other": "Inne",
  "inviteWorker.email": "E-mail pracownika",
  "inviteWorker.emailPlaceholder": "imie@przyklad.pl",
  "inviteWorker.note": "Uwaga (opcjonalnie)",
  "inviteWorker.notePlaceholder": "Np. start w październiku, budowa w Kownie",
  "inviteWorker.done": "Zaproszenie zostało zapisane. Nie wysyłamy e-maila — osoba loguje się na ten adres i akceptuje zaproszenie; wtedy pojawia się na Państwa liście.",
  "inviteWorker.exists": "Ta osoba jest już zaproszona lub jest już na Państwa liście — nic nowego nie zostało zapisane.",
  "absences.title": "Urlopy i nieobecności",
  "absences.myTitle": "Moje urlopy i nieobecności",
  "absences.myEmpty": "Brak jeszcze wniosków.",
  "absences.noWorker": "To konto nie ma jeszcze profilu pracownika, więc nie ma o co wnioskować.",
  "absences.requestHeading": "Wniosek o czas wolny",
  "absences.typeLabel": "Typ",
  "absences.startLabel": "Data rozpoczęcia",
  "absences.endLabel": "Data zakończenia",
  "absences.noteLabel": "Notatka",
  "absences.notePlaceholder": "Opcjonalna notatka dla kierownika",
  "absences.requestButton": "Wniosek",
  "absences.cancel": "Anuluj",
  "absences.managerTitle": "Wnioski do przeglądu",
  "absences.managerEmpty": "Brak oczekujących wniosków od Państwa pracowników.",
  "absences.unknownWorker": "Pracownik",
  "absences.approve": "Zatwierdź",
  "absences.reject": "Odrzuć",
  "absences.outcomeRequested": "Wniosek złożony.",
  "absences.outcomeCancelled": "Wniosek anulowany.",
  "absences.outcomeApproved": "Zatwierdzono.",
  "absences.outcomeRejected": "Odrzucono.",
  "absences.type.annual_leave": "Urlop wypoczynkowy",
  "absences.type.sickness": "Zwolnienie chorobowe",
  "absences.type.unpaid": "Urlop bezpłatny",
  "absences.type.training": "Szkolenie",
  "absences.type.other": "Inne",
  "absences.status.requested": "Wnioskowane",
  "absences.status.approved": "Zatwierdzone",
  "absences.status.rejected": "Odrzucone",
  "absences.status.cancelled": "Anulowane",
  "agencyInvite.title": "Zaproś klienta",
  "agencyInvite.email": "E-mail klienta",
  "agencyInvite.emailPlaceholder": "imie@firma.pl",
  "agencyInvite.done": "Zaproszenie zostało utworzone i czeka na przyjęcie przez klienta. Gdy klient je przyjmie i udostępni potrzebę, będą Państwo mogli zaproponować kandydatów.",
  "clientBridge.title": "Agencje pracy",
  "clientBridge.invitesIntro": "Agencje zapraszające Państwa do współpracy:",
  "clientBridge.none": "Nie czeka żadne zaproszenie od agencji i nie zostało nic do udostępnienia. Partnerami można zarządzać na stronie partnerów.",
  "clientBridge.shareIntro": "Potrzeby, które mogą Państwo udostępnić połączonej agencji:",
  "clientBridge.accept": "Przyjmij",
  "clientBridge.decline": "Odrzuć",
  "clientBridge.share": "Udostępnij",
  "clientBridge.accepted": "Połączono. Mogą Państwo teraz udostępniać potrzeby tej agencji i otrzymywać jej kandydatów.",
  "clientBridge.declined": "Odrzucono. Agencja zobaczy Państwa decyzję.",
  "clientBridge.shared": "Udostępniono. Agencja widzi tę potrzebę i może zaproponować do niej kandydatów.",
  "review.title": "Wpisy do potwierdzenia",
  "review.approve": "Zatwierdź",
  "review.requestChanges": "Poproś o zmiany",
  "review.reject": "Odrzuć",
  "review.noteApprove": "Notatka (opcjonalnie)",
  "review.noteChanges": "Co wymaga zmiany?",
  "review.noteReject": "Powód odrzucenia",
  "review.empty": "Obecnie nie ma nic do przejrzenia",
  "review.confirm": "Potwierdź",
  "review.cancel": "Anuluj",
};

const sv: Catalogue = {
  "app.name": "LabourMarket.ai",

  "nav.today": "I dag",
  "nav.journal": "Arbetsjournal",
  "nav.profile": "Profil",
  "nav.settings": "Inställningar",

  "auth.checking": "Kontrollerar din session…",
  "auth.signIn.title": "Logga in",
  "auth.signIn.email": "E-post",
  "auth.signIn.password": "Lösenord",
  "auth.signIn.submit": "Logga in",
  "auth.signIn.toRegister": "Skapa ett konto",
  "auth.register.title": "Skapa ett konto",
  "auth.register.submit": "Skapa konto",
  "auth.register.toSignIn": "Jag har redan ett konto",
  "auth.signIn.forgot": "Har du glömt ditt lösenord?",
  "auth.register.legal":
    "Genom att skapa ett konto godkänner du användarvillkoren och integritetspolicyn.",
  "auth.error.rejected": "E-postadressen och lösenordet stämde inte överens.",
  "auth.error.unreachable":
    "Vi kunde inte nå servern, så vi vet inte om uppgifterna stämmer. Kontrollera din anslutning och försök igen.",
  "auth.error.confirmationRequired":
    "Ditt konto har skapats. Bekräfta länken i din e-post och logga sedan in.",
  "auth.error.notConfigured":
    "Den här versionen saknar serverkonfiguration och kan därför inte logga in någon.",
  "auth.signOut": "Logga ut",

  "account.title": "Integritet och konto",
  "account.body":
    "Dessa öppnas i din webbläsare, på webbplatsen. Där, under Integritet, begär du ut dina uppgifter eller ber om att ditt konto raderas.",
  "account.privacy": "Integritet, dina uppgifter och radering av ditt konto",
  "account.terms": "Användarvillkor",
  "account.privacyPolicy": "Integritetspolicy",
  "account.deletionInfo": "Så fungerar radering av konto (ingen inloggning krävs)",
  "account.support": "Kontakta supporten (info@labourmarket.ai)",
  "account.external": "Webbläsare",
  "account.openFailed": "Länken kunde inte öppnas på den här telefonen. Inget ändrades.",

  "session.unavailable.title": "Vi kunde inte kontrollera din session",
  "session.unavailable.body":
    "Det här är inte samma sak som att vara utloggad – telefonens säkra lagring svarade inte. Försök igen.",
  "session.unavailable.retry": "Försök igen",

  "route.notFound.title": "Den skärmen finns inte i appen",
  "route.notFound.body":
    "Länken du följde leder inte någonstans här. Den kan vara avsedd för webbplatsen, eller så är den inaktuell. Inget skickades någonstans.",
  "route.notFound.action": "Tillbaka till appen",

  "crash.title": "Ett fel uppstod i appen",
  "crash.body":
    "Det här är ett fel i själva appen, inte något du gjorde, och inget skickades någonstans. Försök igen – om det fortsätter att hända, stäng appen och öppna den igen.",

  "config.problem.title": "Den här versionen är inte konfigurerad",
  "config.problem.body":
    "Appen kan inte starta förrän dessa värden har angetts. Inga uppgifter har skickats någonstans.",

  "workspace.title": "Agerar för",
  "workspace.loading": "Läser dina arbetsytor…",
  "workspace.active": "Aktiv",
  "workspace.switching": "Byter…",
  "workspace.failed.title": "Vi kunde inte läsa dina arbetsytor",
  "workspace.failed.body":
    "Det här är en misslyckad läsning, inte ett svar: det betyder inte att du inte tillhör någon organisation. Försök igen om en stund.",
  "workspace.pointerUnavailable":
    "Det här härleds från vad du tillhör, inte från ett val som sparats åt dig, och det kan inte ändras här ännu.",
  "workspace.switchFailed": "Arbetsytan ändrades inte. Inget flyttades.",
  "context.loading": "Läser dina roller…",
  "context.active": "Aktiv",
  "context.none": "Ingen deltagarroll är registrerad på det här kontot ännu. Det är vad vi läste – inte ett problem med appen.",
  "context.title": "Du arbetar som",
  "context.unavailable.title": "Vi kan inte lista dina kontexter ännu",
  "context.unavailable.body":
    "Appen kan logga in dig, men den kan ännu inte läsa vilka organisationer du tillhör. Inget saknas i ditt konto – den här klienten kan helt enkelt inte fråga ännu.",
  "context.mode.worker": "Jag själv",
  "context.mode.company": "Företag",
  "context.mode.agency": "Bemanningsföretag",
  "context.mode.customer": "Kund",

  "language.title": "Språk",
  "language.preview": "Förhandsversion av översättningen",

  "domain.loading": "Frågar servern…",
  "domain.retry": "Försök igen",
  "domain.failedTitle": "Vi kunde inte läsa in det här",
  "domain.unavailable.notConnectedYet": "Inte ansluten ännu",
  "domain.unavailable.signInAgain": "Logga in igen.",
  "domain.unavailable.offline": "Ingen anslutning. Inget skickades.",
  "domain.unavailable.unexpectedAnswer":
    "Servern svarade med något som appen inte förstod.",
  "domain.refused.no_credentials": "Logga in igen.",
  "domain.refused.invalid_token": "Din session har upphört. Logga in igen.",
  "domain.refused.no_profile": "Det här kontot har ingen profil ännu.",
  "domain.refused.not_authorized":
    "Servern avböjde den här begäran för det här kontot.",
  "domain.refused.rate_limited":
    "Servern bad appen att sakta ner. Försök igen om en stund.",
  "domain.refused.capability": "Servern avböjde den här begäran.",
  "domain.refused.identity_unavailable":
    "Vi kunde inte bekräfta vem du är. Det här är inget avslag – försök igen.",

  "today.signedInAs": "Inloggad som",
  "today.recentWork": "Senaste arbete",
  "today.navigation.work": "Mitt arbete",
  "today.navigation.communication": "Meddelanden och aviseringar",
  "today.navigation.market": "Lediga jobb och möjligheter",
  "today.navigation.planning": "Planering och frånvaro",
  "today.navigation.organization": "Organisation",
  "journal.empty": "Inga poster i arbetsjournalen ännu.",
  "journal.older": "Äldre poster",
  "journal.newer": "Nyare poster",
  "journal.latest": "Senaste posterna",
  "journal.pageEmpty": "Det finns inga poster på den här sidan.",
  "journal.logWork": "Registrera arbete",
  "journal.compose.title": "Registrera arbete",
  "journal.compose.intro":
    "Skriv vad du gjorde, med dina egna ord. Din arbetsjournal registrerar exakt det du skriver.",
  "journal.compose.date": "Datum för arbetet",
  "journal.compose.dateHint": "År-månad-dag, till exempel 2026-09-01",
  "journal.compose.today": "I dag",
  "journal.compose.yesterday": "I går",
  "journal.compose.notes": "Vad du gjorde",
  "journal.compose.notesHint":
    "Med dina egna ord. Tider och platser hör också hemma här.",
  "journal.compose.site": "Arbetsplats eller ort (valfritt)",
  "journal.compose.context": "Arbetskontext",
  "journal.compose.contextUnnamed": "Inte namngiven",
  "journal.compose.review": "Granska innan du sparar",
  "journal.compose.previewTitle": "Kontrollera detta innan det sparas",
  "journal.compose.previewNothingSaved":
    "Inget har sparats ännu. Det här är exakt vad som kommer att registreras.",
  "journal.compose.save": "Spara i min arbetsjournal",
  "journal.compose.edit": "Ändra något",
  "journal.compose.chooseContext": "Vilket arbete hör det här till?",
  "journal.compose.chooseContextBody":
    "Den här posten kan höra till fler än en av dina arbetskontexter, så inget förbereddes och inget sparades. Välj en.",
  "journal.compose.savedTitle": "Sparat i din arbetsjournal",
  "journal.compose.savedBody":
    "Det här är nu en registrerad post. Det är vad servern lagrade.",
  "journal.compose.another": "Registrera ett till",
  "journal.compose.backToJournal": "Tillbaka till journalen",
  "journal.compose.checkThis": "Kontrollera detta först",
  "journal.compose.invalidDate":
    "Skriv datumet som år-månad-dag, till exempel 2026-09-01. Inget skickades.",
  "journal.compose.futureDate":
    "Arbetsdatumet kan inte ligga i framtiden – en journalpost registrerar arbete som redan har utförts. Inget skickades.",
  "journal.compose.notesRequired":
    "Skriv vad du gjorde innan du sparar. Inget skickades.",
  "journal.compose.draftFailedTitle": "Vi kunde inte förbereda den här posten",
  "journal.compose.saveFailedTitle": "Vi kunde inte spara den här posten",
  "journal.compose.staleDraft":
    "Det här sparades inte: din journal ändrades efter att detta förbereddes, så kontrollen det byggde på är inaktuell. Granska det igen.",
  "journal.compose.noContext":
    "Det här kontot har ingen aktiv arbetskontext, så en post har ingenstans att registreras. Lägg först till var du arbetar på webbplatsen och registrera sedan arbete här.",
  "journal.compose.unsureSaved":
    "Anslutningen bröts efter att detta skickades, så vi vet inte om det kom fram. Öppna din arbetsjournal och kontrollera innan du skriver det igen. Att försöka igen kan inte skapa en dubblett.",
  "journal.compose.skillsAdded": "Nya färdigheter registrerade",
  "journal.compose.skillsStrengthened": "Färdigheter med nya belägg",
  "journal.compose.skillsClaims": "Förmågor som noterats utifrån dina ord",
  "journal.compose.skillsReview": "Väntar på din granskning",
  "journal.compose.noCvChange":
    "Inget nytt lades till i ditt Levande CV från den här posten.",
  "journal.compose.skillsPartial":
    "En del av uppdateringen av ditt Levande CV slutfördes inte. Själva posten är sparad.",
  "journal.compose.skillsFailed":
    "Uppdateringen av ditt Levande CV kördes inte den här gången. Själva posten är sparad.",
  "journal.compose.reviewOnWeb":
    "Det som väntar på granskning bekräftas på webbplatsen.",
  "profile.skillsEmpty": "Inga färdigheter registrerade ännu.",
  "journal.correct.action":
    "Rätta den här posten",
  "journal.correct.title":
    "Rätta en post",
  "journal.correct.intro":
    "Ändra det som är fel – orden, dagen eller arbetsplatsen. Den tidigare versionen finns kvar i din historik; dina summor räknar den rättade.",
  "journal.correct.nothingChanged":
    "Inget har ändrats ännu. Redigera först orden, dagen eller arbetsplatsen.",
  "journal.correct.previewTitle":
    "Kontrollera rättelsen innan den sparas",
  "journal.correct.before":
    "Nu",
  "journal.correct.after":
    "Efter rättelsen",
  "journal.correct.hours":
    "Timmar",
  "journal.correct.output":
    "Utfört arbete",
  "journal.correct.wasConfirmed":
    "En chef bekräftade den här posten. Bekräftelsen ligger kvar på den tidigare versionen; den rättade versionen sparas som ännu inte bekräftad.",
  "journal.correct.save":
    "Spara rättelsen",
  "journal.correct.savedTitle":
    "Rättelsen sparades",
  "journal.correct.savedBody":
    "Din journal och dina summor visar nu den rättade versionen.",
  "journal.correct.savedConfirmedBody":
    "Den rättade versionen är sparad och väntar på en chefs bekräftelse; den tidigare bekräftade versionen finns kvar i din historik.",
  "journal.correct.draftFailedTitle":
    "Vi kunde inte förbereda den här rättelsen",
  "journal.correct.saveFailedTitle":
    "Vi kunde inte spara den här rättelsen",
  "journal.correct.unsureSaved":
    "Rättelsen skickades men inget svar kom tillbaka, så vi kan inte avgöra om den sparades. Det är säkert att försöka igen: en rättelse som redan har kommit fram avvisas och sparas aldrig två gånger.",
  "journal.correct.staleDraft":
    "Det här sparades inte: din journal ändrades efter att rättelsen förbereddes. Granska den igen.",
  "journal.correct.superseded":
    "Den här posten har redan rättats eller tagits bort. Öppna journalen igen och rätta den aktuella versionen.",
  "journal.correct.notFound":
    "Den här posten finns inte bland dina senaste journalposter. Den kan redan ha rättats.",
  "journal.correct.conflict":
    "De nya orden anger en enda tidsåtgång för hela posten, men posten registrerar också ett utfört arbete, och båda behöver samma fält. Ange tiden per aktivitet, eller rätta posten på webbplatsen.",
  "journal.correct.missingTitle":
    "Den här posten kan inte rättas här",
  "today.openMessages":
    "Meddelanden",
  "messages.title":
    "Meddelanden",
  "messages.conversation":
    "Konversation",
  "messages.intro":
    "Dina konversationer i LabourMarket.ai. Meddelandena stannar i appen – inget skickas via e-post eller sms. Nya meddelanden visas när du öppnar den här skärmen.",
  "messages.none":
    "Du har inga konversationer ännu.",
  "messages.untitled":
    "Konversation",
  "messages.threadEmpty":
    "Inga meddelanden i den här konversationen ännu.",
  "messages.fromMe":
    "Du",
  "messages.fromThem":
    "Motparten",
  "messages.replyLabel":
    "Ditt svar",
  "messages.review":
    "Granska innan du skickar",
  "messages.emptyBody":
    "Skriv ett meddelande först.",
  "messages.previewTitle":
    "Kontrollera detta innan det skickas",
  "messages.previewNothingSent":
    "Inget har skickats ännu. Det här är exakt den text som den andra personen kommer att se.",
  "messages.send":
    "Skicka",
  "messages.sentTitle":
    "Skickat",
  "messages.sentBody":
    "Ditt meddelande finns i konversationen.",
  "messages.sentUnverified":
    "Servern tog emot ditt meddelande, men när det lästes tillbaka stämde det inte. Öppna konversationen igen och kontrollera.",
  "messages.writeAnother":
    "Skriv ett nytt meddelande",
  "messages.draftFailedTitle":
    "Vi kunde inte förbereda det här meddelandet",
  "messages.sendFailedTitle":
    "Vi kunde inte skicka det här meddelandet",
  "messages.unsureSent":
    "Meddelandet skickades men inget svar kom tillbaka, så vi kan inte avgöra om det kom fram. Öppna konversationen igen innan du skickar det en gång till.",
  "messages.staleDraft":
    "Inte skickat: ett nytt meddelande kom in i konversationen efter att du förberett ditt. Läs det och granska sedan ditt svar igen.",
  "messages.notFound":
    "Den här konversationen är inte din, eller så finns den inte längre.",
  "messages.noPermission":
    "Du får inte skriva i den här konversationen.",
  "today.openNotifications":
    "Aviseringar",
  "notifications.title":
    "Aviseringar",
  "notifications.intro":
    "Det som har hänt i ditt arbete, nyast först. När du öppnar en avisering markeras den som läst. Aviseringar skickas inte som push till din telefon – de visas här när du öppnar den här skärmen.",
  "notifications.none":
    "Du har inga aviseringar.",
  "notifications.unread":
    "Ny",
  "notifications.markAll":
    "Markera alla som lästa",
  "notifications.markFailedTitle":
    "Vi kunde inte markera detta som läst",
  "notifications.type.unknown":
    "En avisering",
  "notifications.type.event_absence_approved":
    "Din frånvaro godkändes",
  "notifications.type.event_absence_rejected":
    "Din frånvaro avböjdes",
  "notifications.type.event_absence_requested":
    "En frånvaro registrerades för dig",
  "notifications.type.event_booking_accepted":
    "Ditt bokningsförslag accepterades",
  "notifications.type.event_booking_declined":
    "Ditt bokningsförslag avböjdes",
  "notifications.type.event_booking_proposed":
    "Du har fått ett bokningsförslag",
  "notifications.type.event_booking_withdrawn":
    "Bokningsförslaget drogs tillbaka",
  "notifications.type.event_demand_interest_expressed":
    "En arbetstagare har visat intresse för ditt behov",
  "notifications.type.event_demand_interest_reviewed":
    "Ett företag har markerat ditt intresse som granskat",
  "notifications.type.event_document_ack_assigned":
    "Du ombads bekräfta att du har läst ett dokument.",
  "notifications.type.event_document_ack_completed":
    "Ett dokument som du skickade för bekräftelse har bekräftats.",
  "notifications.type.event_document_expiring":
    "Ett dokuments giltighet upphör snart.",
  "notifications.type.event_engagement_created":
    "Ett nytt engagemang skapades",
  "notifications.type.event_engagement_ended":
    "Engagemanget avslutades",
  "notifications.type.event_history_link_offered":
    "En organisation erbjuder att koppla din registrerade arbetshistorik till ditt konto",
  "notifications.type.event_invitation_accepted":
    "Någon har tackat ja till din inbjudan",
  "notifications.type.event_job_alert":
    "Det finns ett nytt jobb som passar det du söker",
  "notifications.type.event_journal_review_decided":
    "Din journalpost har granskats",
  "notifications.type.event_journal_review_decided_approved":
    "Din journalpost har bekräftats",
  "notifications.type.event_journal_review_decided_changes_requested":
    "Ändringar har begärts i din journalpost",
  "notifications.type.event_journal_review_decided_rejected":
    "Din journalpost har avvisats",
  "notifications.type.event_message_received":
    "Du har ett nytt meddelande",
  "notifications.type.event_saved_search_match":
    "En sparad sökning har nya resultat",
  "notifications.type.event_weekly_digest":
    "Din veckoöversikt över arbete och möjligheter är klar",
  "notifications.type.event_weekly_digest_journal":
    "Veckans sammanfattning av din arbetsjournal är klar",
  "notifications.type.event_weekly_digest_profile_completion":
    "För att visa dig passande jobb, bekräfta vilket arbete du utför",
  "notifications.type.event_work_task_assigned":
    "En uppgift har tilldelats dig",
  "notifications.type.event_workflow_decided":
    "Ett beslut har fattats om din godkännandeförfrågan",
  "notifications.type.event_workflow_delegated":
    "En godkännanderunda har lämnats över till dig",
  "notifications.type.event_workflow_escalated":
    "En godkännanderunda har passerat sin frist",
  "notifications.type.event_workflow_step_pending":
    "En godkännandeförfrågan väntar på ditt beslut",
  "today.openCalendar": "Min kalender",
  "calendar.title": "Min kalender",
  "calendar.openOnWeb": "Öppna hela kalendern på webbplatsen",
  "today.openProjects":
    "Mina projekt",
  "projects.title":
    "Mina projekt",
  "projects.detailTitle":
    "Projekt",
  "projects.none":
    "Du är inte tilldelad något projekt.",
  "projects.active":
    "Aktivt",
  "projects.ended":
    "Avslutat",
  "projects.asksCount":
    "Behövs fortfarande från dig",
  "projects.moreOnWeb":
    "Bara dina första projekt visas här. Webbplatsen listar alla.",
  "projects.notFound":
    "Det här projektet är inte ditt, eller så finns det inte bland projekten som visas här.",
  "projects.asksTitle":
    "Behövs fortfarande från dig",
  "projects.asksShownOf":
    "Visas här / fortfarande öppet totalt – hela listan finns på webbplatsen",
  "projects.asksUnavailable":
    "Det som fortfarande behövs från dig kunde inte läsas just nu. Försök igen, eller öppna projektet på webbplatsen.",
  "projects.asksNotRead":
    "Den här tilldelningen har avslutats. Det som begärdes av dig i den finns på projektets webbsida.",
  "projects.asksIncomplete":
    "Det finns mer öppet i dina projekt än appen kan lista, så det här projektets del kanske inte visas. Dess webbsida har hela listan.",
  "projects.asksNone":
    "Inget är öppet för dig i det här projektet.",
  "projects.ask.needed":
    "Behövs",
  "projects.ask.missing":
    "Saknas",
  "projects.ask.rejected":
    "Avvisat – behöver ett nytt",
  "projects.ask.expired":
    "Har gått ut",
  "projects.instructionTitle":
    "Senaste instruktion",
  "projects.answerInstruction":
    "Svara i Meddelanden",
  "projects.webDetail":
    "Hela projektsidan – etapper, dokument och teamet – finns på webbplatsen.",
  "messages.threadNotShown":
    "Konversationen visas inte på skärmen ännu. Vänta tills den har lästs in, läs den och granska sedan ditt svar.",
  "messages.newBeforeReview":
    "Ett nytt meddelande kom in i konversationen. Det visas nu ovanför – läs det och granska sedan ditt svar igen.",
  "profile.noWorkerProfile": "Det här kontot har ingen arbetstagarprofil ännu.",
  "profile.figuresTitle": "Färdigheter, med dina registrerade timmar",
  "profile.groupManagerConfirmed": "Bekräftade av en chef",
  "profile.groupJournalBacked": "Styrkta av din arbetsjournal",
  "profile.groupDeclared": "Angivna av dig",
  "profile.figuresUnavailable":
    "Timmar, andel och poster kunde inte läsas den här gången. Färdigheterna nedan är fortfarande dina registrerade färdigheter – inget visas som 0.",
  "profile.figuresLegend":
    "Timmar · andel av de timmar som tillskrivs en färdighet · poster, totalt. Samma siffror som på webbplatsen.",
  "profile.figuresNotRead": "siffrorna kunde inte läsas",
  "profile.noFigures": "inga registrerade timmar",
  "profile.involvedUnattributed": "ingår; tiden tillskrivs inte enbart den här färdigheten",
  "profile.hoursShort": "tim",
  "profile.entriesLabel": "poster",
  "profile.selfStatedMissing":
    "Förmågor som du noterat med dina egna ord visas inte på den här skärmen ännu; webbplatsen visar dem under dina färdigheter.",
  "profile.openJournal": "Öppna din arbetsjournal",
  "cv.workTitle": "Arbetslivserfarenhet",
  "cv.workEmpty": "Ingen arbetslivserfarenhet ännu.",
  "cv.workUntitled": "Arbete",
  "cv.now": "nu",
  "cv.addWork": "Lägg till arbete",
  "cv.languagesTitle": "Språk",
  "cv.languagesEmpty": "Inga språk ännu.",
  "cv.levelNative": "Modersmål",
  "cv.addLanguage": "Lägg till språk",
  "cv.save": "Spara",
  "cv.cancel": "Tillbaka",
  "cv.saveFailedTitle": "Vi kunde inte spara detta",
  "cv.work.title": "Lägg till arbete",
  "cv.work.titleLabel": "Vad var arbetet?",
  "cv.work.startLabel": "Startår",
  "cv.work.endLabel": "Slutår",
  "cv.work.ongoing": "Jag arbetar här fortfarande",
  "cv.work.titleRequired": "Skriv vad arbetet var, minst 3 tecken. Inget sparades.",
  "cv.work.yearInvalid": "Ange startåret med fyra siffror. Inget sparades.",
  "cv.work.endInvalid": "Ange ett slutår, inte före startåret, eller markera att du fortfarande arbetar här. Inget sparades.",
  "cv.language.title": "Lägg till språk",
  "cv.language.languageLabel": "Språk",
  "cv.language.levelLabel": "Nivå",
  "cv.language.chooseBoth": "Välj ett språk och en nivå. Inget sparades.",
  "cv.educationTitle": "Utbildning",
  "cv.educationEmpty": "Ingen utbildning ännu.",
  "cv.addEducation": "Lägg till utbildning",
  "cv.education.title": "Lägg till utbildning",
  "cv.education.institutionLabel": "Skola eller institution",
  "cv.education.programLabel": "Program eller område",
  "cv.education.typeLabel": "Typ",
  "cv.education.ongoing": "Jag studerar här fortfarande",
  "cv.education.institutionRequired": "Skriv namnet på skolan eller institutionen, minst 2 tecken. Inget sparades.",
  "cv.education.typeRequired": "Välj typ av utbildning. Inget sparades.",
  "cv.education.yearsInvalid": "Ange år med fyra siffror, slutet inte före starten. Inget sparades.",
  "today.openCandidates": "Hitta kandidater",
  "candidates.title": "Hitta kandidater",
  "candidates.noNeeds": "Inga öppna behov ännu.",
  "candidates.untitledNeed": "Behov",
  "candidates.interested": "Intresserade",
  "candidates.shortlisted": "På kortlistan",
  "candidates.open": "Visa kandidater",
  "candidates.allNeeds": "Alla behov",
  "candidates.found": "Kandidater",
  "candidates.none": "Inga kandidater för det här behovet ännu.",
  "candidates.onShortlist": "På kortlistan",
  "candidates.confirmTitle": "Lägga till på kortlistan?",
  "candidates.confirmBody": "Bara din organisation ser kortlistan. Inget skickas till personen.",
  "candidates.confirm": "Lägg till",
  "candidates.shortlist": "Kortlista",
  "candidates.notStructured": "Det här behovet har inget att matcha mot ännu. Lägg till typ av arbete eller färdigheter på webben.",
  "booking.propose": "Föreslå bokning",
  "booking.cannotContact": "Kontakt är inte möjlig ännu.",
  "booking.startLabel": "Startdatum",
  "booking.endLabel": "Slutdatum",
  "booking.noteLabel": "Meddelande till personen",
  "booking.review": "Granska",
  "booking.dateInvalid": "Ange datum som ÅÅÅÅ-MM-DD, slutet inte före starten. Inget skickades.",
  "booking.confirmTitle": "Skicka detta bokningsförslag?",
  "booking.confirmBody": "Personen ser det bland sina erbjudanden och svarar där.",
  "booking.confirm": "Skicka",
  "booking.sent": "Förslaget skickat.",
  "booking.failedTitle": "Vi kunde inte skicka förslaget",
  "needs.close": "Stäng behovet",
  "needs.reopen": "Öppna behovet igen",
  "needs.closeTitle": "Stänga det här behovet?",
  "needs.closeBody": "Det försvinner från jobbtavlan. Kandidaterna och kortlistan sparas.",
  "needs.reopenTitle": "Öppna det här behovet igen?",
  "needs.reopenBody": "Det kommer tillbaka på jobbtavlan.",
  "needs.closedLabel": "Stängt",
  "candidates.match.strong": "Stark matchning",
  "candidates.match.possible": "Möjlig matchning",
  "candidates.match.weak": "Svag matchning",
  "candidates.match.insufficient_data": "Inte tillräckligt med data",
  "cv.educationType.primary": "Grundskola",
  "cv.educationType.secondary": "Gymnasieskola",
  "cv.educationType.vocational": "Yrkesutbildning",
  "cv.educationType.college": "Högskola",
  "cv.educationType.university_bachelor": "Universitet (kandidat)",
  "cv.educationType.university_master": "Universitet (master)",
  "cv.educationType.doctorate": "Doktorsexamen",
  "cv.educationType.course_certificate": "Kurs / certifikat",
  "cv.educationType.other": "Annat",
  "journal.openProfile": "Se vad dessa poster sammantaget ger på din profil",

  "today.figuresTitle": "Ditt arbete i siffror",
  "today.periodToday": "I dag",
  "today.periodWeek": "Senaste 7 dagarna",
  "today.hoursLabel": "Timmar",
  "today.daysUnitLabel": "registrerat i dagar",
  "today.entriesLabel": "Poster",
  "today.daysLabel": "Dagar",
  "today.confirmedLabel": "Bekräftat av en chef, tim",
  "today.periodEmpty": "Inget registrerat under den här perioden.",
  "today.periodMissing": "Servern skickade ingen siffra för den här perioden.",
  "today.dominantTitle": "Största andelen av dina timmar, senaste 7 dagarna",
  "today.dominantShare": "av de timmar som tillskrivs en färdighet",
  "today.dominantNone":
    "Inga timmar tillskrivna en enskild färdighet under de senaste 7 dagarna.",
  "today.coverageTruncated":
    "Siffrorna bygger på de senast lästa posterna – äldre poster ingår inte.",
  "today.figuresScope":
    "Från dina egna poster i arbetsjournalen, enligt samma regel som på webbplatsen. Kalenderdagarna slutar i dag (UTC).",
  "today.openJournal": "Öppna din arbetsjournal",
  "today.openProfile": "Öppna din profil och dina färdigheter",
  "today.openNeed": "Lägg upp ett behov av personal",
  "need.title": "Lägg upp ett behov",
  "need.intro": "Ett personalbehov för organisationen du agerar för. Du granskar det innan det skapas; arbetstagare som får se det hittar det på sin tavla.",
  "need.descriptionLabel": "Vad behöver du?",
  "need.descriptionHint": "Med dina egna ord – arbetet, när och hur många personer.",
  "need.roleLabel": "Roll",
  "need.locationLabel": "Plats",
  "need.teamSizeLabel": "Hur många personer",
  "need.teamSizeHint": "Ett heltal",
  "need.urgencyLabel": "Hur brådskande",
  "need.urgency.flexible": "Flexibelt",
  "need.urgency.this_week": "Den här veckan",
  "need.urgency.urgent": "Brådskande",
  "need.descriptionRequired": "Skriv åtminstone några ord om vad du behöver. Inget skickades.",
  "need.teamSizeInvalid": "Antalet personer måste vara ett heltal från 1 och uppåt. Inget skickades.",
  "need.review": "Granska innan du skapar",
  "need.cancel": "Tillbaka",
  "need.previewTitle": "Kontrollera innan du skapar det",
  "need.previewBody": "Inget har skapats ännu.",
  "need.actingFor": "För",
  "need.confirm": "Skapa behovet",
  "need.edit": "Redigera",
  "need.sentTitle": "Skapat",
  "need.sentBody": "Behovet är nu öppet för organisationen. Du kan följa det på webbplatsen.",
  "need.done": "Tillbaka till I dag",
  "need.overLimit": "Organisationen har nått gränsen för aktiva tjänster i sin plan. Inget skapades – stäng ett behov eller byt plan på webbplatsen.",
  "need.draftFailedTitle": "Vi kunde inte förbereda det här behovet",
  "need.sendFailedTitle": "Vi kunde inte skapa det här behovet",
  "today.openJobs": "Bläddra bland lediga jobb",
  "jobs.title": "Jobb",
  "jobs.intro": "Den offentliga jobbtavlan – samma annonser som på webbplatsen. Detaljer som arbetsgivaren och hur du söker öppnas på webbsidan som du.",
  "jobs.queryLabel": "Sök",
  "jobs.queryHint": "Ett yrke eller ett ord ur titeln, på valfritt språk",
  "jobs.search": "Sök jobb",
  "jobs.total": "Jobb",
  "jobs.page": "sida",
  "jobs.none": "Inga jobb matchar den här sökningen just nu.",
  "jobs.prev": "Föregående sida",
  "jobs.next": "Nästa sida",
  "jobs.openWeb": "Öppna hela annonsen",
  "jobs.positions": "Tjänster",
  "jobs.compensation": "Lön",
  "jobs.published": "Publicerad",
  "jobs.untitled": "Jobb",
  "jobs.notProvisioned": "Jobbtavlan är inte aktiverad i den här miljön.",
  "jobs.unavailable": "Jobbtavlan svarade inte i tid. Det är inte samma sak som att det inte finns några jobb – försök igen.",
  "jobs.linkedNotFound": "Det jobbet finns inte längre på tavlan (det kan ha stängts).",
  "today.openOpportunities": "Se behov som är öppna för dig",
  "today.openAvailability": "Vem i din personalstyrka är ledig",
  "opportunities.title": "Möjligheter",
  "opportunities.intro": "Behov som är synliga för dig just nu. När du visar intresse ser behovets ägare det i sin egen vy – inget lämnar plattformen.",
  "opportunities.noneVisible": "Inga behov är synliga för dig just nu. När en organisation som du är kopplad till öppnar ett behov visas det här.",
  "opportunities.express": "Jag är intresserad",
  "opportunities.noteLabel": "Ett meddelande till dem (valfritt)",
  "opportunities.noteHint": "En mening om varför eller när – de läser den precis som den är skriven.",
  "opportunities.draft": "Granska innan du skickar",
  "opportunities.previewTitle": "Kontrollera innan du skickar",
  "opportunities.previewBody": "Inget har skickats ännu.",
  "opportunities.alreadyExpressed": "Du har redan visat intresse för det här behovet; om du skickar igen uppdateras det.",
  "opportunities.confirm": "Skicka",
  "opportunities.cancel": "Tillbaka",
  "opportunities.sentTitle": "Skickat",
  "opportunities.sentBody": "Ägaren av det här behovet kan nu se ditt intresse i sin egen vy.",
  "opportunities.sentStatus": "Status",
  "opportunities.another": "Tillbaka till listan",
  "opportunities.notVisible": "Det behovet är inte längre synligt för dig (det kan ha stängts).",
  "opportunities.draftFailedTitle": "Vi kunde inte förbereda detta",
  "opportunities.sendFailedTitle": "Vi kunde inte skicka detta",
  "availability.title": "Vem är ledig",
  "availability.intro": "Din aktiva personalstyrka under de kommande 7 dagarna. Bokad är inte detsamma som otillgänglig: en överlappning är en varning, inte ett avslag.",
  "availability.actingFor": "Agerar för",
  "availability.window": "Period",
  "availability.rosterTotal": "Personer i personalstyrkan",
  "availability.state.free": "ledig",
  "availability.state.committed": "bokad",
  "availability.state.unavailable": "otillgänglig",
  "availability.notFreeUntil": "inte ledig förrän",
  "availability.committedTo": "bokad för",
  "availability.overridable": "en behörig person kan åsidosätta",
  "availability.sourcesPartial": "Inte alla källor svarade: frånvaro eller åtaganden kunde inte läsas, så ingen här rapporteras som säkert ledig.",
  "availability.personalWorkspace": "Du är i ditt personliga utrymme. Byt till en organisations arbetsyta i Inställningar för att se dess personalstyrka.",
  "availability.noOrganization": "Det här kontot tillhör ingen organisation, så det finns ingen personalstyrka att rapportera om.",
  "availability.noRoster": "Den här organisationen har inga aktiva personer i personalstyrkan, så det finns ingen att rapportera om.",
  "availability.noCompanyContext": "Den här arbetsytan kan inte agera som arbetsgivare, så det finns ingen personalstyrka att rapportera om.",
  // Offers screen (#3218): added with the other six catalogues' offers keys.
  "today.openOffers": "Erbjudanden och inbjudningar till dig",
  "offers.title": "Erbjudanden",
  "offers.reviewNotice": "Om du tackar ja kan en chef på {organization} läsa det arbete du registrerar för dem och attestera det. Till dess förblir det din egen post.",
  "offers.as": "Som",
  "offers.relationship.collaborator": "Medarbetare",
  "offers.relationship.consultant": "Konsult",
  "offers.relationship.employee": "Anställd",
  "offers.relationship.freelancer": "Frilansare",
  "offers.relationship.manager": "Chef",
  "offers.relationship.owner": "Ägare",
  "offers.relationship.student": "Student",
  "offers.relationship.unemployed": "Arbetslös",
  "offers.relationship.volunteer": "Volontär",
  "offers.relationship.intern": "Praktikant",
  "offers.relationship.external_manager": "Extern chef (beställare)",
  "offers.relationship.other": "Annan relation",
  "offers.intro": "Arbetserbjudanden och inbjudningar till dig. Inget ändras förrän du bekräftar ditt svar.",
  "offers.bookingsHeading": "Arbetserbjudanden",
  "offers.invitationsHeading": "Inbjudningar",
  "offers.noBookings": "Inga arbetserbjudanden väntar på ditt svar.",
  "offers.noInvitations": "Inga inbjudningar väntar på ditt svar.",
  "offers.untitledBooking": "Arbetserbjudande",
  "offers.untitledInvitation": "Inbjudan",
  "offers.from": "Från",
  "offers.dates": "Period",
  "offers.answerBy": "Svara senast",
  "offers.termsChanged": "Företaget ändrade villkoren. Du hade godkänt: {previous}. Ta ställning på nytt till de nya datumen.",
  "offers.accept": "Tacka ja",
  "offers.decline": "Tacka nej",
  "offers.previewAcceptBooking": "Tacka ja till det här arbetserbjudandet?",
  "offers.previewDeclineBooking": "Tacka nej till det här arbetserbjudandet?",
  "offers.previewAcceptInvitation": "Tacka ja till den här inbjudan?",
  "offers.previewBody": "Det här är ett riktigt svar: den andra parten ser det. Inget har skickats ännu.",
  "offers.confirm": "Bekräfta svaret",
  "offers.cancel": "Tillbaka",
  "offers.doneTitle": "Ditt svar är registrerat",
  "offers.doneBody": "Den andra parten ser det nu.",
  "offers.backToList": "Tillbaka till erbjudandena",
  "offers.prepareFailedTitle": "Det här svaret kunde inte förberedas",
  "offers.confirmFailedTitle": "Ditt svar registrerades inte",
  "offers.clash": "Den här perioden krockar med arbete som du redan har tackat ja till. Öppna erbjudandet på webbplatsen för att se krocken och bestäm där.",
  "offers.changed": "Det här erbjudandet har ändrats eller har redan besvarats. Gå tillbaka för att se den aktuella listan.",
  "agencyOffers.title": "Erbjudanden från bemanningsföretag",
  "agencyOffers.none": "Ingen har ännu erbjudit kandidater, ett arbetslag eller ett företag för dina öppna förfrågningar.",
  "agencyOffers.candidatesIntro": "Kandidater som bemanningsföretag erbjudit för era behov:",
  "agencyOffers.teamsIntro": "Arbetslag och företag som erbjudits för dina förfrågningar:",
  "agencyOffers.candidatesUnavailable": "Kandidater som bemanningsföretag erbjudit kunde inte läsas fullständigt just nu.",
  "agencyOffers.teamsUnavailable": "Erbjudanden från brigader och företag kunde inte läsas fullständigt just nu.",
  "agencyOffers.teamStatusAgreed": "överenskommet i princip",
  "agencyOffers.accept": "Acceptera",
  "agencyOffers.decline": "Avböj",
  "agencyOffers.agree": "Kom överens i princip",
  "agencyOffers.accepted": "Accepterat. Kandidaten fick ett bokningsförslag — svaret ser du här.",
  "agencyOffers.declined": "Avböjt. Bemanningsföretaget ser ditt beslut.",
  "agencyOffers.failed": "Beslutet kunde inte sparas — erbjudandet kan redan vara stängt. Kontrollera kandidatlistan.",
  "agencyOffers.teamAgreed": "Överenskommet i princip — inte ett undertecknat avtal. Gör upp om villkoren i samtalet och tilldela sedan teamet ett projekt.",
  "agencyOffers.teamDeclined": "Avböjt. Det erbjudande företaget ser ditt svar.",
  "agencyOffers.termsByOther": "Föreslaget av den andra parten",
  "agencyOffers.termsCapacity": "Personer",
  "agencyOffers.termsRate": "Pris",
  "agencyOffers.termsPeriod": "Period",
  "agencyOffers.termsPlace": "Arbetsplats",
  "agencyOffers.termsScope": "Arbetets omfattning",
  "agencyOffers.termsConditions": "Villkor och ansvar",
  "agencyOffers.termsAgreeNote": "Att godkänna betyder överenskommet i princip – inget undertecknat avtal.",
  "agencyOffers.termsChanged": "Den andra parten har just föreslagit nya villkor. Granska den senaste versionen och svara sedan.",
  "agencyOffers.termsAwaitOther": "Det här är dina egna villkor – den andra parten svarar på dem.",
  "education.title": "Program och kohorter",
  "education.none": "Inga program ännu. Låt oss börja med det första.",
  "education.membersNotForRole": "Gruppmedlemskap är inte tillgängligt för din roll. Bara institutionens egen ägare, administratör eller chef kan tilldela elever.",
  "education.noLearners": "Inga accepterade elever ännu. Bjud in en elev — du kan tilldela när inbjudan har accepterats.",
  "education.createProgramme": "Skapa program",
  "education.createCohort": "Skapa grupp",
  "education.assignLearner": "Tilldela elev",
  "education.inviteLearner": "Bjud in en studerande",
  "education.programmeCreated": "Program skapat. Du kan nu skapa en grupp eller bjuda in elever.",
  "education.cohortCreated": "Grupp skapad. Du kan tilldela elever.",
  "education.assignDone": "Elev tilldelad gruppen.",
  "education.inviteDone": "Inbjudan har skickats med e-post. Eleven ansluter till din institution när hen har accepterat.",
  "education.programmeName": "Programnamn",
  "education.programmeNamePlaceholder": "t.ex. Svetskurs",
  "education.cohortName": "Gruppnamn",
  "education.cohortNamePlaceholder": "t.ex. Hösten 2026",
  "education.cohortStarts": "Start (datum)",
  "education.cohortEnds": "Slut (datum)",
  "education.learnerEmail": "Elevens e-post",
  "education.learnerEmailPlaceholder": "namn@mail.se",
  "education.learnerName": "Namn (valfritt)",
  "education.confirm": "Bekräfta",
  "education.invalid": "Kontrollera namnet, e-postadressen och datumen (ÅÅÅÅ-MM-DD).",
  "education.notInstitution": "Program och grupper är till för utbildningsanordnare.",
  "education.review": "Granska",
  "candidates.notFit": "Passar inte",
  "candidates.notFitReasonTitle": "Varför passar hen inte?",
  "candidates.notFitReasonPlaceholder": "Skriv en kort anledning, t.ex.: saknar erfarenhet av den här typen av arbete.",
  "candidates.notFitReasonRequired": "Att markera ”Passar inte” kräver en kort anledning.",
  "need.countryLabel": "Land där arbetet utförs",
  "need.countryPlaceholder": "t.ex. Sverige eller SE",
  "need.countryRequired": "Välj landet där arbetet utförs.",
  "agency.title": "Föreslå en kandidat",
  "agency.proposeTitle": "Föreslå en kandidat",
  "agency.notAgency": "Den här arbetsytan är inte ett bemanningsföretag, så kundinbjudningar gäller inte här. Bemanningsåtgärder finns i en arbetsyta för bemanningsföretag.",
  "agency.sharedIntro": "Förfrågningar som dina kunder har delat:",
  "agency.sharedNone": "Ingen kund har delat en förfrågan ännu. När en ansluten kund delar en visas den här.",
  "agency.proposalsIntro": "Dina förslag:",
  "agency.proposalsNone": "Inga förslag ännu. När en kund delar ett behov kan du föreslå en arbetstagare ur personalpoolen.",
  "agency.rosterEmpty": "Din personalpool är tom, så det finns ingen att föreslå ännu. Bjud in en kandidat först.",
  "agency.proposeDone": "Förslaget är registrerat – kunden ser det på sin förfrågan och kan acceptera eller avböja.",
  "agency.proposeFor": "Föreslå en kandidat",
  "agency.rosterWorker": "Arbetstagare i personalpoolen",
  "agency.noteLabel": "Anteckning (valfritt)",
  "agency.notePlaceholder": "T.ex. 5 års erfarenhet, kan börja på måndag",
  "agency.confirm": "Bekräfta",
  "inviteWorker.title": "Bjud in en arbetstagare",
  "sentProposals.title": "Förslag du har skickat",
  "sentProposals.empty": "Inga förslag skickade ännu. När du föreslår en bokning för en arbetstagare visas den här tillsammans med svaret.",
  "sentProposals.noDate": "Inget startdatum angivet",
  "sentProposals.noRole": "Arbetsuppdrag",
  "sentProposals.withdraw": "Dra tillbaka förslaget",
  "sentProposals.withdrawn": "Tillbakadragen",
  "sentProposals.reasonTitle": "Anledning (valfritt)",
  "sentProposals.noteLabel": "Anteckning (valfritt)",
  "sentProposals.confirmWithdraw": "Bekräfta tillbakadragande",
  "sentProposals.reasonNotStored": "Ditt svar sparades. Anledningen kunde inte sparas den här gången.",
  "sentProposals.reschedule": "Ändra datum",
  "sentProposals.rescheduleAccepted": "Ändra datum (arbetstagaren bestämmer igen)",
  "sentProposals.reopenHint": "Arbetstagaren har redan godkänt. Nya datum öppnar förslaget igen: arbetstagaren måste godkänna på nytt. Den tidigare överenskommelsen finns kvar i historiken.",
  "sentProposals.startDate": "Nytt startdatum",
  "sentProposals.endDate": "Nytt slutdatum (valfritt)",
  "sentProposals.save": "Spara nya datum",
  "sentProposals.reopened": "Nya datum skickade. Arbetstagaren måste godkänna på nytt.",
  "sentProposals.sameDates": "Det här är de godkända datumen — inget ändrades.",
  "sentProposals.saved": "Datumen har uppdaterats. Arbetstagaren ser de nya datumen.",
  "sentProposals.status.proposed": "Föreslagen",
  "sentProposals.status.accepted": "Godtagen",
  "sentProposals.status.declined": "Avböjd",
  "sentProposals.status.withdrawn": "Tillbakadragen",
  "sentProposals.status.expired": "Utgången",
  "sentProposals.reason.position_filled": "Tjänsten är redan tillsatt",
  "sentProposals.reason.need_changed": "Vårt behov har ändrats",
  "sentProposals.reason.dates_changed": "Datumen har ändrats",
  "sentProposals.reason.other": "Annat",
  "inviteWorker.email": "Arbetstagarens e-post",
  "inviteWorker.emailPlaceholder": "namn@exempel.se",
  "inviteWorker.note": "Anteckning (valfritt)",
  "inviteWorker.notePlaceholder": "T.ex. start i oktober, arbetsplats i Kaunas",
  "inviteWorker.done": "Inbjudan är registrerad. Inget e-postmeddelande skickas – personen loggar in med den adressen och accepterar; därefter visas hen i din personalpool.",
  "inviteWorker.exists": "Den här personen är redan inbjuden eller finns redan i din personalpool – inget nytt har registrerats.",
  "absences.title": "Ledighet och frånvaro",
  "absences.myTitle": "Min ledighet och frånvaro",
  "absences.myEmpty": "Inga begäranden ännu.",
  "absences.noWorker": "Det här kontot har ännu ingen arbetstagarprofil, så det finns inget att begära.",
  "absences.requestHeading": "Begär ledigt",
  "absences.typeLabel": "Typ",
  "absences.startLabel": "Startdatum",
  "absences.endLabel": "Slutdatum",
  "absences.noteLabel": "Anteckning",
  "absences.notePlaceholder": "Valfri anteckning till din chef",
  "absences.requestButton": "Begär",
  "absences.cancel": "Avbryt",
  "absences.managerTitle": "Begäranden att granska",
  "absences.managerEmpty": "Inga väntande begäranden från dina arbetstagare.",
  "absences.unknownWorker": "Arbetstagare",
  "absences.approve": "Godkänn",
  "absences.reject": "Avvisa",
  "absences.outcomeRequested": "Begäran skickad.",
  "absences.outcomeCancelled": "Begäran avbruten.",
  "absences.outcomeApproved": "Godkänd.",
  "absences.outcomeRejected": "Avvisad.",
  "absences.type.annual_leave": "Semester",
  "absences.type.sickness": "Sjukfrånvaro",
  "absences.type.unpaid": "Tjänstledighet utan lön",
  "absences.type.training": "Utbildning",
  "absences.type.other": "Övrigt",
  "absences.status.requested": "Begärd",
  "absences.status.approved": "Godkänd",
  "absences.status.rejected": "Avvisad",
  "absences.status.cancelled": "Avbruten",
  "agencyInvite.title": "Bjud in en kund",
  "agencyInvite.email": "Kundens e-post",
  "agencyInvite.emailPlaceholder": "namn@foretag.se",
  "agencyInvite.done": "Inbjudan är skapad och väntar på att kunden accepterar. När kunden har accepterat och delat ett behov kan du föreslå kandidater.",
  "clientBridge.title": "Bemanningsföretag",
  "clientBridge.invitesIntro": "Bemanningsföretag som bjuder in dig till samarbete:",
  "clientBridge.none": "Ingen inbjudan från bemanningsföretag väntar och det finns inget kvar att dela. Hantera partner på partnersidan.",
  "clientBridge.shareIntro": "Behov som du kan dela med ett anslutet bemanningsföretag:",
  "clientBridge.accept": "Acceptera",
  "clientBridge.decline": "Avböj",
  "clientBridge.share": "Dela",
  "clientBridge.accepted": "Ansluten. Du kan nu dela behov med det här bemanningsföretaget och ta emot dess kandidater.",
  "clientBridge.declined": "Avböjt. Bemanningsföretaget ser ditt beslut.",
  "clientBridge.shared": "Delat. Bemanningsföretaget ser det här behovet och kan föreslå kandidater för det.",
  "review.title": "Poster att bekräfta",
  "review.approve": "Godkänn",
  "review.requestChanges": "Begär ändringar",
  "review.reject": "Avvisa",
  "review.noteApprove": "Kommentar (valfritt)",
  "review.noteChanges": "Vad behöver ändras?",
  "review.noteReject": "Anledning till avvisning",
  "review.empty": "Inget att granska just nu",
  "review.confirm": "Bekräfta",
  "review.cancel": "Avbryt",
};

const da: Catalogue = {
  "app.name": "LabourMarket.ai",

  "nav.today": "I dag",
  "nav.journal": "Arbejdsjournal",
  "nav.profile": "Profil",
  "nav.settings": "Indstillinger",

  "auth.checking": "Kontrollerer din session…",
  "auth.signIn.title": "Log ind",
  "auth.signIn.email": "E-mail",
  "auth.signIn.password": "Adgangskode",
  "auth.signIn.submit": "Log ind",
  "auth.signIn.toRegister": "Opret en konto",
  "auth.register.title": "Opret en konto",
  "auth.register.submit": "Opret konto",
  "auth.register.toSignIn": "Jeg har allerede en konto",
  "auth.signIn.forgot": "Har du glemt din adgangskode?",
  "auth.register.legal":
    "Ved at oprette en konto accepterer du brugervilkårene og privatlivspolitikken.",
  "auth.error.rejected": "E-mailadressen og adgangskoden passede ikke sammen.",
  "auth.error.unreachable":
    "Vi kunne ikke få forbindelse til serveren, så vi ved ikke, om oplysningerne er rigtige. Tjek din forbindelse, og prøv igen.",
  "auth.error.confirmationRequired":
    "Din konto er oprettet. Bekræft linket i din e-mail, og log derefter ind.",
  "auth.error.notConfigured":
    "Denne version mangler serverkonfiguration og kan derfor ikke logge nogen ind.",
  "auth.signOut": "Log ud",

  "account.title": "Privatliv og konto",
  "account.body":
    "Disse åbner i din browser på hjemmesiden. Dér kan du under Privatliv få dine oplysninger udleveret eller bede om at få din konto slettet.",
  "account.privacy": "Privatliv, dine oplysninger og sletning af din konto",
  "account.terms": "Brugervilkår",
  "account.privacyPolicy": "Privatlivspolitik",
  "account.deletionInfo": "Sådan fungerer sletning af kontoen (kræver ikke login)",
  "account.support": "Kontakt support (info@labourmarket.ai)",
  "account.external": "Browser",
  "account.openFailed": "Linket kunne ikke åbnes på denne telefon. Intet blev ændret.",

  "session.unavailable.title": "Vi kunne ikke kontrollere din session",
  "session.unavailable.body":
    "Det er ikke det samme som at være logget ud – telefonens sikre lager svarede ikke. Prøv igen.",
  "session.unavailable.retry": "Prøv igen",

  "route.notFound.title": "Den skærm findes ikke i appen",
  "route.notFound.body":
    "Det link, du fulgte, fører ingen steder hen her. Det kan være beregnet til hjemmesiden, eller det kan være forældet. Intet blev sendt nogen steder hen.",
  "route.notFound.action": "Tilbage til appen",

  "crash.title": "Der opstod en fejl i appen",
  "crash.body":
    "Det er en fejl i selve appen, ikke noget, du gjorde, og intet blev sendt nogen steder hen. Prøv igen – hvis det bliver ved med at ske, så luk appen, og åbn den igen.",

  "config.problem.title": "Denne version er ikke konfigureret",
  "config.problem.body":
    "Appen kan ikke starte, før disse værdier er angivet. Ingen oplysninger er sendt nogen steder hen.",

  "workspace.title": "Handler for",
  "workspace.loading": "Henter dine arbejdsområder…",
  "workspace.active": "Aktiv",
  "workspace.switching": "Skifter…",
  "workspace.failed.title": "Vi kunne ikke hente dine arbejdsområder",
  "workspace.failed.body":
    "Det er en mislykket hentning, ikke et svar: Det betyder ikke, at du ikke tilhører nogen organisation. Prøv igen om lidt.",
  "workspace.pointerUnavailable":
    "Det er afledt af, hvad du tilhører, ikke af et valg, der er gemt for dig, og det kan ikke ændres her endnu.",
  "workspace.switchFailed": "Arbejdsområdet blev ikke ændret. Intet blev flyttet.",
  "context.loading": "Henter dine roller…",
  "context.active": "Aktiv",
  "context.none": "Der er endnu ikke registreret nogen deltagerrolle på denne konto. Det er, hvad vi læste – ikke et problem med appen.",
  "context.title": "Du arbejder som",
  "context.unavailable.title": "Vi kan ikke vise dine kontekster endnu",
  "context.unavailable.body":
    "Appen kan logge dig ind, men den kan endnu ikke læse, hvilke organisationer du tilhører. Der mangler intet på din konto – appen kan bare ikke spørge endnu.",
  "context.mode.worker": "Mig selv",
  "context.mode.company": "Virksomhed",
  "context.mode.agency": "Bureau",
  "context.mode.customer": "Kunde",

  "language.title": "Sprog",
  "language.preview": "Forhåndsvisning af oversættelsen",

  "domain.loading": "Spørger serveren…",
  "domain.retry": "Prøv igen",
  "domain.failedTitle": "Vi kunne ikke indlæse dette",
  "domain.unavailable.notConnectedYet": "Ikke tilsluttet endnu",
  "domain.unavailable.signInAgain": "Log ind igen.",
  "domain.unavailable.offline": "Ingen forbindelse. Intet blev sendt.",
  "domain.unavailable.unexpectedAnswer":
    "Serveren svarede med noget, som appen ikke forstod.",
  "domain.refused.no_credentials": "Log ind igen.",
  "domain.refused.invalid_token": "Din session er udløbet. Log ind igen.",
  "domain.refused.no_profile": "Denne konto har ingen profil endnu.",
  "domain.refused.not_authorized":
    "Serveren afviste denne anmodning for denne konto.",
  "domain.refused.rate_limited":
    "Serveren bad appen om at sætte farten ned. Prøv igen om lidt.",
  "domain.refused.capability": "Serveren afviste denne anmodning.",
  "domain.refused.identity_unavailable":
    "Vi kunne ikke bekræfte, hvem du er. Det er ikke et afslag – prøv igen.",

  "today.signedInAs": "Logget ind som",
  "today.recentWork": "Seneste arbejde",
  "today.navigation.work": "Mit arbejde",
  "today.navigation.communication": "Beskeder og notifikationer",
  "today.navigation.market": "Ledige job og muligheder",
  "today.navigation.planning": "Planlægning og fravær",
  "today.navigation.organization": "Organisation",
  "journal.empty": "Ingen poster i arbejdsjournalen endnu.",
  "journal.older": "Ældre poster",
  "journal.newer": "Nyere poster",
  "journal.latest": "Seneste poster",
  "journal.pageEmpty": "Der er ingen poster på denne side.",
  "journal.logWork": "Registrér arbejde",
  "journal.compose.title": "Registrér arbejde",
  "journal.compose.intro":
    "Skriv, hvad du lavede, med dine egne ord. Din arbejdsjournal registrerer præcis det, du skriver.",
  "journal.compose.date": "Dato for arbejdet",
  "journal.compose.dateHint": "År-måned-dag, for eksempel 2026-09-01",
  "journal.compose.today": "I dag",
  "journal.compose.yesterday": "I går",
  "journal.compose.notes": "Hvad du lavede",
  "journal.compose.notesHint":
    "Med dine egne ord. Tider og steder hører også hjemme her.",
  "journal.compose.site": "Arbejdsplads eller by (valgfrit)",
  "journal.compose.context": "Arbejdskontekst",
  "journal.compose.contextUnnamed": "Ikke navngivet",
  "journal.compose.review": "Gennemgå, før du gemmer",
  "journal.compose.previewTitle": "Kontrollér dette, før det gemmes",
  "journal.compose.previewNothingSaved":
    "Intet er gemt endnu. Dette er præcis, hvad der bliver registreret.",
  "journal.compose.save": "Gem i min arbejdsjournal",
  "journal.compose.edit": "Ret noget",
  "journal.compose.chooseContext": "Hvilket arbejde hører dette til?",
  "journal.compose.chooseContextBody":
    "Denne post kan høre til mere end én af dine arbejdskontekster, så intet blev forberedt, og intet blev gemt. Vælg en.",
  "journal.compose.savedTitle": "Gemt i din arbejdsjournal",
  "journal.compose.savedBody":
    "Dette er nu en registreret post. Det er, hvad serveren gemte.",
  "journal.compose.another": "Registrér en til",
  "journal.compose.backToJournal": "Tilbage til journalen",
  "journal.compose.checkThis": "Kontrollér dette først",
  "journal.compose.invalidDate":
    "Skriv datoen som år-måned-dag, for eksempel 2026-09-01. Intet blev sendt.",
  "journal.compose.futureDate":
    "Arbejdsdatoen kan ikke ligge i fremtiden – en journalpost registrerer arbejde, der allerede er udført. Intet blev sendt.",
  "journal.compose.notesRequired":
    "Skriv, hvad du lavede, før du gemmer. Intet blev sendt.",
  "journal.compose.draftFailedTitle": "Vi kunne ikke forberede denne post",
  "journal.compose.saveFailedTitle": "Vi kunne ikke gemme denne post",
  "journal.compose.staleDraft":
    "Dette blev ikke gemt: Din journal blev ændret, efter at dette blev forberedt, så den kontrol, det byggede på, er forældet. Gennemgå det igen.",
  "journal.compose.noContext":
    "Denne konto har ingen aktiv arbejdskontekst, så en post har intet sted at blive registreret. Tilføj først, hvor du arbejder, på hjemmesiden, og registrér derefter arbejde her.",
  "journal.compose.unsureSaved":
    "Forbindelsen blev afbrudt, efter at dette blev sendt, så vi ved ikke, om det nåede frem. Åbn din arbejdsjournal, og kontrollér det, før du skriver det igen. Et nyt forsøg kan ikke skabe en dublet.",
  "journal.compose.skillsAdded": "Nye færdigheder registreret",
  "journal.compose.skillsStrengthened": "Færdigheder med ny dokumentation",
  "journal.compose.skillsClaims": "Evner noteret ud fra dine ord",
  "journal.compose.skillsReview": "Venter på din gennemgang",
  "journal.compose.noCvChange":
    "Der blev ikke tilføjet noget nyt til dit Levende CV fra denne post.",
  "journal.compose.skillsPartial":
    "En del af opdateringen af dit Levende CV blev ikke gennemført. Selve posten er gemt.",
  "journal.compose.skillsFailed":
    "Opdateringen af dit Levende CV blev ikke kørt denne gang. Selve posten er gemt.",
  "journal.compose.reviewOnWeb":
    "Det, der venter på gennemgang, bekræftes på hjemmesiden.",
  "profile.skillsEmpty": "Ingen færdigheder registreret endnu.",
  "journal.correct.action":
    "Ret denne post",
  "journal.correct.title":
    "Ret en post",
  "journal.correct.intro":
    "Ret det, der er forkert – ordene, dagen eller arbejdspladsen. Den tidligere version bliver i din historik; dine summer tæller den rettede.",
  "journal.correct.nothingChanged":
    "Intet er ændret endnu. Ret først ordene, dagen eller arbejdspladsen.",
  "journal.correct.previewTitle":
    "Kontrollér rettelsen, før den gemmes",
  "journal.correct.before":
    "Nu",
  "journal.correct.after":
    "Efter rettelsen",
  "journal.correct.hours":
    "Timer",
  "journal.correct.output":
    "Udført arbejde",
  "journal.correct.wasConfirmed":
    "En leder har bekræftet denne post. Bekræftelsen bliver på den tidligere version; den rettede version gemmes som endnu ikke bekræftet.",
  "journal.correct.save":
    "Gem rettelsen",
  "journal.correct.savedTitle":
    "Rettelsen er gemt",
  "journal.correct.savedBody":
    "Din journal og dine summer viser nu den rettede version.",
  "journal.correct.savedConfirmedBody":
    "Den rettede version er gemt og venter på en leders bekræftelse; den tidligere bekræftede version bliver i din historik.",
  "journal.correct.draftFailedTitle":
    "Vi kunne ikke forberede denne rettelse",
  "journal.correct.saveFailedTitle":
    "Vi kunne ikke gemme denne rettelse",
  "journal.correct.unsureSaved":
    "Rettelsen blev sendt, men der kom intet svar tilbage, så vi kan ikke afgøre, om den blev gemt. Det er sikkert at prøve igen: En rettelse, der allerede er nået frem, afvises og gemmes aldrig to gange.",
  "journal.correct.staleDraft":
    "Dette blev ikke gemt: Din journal blev ændret, efter at rettelsen blev forberedt. Gennemgå den igen.",
  "journal.correct.superseded":
    "Denne post er allerede rettet eller fjernet. Åbn journalen igen, og ret den aktuelle version.",
  "journal.correct.notFound":
    "Denne post findes ikke blandt dine seneste journalposter. Den kan allerede være rettet.",
  "journal.correct.conflict":
    "De nye ord angiver ét samlet tidsforbrug for hele posten, men posten registrerer også et udført arbejde, og begge skal bruge det samme felt. Angiv tiden pr. aktivitet, eller ret posten på hjemmesiden.",
  "journal.correct.missingTitle":
    "Denne post kan ikke rettes her",
  "today.openMessages":
    "Beskeder",
  "messages.title":
    "Beskeder",
  "messages.conversation":
    "Samtale",
  "messages.intro":
    "Dine samtaler i LabourMarket.ai. Beskederne bliver i appen – intet sendes via e-mail eller sms. Nye beskeder vises, når du åbner denne skærm.",
  "messages.none":
    "Du har ingen samtaler endnu.",
  "messages.untitled":
    "Samtale",
  "messages.threadEmpty":
    "Ingen beskeder i denne samtale endnu.",
  "messages.fromMe":
    "Du",
  "messages.fromThem":
    "Den anden part",
  "messages.replyLabel":
    "Dit svar",
  "messages.review":
    "Gennemgå, før du sender",
  "messages.emptyBody":
    "Skriv en besked først.",
  "messages.previewTitle":
    "Kontrollér dette, før det sendes",
  "messages.previewNothingSent":
    "Intet er sendt endnu. Dette er præcis den tekst, den anden person vil se.",
  "messages.send":
    "Send",
  "messages.sentTitle":
    "Sendt",
  "messages.sentBody":
    "Din besked er i samtalen.",
  "messages.sentUnverified":
    "Serveren modtog din besked, men da den blev læst tilbage, stemte den ikke. Åbn samtalen igen, og kontrollér det.",
  "messages.writeAnother":
    "Skriv en ny besked",
  "messages.draftFailedTitle":
    "Vi kunne ikke forberede denne besked",
  "messages.sendFailedTitle":
    "Vi kunne ikke sende denne besked",
  "messages.unsureSent":
    "Beskeden blev sendt, men der kom intet svar tilbage, så vi kan ikke afgøre, om den nåede frem. Åbn samtalen igen, før du sender den en gang til.",
  "messages.staleDraft":
    "Ikke sendt: Der kom en ny besked i samtalen, efter at du forberedte din. Læs den, og gennemgå derefter dit svar igen.",
  "messages.notFound":
    "Denne samtale er ikke din, eller også findes den ikke længere.",
  "messages.noPermission":
    "Du må ikke skrive i denne samtale.",
  "today.openNotifications":
    "Notifikationer",
  "notifications.title":
    "Notifikationer",
  "notifications.intro":
    "Det, der er sket i dit arbejde, nyeste først. Når du åbner en notifikation, markeres den som læst. Notifikationer sendes ikke som push til din telefon – de vises her, når du åbner denne skærm.",
  "notifications.none":
    "Du har ingen notifikationer.",
  "notifications.unread":
    "Ny",
  "notifications.markAll":
    "Markér alle som læst",
  "notifications.markFailedTitle":
    "Vi kunne ikke markere dette som læst",
  "notifications.type.unknown":
    "En notifikation",
  "notifications.type.event_absence_approved":
    "Dit fravær er godkendt",
  "notifications.type.event_absence_rejected":
    "Dit fravær er afvist",
  "notifications.type.event_absence_requested":
    "Der er registreret et fravær for dig",
  "notifications.type.event_booking_accepted":
    "Dit bookingforslag er accepteret",
  "notifications.type.event_booking_declined":
    "Dit bookingforslag er afvist",
  "notifications.type.event_booking_proposed": "Du har modtaget et bookingforslag",
  "notifications.type.event_booking_withdrawn": "Bookingforslaget blev trukket tilbage",
  "notifications.type.event_demand_interest_expressed":
    "En arbejdstager har vist interesse for dit behov",
  "notifications.type.event_demand_interest_reviewed":
    "En virksomhed har markeret din interesse som gennemgået",
  "notifications.type.event_document_ack_assigned":
    "Du er blevet bedt om at bekræfte, at du har læst et dokument.",
  "notifications.type.event_document_ack_completed":
    "Et dokument, du sendte til bekræftelse, er blevet bekræftet.",
  "notifications.type.event_document_expiring": "Et dokuments gyldighed udløber snart.",
  "notifications.type.event_engagement_created": "Et nyt engagement blev oprettet",
  "notifications.type.event_engagement_ended": "Engagementet blev afsluttet",
  "notifications.type.event_history_link_offered":
    "En organisation tilbyder at knytte din registrerede arbejdshistorik til din konto",
  "notifications.type.event_invitation_accepted":
    "Nogen har accepteret din invitation",
  "notifications.type.event_job_alert":
    "Der er et nyt job, der passer til det, du søger",
  "notifications.type.event_journal_review_decided":
    "Din journalpost er gennemgået",
  "notifications.type.event_journal_review_decided_approved":
    "Din journalpost er bekræftet",
  "notifications.type.event_journal_review_decided_changes_requested":
    "Der er bedt om ændringer i din journalpost",
  "notifications.type.event_journal_review_decided_rejected":
    "Din journalpost er afvist",
  "notifications.type.event_message_received":
    "Du har en ny besked",
  "notifications.type.event_saved_search_match":
    "En gemt søgning har nye resultater",
  "notifications.type.event_weekly_digest":
    "Dit ugentlige overblik over arbejde og muligheder er klar",
  "notifications.type.event_weekly_digest_journal":
    "Ugens opsummering af din arbejdsjournal er klar",
  "notifications.type.event_weekly_digest_profile_completion":
    "Bekræft, hvilket arbejde du udfører, så vi kan vise dig job, der passer",
  "notifications.type.event_work_task_assigned": "En opgave er blevet tildelt dig",
  "notifications.type.event_workflow_decided": "Der er truffet beslutning om din godkendelsesanmodning",
  "notifications.type.event_workflow_delegated":
    "En godkendelsesrunde er overdraget til dig",
  "notifications.type.event_workflow_escalated":
    "En godkendelsesrunde har overskredet sin frist",
  "notifications.type.event_workflow_step_pending": "En godkendelsesanmodning venter på din beslutning",
  "today.openCalendar": "Min kalender",
  "calendar.title": "Min kalender",
  "calendar.openOnWeb": "Åbn hele kalenderen på hjemmesiden",
  "today.openProjects":
    "Mine projekter",
  "projects.title":
    "Mine projekter",
  "projects.detailTitle":
    "Projekt",
  "projects.none":
    "Du er ikke tilknyttet noget projekt.",
  "projects.active":
    "Aktivt",
  "projects.ended":
    "Afsluttet",
  "projects.asksCount":
    "Mangler stadig fra dig",
  "projects.moreOnWeb":
    "Kun dine første projekter vises her. Hjemmesiden viser dem alle.",
  "projects.notFound":
    "Dette projekt er ikke dit, eller også er det ikke blandt de projekter, der vises her.",
  "projects.asksTitle":
    "Mangler stadig fra dig",
  "projects.asksShownOf":
    "Vist her / stadig åbne i alt – hele listen er på hjemmesiden",
  "projects.asksUnavailable":
    "Det, der stadig mangler fra dig, kunne ikke hentes lige nu. Prøv igen, eller åbn projektet på hjemmesiden.",
  "projects.asksNotRead":
    "Denne tilknytning er afsluttet. Det, du blev bedt om i den, findes på projektets webside.",
  "projects.asksIncomplete":
    "Der er flere åbne punkter i dine projekter, end appen kan vise, så dette projekts del er måske ikke vist. Projektets webside har hele listen.",
  "projects.asksNone":
    "Der er intet åbent for dig i dette projekt.",
  "projects.ask.needed":
    "Kræves",
  "projects.ask.missing":
    "Mangler",
  "projects.ask.rejected":
    "Afvist – der skal bruges et nyt",
  "projects.ask.expired":
    "Udløbet",
  "projects.instructionTitle":
    "Seneste instruktion",
  "projects.answerInstruction":
    "Svar i Beskeder",
  "projects.webDetail":
    "Hele projektsiden – faser, dokumenter og teamet – findes på hjemmesiden.",
  "messages.threadNotShown":
    "Samtalen vises ikke på skærmen endnu. Vent, til den er indlæst, læs den, og gennemgå derefter dit svar.",
  "messages.newBeforeReview":
    "Der kom en ny besked i samtalen. Den vises nu ovenfor – læs den, og gennemgå derefter dit svar igen.",
  "profile.noWorkerProfile": "Denne konto har ingen arbejdstagerprofil endnu.",
  "profile.figuresTitle": "Færdigheder med dine registrerede timer",
  "profile.groupManagerConfirmed": "Bekræftet af en leder",
  "profile.groupJournalBacked": "Underbygget af din arbejdsjournal",
  "profile.groupDeclared": "Angivet af dig",
  "profile.figuresUnavailable":
    "Timer, andel og poster kunne ikke hentes denne gang. Færdighederne nedenfor er stadig dine registrerede færdigheder – intet vises som 0.",
  "profile.figuresLegend":
    "Timer · andel af de timer, der er knyttet til en færdighed · poster i alt. De samme tal som på hjemmesiden.",
  "profile.figuresNotRead": "tallene kunne ikke hentes",
  "profile.noFigures": "ingen registrerede timer",
  "profile.involvedUnattributed": "indgår; tiden er ikke alene knyttet til denne færdighed",
  "profile.hoursShort": "t.",
  "profile.entriesLabel": "poster",
  "profile.selfStatedMissing":
    "Evner, du har noteret med dine egne ord, vises ikke på denne skærm endnu; hjemmesiden viser dem under dine færdigheder.",
  "profile.openJournal": "Åbn din arbejdsjournal",
  "cv.workTitle": "Erhvervserfaring",
  "cv.workEmpty": "Ingen erhvervserfaring endnu.",
  "cv.workUntitled": "Arbejde",
  "cv.now": "nu",
  "cv.addWork": "Tilføj arbejde",
  "cv.languagesTitle": "Sprog",
  "cv.languagesEmpty": "Ingen sprog endnu.",
  "cv.levelNative": "Modersmål",
  "cv.addLanguage": "Tilføj sprog",
  "cv.save": "Gem",
  "cv.cancel": "Tilbage",
  "cv.saveFailedTitle": "Vi kunne ikke gemme dette",
  "cv.work.title": "Tilføj arbejde",
  "cv.work.titleLabel": "Hvad var arbejdet?",
  "cv.work.startLabel": "Startår",
  "cv.work.endLabel": "Slutår",
  "cv.work.ongoing": "Jeg arbejder her stadig",
  "cv.work.titleRequired": "Skriv, hvad arbejdet var, mindst 3 tegn. Intet blev gemt.",
  "cv.work.yearInvalid": "Angiv startåret med fire cifre. Intet blev gemt.",
  "cv.work.endInvalid": "Angiv et slutår, ikke før startåret, eller markér, at du stadig arbejder her. Intet blev gemt.",
  "cv.language.title": "Tilføj sprog",
  "cv.language.languageLabel": "Sprog",
  "cv.language.levelLabel": "Niveau",
  "cv.language.chooseBoth": "Vælg et sprog og et niveau. Intet blev gemt.",
  "cv.educationTitle": "Uddannelse",
  "cv.educationEmpty": "Ingen uddannelse endnu.",
  "cv.addEducation": "Tilføj uddannelse",
  "cv.education.title": "Tilføj uddannelse",
  "cv.education.institutionLabel": "Skole eller institution",
  "cv.education.programLabel": "Uddannelse eller fagområde",
  "cv.education.typeLabel": "Type",
  "cv.education.ongoing": "Jeg går her stadig",
  "cv.education.institutionRequired": "Skriv navnet på skolen eller institutionen, mindst 2 tegn. Intet blev gemt.",
  "cv.education.typeRequired": "Vælg uddannelsestype. Intet blev gemt.",
  "cv.education.yearsInvalid": "Angiv årstal med fire cifre, slutåret ikke før startåret. Intet blev gemt.",
  "today.openCandidates": "Find kandidater",
  "candidates.title": "Find kandidater",
  "candidates.noNeeds": "Ingen åbne behov endnu.",
  "candidates.untitledNeed": "Behov",
  "candidates.interested": "Interesserede",
  "candidates.shortlisted": "På shortlisten",
  "candidates.open": "Vis kandidater",
  "candidates.allNeeds": "Alle behov",
  "candidates.found": "Kandidater",
  "candidates.none": "Ingen kandidater til dette behov endnu.",
  "candidates.onShortlist": "På shortlisten",
  "candidates.confirmTitle": "Føj til shortlisten?",
  "candidates.confirmBody": "Kun din organisation ser shortlisten. Intet sendes til personen.",
  "candidates.confirm": "Tilføj",
  "candidates.shortlist": "Shortlist",
  "candidates.notStructured": "Dette behov har endnu intet at matche på. Tilføj arbejdstype eller færdigheder på hjemmesiden.",
  "booking.propose": "Foreslå booking",
  "booking.cannotContact": "Kontakt er ikke mulig endnu.",
  "booking.startLabel": "Startdato",
  "booking.endLabel": "Slutdato",
  "booking.noteLabel": "Besked til personen",
  "booking.review": "Gennemgå",
  "booking.dateInvalid": "Angiv datoer som ÅÅÅÅ-MM-DD, slutdatoen ikke før startdatoen. Intet blev sendt.",
  "booking.confirmTitle": "Send dette bookingforslag?",
  "booking.confirmBody": "Personen ser det blandt sine tilbud og svarer dér.",
  "booking.confirm": "Send",
  "booking.sent": "Forslaget er sendt.",
  "booking.failedTitle": "Vi kunne ikke sende forslaget",
  "needs.close": "Luk behovet",
  "needs.reopen": "Åbn behovet igen",
  "needs.closeTitle": "Luk dette behov?",
  "needs.closeBody": "Det forsvinder fra jobtavlen. Kandidaterne og shortlisten bevares.",
  "needs.reopenTitle": "Åbn dette behov igen?",
  "needs.reopenBody": "Det kommer tilbage på jobtavlen.",
  "needs.closedLabel": "Lukket",
  "candidates.match.strong": "Stærkt match",
  "candidates.match.possible": "Muligt match",
  "candidates.match.weak": "Svagt match",
  "candidates.match.insufficient_data": "Ikke nok data",
  "cv.educationType.primary": "Grundskole",
  "cv.educationType.secondary": "Ungdomsuddannelse",
  "cv.educationType.vocational": "Erhvervsuddannelse",
  "cv.educationType.college": "Erhvervsakademi",
  "cv.educationType.university_bachelor": "Universitet (bachelor)",
  "cv.educationType.university_master": "Universitet (kandidat)",
  "cv.educationType.doctorate": "Ph.d.",
  "cv.educationType.course_certificate": "Kursus / certifikat",
  "cv.educationType.other": "Andet",
  "journal.openProfile": "Se, hvad disse poster tilsammen giver på din profil",

  "today.figuresTitle": "Dit arbejde i tal",
  "today.periodToday": "I dag",
  "today.periodWeek": "Seneste 7 dage",
  "today.hoursLabel": "Timer",
  "today.daysUnitLabel": "registreret i dage",
  "today.entriesLabel": "Poster",
  "today.daysLabel": "Dage",
  "today.confirmedLabel": "Bekræftet af en leder, t.",
  "today.periodEmpty": "Intet registreret i denne periode.",
  "today.periodMissing": "Serveren sendte ikke noget tal for denne periode.",
  "today.dominantTitle": "Største andel af dine timer, seneste 7 dage",
  "today.dominantShare": "af de timer, der er knyttet til en færdighed",
  "today.dominantNone":
    "Ingen timer knyttet til en enkelt færdighed i de seneste 7 dage.",
  "today.coverageTruncated":
    "Tallene bygger på de senest hentede poster – ældre poster er ikke med.",
  "today.figuresScope":
    "Fra dine egne poster i arbejdsjournalen efter samme regel som på hjemmesiden. Kalenderdagene slutter i dag (UTC).",
  "today.openJournal": "Åbn din arbejdsjournal",
  "today.openProfile": "Åbn din profil og dine færdigheder",
  "today.openNeed": "Opret et behov for personale",
  "need.title": "Opret et behov",
  "need.intro": "Et personalebehov for den organisation, du handler for. Du gennemgår det, før det oprettes; arbejdstagere, der må se det, finder det på deres tavle.",
  "need.descriptionLabel": "Hvad har du brug for?",
  "need.descriptionHint": "Med dine egne ord – arbejdet, hvornår og hvor mange personer.",
  "need.roleLabel": "Rolle",
  "need.locationLabel": "Sted",
  "need.teamSizeLabel": "Hvor mange personer",
  "need.teamSizeHint": "Et helt tal",
  "need.urgencyLabel": "Hvor meget det haster",
  "need.urgency.flexible": "Fleksibelt",
  "need.urgency.this_week": "Denne uge",
  "need.urgency.urgent": "Haster",
  "need.descriptionRequired": "Skriv mindst et par ord om, hvad du har brug for. Intet blev sendt.",
  "need.teamSizeInvalid": "Antallet af personer skal være et helt tal fra 1 og opefter. Intet blev sendt.",
  "need.review": "Gennemgå, før du opretter",
  "need.cancel": "Tilbage",
  "need.previewTitle": "Kontrollér det, før du opretter det",
  "need.previewBody": "Intet er oprettet endnu.",
  "need.actingFor": "For",
  "need.confirm": "Opret behovet",
  "need.edit": "Rediger",
  "need.sentTitle": "Oprettet",
  "need.sentBody": "Behovet er nu åbent for organisationen. Du kan følge det på hjemmesiden.",
  "need.done": "Tilbage til I dag",
  "need.overLimit": "Organisationen har nået grænsen for aktive stillinger i sit abonnement. Intet blev oprettet – luk et behov, eller skift abonnement på hjemmesiden.",
  "need.draftFailedTitle": "Vi kunne ikke forberede dette behov",
  "need.sendFailedTitle": "Vi kunne ikke oprette dette behov",
  "today.openJobs": "Se ledige job",
  "jobs.title": "Job",
  "jobs.intro": "Den offentlige jobtavle – de samme annoncer som på hjemmesiden. Detaljer som arbejdsgiveren, og hvordan du søger, åbnes på websiden som dig.",
  "jobs.queryLabel": "Søg",
  "jobs.queryHint": "Et fag eller et ord fra titlen på et hvilket som helst sprog",
  "jobs.search": "Søg job",
  "jobs.total": "Job",
  "jobs.page": "side",
  "jobs.none": "Ingen job matcher denne søgning lige nu.",
  "jobs.prev": "Forrige side",
  "jobs.next": "Næste side",
  "jobs.openWeb": "Åbn hele annoncen",
  "jobs.positions": "Stillinger",
  "jobs.compensation": "Løn",
  "jobs.published": "Offentliggjort",
  "jobs.untitled": "Job",
  "jobs.notProvisioned": "Jobtavlen er ikke aktiveret i dette miljø.",
  "jobs.unavailable": "Jobtavlen svarede ikke i tide. Det er ikke det samme som, at der ikke er nogen job – prøv igen.",
  "jobs.linkedNotFound": "Det job er ikke længere på tavlen (det kan være lukket).",
  "today.openOpportunities": "Se behov, der er åbne for dig",
  "today.openAvailability": "Hvem i dit personale er ledig",
  "opportunities.title": "Muligheder",
  "opportunities.intro": "Behov, der er synlige for dig lige nu. Når du viser interesse, ser behovets ejer det i sin egen visning – intet forlader platformen.",
  "opportunities.noneVisible": "Ingen behov er synlige for dig lige nu. Når en organisation, du er tilknyttet, åbner et behov, vises det her.",
  "opportunities.express": "Jeg er interesseret",
  "opportunities.noteLabel": "En besked til dem (valgfrit)",
  "opportunities.noteHint": "En sætning om hvorfor eller hvornår – de læser den præcis, som den er skrevet.",
  "opportunities.draft": "Gennemgå før afsendelse",
  "opportunities.previewTitle": "Kontrollér det, før du sender",
  "opportunities.previewBody": "Intet er sendt endnu.",
  "opportunities.alreadyExpressed": "Du har allerede vist interesse for dette behov; hvis du sender igen, opdateres den.",
  "opportunities.confirm": "Send",
  "opportunities.cancel": "Tilbage",
  "opportunities.sentTitle": "Sendt",
  "opportunities.sentBody": "Ejeren af dette behov kan nu se din interesse i sin egen visning.",
  "opportunities.sentStatus": "Status",
  "opportunities.another": "Tilbage til listen",
  "opportunities.notVisible": "Det behov er ikke længere synligt for dig (det kan være lukket).",
  "opportunities.draftFailedTitle": "Vi kunne ikke forberede dette",
  "opportunities.sendFailedTitle": "Vi kunne ikke sende dette",
  "availability.title": "Hvem er ledig",
  "availability.intro": "Dit aktive personale i de kommende 7 dage. Booket er ikke det samme som utilgængelig: Et overlap er en advarsel, ikke et afslag.",
  "availability.actingFor": "Handler for",
  "availability.window": "Periode",
  "availability.rosterTotal": "Personer i personalet",
  "availability.state.free": "ledig",
  "availability.state.committed": "booket",
  "availability.state.unavailable": "utilgængelig",
  "availability.notFreeUntil": "ikke ledig før",
  "availability.committedTo": "booket til",
  "availability.overridable": "en person med de rette rettigheder kan tilsidesætte det",
  "availability.sourcesPartial": "Ikke alle kilder svarede: Fravær eller aftaler kunne ikke hentes, så ingen her angives som helt sikkert ledig.",
  "availability.personalWorkspace": "Du er i dit personlige område. Skift til en organisations arbejdsområde under Indstillinger for at se dens personale.",
  "availability.noOrganization": "Denne konto tilhører ingen organisation, så der er intet personale at vise.",
  "availability.noRoster": "Denne organisation har ingen aktive personer i personalet, så der er ingen at vise.",
  "availability.noCompanyContext": "Dette arbejdsområde kan ikke handle som arbejdsgiver, så der er intet personale at vise.",
  "today.openOffers": "Tilbud og invitationer til dig",
  "offers.title": "Tilbud",
  "offers.reviewNotice": "Hvis du accepterer, kan en leder hos {organization} læse det arbejde, du registrerer for dem, og bekræfte det. Indtil da forbliver det din egen post.",
  "offers.as": "Som",
  "offers.relationship.collaborator": "Samarbejdspartner",
  "offers.relationship.consultant": "Konsulent",
  "offers.relationship.employee": "Medarbejder",
  "offers.relationship.freelancer": "Freelancer",
  "offers.relationship.manager": "Leder",
  "offers.relationship.owner": "Ejer",
  "offers.relationship.student": "Studerende",
  "offers.relationship.unemployed": "Ledig",
  "offers.relationship.volunteer": "Frivillig",
  "offers.relationship.intern": "Praktikant",
  "offers.relationship.external_manager": "Ekstern leder (kunde)",
  "offers.relationship.other": "Anden relation",
  "offers.intro": "Arbejdstilbud og invitationer til dig. Intet ændres, før du bekræfter dit svar.",
  "offers.bookingsHeading": "Arbejdstilbud",
  "offers.invitationsHeading": "Invitationer",
  "offers.noBookings": "Ingen arbejdstilbud venter på dit svar.",
  "offers.noInvitations": "Ingen invitationer venter på dit svar.",
  "offers.untitledBooking": "Arbejdstilbud",
  "offers.untitledInvitation": "Invitation",
  "offers.from": "Fra",
  "offers.dates": "Periode",
  "offers.answerBy": "Svar senest",
  "offers.termsChanged": "Virksomheden har ændret vilkårene. Du havde accepteret: {previous}. Beslut igen om de nye datoer.",
  "offers.accept": "Acceptér",
  "offers.decline": "Afvis",
  "offers.previewAcceptBooking": "Acceptér dette arbejdstilbud?",
  "offers.previewDeclineBooking": "Afvis dette arbejdstilbud?",
  "offers.previewAcceptInvitation": "Acceptér denne invitation?",
  "offers.previewBody": "Dette er et rigtigt svar: Den anden part ser det. Intet er sendt endnu.",
  "offers.confirm": "Bekræft svaret",
  "offers.cancel": "Tilbage",
  "offers.doneTitle": "Dit svar er registreret",
  "offers.doneBody": "Den anden part ser det nu.",
  "offers.backToList": "Tilbage til tilbuddene",
  "offers.prepareFailedTitle": "Dette svar kunne ikke forberedes",
  "offers.confirmFailedTitle": "Dit svar blev ikke registreret",
  "offers.clash": "Denne periode overlapper arbejde, du allerede har accepteret. Åbn tilbuddet på hjemmesiden for at se overlappet, og tag stilling dér.",
  "offers.changed": "Dette tilbud er ændret eller allerede besvaret. Gå tilbage for at se den aktuelle liste.",
  "agencyOffers.title": "Tilbud fra bureauer",
  "agencyOffers.none": "Ingen har endnu tilbudt kandidater, et hold eller en virksomhed til dine åbne behov.",
  "agencyOffers.candidatesIntro": "Kandidater, som bureauer har tilbudt til jeres behov:",
  "agencyOffers.teamsIntro": "Hold og virksomheder, der har tilbudt sig til dine behov:",
  "agencyOffers.candidatesUnavailable": "Kandidater tilbudt af bureauer kunne ikke læses fuldt ud lige nu.",
  "agencyOffers.teamsUnavailable": "Tilbud fra hold og virksomheder kunne ikke læses fuldt ud lige nu.",
  "agencyOffers.teamStatusAgreed": "aftalt i princippet",
  "agencyOffers.accept": "Accepter",
  "agencyOffers.decline": "Afvis",
  "agencyOffers.agree": "Aftal i princippet",
  "agencyOffers.accepted": "Accepteret. Kandidaten fik et bookingforslag — svaret ser du her.",
  "agencyOffers.declined": "Afvist. Bureauet ser din beslutning.",
  "agencyOffers.failed": "Beslutningen kunne ikke gemmes — tilbuddet er måske allerede lukket. Tjek kandidatlisten.",
  "agencyOffers.teamAgreed": "Aftalt i princippet — endnu ikke en underskrevet kontrakt. Aftal vilkårene i samtalen, og tildel derefter holdet et projekt.",
  "agencyOffers.teamDeclined": "Afvist. Den tilbydende virksomhed ser dit svar.",
  "agencyOffers.termsByOther": "Foreslået af den anden part",
  "agencyOffers.termsCapacity": "Personer",
  "agencyOffers.termsRate": "Pris",
  "agencyOffers.termsPeriod": "Periode",
  "agencyOffers.termsPlace": "Arbejdssted",
  "agencyOffers.termsScope": "Arbejdets omfang",
  "agencyOffers.termsConditions": "Betingelser og ansvar",
  "agencyOffers.termsAgreeNote": "At acceptere betyder aftalt i princippet — ikke en underskrevet kontrakt.",
  "agencyOffers.termsChanged": "Den anden part har netop foreslået nye vilkår. Gennemgå den seneste version, og svar derefter.",
  "agencyOffers.termsAwaitOther": "Det er dine egne vilkår — den anden part besvarer dem.",
  "education.title": "Programmer og hold",
  "education.none": "Ingen programmer endnu. Lad os starte med det første.",
  "education.membersNotForRole": "Holdmedlemskab er ikke tilgængeligt for din rolle. Kun institutionens egen ejer, administrator eller leder kan tildele elever.",
  "education.noLearners": "Ingen accepterede elever endnu. Inviter en elev — du kan tildele, når invitationen er accepteret.",
  "education.createProgramme": "Opret program",
  "education.createCohort": "Opret hold",
  "education.assignLearner": "Tildel elev",
  "education.inviteLearner": "Inviter en elev",
  "education.programmeCreated": "Program oprettet. Du kan nu oprette et hold eller invitere elever.",
  "education.cohortCreated": "Hold oprettet. Du kan tildele elever.",
  "education.assignDone": "Elev tildelt holdet.",
  "education.inviteDone": "Invitation sendt. Eleven tilslutter sig din institution, når den accepteres.",
  "education.programmeName": "Programnavn",
  "education.programmeNamePlaceholder": "f.eks. Svejsekursus",
  "education.cohortName": "Holdnavn",
  "education.cohortNamePlaceholder": "f.eks. Efterår 2026",
  "education.cohortStarts": "Start (dato)",
  "education.cohortEnds": "Slut (dato)",
  "education.learnerEmail": "Elevens e-mail",
  "education.learnerEmailPlaceholder": "navn@mail.dk",
  "education.learnerName": "Navn (valgfrit)",
  "education.confirm": "Bekræft",
  "education.invalid": "Tjek navnet, e-mailadressen og datoerne (ÅÅÅÅ-MM-DD).",
  "education.notInstitution": "Uddannelser og hold er til uddannelsesinstitutioner.",
  "education.review": "Gennemgå",
  "candidates.notFit": "Passer ikke",
  "candidates.notFitReasonTitle": "Hvorfor passer personen ikke?",
  "candidates.notFitReasonPlaceholder": "Skriv en kort begrundelse, f.eks.: mangler erfaring med denne type arbejde.",
  "candidates.notFitReasonRequired": "Når du markerer “Passer ikke”, skal du skrive en kort begrundelse.",
  "need.countryLabel": "Land, hvor arbejdet udføres",
  "need.countryPlaceholder": "f.eks. Danmark eller DK",
  "need.countryRequired": "Vælg det land, hvor arbejdet udføres.",
  "agency.title": "Foreslå en kandidat",
  "agency.proposeTitle": "Foreslå en kandidat",
  "agency.notAgency": "Dette arbejdsområde er ikke et bemandingsbureau, så kundeinvitationer gælder ikke her. Bureauhandlinger hører til i et bureau-arbejdsområde.",
  "agency.sharedIntro": "Forespørgsler, jeres kunder har delt:",
  "agency.sharedNone": "Ingen kunde har delt en forespørgsel endnu. Når en tilknyttet kunde deler en, vises den her.",
  "agency.proposalsIntro": "Status på jeres forslag:",
  "agency.proposalsNone": "Ingen forslag endnu. Når en kunde deler et behov, kan I foreslå en medarbejder fra teamet.",
  "agency.rosterEmpty": "Jeres team er tomt, så der er ingen at foreslå endnu. Inviter først en kandidat.",
  "agency.proposeDone": "Forslaget er registreret — kunden ser det på sin forespørgsel og kan acceptere eller afvise.",
  "agency.proposeFor": "Foreslå en kandidat",
  "agency.rosterWorker": "Teammedlem",
  "agency.noteLabel": "Note (valgfrit)",
  "agency.notePlaceholder": "F.eks. 5 års erfaring, kan starte mandag",
  "agency.confirm": "Bekræft",
  "inviteWorker.title": "Inviter en medarbejder",
  "sentProposals.title": "Forslag, du har sendt",
  "sentProposals.empty": "Ingen forslag sendt endnu. Når du foreslår en booking til en arbejdstager, vises den her sammen med svaret.",
  "sentProposals.noDate": "Ingen startdato angivet",
  "sentProposals.noRole": "Arbejdsaftale",
  "sentProposals.withdraw": "Træk forslaget tilbage",
  "sentProposals.withdrawn": "Trukket tilbage",
  "sentProposals.reasonTitle": "Årsag (valgfrit)",
  "sentProposals.noteLabel": "Note (valgfrit)",
  "sentProposals.confirmWithdraw": "Bekræft tilbagetrækning",
  "sentProposals.reasonNotStored": "Dit svar er gemt. Årsagen kunne ikke gemmes denne gang.",
  "sentProposals.reschedule": "Skift datoer",
  "sentProposals.rescheduleAccepted": "Skift datoer (arbejdstageren beslutter igen)",
  "sentProposals.reopenHint": "Arbejdstageren har allerede accepteret. Nye datoer genåbner forslaget: arbejdstageren skal acceptere igen. Den tidligere aftale forbliver i historikken.",
  "sentProposals.startDate": "Ny startdato",
  "sentProposals.endDate": "Ny slutdato (valgfrit)",
  "sentProposals.save": "Gem nye datoer",
  "sentProposals.reopened": "Nye datoer sendt. Arbejdstageren skal acceptere igen.",
  "sentProposals.sameDates": "Det er de accepterede datoer — intet er ændret.",
  "sentProposals.saved": "Datoerne er opdateret. Arbejdstageren ser de nye datoer.",
  "sentProposals.status.proposed": "Foreslået",
  "sentProposals.status.accepted": "Accepteret",
  "sentProposals.status.declined": "Afslået",
  "sentProposals.status.withdrawn": "Trukket tilbage",
  "sentProposals.status.expired": "Udløbet",
  "sentProposals.reason.position_filled": "Stillingen er allerede besat",
  "sentProposals.reason.need_changed": "Behovet har ændret sig",
  "sentProposals.reason.dates_changed": "Datoerne er ændret",
  "sentProposals.reason.other": "Andet",
  "inviteWorker.email": "Medarbejderens e-mail",
  "inviteWorker.emailPlaceholder": "navn@eksempel.dk",
  "inviteWorker.note": "Note (valgfrit)",
  "inviteWorker.notePlaceholder": "F.eks. start i oktober, byggeplads i Kaunas",
  "inviteWorker.done": "Invitationen er registreret. Der sendes ingen e-mail — personen logger ind med den adresse og accepterer; derefter vises personen i jeres team.",
  "inviteWorker.exists": "Denne person er allerede inviteret eller allerede i jeres team — intet nyt blev registreret.",
  "absences.title": "Orlov og fravær",
  "absences.myTitle": "Min orlov og mit fravær",
  "absences.myEmpty": "Ingen anmodninger endnu.",
  "absences.noWorker": "Denne konto har endnu ingen arbejdstagerprofil, så der er intet at anmode om.",
  "absences.requestHeading": "Anmod om fri",
  "absences.typeLabel": "Type",
  "absences.startLabel": "Startdato",
  "absences.endLabel": "Slutdato",
  "absences.noteLabel": "Note",
  "absences.notePlaceholder": "Valgfri note til din leder",
  "absences.requestButton": "Anmod",
  "absences.cancel": "Annuller",
  "absences.managerTitle": "Anmodninger til gennemgang",
  "absences.managerEmpty": "Ingen ventende anmodninger fra dine arbejdstagere.",
  "absences.unknownWorker": "Arbejdstager",
  "absences.approve": "Godkend",
  "absences.reject": "Afvis",
  "absences.outcomeRequested": "Anmodning sendt.",
  "absences.outcomeCancelled": "Anmodning annulleret.",
  "absences.outcomeApproved": "Godkendt.",
  "absences.outcomeRejected": "Afvist.",
  "absences.type.annual_leave": "Ferie",
  "absences.type.sickness": "Sygefravær",
  "absences.type.unpaid": "Orlov uden løn",
  "absences.type.training": "Uddannelse",
  "absences.type.other": "Andet",
  "absences.status.requested": "Anmodet",
  "absences.status.approved": "Godkendt",
  "absences.status.rejected": "Afvist",
  "absences.status.cancelled": "Annulleret",
  "agencyInvite.title": "Inviter en kunde",
  "agencyInvite.email": "Kundens e-mail",
  "agencyInvite.emailPlaceholder": "navn@firma.dk",
  "agencyInvite.done": "Invitationen er oprettet og afventer kundens accept. Når kunden accepterer og deler et behov, kan I foreslå kandidater.",
  "clientBridge.title": "Bemandingsbureauer",
  "clientBridge.invitesIntro": "Bureauer, der inviterer dig til samarbejde:",
  "clientBridge.none": "Ingen invitation fra et bureau venter, og der er intet tilbage at dele. Administrer partnere på siden Partnere.",
  "clientBridge.shareIntro": "Behov, du kan dele med et forbundet bureau:",
  "clientBridge.accept": "Accepter",
  "clientBridge.decline": "Afvis",
  "clientBridge.share": "Del",
  "clientBridge.accepted": "Forbundet. Du kan nu dele behov med dette bureau og modtage dets kandidater.",
  "clientBridge.declined": "Afvist. Bureauet ser din beslutning.",
  "clientBridge.shared": "Delt. Bureauet kan se dette behov og foreslå kandidater til det.",
  "review.title": "Journalposter til bekræftelse",
  "review.approve": "Godkend",
  "review.requestChanges": "Anmod om ændringer",
  "review.reject": "Afvis",
  "review.noteApprove": "Note (valgfrit)",
  "review.noteChanges": "Hvad skal ændres?",
  "review.noteReject": "Begrundelse for afvisning",
  "review.empty": "Intet at gennemgå lige nu",
  "review.confirm": "Bekræft",
  "review.cancel": "Annuller",
};

export const MESSAGES: Record<ActiveLocale, Catalogue> = { en, lt, ru, nl, de, pl, sv, da };

export const LANGUAGE_NAMES: Record<ActiveLocale, string> = {
  // Each language named in itself — a person looking for their own language
  // recognises it faster than a translated label.
  lt: "Lietuvių",
  en: "English",
  ru: "Русский",
  nl: "Nederlands",
  de: "Deutsch",
  pl: "Polski",
  sv: "Svenska",
  da: "Dansk",
};
