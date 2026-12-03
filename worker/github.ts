// Duenner Client fuer die GitHub-REST-API per fetch (kein Octokit: spart
// Bundle-Groesse und CPU-Zeit). Commits laufen ueber die Git-Data-API
// (Blobs -> Tree -> Commit -> Ref), damit mehrere Dateien in genau einem
// Commit landen und wir den Fast-Forward selbst kontrollieren.

import type { Env } from "./env.ts";
import { base64ToUtf8 } from "./helpers.ts";
import { HttpError } from "./http.ts";

const API = "https://api.github.com";

export class GitHubError extends Error {
  readonly status: number;
  readonly rateLimited: boolean;
  constructor(status: number, message: string, rateLimited: boolean) {
    super(message);
    this.status = status;
    this.rateLimited = rateLimited;
  }
}

export interface TreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree" | "commit";
  sha: string;
  size?: number;
}

export interface NewTreeEntry {
  path: string;
  mode: "100644";
  type: "blob";
  /** null loescht die Datei aus dem Tree */
  sha: string | null;
}

export interface CommitListItem {
  sha: string;
  commit: {
    message: string;
    author: { name: string; email: string; date: string } | null;
    committer: { name: string; email: string; date: string } | null;
  };
  parents: { sha: string }[];
}

export interface CommitDetail extends CommitListItem {
  html_url: string;
  files?: {
    filename: string;
    status: "added" | "removed" | "modified" | "renamed" | "copied" | "changed" | "unchanged";
    sha: string | null;
    previous_filename?: string;
  }[];
}

// Blobs und Commits sind ueber ihre SHA unveraenderlich - ein kleiner
// Zwischenspeicher pro Isolate spart Subrequests (Free-Plan: 50 je Anfrage).
const blobCache = new Map<string, string>();
const commitCache = new Map<string, CommitDetail>();
function remember<T>(map: Map<string, T>, key: string, value: T, max: number): void {
  if (map.size >= max) map.delete(map.keys().next().value as string);
  map.set(key, value);
}

export class GitHub {
  readonly repo: string;
  readonly branch: string;
  private readonly token: string;

  constructor(env: Env) {
    if (!env.GITHUB_TOKEN) {
      throw new HttpError(500, "Der Server ist nicht vollständig eingerichtet (GITHUB_TOKEN fehlt).");
    }
    if (!/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPO ?? "")) {
      throw new HttpError(500, "Der Server ist nicht vollständig eingerichtet (GITHUB_REPO fehlt).");
    }
    this.token = env.GITHUB_TOKEN;
    this.repo = env.GITHUB_REPO;
    this.branch = env.GITHUB_BRANCH || "main";
  }

  commitUrl(sha: string): string {
    return `https://github.com/${this.repo}/commit/${sha}`;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "hnojaeger-website-admin",
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let message = res.statusText;
      try {
        const data = (await res.json()) as { message?: string };
        if (data?.message) message = data.message;
      } catch {
        /* kein JSON */
      }
      const rateLimited =
        res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0");
      throw new GitHubError(res.status, `${method} ${path}: ${res.status} ${message}`, rateLimited);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  private r(path: string): string {
    return `/repos/${this.repo}${path}`;
  }

  /** Aktueller Stand von main: Commit- und Tree-SHA mit einem Aufruf. */
  async getHead(): Promise<{ commitSha: string; treeSha: string }> {
    const data = await this.request<{ commit: { sha: string; commit: { tree: { sha: string } } } }>(
      "GET",
      this.r(`/branches/${encodeURIComponent(this.branch)}`),
    );
    return { commitSha: data.commit.sha, treeSha: data.commit.commit.tree.sha };
  }

  async getCommitTree(sha: string): Promise<{ treeSha: string; parents: string[]; date: string; message: string }> {
    const data = await this.request<{
      tree: { sha: string };
      parents: { sha: string }[];
      author: { date: string };
      message: string;
    }>("GET", this.r(`/git/commits/${sha}`));
    return {
      treeSha: data.tree.sha,
      parents: data.parents.map((p) => p.sha),
      date: data.author.date,
      message: data.message,
    };
  }

  /** Vollstaendiger Dateibaum (rekursiv). */
  async getTree(treeSha: string): Promise<TreeEntry[]> {
    const data = await this.request<{ tree: TreeEntry[]; truncated: boolean }>(
      "GET",
      this.r(`/git/trees/${treeSha}?recursive=1`),
    );
    if (data.truncated) {
      // Passiert erst bei sehr grossen Repos (> 100.000 Eintraege) - dann lieber laut scheitern.
      throw new HttpError(500, "Das Repository ist zu groß für das Admin (Dateiliste unvollständig).");
    }
    return data.tree;
  }

  async getBlobText(sha: string): Promise<string> {
    const cached = blobCache.get(sha);
    if (cached !== undefined) return cached;
    const data = await this.request<{ content: string; encoding: string }>("GET", this.r(`/git/blobs/${sha}`));
    const text = data.encoding === "base64" ? base64ToUtf8(data.content) : data.content;
    remember(blobCache, sha, text, 400);
    return text;
  }

  async createBlob(content: string, encoding: "utf-8" | "base64"): Promise<string> {
    const data = await this.request<{ sha: string }>("POST", this.r("/git/blobs"), { content, encoding });
    return data.sha;
  }

  async createTree(baseTree: string, entries: NewTreeEntry[]): Promise<string> {
    const data = await this.request<{ sha: string }>("POST", this.r("/git/trees"), {
      base_tree: baseTree,
      tree: entries,
    });
    return data.sha;
  }

  async createCommit(args: {
    message: string;
    tree: string;
    parents: string[];
    author: { name: string; email: string };
  }): Promise<string> {
    const data = await this.request<{ sha: string }>("POST", this.r("/git/commits"), {
      message: args.message,
      tree: args.tree,
      parents: args.parents,
      author: { ...args.author, date: new Date().toISOString() },
    });
    return data.sha;
  }

  /**
   * Setzt main auf den neuen Commit - nur als Fast-Forward. Hat jemand
   * zwischendurch gepusht, lehnt GitHub mit 422 ab; der Aufrufer prueft dann neu.
   */
  async updateBranch(sha: string): Promise<"ok" | "not-fast-forward"> {
    try {
      await this.request("PATCH", this.r(`/git/refs/heads/${encodeURIComponent(this.branch)}`), {
        sha,
        force: false,
      });
      return "ok";
    } catch (err) {
      if (err instanceof GitHubError && err.status === 422) return "not-fast-forward";
      throw err;
    }
  }

  async listCommits(path: string, page: number, perPage: number): Promise<CommitListItem[]> {
    const q = new URLSearchParams({
      sha: this.branch,
      path,
      per_page: String(perPage),
      page: String(page),
    });
    return this.request<CommitListItem[]>("GET", this.r(`/commits?${q}`));
  }

  /** Einzelner Commit inklusive geaenderter Dateien. */
  async getCommit(sha: string): Promise<CommitDetail> {
    const cached = commitCache.get(sha);
    if (cached) return cached;
    const data = await this.request<CommitDetail>("GET", this.r(`/commits/${sha}`));
    remember(commitCache, sha, data, 200);
    return data;
  }
}
