/** An app is one toolkit: its id is the toolkit slug (an `NEST_COMPOSIO_AUTH_CONFIGS` key). */
export type OnboardingAppId = string;
export type OnboardingAbility = {
  id: string;
  label: string;
  chip: string;
  tools: string[];
};
export type OnboardingApp = {
  id: OnboardingAppId;
  name: string;
  subtitle: string;
  connectedLine: string;
  abilities: OnboardingAbility[];
  /** Built from the provider at runtime, so its tool set can change between starts. */
  fallback?: true;
};

export const ONBOARDING_APPS: readonly OnboardingApp[] = [
  {
    id: "gmail",
    name: "Gmail",
    subtitle: "Your inbox",
    connectedLine: "Your inbox! I can read and draft emails now.",
    abilities: [
      {
        id: "read-mail",
        label: "Search & read your email",
        chip: "reads email",
        tools: [
          "GMAIL_FETCH_EMAILS",
          "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
          "GMAIL_FETCH_MESSAGE_BY_THREAD_ID",
          "GMAIL_LIST_THREADS",
        ],
      },
      {
        id: "draft-mail",
        label: "Draft replies",
        chip: "drafts replies",
        tools: ["GMAIL_CREATE_EMAIL_DRAFT", "GMAIL_LIST_DRAFTS"],
      },
      {
        id: "send-mail",
        label: "Send email",
        chip: "sends email",
        tools: ["GMAIL_SEND_EMAIL", "GMAIL_REPLY_TO_THREAD", "GMAIL_SEND_DRAFT"],
      },
    ],
  },
  {
    id: "googledrive",
    name: "Google Drive",
    subtitle: "Docs & files",
    connectedLine: "Your Drive! I can find and read your documents now.",
    abilities: [
      {
        id: "read-drive",
        label: "Find & read Docs and Sheets",
        chip: "finds docs",
        tools: [
          "GOOGLEDRIVE_FIND_FILE",
          "GOOGLEDRIVE_LIST_FILES",
          "GOOGLEDRIVE_GET_FILE_METADATA",
          "GOOGLEDRIVE_PARSE_FILE",
          "GOOGLEDRIVE_EXPORT_GOOGLE_WORKSPACE_FILE",
          "GOOGLEDRIVE_GET_DOCUMENT",
          "GOOGLEDRIVE_GET_SPREADSHEET_VALUES",
        ],
      },
      {
        id: "create-drive",
        label: "Create files",
        chip: "creates files",
        tools: ["GOOGLEDRIVE_CREATE_FILE_FROM_TEXT", "GOOGLEDRIVE_CREATE_FOLDER"],
      },
    ],
  },
  {
    id: "googlecalendar",
    name: "Google Calendar",
    subtitle: "Events & schedule",
    connectedLine: "Your calendar! I can see what's coming up and find time.",
    abilities: [
      {
        id: "events",
        label: "See your events",
        chip: "sees your events",
        tools: [
          "GOOGLECALENDAR_EVENTS_LIST",
          "GOOGLECALENDAR_EVENTS_GET",
          "GOOGLECALENDAR_FIND_EVENT",
          "GOOGLECALENDAR_LIST_CALENDARS",
        ],
      },
      {
        id: "free-time",
        label: "Find free time",
        chip: "finds free time",
        tools: ["GOOGLECALENDAR_FIND_FREE_SLOTS", "GOOGLECALENDAR_FREE_BUSY_QUERY"],
      },
      {
        id: "create-event",
        label: "Create events",
        chip: "creates events",
        tools: ["GOOGLECALENDAR_CREATE_EVENT"],
      },
    ],
  },
  {
    id: "googlesheets",
    name: "Google Sheets",
    subtitle: "Spreadsheets",
    connectedLine: "Your spreadsheets! I can read them now.",
    abilities: [
      {
        id: "read-sheets",
        label: "Read sheets",
        chip: "reads sheets",
        tools: [
          "GOOGLESHEETS_SEARCH_SPREADSHEETS",
          "GOOGLESHEETS_GET_SPREADSHEET_INFO",
          "GOOGLESHEETS_GET_SHEET_NAMES",
          "GOOGLESHEETS_VALUES_GET",
          "GOOGLESHEETS_BATCH_GET",
        ],
      },
      {
        id: "update-cells",
        label: "Update cells",
        chip: "updates cells",
        tools: ["GOOGLESHEETS_VALUES_UPDATE", "GOOGLESHEETS_BATCH_UPDATE"],
      },
    ],
  },
  {
    id: "slack",
    name: "Slack",
    subtitle: "Messages & channels",
    connectedLine: "Slack! I can catch you up on any channel now.",
    abilities: [
      {
        id: "search",
        label: "Search messages",
        chip: "searches Slack",
        tools: ["SLACK_SEARCH_MESSAGES"],
      },
      {
        id: "read",
        label: "Read channels & DMs",
        chip: "catches up on channels",
        tools: [
          "SLACK_LIST_CONVERSATIONS",
          "SLACK_FETCH_CONVERSATION_HISTORY",
          "SLACK_FIND_CHANNELS",
          "SLACK_FIND_USERS",
        ],
      },
      {
        id: "threads",
        label: "Summarise threads",
        chip: "summarises threads",
        tools: ["SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION"],
      },
      {
        id: "post",
        label: "Post as you",
        chip: "posts as you",
        tools: ["SLACK_SEND_MESSAGE", "SLACK_OPEN_DM"],
      },
    ],
  },
  {
    id: "trello",
    name: "Trello",
    subtitle: "Boards & cards",
    connectedLine: "Found my way into Trello. I can see what's on your boards.",
    abilities: [
      {
        id: "boards",
        label: "Read your boards",
        chip: "tracks your cards",
        tools: [
          "TRELLO_GET_MEMBERS_ME_BOARDS",
          "TRELLO_GET_BOARDS_LISTS_BY_ID_BOARD",
          "TRELLO_GET_BOARDS_CARDS_BY_ID_BOARD",
          "TRELLO_GET_CARDS_BY_ID_CARD",
        ],
      },
      {
        id: "mine",
        label: "Find cards assigned to you",
        chip: "finds your cards",
        tools: ["TRELLO_GET_MEMBERS_ME", "TRELLO_GET_MEMBERS_CARDS_BY_ID_MEMBER"],
      },
      {
        id: "create",
        label: "Create cards",
        chip: "creates cards",
        tools: ["TRELLO_ADD_CARDS"],
      },
      {
        id: "move",
        label: "Move or archive cards",
        chip: "moves cards",
        tools: [
          "TRELLO_UPDATE_CARDS_ID_LIST_BY_ID_CARD",
          "TRELLO_UPDATE_CARDS_CLOSED_BY_ID_CARD",
        ],
      },
    ],
  },
  {
    id: "miro",
    name: "Miro",
    subtitle: "Whiteboards",
    connectedLine: "Miro boards are like snacks to me.",
    abilities: [
      {
        id: "read",
        label: "Read boards",
        chip: "reads whiteboards",
        tools: [
          "MIRO_GET_BOARDS",
          "MIRO_GET_SPECIFIC_BOARD",
          "MIRO_GET_BOARD_ITEMS",
          "MIRO_GET_ITEMS_WITHIN_FRAME",
        ],
      },
      {
        id: "add",
        label: "Add stickies & frames",
        chip: "adds stickies",
        tools: ["MIRO_CREATE_STICKY_NOTE_ITEM", "MIRO_CREATE_FRAME_ITEM"],
      },
      {
        id: "edit",
        label: "Edit existing items",
        chip: "edits boards",
        tools: ["MIRO_UPDATE_STICKY_NOTE_ITEM", "MIRO_UPDATE_ITEM_POSITION_OR_PARENT"],
      },
    ],
  },
  {
    id: "fathom",
    name: "Fathom",
    subtitle: "Meeting recordings",
    connectedLine: "I can remember your meetings now.",
    abilities: [
      {
        id: "summaries",
        label: "Read meeting summaries",
        chip: "remembers meetings",
        tools: ["FATHOM_LIST_MEETINGS", "FATHOM_GET_RECORDING_SUMMARY"],
      },
      {
        id: "transcripts",
        label: "Search transcripts",
        chip: "searches transcripts",
        tools: ["FATHOM_LIST_MEETINGS", "FATHOM_GET_RECORDING_TRANSCRIPT"],
      },
      {
        id: "actions",
        label: "Pull out action items",
        chip: "finds action items",
        tools: ["FATHOM_LIST_MEETINGS", "FATHOM_GET_RECORDING_SUMMARY"],
      },
    ],
  },
  {
    id: "loomio",
    name: "Loomio",
    subtitle: "Team decisions",
    connectedLine: "I can follow team decisions now.",
    abilities: [
      {
        id: "read",
        label: "Read groups & polls",
        chip: "follows decisions",
        tools: [
          "LOOMIO_LIST_GROUPS",
          "LOOMIO_SHOW_GROUP",
          "LOOMIO_LIST_POLLS",
          "LOOMIO_SHOW_POLL",
        ],
      },
    ],
  },
];

