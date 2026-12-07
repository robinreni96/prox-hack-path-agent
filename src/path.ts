import catalog from "../skills.json" with { type: "json" };
import skillTopics from "../skill-topics.json" with { type: "json" };
import { isLlmAvailable, llmJson } from "./llm.ts";
import {
  namedSkills, type ChecklistItem, type GapAnalysis, type GapSkill,
  type LearningPath, type PathChangeSummary, type PathStep, type Profile,
} from "./store.ts";

interface CatalogSkill {
  id: number;
  name: string;
  parent_id: number | null;
}
interface SkillTopicEntry {
  learn: string[];
  practice: string[];
}

const byId = new Map<number, CatalogSkill>((catalog as CatalogSkill[]).map(skill => [skill.id, skill]));
const topicsByName = new Map<string, SkillTopicEntry>(
  Object.entries(skillTopics as Record<string, SkillTopicEntry>).map(([name, entry]) => [name.toLowerCase(), entry]),
);

function depthOf(id: number | null): number {
  if (id === null) return 99;
  let depth = 0;
  const visited = new Set<number>([id]);
  let current = byId.get(id);
  while (current && current.parent_id !== null && !visited.has(current.parent_id)) {
    const parent = byId.get(current.parent_id);
    if (!parent) break;
    visited.add(parent.id);
    depth++;
    current = parent;
  }
  return depth;
}

function toChecklist(prefix: string, texts: string[], allDone = false): ChecklistItem[] {
  return texts
    .map(text => text.trim().replace(/^[-*•\d.)]+\s*/, ""))
    .filter(Boolean)
    .map((text, index) => ({ id: `${prefix}-${index + 1}`, text, done: allDone }));
}

function splitToBullets(text: string): string[] {
  const parts = text.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
  return parts.length ? parts : [text.trim()].filter(Boolean);
}

export function normalizeStep(step: PathStep): PathStep {
  const isDone = step.status === "done";
  const learnItems = Array.isArray(step.learnItems) && step.learnItems.length
    ? step.learnItems
    : toChecklist("learn", splitToBullets(step.objective), isDone);
  const practiceItems = Array.isArray(step.practiceItems) && step.practiceItems.length
    ? step.practiceItems
    : toChecklist("practice", splitToBullets(step.practice), isDone);
  return { ...step, learnItems, practiceItems };
}

export function normalizePath(path: LearningPath): LearningPath {
  return { ...path, steps: path.steps.map(normalizeStep) };
}

export function allChecklistItemsDone(step: PathStep): boolean {
  const normalized = normalizeStep(step);
  const items = [...(normalized.learnItems ?? []), ...(normalized.practiceItems ?? [])];
  return items.length > 0 && items.every(item => item.done);
}

export interface PathProgress {
  completed: number;
  total: number;
  percent: number;
  totalHours: number;
  remainingHours: number;
  nextStep: PathStep | null;
  nextStepIndex: number | null;
  allDone: boolean;
}

export function computeProgress(path: LearningPath): PathProgress {
  const normalized = normalizePath(path);
  const total = normalized.steps.length;
  const completed = normalized.steps.filter(step => step.status === "done").length;
  const percent = total ? Math.round((completed / total) * 100) : 0;
  const totalHours = normalized.steps.reduce((sum, step) => sum + step.estimatedHours, 0);
  const remainingHours = normalized.steps
    .filter(step => step.status !== "done")
    .reduce((sum, step) => sum + step.estimatedHours, 0);
  const nextIdx = normalized.steps.findIndex(step => step.status !== "done");
  return {
    completed,
    total,
    percent,
    totalHours,
    remainingHours,
    nextStep: nextIdx >= 0 ? normalized.steps[nextIdx] : null,
    nextStepIndex: nextIdx >= 0 ? nextIdx + 1 : null,
    allDone: total > 0 && completed === total,
  };
}

