import { readFileSync, statSync } from "fs";
import { resolve, isAbsolute } from "path";
import yaml from "js-yaml";
import { loadConfig } from "../config.js";

interface PeopleConfig {
  aliasMap: Map<string, string>;
  dropSet: Set<string>;
}

// Keyed on the file's ctime, which every write or replacement changes, even one that restores
// the mtime: a long-running server sees roster edits without a restart.
let _cached: { ctimeMs: number; people: PeopleConfig } | undefined;

function loadPeopleConfig(): PeopleConfig {
  const config = loadConfig();
  const peopleFile = config.peopleFile;
  const vaultRoot = config.vaultRoot;

  if (!peopleFile) {
    return { aliasMap: new Map(), dropSet: new Set() };
  }

  const fullPath = isAbsolute(peopleFile)
    ? peopleFile
    : resolve(vaultRoot ?? ".", peopleFile);

  const { ctimeMs } = statSync(fullPath);
  if (_cached?.ctimeMs === ctimeMs) return _cached.people;

  const raw = readFileSync(fullPath, "utf-8");
  const parsed = yaml.load(raw) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== "object") {
    _cached = { ctimeMs, people: { aliasMap: new Map(), dropSet: new Set() } };
    return _cached.people;
  }

  const aliasMap = new Map<string, string>();
  const dropSet = new Set<string>();

  for (const [key, value] of Object.entries(parsed)) {
    if (key === "_drop") {
      if (Array.isArray(value)) {
        for (const v of value) dropSet.add(String(v).toLowerCase());
      }
      continue;
    }
    if (key.startsWith("_")) continue;

    const canonical = key.toLowerCase();
    addAlias(aliasMap, canonical, canonical);

    if (value && typeof value === "object" && !Array.isArray(value)) {
      const aliases = (value as { aliases?: unknown }).aliases;
      if (Array.isArray(aliases)) {
        for (const a of aliases) addAlias(aliasMap, String(a).toLowerCase(), canonical);
      }
    }
  }

  _cached = { ctimeMs, people: { aliasMap, dropSet } };
  return _cached.people;
}

function addAlias(map: Map<string, string>, alias: string, canonical: string): void {
  const existing = map.get(alias);
  if (existing && existing !== canonical) {
    throw new Error(
      `people.yaml: alias '${alias}' maps to both '${existing}' and '${canonical}'`
    );
  }
  map.set(alias, canonical);
}

export function canonicalizePeople(names: string[] | null | undefined): string[] {
  if (!names || names.length === 0) return [];
  const { aliasMap, dropSet } = loadPeopleConfig();
  const out: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const lower = name.toLowerCase();
    if (dropSet.has(lower)) continue;
    const canonical = aliasMap.get(lower) ?? lower;
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    out.push(canonical);
  }
  return out;
}

export function _resetPeopleCacheForTests(): void {
  _cached = undefined;
}

// Alias strings shorter than this match inside unrelated words too often to be useful.
const MIN_ALIAS_LENGTH = 3;

/**
 * Canonical people whose roster name or alias appears literally in the text.
 *
 * The deterministic replacement for the model's people field. Measured against
 * gpt-4o-mini on 600 sampled captures: 83.0% precision, 82.6% recall. It cannot find anyone
 * absent from people.yaml, and it cannot infer a person the text only implies.
 */
export function findPeopleInText(text: string): string[] {
  if (!text) return [];
  const { aliasMap, dropSet } = loadPeopleConfig();
  const found = new Set<string>();

  for (const [alias, canonical] of aliasMap) {
    if (alias.length < MIN_ALIAS_LENGTH || dropSet.has(alias)) continue;
    const pattern = new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (pattern.test(text)) found.add(canonical);
  }

  return [...found].sort();
}
