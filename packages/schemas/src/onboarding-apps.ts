export type OnboardingAppId =
  | "google"
  | "slack"
  | "trello"
  | "miro"
  | "fathom"
  | "loomio";
export type OnboardingAbility = {
  id: string;
  label: string;
  chip: string;
  toolkit: string;
  tools: string[];
};
export type OnboardingApp = {
  id: OnboardingAppId;
  name: string;
  subtitle: string;
  toolkits: string[];
  weight: number;
  connectedLine: string;
  abilities: OnboardingAbility[];
};

export const ONBOARDING_APPS: readonly OnboardingApp[] = [
  {
    id: "google",
    name: "Gmail + Drive",
    subtitle: "One Google sign-in",
    toolkits: ["gmail", "googledrive"],
    weight: 2,
    connectedLine: "Your inbox and Drive! I can read, draft and find documents now.",
    abilities: [
      {
        id: "read-mail",
        label: "Search & read your email",
        chip: "reads email",
        toolkit: "gmail",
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
        toolkit: "gmail",
        tools: ["GMAIL_CREATE_EMAIL_DRAFT", "GMAIL_LIST_DRAFTS"],
      },
      {
        id: "send-mail",
        label: "Send email",
        chip: "sends email",
        toolkit: "gmail",
        tools: ["GMAIL_SEND_EMAIL", "GMAIL_REPLY_TO_THREAD", "GMAIL_SEND_DRAFT"],
      },
      {
        id: "read-drive",
        label: "Find & read Docs and Sheets",
        chip: "finds docs",
        toolkit: "googledrive",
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
        toolkit: "googledrive",
        tools: ["GOOGLEDRIVE_CREATE_FILE_FROM_TEXT", "GOOGLEDRIVE_CREATE_FOLDER"],
      },
    ],
  },
  {
    id: "slack",
    name: "Slack",
    subtitle: "Messages & channels",
    toolkits: ["slack"],
    weight: 1,
    connectedLine: "Slack! I can catch you up on any channel now.",
    abilities: [
      {
        id: "search",
        label: "Search messages",
        chip: "searches Slack",
        toolkit: "slack",
        tools: ["SLACK_SEARCH_MESSAGES"],
      },
      {
        id: "read",
        label: "Read channels & DMs",
        chip: "catches up on channels",
        toolkit: "slack",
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
        toolkit: "slack",
        tools: ["SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION"],
      },
      {
        id: "post",
        label: "Post as you",
        chip: "posts as you",
        toolkit: "slack",
        tools: ["SLACK_SEND_MESSAGE", "SLACK_OPEN_DM"],
      },
    ],
  },
  {
    id: "trello",
    name: "Trello",
    subtitle: "Boards & cards",
    toolkits: ["trello"],
    weight: 1,
    connectedLine: "Found my way into Trello. I can see what's on your boards.",
    abilities: [
      {
        id: "boards",
        label: "Read your boards",
        chip: "tracks your cards",
        toolkit: "trello",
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
        toolkit: "trello",
        tools: ["TRELLO_GET_MEMBERS_ME", "TRELLO_GET_MEMBERS_CARDS_BY_ID_MEMBER"],
      },
      {
        id: "create",
        label: "Create cards",
        chip: "creates cards",
        toolkit: "trello",
        tools: ["TRELLO_ADD_CARDS"],
      },
      {
        id: "move",
        label: "Move or archive cards",
        chip: "moves cards",
        toolkit: "trello",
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
    toolkits: ["miro"],
    weight: 1,
    connectedLine: "Miro boards are like snacks to me.",
    abilities: [
      {
        id: "read",
        label: "Read boards",
        chip: "reads whiteboards",
        toolkit: "miro",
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
        toolkit: "miro",
        tools: ["MIRO_CREATE_STICKY_NOTE_ITEM", "MIRO_CREATE_FRAME_ITEM"],
      },
      {
        id: "edit",
        label: "Edit existing items",
        chip: "edits boards",
        toolkit: "miro",
        tools: ["MIRO_UPDATE_STICKY_NOTE_ITEM", "MIRO_UPDATE_ITEM_POSITION_OR_PARENT"],
      },
    ],
  },
  {
    id: "fathom",
    name: "Fathom",
    subtitle: "Meeting recordings",
    toolkits: ["fathom"],
    weight: 1,
    connectedLine: "I can remember your meetings now.",
    abilities: [
      {
        id: "summaries",
        label: "Read meeting summaries",
        chip: "remembers meetings",
        toolkit: "fathom",
        tools: ["FATHOM_LIST_MEETINGS", "FATHOM_GET_RECORDING_SUMMARY"],
      },
      {
        id: "transcripts",
        label: "Search transcripts",
        chip: "searches transcripts",
        toolkit: "fathom",
        tools: ["FATHOM_LIST_MEETINGS", "FATHOM_GET_RECORDING_TRANSCRIPT"],
      },
      {
        id: "actions",
        label: "Pull out action items",
        chip: "finds action items",
        toolkit: "fathom",
        tools: ["FATHOM_LIST_MEETINGS", "FATHOM_GET_RECORDING_SUMMARY"],
      },
    ],
  },
  {
    id: "loomio",
    name: "Loomio",
    subtitle: "Team decisions",
    toolkits: ["loomio"],
    weight: 1,
    connectedLine: "I can follow team decisions now.",
    abilities: [
      {
        id: "read",
        label: "Read groups & polls",
        chip: "follows decisions",
        toolkit: "loomio",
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
 * The apps a member can connect, in catalogue order: those whose toolkits all have an auth config
 * (`NEST_COMPOSIO_AUTH_CONFIGS` keys). Google needs both `gmail` and `googledrive`.
 */
export const onboardingAppsForToolkits = (
  toolkits: Iterable<string>,
): OnboardingAppId[] => {
  const configured = new Set(toolkits);
  return ONBOARDING_APPS.filter((app) =>
    app.toolkits.every((toolkit) => configured.has(toolkit)),
  ).map((app) => app.id);
};

/** De-duplicated union of the ticked abilities' tools on one toolkit. */
export const toolsForAbilities = (
  app: OnboardingApp,
  toolkit: string,
  abilityIds: string[],
): string[] => [
  ...new Set(
    app.abilities
      .filter((a) => a.toolkit === toolkit && abilityIds.includes(a.id))
      .flatMap((a) => a.tools),
  ),
];

/** Ids of abilities on one toolkit whose tools are all granted. */
export const abilitiesForTools = (
  app: OnboardingApp,
  toolkit: string,
  tools: string[],
): string[] =>
  app.abilities
    .filter(
      (a) => a.toolkit === toolkit && a.tools.every((t) => tools.includes(t)),
    )
    .map((a) => a.id);
