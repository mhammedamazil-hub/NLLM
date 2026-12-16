/**
 * Import chat skills from public GitHub repositories.
 *
 * Supports the common SKILL.md convention (YAML front-matter `name` and
 * `description`, Markdown body = instructions), as used by e.g.
 * github.com/anthropics/skills. Accepted inputs:
 *   owner/repo · https://github.com/owner/repo
 *   https://github.com/owner/repo/tree/<branch>/<folder>
 *   https://github.com/owner/repo/blob/<branch>/<path>.md
 *   https://raw.githubusercontent.com/owner/repo/<branch>/<path>.md
 *
 * Browser-only: uses GitHub's CORS-enabled REST API (unauthenticated limit:
 * 60 requests/hour per IP) and raw.githubusercontent.com. Only the Markdown
 * instructions are imported — bundled scripts/resources are NOT executed.
 */

export interface FoundSkill {
  path: string;
  name: string;
  description: string;
  instructions: string;
  url: string;
}

interface Target {
  owner: string;
  repo: string;
  branch?: string;
  path: string;
  file: boolean;
}

const MAX_SKILLS = 40;
const MAX_CHARS = 16_000;

export function parseGithubInput(input: string): Target {
  const t = input.trim().replace(/\.git$/, "").replace(/\/+$/, "");
  let m = t.match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i);
  if (m) return { owner: m[1], repo: m[2], branch: m[3], path: m[4], file: true };
  m = t.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/]+)\/([^/]+)(?:\/(tree|blob)\/([^/]+)(?:\/(.*))?)?$/i);
  if (m) return { owner: m[1], repo: m[2], branch: m[4], path: m[5] ?? "", file: m[3] === "blob" };
  m = t.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (m) return { owner: m[1], repo: m[2], path: "", file: false };
  throw new Error("Paste a GitHub link (repository, folder or SKILL.md file) or owner/repo.");
}

/** Parse SKILL.md front-matter + body. */
export function parseSkillMarkdown(md: string, fallbackName: string): { name: string; description: string; instructions: string } {
  const text = md.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const fm = text.match(/^---\n([\s\S]*?)\n---\n?/);
  const meta: Record<string, string> = {};
  if (fm) {
    for (const line of fm[1].split("\n")) {
      const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
      if (kv) meta[kv[1].toLowerCase()] = kv[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  let body = (fm ? text.slice(fm[0].length) : text).trim();
  if (body.length > MAX_CHARS) body = `${body.slice(0, MAX_CHARS)}\n\n[Truncated: the original skill is longer than ${MAX_CHARS} characters.]`;
  const heading = body.match(/^#\s+(.+)$/m)?.[1];
  const name = (meta.name || fallbackName || heading || "skill").toLowerCase().replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "skill";
  const description = (meta.description || heading || "Imported from GitHub").slice(0, 200);
  return { name, description, instructions: body };
}

async function gh<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/vnd.github+json" } });
  } catch {
    throw new Error("Couldn't reach GitHub. Check your connection.");
  }
  if (res.status === 404) throw new Error("Repository, branch or path not found. Private repositories aren't supported.");
  if (res.status === 403 || res.status === 429) throw new Error("GitHub's rate limit for anonymous requests (60/hour) was reached. Try again later or paste a direct SKILL.md link.");
  if (!res.ok) throw new Error(`GitHub responded with HTTP ${res.status}.`);
  return (await res.json()) as T;
}

async function raw(t: { owner: string; repo: string; branch: string }, path: string): Promise<string> {
  const url = `https://raw.githubusercontent.com/${t.owner}/${t.repo}/${encodeURIComponent(t.branch)}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't download ${path} (HTTP ${res.status}).`);
  return res.text();
}

const folderName = (path: string) => {
  const parts = path.split("/").filter(Boolean);
  const file = parts.pop() ?? "";
  return /^skill\.md$/i.test(file) ? parts.pop() ?? "" : file.replace(/\.md$/i, "");
};

export async function findGithubSkills(input: string): Promise<FoundSkill[]> {
  const t = parseGithubInput(input);
  const branch = t.branch ?? (await gh<{ default_branch: string }>(`https://api.github.com/repos/${t.owner}/${t.repo}`)).default_branch;
  const ref = { owner: t.owner, repo: t.repo, branch };

  let paths: string[];
  if (t.file || /\.md$/i.test(t.path)) {
    paths = [t.path];
  } else {
    const tree = await gh<{ tree: Array<{ path: string; type: string }>; truncated?: boolean }>(
      `https://api.github.com/repos/${t.owner}/${t.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    );
    const prefix = t.path ? `${t.path.replace(/\/$/, "")}/` : "";
    paths = tree.tree
      .filter((n) => n.type === "blob" && /(^|\/)SKILL\.md$/i.test(n.path) && (!prefix || n.path.startsWith(prefix) || n.path === `${t.path}/SKILL.md`))
      .map((n) => n.path)
      .slice(0, MAX_SKILLS);
    if (!paths.length) throw new Error("No SKILL.md files were found there. Point to a folder containing SKILL.md, or link a Markdown file directly.");
  }

  const found: FoundSkill[] = [];
  for (let i = 0; i < paths.length; i += 6) {
    const batch = await Promise.all(
      paths.slice(i, i + 6).map(async (path) => {
        const md = await raw(ref, path);
        const parsed = parseSkillMarkdown(md, folderName(path));
        return { path, ...parsed, url: `https://github.com/${t.owner}/${t.repo}/blob/${branch}/${path}` };
      }),
    );
    found.push(...batch.filter((s) => s.instructions.trim()));
  }
  return found;
}