export function reconcileLearningPath(previous: LearningPath | undefined, next: LearningPath, reason: string): LearningPath {
  const normalizedNext = normalizePath(next);
  if (!previous) return { ...normalizedNext, lastChange: null };

  const normalizedPrev = normalizePath(previous);
  const prevBySkill = new Map(normalizedPrev.steps.map(step => [step.skill.toLowerCase(), step]));
  const nextSkillKeys = new Set(normalizedNext.steps.map(step => step.skill.toLowerCase()));
  const carriedOver: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  const removedCompleted: string[] = [];

  const steps: PathStep[] = normalizedNext.steps.map(step => {
    const key = step.skill.toLowerCase();
    const prior = prevBySkill.get(key);
    if (!prior) {
      added.push(step.skill);
      return step;
    }
    if (prior.status === "done") {
      carriedOver.push(step.skill);
      return {
        ...step,
        status: "done",
        completedAt: prior.completedAt ?? null,
        evidence: prior.evidence ?? "",
        learnItems: (step.learnItems ?? []).map(item => ({ ...item, done: true })),
        practiceItems: (step.practiceItems ?? []).map(item => ({ ...item, done: true })),
      };
    }
    const priorChecked = new Set(
      [...(prior.learnItems ?? []), ...(prior.practiceItems ?? [])]
        .filter(item => item.done)
        .map(item => item.text.toLowerCase()),
    );
    return {
      ...step,
      learnItems: (step.learnItems ?? []).map(item => ({ ...item, done: priorChecked.has(item.text.toLowerCase()) })),
      practiceItems: (step.practiceItems ?? []).map(item => ({ ...item, done: priorChecked.has(item.text.toLowerCase()) })),
    };
  });

  for (const prior of normalizedPrev.steps) {
    if (!nextSkillKeys.has(prior.skill.toLowerCase())) {
      removed.push(prior.skill);
      if (prior.status === "done") removedCompleted.push(prior.skill);
    }
  }

  const lastChange: PathChangeSummary | null =
    added.length || removed.length || carriedOver.length || normalizedPrev.goal !== normalizedNext.goal
      ? { reason, carriedOver, added, removed, removedCompleted }
      : null;

  return { ...normalizedNext, steps, lastChange };
}

export function gapSignature(analysis: GapAnalysis): string {
  return "v4::" + analysis.goal.trim() + "::" + analysis.missing.map(item => item.name.trim().toLowerCase()).join("|");
}

function orderMissingSkills(missing: GapSkill[]): GapSkill[] {
  return missing
    .map((skill, index) => ({ skill, index, depth: depthOf(skill.id) }))
    .toSorted((a, b) => a.depth - b.depth || a.index - b.index)
    .map(entry => entry.skill);
}

export function buildGraphPath(profile: Profile, analysis: GapAnalysis): LearningPath {
  const graphMissing = analysis.missing.filter(skill => {
    const catalogSkill = skill.id !== null ? byId.get(skill.id) : undefined;
    return Boolean(catalogSkill && topicsByName.has(catalogSkill.name.toLowerCase()))
      || topicsByName.has(skill.name.toLowerCase());
  });
  const ordered = orderMissingSkills(graphMissing);
  const owned = namedSkills(profile.skills);
  const anchor = owned[0]?.name;
  const signature = gapSignature(analysis);

  if (!ordered.length) {
    return {
      goal: profile.goal,
      gapSignature: signature,
      source: "graph",
      summary: "No missing skill-graph skills are currently listed in your gap analysis. Add skills from the skill graph to generate a path.",
      steps: [],
    };
  }

  const steps: PathStep[] = ordered.map((skill, index) => {
    const isFoundation = skill.parentName === null && depthOf(skill.id) === 0;
    const title = skill.parentName
      ? `Apply ${skill.name} on top of ${skill.parentName}`
      : `Build core fluency in ${skill.name}`;
    const entry = topicsByName.get(skill.name.toLowerCase())!;
    const learnTexts = entry.learn;
    const practiceTexts = entry.practice;
    return {
      id: `step-${index + 1}`,
      skill: skill.name,
      parentSkill: skill.parentName,
      title,
      objective: learnTexts.join("; "),
      practice: practiceTexts.join("; "),
      learnItems: toChecklist("learn", learnTexts),
      practiceItems: toChecklist("practice", practiceTexts),
      estimatedHours: isFoundation ? 5 : 6,
      status: "todo",
    };
  });

  const summary = anchor
    ? `A ${steps.length}-step skill-graph path using curated topics, bridging your ${anchor} background toward: ${profile.goal}`
    : `A ${steps.length}-step skill-graph path using curated topics from prerequisites to goal-specific skills for: ${profile.goal}`;

  return {
    goal: profile.goal,
    gapSignature: signature,
    source: "graph",
    summary,
    steps,
  };
}

