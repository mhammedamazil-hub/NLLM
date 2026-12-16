"use client";

import { CheckCircle2, Eye, EyeOff, GitFork, Loader2, Plus, Trash2, AlertTriangle } from "lucide-react";
import { useState } from "react";
import { describeError, getProvider, providers } from "@/lib/ai/registry";
import { findGithubSkills, type FoundSkill } from "@/lib/skills-github";
import { useWorkspace } from "@/lib/store";
import type { AiProfile, AiTask } from "@/lib/types";
import { cn, uid } from "@/lib/utils";

const TASKS: Array<{ id: AiTask; label: string; hint: string }> = [
  { id: "chat", label: "Research chat", hint: "Answers & skills in chat" },
  { id: "mindmap", label: "Mind maps", hint: "Structured concept maps" },
  { id: "audio", label: "Audio & debate", hint: "Hosts, live answers to interruptions" },
  { id: "slides", label: "Presentations", hint: "Slide decks" },
  { id: "lesson", label: "Blackboard", hint: "Lessons & raise-hand answers" },
  { id: "spaces", label: "Build spaces", hint: "Code with your sources" },
  { id: "study", label: "Study formats", hint: "Summary, guide, FAQ, quiz…" },
];

const ROLE_IDEAS = [
  "Precise examiner: terse, exact, always cite.",
  "Warm podcast host: vivid, conversational, curious.",
  "Senior engineer: clean, well-commented, accessible code.",
  "Visual thinker: short labels, clear hierarchy.",
];