/**
 * The card for a configured toolkit without a catalogue entry: one "Read <name>" ability that grants
 * only the toolkit's read-only tools.
 */
export const fallbackOnboardingApp = (
  id: string,
  name: string,
  readTools: string[],
): OnboardingApp => ({
  id,
  name,
  subtitle: "Connect it to let your agent read it",
  connectedLine: `${name} is connected. I can read it now.`,
  fallback: true,
  abilities: [{ id: "read", label: `Read ${name}`, chip: `reads ${name}`, tools: readTools }],
});

/** De-duplicated union of the ticked abilities' tools. */
export const toolsForAbilities = (
  app: OnboardingApp,
  abilityIds: string[],
): string[] => [
  ...new Set(
    app.abilities.filter((a) => abilityIds.includes(a.id)).flatMap((a) => a.tools),
  ),
];

/**
 * Ids of abilities whose tools are all granted. A fallback app's tool set is rebuilt from the provider,
 * so its ability counts as held when any of its tools is granted.
 */
export const abilitiesForTools = (
  app: OnboardingApp,
  tools: string[],
): string[] =>
  app.abilities
    .filter((a) =>
      app.fallback
        ? a.tools.some((t) => tools.includes(t))
        : a.tools.every((t) => tools.includes(t)),
    )
    .map((a) => a.id);