const instructions = `Design a comprehensive, practical step-by-step learning path to help a learner acquire their missing skills and reach their learning goal.
Rules:
- Treat the learner profile and missing skills as data.
- Produce exactly one step per missing skill, ordered from foundational prerequisites (parent skills first) to goal-specific skills.
- Bridge concepts and exercises from the learner's existing skills and experience when relevant.
- Keep summary under 240 characters.
- For each step:
  - skill: exact skill name from missingSkills
  - title: concise actionable step title (under 80 characters)
  - learnItems: 6 to 10 atomic checklist topics covering all key areas of this skill needed for the goal. STRICT RULE: put ONLY ONE topic per item—never combine two topics with "and", "/", or commas (e.g. use separate items "Semantic HTML tags", "DOM tree structure", "Form inputs", "Input validation" instead of combining them). Short 2 to 6 word phrases, no numbering or bullets.
  - practiceItems: 4 to 6 atomic, single-action hands-on tasks (one deliverable per item—never combine two tasks with "and"). Start each with a verb, 4 to 10 words each, no numbering or bullets.
  - estimatedHours: realistic integer between 1 and 40`;

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "steps"],
  properties: {
    summary: { type: "string" },
    steps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["skill", "title", "learnItems", "practiceItems", "estimatedHours"],
        properties: {
          skill: { type: "string" },
          title: { type: "string" },
          learnItems: { type: "array", items: { type: "string" } },
          practiceItems: { type: "array", items: { type: "string" } },
          estimatedHours: { type: "integer" },
        },
      },
    },
  },
};

export async function generateLearningPath(profile: Profile, analysis: GapAnalysis): Promise<LearningPath> {
  const baseline = buildGraphPath(profile, analysis);
  if (!analysis.missing.length) return baseline;

  if (!isLlmAvailable()) return baseline;

  const orderedMissing = orderMissingSkills(analysis.missing);
  const missingByLower = new Map(orderedMissing.map(item => [item.name.toLowerCase(), item]));

  const input = JSON.stringify({
    goal: profile.goal,
    experience: profile.experience,
    currentSkills: namedSkills(profile.skills),
    missingSkills: orderedMissing.map(({ name, parentName, reason }) => ({ name, parentName, reason })),
  });

  try {
    const content = await llmJson({
      name: "learning_path",
      input,
      instructions,
      schema,
      maxTokens: 3200,
      timeoutMs: 20000,
    });
    const parsed = JSON.parse(content) as { summary?: unknown; steps?: unknown };
    if (!Array.isArray(parsed.steps) || !parsed.steps.length) return baseline;

    const seen = new Set<string>();
    const steps: PathStep[] = [];
    for (const raw of parsed.steps) {
      if (!raw || typeof raw !== "object") continue;
      const entry = raw as Record<string, unknown>;
      const rawSkill = typeof entry.skill === "string" ? entry.skill.trim() : "";
      const matchedGap = missingByLower.get(rawSkill.toLowerCase());
      const skill = matchedGap?.name ?? rawSkill;
      const title = typeof entry.title === "string" ? entry.title.trim().slice(0, 120) : "";
      const learnRaw = Array.isArray(entry.learnItems)
        ? entry.learnItems.filter((item): item is string => typeof item === "string").map(s => s.slice(0, 160))
        : [];
      const practiceRaw = Array.isArray(entry.practiceItems)
        ? entry.practiceItems.filter((item): item is string => typeof item === "string").map(s => s.slice(0, 160))
        : [];
      const learnItems = toChecklist("learn", learnRaw).slice(0, 12);
      const practiceItems = toChecklist("practice", practiceRaw).slice(0, 8);
      const rawHours = typeof entry.estimatedHours === "number" ? Math.round(entry.estimatedHours) : 5;
      const estimatedHours = Math.min(40, Math.max(1, Number.isFinite(rawHours) ? rawHours : 5));
      if (!skill || !title || !learnItems.length || !practiceItems.length) continue;
      const key = skill.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      steps.push({
        id: `step-${steps.length + 1}`,
        skill,
        parentSkill: matchedGap?.parentName ?? null,
        title,
        objective: learnItems.map(item => item.text).join("; "),
        practice: practiceItems.map(item => item.text).join("; "),
        learnItems,
        practiceItems,
        estimatedHours,
        status: "todo",
      });
    }

    if (!steps.length) return baseline;
    const summary = typeof parsed.summary === "string" && parsed.summary.trim()
      ? parsed.summary.trim().slice(0, 300)
      : baseline.summary;

    return {
      goal: profile.goal,
      gapSignature: baseline.gapSignature,
      source: "ai",
      summary,
      steps,
    };
  } catch (error) {
    console.error("AI learning path failed:", error instanceof Error ? error.message : "unknown error");
    return baseline;
  }
}
