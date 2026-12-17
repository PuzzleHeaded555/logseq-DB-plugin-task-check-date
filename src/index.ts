import "@logseq/libs";
import type {
  BlockEntity,
  SettingSchemaDesc,
} from "@logseq/libs/dist/LSPlugin.user";
import dayjs from "dayjs";
import { getDateForPage } from "logseq-dateutils";

const SETTINGS_SCHEMA: SettingSchemaDesc[] = [
  {
    default: "DONE, NOW, LATER, DOING, TODO, WAITING, CANCELLED",
    description:
      "Task markers to track when changing the status of tasks (file graphs only; in DB graphs every task status is tracked).",
    title: "Task markers",
    key: "taskMarkers",
    type: "string",
  },
  {
    default: "DONE, CANCELLED",
    description:
      "Task markers (file graphs) or task statuses (DB graphs, e.g. 'Done, Canceled') that mark a task as completed. Case-insensitive.",
    title: "Task markers 'complete'",
    key: "taskMarkersComplete",
    type: "string",
  },
  {
    default: true,
    description: "Include date when completing tasks.",
    title: "Include date?",
    key: "includeDate",
    type: "boolean",
  },
  {
    default: "completed",
    description:
      "Property to use for date when marking tasks as completed. In DB graphs it is created as a Date property.",
    title: "Completed date property",
    key: "completedDateProperty",
    type: "string",
  },
  {
    default: false,
    description: "Include time when completing tasks.",
    title: "Include time?",
    key: "includeTime",
    type: "boolean",
  },
  {
    default: "time",
    description: "Property to use for time when marking tasks as completed.",
    title: "Completed time property",
    key: "completedTimeProperty",
    type: "string",
  },
  {
    default: "HH:mm",
    description:
      "Time format to use when including time. See: https://day.js.org/docs/en/parse/string-format",
    title: "Time format",
    key: "timeFormat",
    type: "string",
  },
];

type Settings = {
  taskMarkers: string;
  taskMarkersComplete: string;
  includeDate: boolean;
  completedDateProperty: string;
  includeTime: boolean;
  completedTimeProperty: string;
  timeFormat: string;
};

const getSettings = () => (logseq.settings ?? {}) as unknown as Settings;

