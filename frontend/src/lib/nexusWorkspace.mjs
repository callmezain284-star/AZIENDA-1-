export const NEXUS_WIDGETS = ["personal", "projects", "ai", "business"];

const LEGACY_PLACEHOLDER_PROJECT_IDS = new Set([
  "super-iq-foam-erp",
  "atticus-ai",
  "nexus",
]);

export const NEXUS_PROMPT_CATEGORIES = [
  "ERP development",
  "Business analysis",
  "Programming",
  "Productivity",
  "Research",
  "Personal improvement",
];

export const NEXUS_QUICK_ACTIONS = [
  { id: "erp-invoices", label: "Invoices", href: "/invoices", section: "invoices" },
  { id: "erp-orders", label: "Orders", href: "/orders", section: "orders" },
  { id: "erp-stock", label: "Stock", href: "/stock", section: "stock" },
  { id: "erp-assistant", label: "AI Chat", href: "/assistant", section: "assistant" },
];

export function createDefaultNexusState() {
  return {
    tasks: [],
    goals: [],
    habits: [],
    events: [],
    notes: "",
    projects: [],
    prompts: [],
    quickActions: NEXUS_QUICK_ACTIONS.map((action) => ({ ...action })),
    widgetOrder: [...NEXUS_WIDGETS],
    hiddenWidgets: [],
    refreshMinutes: 5,
  };
}

function boundedText(value, maxLength) {
  return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function validEntries(entries, mapEntry, maxItems) {
  if (!Array.isArray(entries)) return [];
  return entries.slice(0, maxItems).filter((entry) => entry && typeof entry === "object" && !Array.isArray(entry))
    .map(mapEntry)
    .filter(Boolean);
}

export function normalizeNexusState(value) {
  const defaults = createDefaultNexusState();
  if (!value || typeof value !== "object" || Array.isArray(value)) return defaults;

  const widgetOrder = Array.isArray(value.widgetOrder)
    ? [...new Set(value.widgetOrder.filter((widget) => NEXUS_WIDGETS.includes(widget)))]
    : [];
  widgetOrder.push(...NEXUS_WIDGETS.filter((widget) => !widgetOrder.includes(widget)));

  const projectOverrides = new Map(
    (Array.isArray(value.projects) ? value.projects : [])
      .filter((project) => project
        && typeof project === "object"
        && typeof project.id === "string"
        && !LEGACY_PLACEHOLDER_PROJECT_IDS.has(project.id))
      .map((project) => [project.id, {
        id: boundedText(project.id, 80),
        name: boundedText(project.name, 100),
        status: boundedText(project.status, 30),
        progress: Number.isInteger(project.progress) && project.progress >= 0 && project.progress <= 100
          ? project.progress
          : null,
        priority: boundedText(project.priority, 20),
        milestone: boundedText(project.milestone, 140),
        updatedAt: boundedText(project.updatedAt, 40) || null,
      }]),
  );
  const projects = defaults.projects.map((project) => ({
    ...project,
    ...(projectOverrides.get(project.id) || {}),
  }));
  for (const project of projectOverrides.values()) {
    if (
      project.id
      && project.name
      && !defaults.projects.some((item) => item.id === project.id)
    ) {
      projects.push({
        ...project,
      });
    }
  }

  return {
    ...defaults,
    ...value,
    tasks: validEntries(value.tasks, (task) => ({
      id: boundedText(task.id, 80),
      title: boundedText(task.title, 180),
      done: task.done === true,
      dueDate: boundedText(task.dueDate, 10),
      createdAt: boundedText(task.createdAt, 40),
    }), 100).filter((task) => task.id && task.title),
    goals: validEntries(value.goals, (goal) => ({
      id: boundedText(goal.id, 80),
      title: boundedText(goal.title, 180),
      progress: Number.isInteger(goal.progress) ? Math.min(100, Math.max(0, goal.progress)) : 0,
    }), 50).filter((goal) => goal.id && goal.title),
    habits: validEntries(value.habits, (habit) => ({
      id: boundedText(habit.id, 80),
      title: boundedText(habit.title, 180),
      completedDates: Array.isArray(habit.completedDates)
        ? habit.completedDates.filter((date) => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)).slice(-60)
        : [],
    }), 50).filter((habit) => habit.id && habit.title),
    events: validEntries(value.events, (event) => ({
      id: boundedText(event.id, 80),
      title: boundedText(event.title, 180),
      date: boundedText(event.date, 10),
    }), 100).filter((event) => event.id && event.title),
    notes: boundedText(value.notes, 12000),
    projects: projects.slice(0, 50),
    prompts: validEntries(value.prompts, (prompt) => ({
      id: boundedText(prompt.id, 80),
      title: boundedText(prompt.title, 120),
      category: NEXUS_PROMPT_CATEGORIES.includes(prompt.category) ? prompt.category : NEXUS_PROMPT_CATEGORIES[0],
      provider: boundedText(prompt.provider, 50),
      content: boundedText(prompt.content, 6000),
    }), 100).filter((prompt) => prompt.id && prompt.title && prompt.content),
    quickActions: validEntries(value.quickActions, (action) =>
      NEXUS_QUICK_ACTIONS.find((known) => known.id === action.id)
        ? { ...NEXUS_QUICK_ACTIONS.find((known) => known.id === action.id) }
        : null, 30),
    widgetOrder,
    hiddenWidgets: Array.isArray(value.hiddenWidgets)
      ? [...new Set(value.hiddenWidgets.filter((widget) => NEXUS_WIDGETS.includes(widget)))]
      : [],
    refreshMinutes: [0, 1, 5, 15].includes(value.refreshMinutes)
      ? value.refreshMinutes
      : defaults.refreshMinutes,
  };
}

export function nexusStorageKey(userId) {
  return `nexus:workspace:v1:${encodeURIComponent(String(userId || "unknown"))}`;
}

export function readNexusState(userId, storage = globalThis.localStorage) {
  if (!storage || !userId) return createDefaultNexusState();
  const saved = storage.getItem(nexusStorageKey(userId));
  if (!saved) return createDefaultNexusState();
  try {
    return normalizeNexusState(JSON.parse(saved));
  } catch {
    return createDefaultNexusState();
  }
}

export function writeNexusState(userId, value, storage = globalThis.localStorage) {
  if (!storage || !userId) throw new Error("NEXUS preferences cannot be saved without an authenticated user.");
  storage.setItem(nexusStorageKey(userId), JSON.stringify(normalizeNexusState(value)));
}