/** Settings → AI team: named AIs with roles, and which one handles each part. */
export function AiTeamSettings() {
  const profiles = useWorkspace((s) => s.profiles);
  const assignments = useWorkspace((s) => s.assignments);
  const defaultProvider = useWorkspace((s) => s.provider);
  const saveProfile = useWorkspace((s) => s.saveProfile);
  const deleteProfile = useWorkspace((s) => s.deleteProfile);
  const setAssignment = useWorkspace((s) => s.setAssignment);
  const [edit, setEdit] = useState<AiProfile | null>(null);

  const blank = (): AiProfile => ({
    id: uid("ai"),
    name: "",
    role: "",
    config: { providerId: "gemini", apiKey: defaultProvider?.providerId === "gemini" ? defaultProvider.apiKey : "", model: "gemini-2.5-flash", savedAt: 0 },
  });
  const defaultLabel = defaultProvider ? `Default · ${defaultProvider.model}` : "Default (not configured)";

  return (
    <div className="space-y-5 text-sm">
      <p className="text-paper-300">
        Add as many AIs as you like, name them, give each a role, then choose which one handles each part of Marginalia. Unassigned parts use the default from the AI provider tab.
      </p>

      <section aria-labelledby="team-heading">
        <div className="flex items-center justify-between">
          <h3 id="team-heading" className="font-display text-base text-paper-50">Your AIs</h3>
          {!edit && <button type="button" className="btn btn-outline h-8 px-2.5 text-xs" onClick={() => setEdit(blank())}><Plus size={13} /> Add AI</button>}
        </div>
        {edit && <ProfileForm key={edit.id} initial={edit} onCancel={() => setEdit(null)} onSave={async (p) => { await saveProfile(p); setEdit(null); }} />}
        <ul className="mt-2 divide-y divide-paper-50/8 rounded-xl border border-paper-50/10">
          {profiles.length === 0 && <li className="px-3 py-3 text-xs text-paper-400">No extra AIs yet. Everything uses the default provider.</li>}
          {profiles.map((p) => (
            <li key={p.id} className="flex items-start gap-3 px-3 py-2.5">
              <span className="ai-avatar" aria-hidden>{p.name.slice(0, 1).toUpperCase()}</span>
              <div className="min-w-0 flex-1">
                <p className="text-paper-50">{p.name} <span className="text-[11px] text-paper-500">· {getProvider(p.config.providerId)?.name ?? p.config.providerId} · {p.config.model}</span></p>
                {p.role && <p className="truncate text-xs text-paper-400">{p.role}</p>}
              </div>
              <button type="button" className="btn btn-ghost h-8 px-2 text-xs" onClick={() => setEdit(p)}>Edit</button>
              <button type="button" className="icon-btn h-8 w-8" onClick={() => deleteProfile(p.id)} aria-label={`Delete ${p.name}`}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="assign-heading">
        <h3 id="assign-heading" className="font-display text-base text-paper-50">Who does what</h3>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {TASKS.map((t) => (
            <label key={t.id} className="block rounded-xl border border-paper-50/10 p-2.5">
              <span className="block text-xs font-medium text-paper-100">{t.label}</span>
              <span className="block text-[11px] text-paper-500">{t.hint}</span>
              <select
                className="field mt-1.5"
                value={assignments[t.id] ?? ""}
                onChange={(e) => setAssignment(t.id, e.target.value || null)}
                aria-label={`AI for ${t.label}`}
              >
                <option value="">{defaultLabel}</option>
                {profiles.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.config.model}</option>)}
              </select>
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}

function ProfileForm({ initial, onSave, onCancel }: { initial: AiProfile; onSave: (p: AiProfile) => Promise<void>; onCancel: () => void }) {
  const [p, setP] = useState(initial);
  const [show, setShow] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const provider = getProvider(p.config.providerId)!;
  const cfg = (patch: Partial<AiProfile["config"]>) => setP({ ...p, config: { ...p.config, ...patch } });

  const submit = async () => {
    if (!p.name.trim()) return setErr("Give this AI a name.");
    if (!p.config.model.trim()) return setErr("Choose a model.");
    if (provider.requiresKey && !p.config.apiKey.trim()) return setErr(`${provider.name} needs an API key.`);
    await onSave({ ...p, name: p.name.trim(), role: p.role.trim(), config: { ...p.config, apiKey: p.config.apiKey.trim(), model: p.config.model.trim(), savedAt: Date.now() } });
  };

  return (
    <form className="mt-2 grid gap-2.5 rounded-xl border border-paper-50/14 p-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="block text-xs text-paper-300">Name
          <input className="field mt-1" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} placeholder="e.g. Mapper, Host, Professor" autoFocus />
        </label>
        <label className="block text-xs text-paper-300">Provider
          <select className="field mt-1" value={p.config.providerId} onChange={(e) => { const np = getProvider(e.target.value)!; cfg({ providerId: np.id, model: np.defaultModel, baseUrl: undefined }); setTest(null); }}>
            {providers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <label className="block text-xs text-paper-300">API key {provider.requiresKey ? "" : "(optional)"}
          <span className="relative mt-1 block">
            <input className="field pr-9 font-mono" type={show ? "text" : "password"} autoComplete="off" spellCheck={false} value={p.config.apiKey} onChange={(e) => cfg({ apiKey: e.target.value })} placeholder={provider.keyPlaceholder} aria-label={`API key for ${p.name || "this AI"}`} />
            <button type="button" className="icon-btn absolute right-0.5 top-1/2 h-7 w-7 -translate-y-1/2" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide key" : "Show key"}>{show ? <EyeOff size={14} /> : <Eye size={14} />}</button>
          </span>
        </label>
        <label className="block text-xs text-paper-300">Model
          <input className="field mt-1 font-mono" list={`models-${p.id}`} value={p.config.model} onChange={(e) => cfg({ model: e.target.value })} spellCheck={false} />
          <datalist id={`models-${p.id}`}>{provider.suggestedModels.map((m) => <option key={m} value={m} />)}</datalist>
        </label>
        {provider.supportsBaseUrl && (
          <label className="block text-xs text-paper-300 sm:col-span-2">Base URL
            <input className="field mt-1 font-mono" value={p.config.baseUrl ?? ""} onChange={(e) => cfg({ baseUrl: e.target.value || undefined })} placeholder={provider.defaultBaseUrl} />
          </label>
        )}
      </div>
      <label className="block text-xs text-paper-300">Role <span className="text-paper-500">— how this AI should behave wherever it&apos;s used</span>
        <textarea className="field mt-1 min-h-[72px]" value={p.role} onChange={(e) => setP({ ...p, role: e.target.value })} placeholder="e.g. You are a rigorous examiner. Be concise and always cite excerpts." />
      </label>
      <div className="flex flex-wrap gap-1.5">
        {ROLE_IDEAS.map((r) => <button key={r} type="button" className="study-pill" onClick={() => setP({ ...p, role: r })}>{r.split(":")[0]}</button>)}
      </div>
      {test && (
        <p role={test.ok ? "status" : "alert"} className={cn("flex items-start gap-1.5 text-xs", test.ok ? "text-tide-300" : "text-ember-400")}>
          {test.ok ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />} {test.text}
        </p>
      )}
      {err && <p role="alert" className="text-xs text-ember-400">{err}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-ghost mr-auto text-xs" disabled={testing} onClick={async () => {
          setTesting(true); setTest(null);
          try { const r = await provider.testConnection({ ...p.config, apiKey: p.config.apiKey.trim(), model: p.config.model.trim() }); setTest({ ok: true, text: r.detail }); }
          catch (e) { const d = describeError(e); setTest({ ok: false, text: `${d.title}: ${d.detail}` }); }
          finally { setTesting(false); }
        }}>{testing ? <Loader2 size={13} className="animate-spin" /> : null} Test connection</button>
        <button type="button" className="btn btn-ghost text-xs" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-primary text-xs">Save AI</button>
      </div>
    </form>
  );
}

/** Settings → Skills: import SKILL.md skills from GitHub. */
export function GithubSkillImport() {
  const skills = useWorkspace((s) => s.skills);
  const saveSkill = useWorkspace((s) => s.saveSkill);
  const toast = useWorkspace((s) => s.toast);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<FoundSkill[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const search = async () => {
    setBusy(true); setErr(null); setFound(null);
    try {
      const list = await findGithubSkills(url);
      setFound(list);
      setPicked(new Set(list.map((s) => s.path)));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    if (!found) return;
    let n = 0;
    for (const f of found.filter((x) => picked.has(x.path))) {
      const existing = skills.find((s) => s.name === f.name);
      await saveSkill({ id: existing?.id ?? uid("sk"), name: f.name, description: f.description, instructions: f.instructions, source: f.url });
      n++;
    }
    toast({ tone: "success", title: `Installed ${n} skill${n === 1 ? "" : "s"}`, detail: "Use them with / in chat or build spaces." });
    setFound(null); setUrl("");
  };

  return (
    <div className="rounded-xl border border-paper-50/12 p-3">
      <p className="flex items-center gap-2 text-sm text-paper-50"><GitFork size={15} /> Import from GitHub</p>
      <p className="mt-1 text-xs text-paper-400">Paste a repo, folder or SKILL.md link (e.g. github.com/anthropics/skills). Only the instructions are imported; bundled scripts are not run.</p>
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (url.trim()) void search(); }}>
        <input className="field font-mono text-xs" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/owner/repo" aria-label="GitHub skill URL" spellCheck={false} />
        <button type="submit" className="btn btn-outline shrink-0" disabled={busy || !url.trim()}>{busy ? <Loader2 size={14} className="animate-spin" /> : "Find skills"}</button>
      </form>
      {err && <p role="alert" className="mt-2 text-xs text-ember-400">{err}</p>}
      {found && (
        <div className="mt-3">
          <ul className="max-h-56 space-y-1 overflow-y-auto">
            {found.map((f) => {
              const clash = skills.some((s) => s.name === f.name);
              return (
                <li key={f.path} className="rounded-lg border border-paper-50/8 px-2.5 py-2">
                  <label className="flex cursor-pointer items-start gap-2">
                    <input type="checkbox" className="mt-1 accent-brass-400" checked={picked.has(f.path)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(f.path); else n.delete(f.path); return n; })} aria-label={`Select /${f.name}`} />
                    <span className="min-w-0 flex-1">
                      <span className="font-mono text-xs text-brass-300">/{f.name}</span>{clash && <span className="ml-1.5 text-[10px] uppercase text-paper-500">replaces existing</span>}
                      <span className="block text-xs text-paper-400">{f.description}</span>
                    </span>
                    <button type="button" className="text-[11px] text-paper-400 underline-offset-2 hover:underline" onClick={(e) => { e.preventDefault(); setPreview(preview === f.path ? null : f.path); }}>{preview === f.path ? "Hide" : "Preview"}</button>
                  </label>
                  {preview === f.path && <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-ink-950/70 p-2 text-[11px] text-paper-300">{f.instructions.slice(0, 4000)}</pre>}
                </li>
              );
            })}
          </ul>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className="btn btn-ghost text-xs" onClick={() => setFound(null)}>Cancel</button>
            <button type="button" className="btn btn-primary text-xs" disabled={!picked.size} onClick={install}>Install {picked.size}</button>
          </div>
        </div>
      )}
    </div>
  );
}