const splitList = (value: string | undefined) =>
  String(value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

/** DB graph status titles are "Done", "Canceled", "Doing"... while file graph
 *  markers are DONE, CANCELLED, DOING... Normalize both to compare them. */
const normalizeStatus = (status: string) => {
  const s = status.trim().toLowerCase();
  return s === "cancelled" ? "canceled" : s;
};

async function getPreferredDateFormat() {
  const userConfigs = await logseq.App.getUserConfigs();
  // handle same E, EE, or EEE bug
  return (userConfigs.preferredDateFormat || "MMM do, yyyy").replace(
    /E{1,3}/,
    "EEE"
  );
}

// ---------------------------------------------------------------------------
// File graphs (Markdown / Org) – original behaviour
// ---------------------------------------------------------------------------

async function handleFileGraphChange(blocks: BlockEntity[]) {
  const settings = getSettings();
  const trackedMarkers = new Set(splitList(settings.taskMarkers));
  const completeMarkers = new Set(splitList(settings.taskMarkersComplete));

  const taskBlock = blocks.find((block) =>
    block.marker ? trackedMarkers.has(block.marker) : false
  );
  if (!taskBlock || !taskBlock.marker) {
    return;
  }

  const dateKey = settings.completedDateProperty;
  const timeKey = settings.completedTimeProperty;
  const hasCompletedProperty = taskBlock.properties?.[dateKey];
  const hasTimeProperty = taskBlock.properties?.[timeKey];

  if (completeMarkers.has(taskBlock.marker)) {
    if (!hasCompletedProperty && settings.includeDate) {
      const datePage = getDateForPage(
        new Date(),
        await getPreferredDateFormat()
      );
      await logseq.Editor.upsertBlockProperty(taskBlock.uuid, dateKey, datePage);
    }
    if (!hasTimeProperty && settings.includeTime) {
      await logseq.Editor.upsertBlockProperty(
        taskBlock.uuid,
        timeKey,
        dayjs().format(settings.timeFormat)
      );
    }
  } else {
    if (hasCompletedProperty) {
      await logseq.Editor.removeBlockProperty(taskBlock.uuid, dateKey);
    }
    if (hasTimeProperty) {
      await logseq.Editor.removeBlockProperty(taskBlock.uuid, timeKey);
    }
  }
}

// ---------------------------------------------------------------------------
// DB graphs
// ---------------------------------------------------------------------------

type DbProperty = { key: string; ident: string };

let dbDateProperty: DbProperty | null = null;
let dbTimeProperty: DbProperty | null = null;

/** Returns the property's datascript ident, e.g. ":plugin.property.x/completed". */
async function ensureDbProperty(
  key: string,
  type: "date" | "default"
): Promise<DbProperty | null> {
  if (!key) {
    return null;
  }
  try {
    // A qualified name (e.g. "user.property/completed") points at an existing
    // property – useful for graphs migrated from the file version.
    let property = await logseq.Editor.getProperty(key);
    if (!property && !key.includes("/")) {
      await logseq.Editor.upsertProperty(
        key,
        { type, cardinality: "one", public: true },
        { name: key }
      );
      property = await logseq.Editor.getProperty(key);
    }
    const ident = property?.ident;
    if (!ident) {
      console.warn(`[task-completion] property "${key}" not found`);
      return null;
    }
    return { key, ident: ident.startsWith(":") ? ident : `:${ident}` };
  } catch (e) {
    console.error(`[task-completion] failed to set up property "${key}"`, e);
    return null;
  }
}

async function setupDbProperties() {
  const settings = getSettings();
  dbDateProperty = await ensureDbProperty(settings.completedDateProperty, "date");
  dbTimeProperty = settings.includeTime
    ? await ensureDbProperty(settings.completedTimeProperty, "default")
    : await existingDbProperty(settings.completedTimeProperty);
}

async function existingDbProperty(key: string): Promise<DbProperty | null> {
  if (!key) return null;
  const property = await logseq.Editor.getProperty(key);
  const ident = property?.ident;
  return ident ? { key, ident: ident.startsWith(":") ? ident : `:${ident}` } : null;
}

async function blockHasProperty(blockId: number, property: DbProperty | null) {
  if (!property) {
    return false;
  }
  const result = await logseq.DB.datascriptQuery(
    `[:find ?v . :in $ ?b :where [?b ${property.ident} ?v]]`,
    blockId
  );
  return result !== null && result !== undefined;
}

async function getTodayJournalId(): Promise<number | null> {
  const today =
    (await logseq.Editor.getTodayPage()) ??
    (await logseq.Editor.createJournalPage(new Date()));
  return today?.id ?? null;
}

// Blocks we are currently updating; our own writes trigger onChanged again.
const inFlight = new Set<string>();

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handleDbGraphChange(blocks: BlockEntity[]) {
  const uuids = Array.from(
    new Set(
      blocks
        .map((block) => String(block?.uuid ?? ""))
        .filter((uuid) => UUID_RE.test(uuid))
    )
  );
  if (!uuids.length) {
    return;
  }

  const uuidLiterals = uuids.map((uuid) => `#uuid "${uuid}"`).join(" ");
  const tasks: Array<[string, string, number]> =
    (await logseq.DB.datascriptQuery(
      `[:find ?uuid ?status ?b
        :where
        [(ground [${uuidLiterals}]) [?uuid ...]]
        [?b :block/uuid ?uuid]
        [?b :logseq.property/status ?s]
        [?s :block/title ?status]]`
    )) ?? [];
  if (!tasks.length) {
    return;
  }

  const settings = getSettings();
  const completeStatuses = new Set(
    splitList(settings.taskMarkersComplete).map(normalizeStatus)
  );

  for (const [rawUuid, status, blockId] of tasks) {
    const uuid = String(rawUuid);
    if (inFlight.has(uuid)) {
      continue;
    }
    inFlight.add(uuid);
    try {
      const hasDate = await blockHasProperty(blockId, dbDateProperty);
      const hasTime = await blockHasProperty(blockId, dbTimeProperty);

      if (completeStatuses.has(normalizeStatus(status))) {
        if (!hasDate && settings.includeDate && dbDateProperty) {
          const journalId = await getTodayJournalId();
          if (journalId) {
            await logseq.Editor.upsertBlockProperty(
              uuid,
              dbDateProperty.key,
              journalId,
              { entityId: true }
            );
          }
        }
        if (!hasTime && settings.includeTime && dbTimeProperty) {
          await logseq.Editor.upsertBlockProperty(
            uuid,
            dbTimeProperty.key,
            dayjs().format(settings.timeFormat)
          );
        }
      } else {
        if (hasDate && dbDateProperty) {
          await logseq.Editor.removeBlockProperty(uuid, dbDateProperty.key);
        }
        if (hasTime && dbTimeProperty) {
          await logseq.Editor.removeBlockProperty(uuid, dbTimeProperty.key);
        }
      }
    } catch (e) {
      console.error("[task-completion] failed to update task", uuid, e);
    } finally {
      inFlight.delete(uuid);
    }
  }
}

async function insertDbWeeklyQuery(block: BlockEntity) {
  if (!dbDateProperty) {
    await logseq.UI.showMsg(
      "Task completion: completed date property is not configured.",
      "warning"
    );
    return;
  }

  const today = dayjs();
  const days: number[] = [];
  for (let i = 1; i <= 7; i++) {
    days.push(Number(today.subtract(i, "day").format("YYYYMMDD")));
  }
  // Use the real journal page titles so the query matches whatever date
  // format the graph uses.
  const titles: string[] =
    (await logseq.DB.datascriptQuery(
      `[:find [?title ...]
        :in $ [?day ...]
        :where [?p :block/journal-day ?day] [?p :block/title ?title]]`,
      days
    )) ?? [];

  if (!titles.length) {
    await logseq.UI.showMsg("No journal pages found for the past week.");
    return;
  }

  const query = `(or ${titles
    .map((title) => `(property ${dbDateProperty!.ident} [[${title}]])`)
    .join(" ")})`;

  const header = await logseq.Editor.insertBlock(
    block.uuid,
    "Tasks completed last week",
    { before: true }
  );
  if (!header) {
    return;
  }
  const queryBlock = await logseq.Editor.insertBlock(header.uuid, "", {
    sibling: false,
  });
  if (!queryBlock) {
    return;
  }
  await logseq.Editor.addBlockTag(queryBlock.uuid, "logseq.class/Query");
  await logseq.Editor.upsertBlockProperty(
    queryBlock.uuid,
    "logseq.property/query",
    query
  );
}

async function insertFileWeeklyQuery(block: BlockEntity) {
  const preferredDateFormat = await getPreferredDateFormat();
  const property = getSettings().completedDateProperty || "completed";
  const today = dayjs();

  const days: string[] = [];
  for (let i = 0; i < 7; i++) {
    days.push(
      `(property ${property} ${getDateForPage(
        today.subtract(i + 1, "day").toDate(),
        preferredDateFormat
      )})`
    );
  }
  const query = `{{query (or ${days.join(" ")}) }}`;

  const blockHeader = await logseq.Editor.insertBlock(
    block.uuid,
    "### Tasks completed last week",
    { before: true }
  );
  if (!blockHeader) {
    return;
  }
  await logseq.Editor.insertBlock(blockHeader.uuid, query);
  await logseq.Editor.insertBlock(blockHeader.uuid, "---", { sibling: true });
}

// ---------------------------------------------------------------------------

logseq.useSettingsSchema(SETTINGS_SCHEMA);

async function main() {
  let isDbGraph = false;

  const refreshGraph = async () => {
    isDbGraph = Boolean(await logseq.App.checkCurrentIsDbGraph());
    if (isDbGraph) {
      await setupDbProperties();
    }
  };

  await refreshGraph();
  logseq.App.onCurrentGraphChanged(() => {
    refreshGraph().catch(console.error);
  });
  logseq.onSettingsChanged(() => {
    if (isDbGraph) {
      setupDbProperties().catch(console.error);
    }
  });

  logseq.DB.onChanged(({ blocks }) => {
    const handler = isDbGraph ? handleDbGraphChange : handleFileGraphChange;
    handler(blocks).catch(console.error);
  });

  logseq.Editor.registerSlashCommand(
    "Completed tasks for the past week",
    async () => {
      const block = await logseq.Editor.getCurrentBlock();
      if (!block) {
        return;
      }
      if (isDbGraph) {
        await insertDbWeeklyQuery(block);
      } else {
        await insertFileWeeklyQuery(block);
      }
    }
  );
}

logseq.ready(main).catch(console.error);
