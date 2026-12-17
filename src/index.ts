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
    default: "date",
    description:
      "DB graphs only. 'date' links the completed property to the journal page of that day. 'datetime' stores the exact date and time in one value, which sorts and filters precisely in tables (the separate time property is then usually unnecessary). Only applies to a property that has no values yet.",
    title: "Completed property type (DB graphs)",
    key: "completedDateType",
    type: "enum",
    enumChoices: ["date", "datetime"],
    enumPicker: "select",
  },
  {
    default: true,
    description:
      "DB graphs only. Adds the completed property (and time property, if enabled) to the #Task tag so it shows as a column in the #Task table. It stays hidden on tasks that aren't completed.",
    title: "Show as a column on #Task",
    key: "addToTaskTag",
    type: "boolean",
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
  completedDateType: "date" | "datetime";
  addToTaskTag: boolean;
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

type DbProperty = {
  key: string;
  /** Datascript ident, e.g. ":plugin.property.sppzszglx/completed". */
  ident: string;
  /** Property type, e.g. "date", "datetime", "default". */
  type: string;
};

let dbDateProperty: DbProperty | null = null;
let dbTimeProperty: DbProperty | null = null;

const TASK_TAG = "logseq.class/Task";
const HIDE_EMPTY = "logseq.property/hide-empty-value";

const toIdent = (ident: string) => (ident.startsWith(":") ? ident : `:${ident}`);

/** yyyyMMdd number, the format of :block/journal-day. */
const journalDay = (date: Date | number) =>
  Number(dayjs(date).format("YYYYMMDD"));

const toDbProperty = (key: string, entity: any): DbProperty | null =>
  entity?.ident
    ? { key, ident: toIdent(String(entity.ident)), type: String(entity.type ?? "default") }
    : null;

/**
 * Finds the property, creating it (or fixing its type while it is still
 * unused) as needed. A qualified name such as "user.property/completed" points
 * at an existing property – handy for graphs converted from file graphs – and
 * is used as-is.
 */
async function ensureDbProperty(
  key: string,
  wantedType: "date" | "datetime" | "default",
  create: boolean
): Promise<DbProperty | null> {
  if (!key) {
    return null;
  }
  const qualified = key.includes("/");
  try {
    let entity = await logseq.Editor.getProperty(key);
    if (!entity && create && !qualified) {
      await logseq.Editor.upsertProperty(
        key,
        { type: wantedType, cardinality: "one", public: true },
        { name: key }
      );
      entity = await logseq.Editor.getProperty(key);
    } else if (entity && create && !qualified && entity.type !== wantedType) {
      const currentType = entity.type;
      try {
        // Only succeeds while no block uses the property yet.
        await logseq.Editor.upsertProperty(key, { type: wantedType });
        entity = await logseq.Editor.getProperty(key);
      } catch (e) {
        await logseq.UI.showMsg(
          `Task completion: property "${key}" already has values of type "${currentType}", so it can't become "${wantedType}". ` +
            `Keeping "${currentType}". Pick a different property name in the settings to switch.`,
          "warning",
          { timeout: 10000 }
        );
      }
    }
    return toDbProperty(key, entity);
  } catch (e) {
    console.error(`[task-completion] failed to set up property "${key}"`, e);
    return null;
  }
}

/** Shows the property as a column of the #Task table, hidden on tasks when empty. */
async function addToTaskTag(property: DbProperty | null) {
  if (!property || property.ident.startsWith(":logseq.")) {
    return;
  }
  try {
    const already = await logseq.DB.datascriptQuery(
      `[:find ?p .
        :where
        [?t :db/ident :logseq.class/Task]
        [?t :logseq.property.class/properties ?p]
        [?p :db/ident ${property.ident}]]`
    );
    if (already) {
      return;
    }
    if (!property.key.includes("/")) {
      // Otherwise every task would show an empty field for the property.
      await logseq.Editor.upsertProperty(property.key, {}, {
        properties: { [HIDE_EMPTY]: true },
      } as any);
    }
    const tag = await logseq.Editor.getTag(TASK_TAG);
    if (tag) {
      await logseq.Editor.addTagProperty(tag.uuid, property.ident.slice(1));
    }
  } catch (e) {
    console.error("[task-completion] failed to add property to #Task", e);
  }
}

async function setupDbProperties() {
  const settings = getSettings();
  const dateType = settings.completedDateType === "datetime" ? "datetime" : "date";
  dbDateProperty = await ensureDbProperty(
    settings.completedDateProperty,
    dateType,
    Boolean(settings.includeDate)
  );
  dbTimeProperty = await ensureDbProperty(
    settings.completedTimeProperty,
    "default",
    Boolean(settings.includeTime)
  );

  for (const property of [dbDateProperty, dbTimeProperty]) {
    if (property && !["date", "datetime", "node", "default"].includes(property.type)) {
      console.warn(`[task-completion] unsupported type "${property.type}" for "${property.key}"`);
    }
  }

  if (settings.addToTaskTag) {
    if (settings.includeDate) await addToTaskTag(dbDateProperty);
    if (settings.includeTime) await addToTaskTag(dbTimeProperty);
  }
}

async function readBlockValue(blockId: number, property: DbProperty | null) {
  if (!property) {
    return null;
  }
  const value = await logseq.DB.datascriptQuery(
    `[:find ?v . :in $ ?b :where [?b ${property.ident} ?v]]`,
    blockId
  );
  return value ?? null;
}

/** Journal day (yyyyMMdd) a date/node property points to. */
async function getPropertyJournalDay(blockId: number, property: DbProperty) {
  return logseq.DB.datascriptQuery<number | null>(
    `[:find ?day . :in $ ?b :where [?b ${property.ident} ?p] [?p :block/journal-day ?day]]`,
    blockId
  );
}

async function getJournalId(date: Date): Promise<number | null> {
  const existing = await logseq.DB.datascriptQuery<number | null>(
    `[:find ?p . :in $ ?day :where [?p :block/journal-day ?day]]`,
    journalDay(date)
  );
  if (existing) {
    return existing;
  }
  const page = await logseq.Editor.createJournalPage(date);
  return page?.id ?? null;
}

/** Writes the completion moment into the date (or datetime) and time properties. */
async function writeCompletion(uuid: string, when: Date, opts: { date: boolean; time: boolean }) {
  const settings = getSettings();
  if (opts.date && dbDateProperty) {
    if (dbDateProperty.type === "datetime") {
      await logseq.Editor.upsertBlockProperty(uuid, dbDateProperty.key, when.getTime());
    } else if (dbDateProperty.type === "date" || dbDateProperty.type === "node") {
      const journalId = await getJournalId(when);
      if (journalId) {
        await logseq.Editor.upsertBlockProperty(uuid, dbDateProperty.key, journalId, {
          entityId: true,
        });
      }
    } else {
      const title = getDateForPage(when, await getPreferredDateFormat());
      await logseq.Editor.upsertBlockProperty(uuid, dbDateProperty.key, title);
    }
  }
  if (opts.time && dbTimeProperty) {
    await logseq.Editor.upsertBlockProperty(
      uuid,
      dbTimeProperty.key,
      dayjs(when).format(settings.timeFormat)
    );
  }
}

/**
 * Repeating tasks never stay Done: Logseq moves the scheduled/deadline date
 * forward and sets the status back to Todo in the same transaction. The Done
 * still lands in the status history, so we read the latest one from there and
 * keep it as the task's "last completed" date.
 */
async function handleRepeatingTask(
  uuid: string,
  blockId: number,
  completeStatuses: Set<string>
) {
  const settings = getSettings();
  const history: Array<[number, string]> =
    (await logseq.DB.datascriptQuery(
      `[:find ?ts ?status
        :in $ ?b
        :where
        [?h :logseq.property.history/block ?b]
        [?h :logseq.property.history/property ?p]
        [?p :db/ident :logseq.property/status]
        [?h :logseq.property.history/ref-value ?v]
        [?v :block/title ?status]
        [?h :block/created-at ?ts]]`,
      blockId
    )) ?? [];

  const lastDone = history
    .filter(([, status]) => completeStatuses.has(normalizeStatus(status)))
    .reduce((max, [ts]) => Math.max(max, Number(ts)), 0);
  if (!lastDone) {
    return;
  }

  let needsUpdate = false;
  if (settings.includeDate && dbDateProperty) {
    if (dbDateProperty.type === "datetime") {
      needsUpdate = Number(await readBlockValue(blockId, dbDateProperty)) < lastDone;
    } else if (dbDateProperty.type === "date" || dbDateProperty.type === "node") {
      const day = await getPropertyJournalDay(blockId, dbDateProperty);
      needsUpdate = !day || day < journalDay(lastDone);
    }
  } else if (settings.includeTime && dbTimeProperty) {
    // Only the time is tracked: set it if it's missing.
    needsUpdate = (await readBlockValue(blockId, dbTimeProperty)) === null;
  }
  if (needsUpdate) {
    await writeCompletion(uuid, new Date(lastDone), {
      date: settings.includeDate,
      time: settings.includeTime,
    });
  }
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
  const tasks: Array<[string, string, number, boolean]> =
    (await logseq.DB.datascriptQuery(
      `[:find ?uuid ?status ?b ?repeated
        :where
        [(ground [${uuidLiterals}]) [?uuid ...]]
        [?b :block/uuid ?uuid]
        [?b :logseq.property/status ?s]
        [?s :block/title ?status]
        [(get-else $ ?b :logseq.property.repeat/repeated? false) ?repeated]]`
    )) ?? [];
  if (!tasks.length) {
    return;
  }

  const settings = getSettings();
  const completeStatuses = new Set(
    splitList(settings.taskMarkersComplete).map(normalizeStatus)
  );

  for (const [rawUuid, status, blockId, repeated] of tasks) {
    const uuid = String(rawUuid);
    if (inFlight.has(uuid)) {
      continue;
    }
    inFlight.add(uuid);
    try {
      if (repeated === true) {
        await handleRepeatingTask(uuid, blockId, completeStatuses);
        continue;
      }

      const hasDate = (await readBlockValue(blockId, dbDateProperty)) !== null;
      const hasTime = (await readBlockValue(blockId, dbTimeProperty)) !== null;

      if (completeStatuses.has(normalizeStatus(status))) {
        await writeCompletion(uuid, new Date(), {
          date: !hasDate && settings.includeDate,
          time: !hasTime && settings.includeTime,
        });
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

/**
 * Inserts a Query block with an advanced (datalog) query. It uses relative
 * inputs, so it always shows the last 7 days rather than a fixed week.
 */
async function insertDbWeeklyQuery(block: BlockEntity) {
  const property = dbDateProperty;
  if (!property || !["date", "node", "datetime"].includes(property.type)) {
    await logseq.UI.showMsg(
      "Task completion: the completed date property isn't set up (enable \"Include date?\").",
      "warning"
    );
    return;
  }

  const where =
    property.type === "datetime"
      ? `[?b ${property.ident} ?ts]
         [(>= ?ts ?start)]
         [(< ?ts ?end)]`
      : `[?b ${property.ident} ?d]
         [?d :block/journal-day ?day]
         [(>= ?day ?start)]
         [(<= ?day ?end)]`;
  const inputs =
    property.type === "datetime" ? "[:-7d-start :start-of-today-ms]" : "[:-7d :-1d]";

  const query = `{:title "Tasks completed in the past 7 days"
 :query [:find (pull ?b [*])
         :in $ ?start ?end
         :where
         ${where}]
 :inputs ${inputs}}`;

  const queryBlock = await logseq.Editor.insertBlock(block.uuid, "Tasks completed last week", {
    before: true,
  });
  if (!queryBlock) {
    return;
  }
  await logseq.Editor.addBlockTag(queryBlock.uuid, "logseq.class/Query");
  await logseq.Editor.upsertBlockProperty(queryBlock.uuid, "logseq.property/query", query);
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
