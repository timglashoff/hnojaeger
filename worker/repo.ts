// Stand des Repos (Dateibaum) und das gemeinsame Commit-Verfahren fuer
// Veroeffentlichen und Bild-Upload.

import { GitHub, type NewTreeEntry, type TreeEntry } from "./github.ts";
import { COMMIT_AUTHOR_NAME, kindOf, labelFor, type FileKind } from "./helpers.ts";
import { HttpError } from "./http.ts";
import { isContentPath } from "./validate.ts";

export interface Snapshot {
  commitSha: string;
  treeSha: string;
  /** Nur Dateien (Blobs), Pfad -> Eintrag */
  blobs: Map<string, TreeEntry>;
}

export interface FileInfo {
  path: string;
  label: string;
  kind: FileKind;
}

export async function loadSnapshot(gh: GitHub, commitSha: string, treeSha: string): Promise<Snapshot> {
  const tree = await gh.getTree(treeSha);
  const blobs = new Map<string, TreeEntry>();
  for (const entry of tree) if (entry.type === "blob") blobs.set(entry.path, entry);
  return { commitSha, treeSha, blobs };
}

export async function loadHead(gh: GitHub): Promise<Snapshot> {
  const head = await gh.getHead();
  return loadSnapshot(gh, head.commitSha, head.treeSha);
}

export async function loadAt(gh: GitHub, commitSha: string): Promise<Snapshot> {
  const commit = await gh.getCommitTree(commitSha);
  return loadSnapshot(gh, commitSha, commit.treeSha);
}

export function contentFiles(snapshot: Snapshot): FileInfo[] {
  return [...snapshot.blobs.keys()]
    .filter(isContentPath)
    .sort()
    .map((path) => ({ path, label: labelFor(path), kind: kindOf(path) }));
}

/** Liest Dateiinhalte parallel; fehlende Pfade ergeben null. */
export async function readFiles(
  gh: GitHub,
  snapshot: Snapshot,
  paths: Iterable<string>,
): Promise<Map<string, string | null>> {
  const unique = [...new Set(paths)];
  const contents = await Promise.all(
    unique.map((p) => {
      const entry = snapshot.blobs.get(p);
      return entry ? gh.getBlobText(entry.sha) : Promise.resolve(null);
    }),
  );
  return new Map(unique.map((p, i) => [p, contents[i] ?? null]));
}

export interface PlannedCommit {
  message: string;
  entries: NewTreeEntry[];
}

/**
 * Commit auf main mit genau einem Wiederholungsversuch: `plan` bekommt den
 * aktuellen Stand, prueft dagegen und liefert die Tree-Eintraege. Schlaegt
 * der Fast-Forward fehl, weil jemand dazwischen gepusht hat, wird mit dem
 * neuen Stand neu geplant (und neu geprueft) - nie mit force.
 */
export async function commitToMain(
  gh: GitHub,
  authorEmail: string,
  plan: (head: Snapshot) => Promise<PlannedCommit>,
): Promise<{ commitSha: string; commitUrl: string }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const head = await loadHead(gh);
    const { message, entries } = await plan(head);
    const tree = await gh.createTree(head.treeSha, entries);
    const commitSha = await gh.createCommit({
      message,
      tree,
      parents: [head.commitSha],
      author: { name: COMMIT_AUTHOR_NAME, email: authorEmail },
    });
    const result = await gh.updateBranch(commitSha);
    if (result === "ok") return { commitSha, commitUrl: gh.commitUrl(commitSha) };
  }
  throw new HttpError(409, "Inzwischen wurde etwas geändert – bitte den Vorschlag neu erstellen.");
}
