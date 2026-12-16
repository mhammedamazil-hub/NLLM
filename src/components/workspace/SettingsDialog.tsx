"use client";

import { AlertTriangle, CheckCircle2, Download, Eye, EyeOff, ExternalLink, Loader2, RefreshCw, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { useGlass } from "@/components/glass/GlassProvider";
import { AiTeamSettings, GithubSkillImport } from "./AiTeamSettings";
import { Dialog } from "@/components/ui/Dialog";
import { describeError, getProvider, providers } from "@/lib/ai/registry";
import type { ModelInfo } from "@/lib/ai/types";
import { useWorkspace } from "@/lib/store";
import type { ProviderConfig, Skill } from "@/lib/types";
import { uid } from "@/lib/utils";
import { cn } from "@/lib/utils";

type Section = "provider" | "team" | "skills" | "behaviour" | "data" | "appearance";

export function SettingsDialog() {
  const open = useWorkspace((s) => s.settingsOpen);
  const setOpen = useWorkspace((s) => s.setSettingsOpen);
  const [section, setSection] = useState<Section>("provider");

  return (
    <Dialog open={open} onClose={() => setOpen(false)} title="Settings" size="lg" description="Everything here is stored only in this browser.">
      <div className="flex gap-1 border-b border-paper-50/10" role="tablist">
        {(
          [
            ["provider", "AI provider"],
            ["team", "AI team"],
            ["skills", "Skills"],
            ["behaviour", "Behaviour"],
            ["appearance", "Appearance"],
            ["data", "Data"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={section === id}
            onClick={() => setSection(id)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm transition-colors",
              section === id ? "border-brass-400 text-paper-50" : "border-transparent text-paper-400 hover:text-paper-200",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="pt-4">
        {section === "provider" && <ProviderSettings />}
        {section === "behaviour" && <BehaviourSettings />}
        {section === "data" && <DataSettings />}
        {section === "appearance" && <AppearanceSettings />}
        {section === "skills" && <SkillsSettings />}
        {section === "team" && <AiTeamSettings />}
      </div>
    </Dialog>
  );
}

/* ---------- Provider ---------- */

function ProviderSettings() {
  const saved = useWorkspace((s) => s.provider);
  const saveProvider = useWorkspace((s) => s.saveProvider);
  const clearProvider = useWorkspace((s) => s.clearProvider);
  const toast = useWorkspace((s) => s.toast);

  const [providerId, setProviderId] = useState(saved?.providerId ?? "gemini");
  const [apiKey, setApiKey] = useState(saved?.apiKey ?? "");
  const [model, setModel] = useState(saved?.model ?? getProvider(saved?.providerId ?? "gemini")?.defaultModel ?? "");
  const [baseUrl, setBaseUrl] = useState(saved?.baseUrl ?? "");
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [listing, setListing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; title: string; detail: string } | null>(null);
  const provider = getProvider(providerId)!;

  // Switching providers resets model/baseUrl to that provider's defaults.
  const onProviderChange = (id: string) => {
    const p = getProvider(id)!;
    setProviderId(id);
    setModel(saved?.providerId === id ? saved.model : p.defaultModel);
    setBaseUrl(saved?.providerId === id ? saved.baseUrl ?? "" : "");
    setApiKey(saved?.providerId === id ? saved.apiKey : "");
    setModels(null);
    setResult(null);
  };

  const config = useMemo<ProviderConfig>(
    () => ({ providerId, apiKey: apiKey.trim(), model: model.trim(), baseUrl: baseUrl.trim() || undefined, savedAt: 0 }),
    [providerId, apiKey, model, baseUrl],
  );

  const dirty =
    !saved ||
    saved.providerId !== providerId ||
    saved.apiKey !== apiKey.trim() ||
    saved.model !== model.trim() ||
    (saved.baseUrl ?? "") !== baseUrl.trim();

  const listModels = async () => {
    setListing(true);
    setResult(null);
    try {
      const list = await provider.listModels(config);
      setModels(list);
      if (!list.length) setResult({ ok: false, title: "No models returned", detail: "The endpoint answered but listed no chat models." });
    } catch (err) {
      const d = describeError(err);
      setResult({ ok: false, title: d.title, detail: d.detail });
    } finally {
      setListing(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const res = await provider.testConnection(config);
      setResult({ ok: true, title: "Connection verified", detail: res.detail });
      if (res.models?.length) setModels(res.models);
    } catch (err) {
      const d = describeError(err);
      setResult({ ok: false, title: d.title, detail: d.detail });
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (provider.requiresKey && !config.apiKey) {
      setResult({ ok: false, title: "API key required", detail: `${provider.name} needs an API key.` });
      return;
    }
    if (!config.model) {
      setResult({ ok: false, title: "Model required", detail: "Enter or pick a model identifier." });
      return;
    }
    await saveProvider({ ...config, savedAt: Date.now() });
    toast({ tone: "success", title: "Provider saved", detail: `${provider.name} · ${config.model}` });
  };

  const suggestions = models?.length ? models : provider.suggestedModels.map((id) => ({ id, label: id }));

  return (
    <div className="grid gap-5 md:grid-cols-[200px_1fr]">
      <div>
        <p className="text-xs font-medium text-paper-300">Provider</p>
        <ul className="mt-1.5 space-y-1" role="radiogroup" aria-label="AI provider">
          {providers.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                role="radio"
                aria-checked={providerId === p.id}
                onClick={() => onProviderChange(p.id)}
                className={cn(
                  "w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                  providerId === p.id ? "border-brass-400/60 bg-paper-50/6 text-paper-50" : "border-paper-50/10 text-paper-300 hover:bg-paper-50/4",
                )}
              >
                {p.name}
                {saved?.providerId === p.id && <span className="ml-1.5 text-[10px] uppercase text-tide-300">saved</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="min-w-0">
        <p className="text-sm text-paper-300">{provider.description}</p>
        <a href={provider.docsUrl} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex items-center gap-1 text-xs text-tide-300 hover:underline">
          Get an API key <ExternalLink size={11} />
        </a>
        {provider.corsNote && (
          <p className="mt-2 rounded-lg border border-brass-400/30 bg-brass-400/8 px-3 py-2 text-xs text-paper-200">{provider.corsNote}</p>
        )}

        <label className="mt-4 block text-xs font-medium text-paper-300">
          API key {provider.requiresKey ? "" : <span className="text-paper-500">(optional)</span>}
          <span className="relative mt-1 block">
            <input
              className="field pr-10 font-mono"
              type={showKey ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              placeholder={provider.keyPlaceholder}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <button type="button" className="icon-btn absolute right-1 top-1/2 -translate-y-1/2" onClick={() => setShowKey((v) => !v)} aria-label={showKey ? "Hide key" : "Show key"}>
              {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </span>
        </label>

        {provider.supportsBaseUrl && (
          <label className="mt-3 block text-xs font-medium text-paper-300">
            Base URL
            <input className="field mt-1 font-mono" placeholder={provider.defaultBaseUrl} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} spellCheck={false} />
          </label>
        )}

        <label className="mt-3 block text-xs font-medium text-paper-300">
          Model
          <span className="mt-1 flex gap-2">
            <input className="field font-mono" list="model-options" value={model} onChange={(e) => setModel(e.target.value)} spellCheck={false} placeholder={provider.defaultModel} />
            <datalist id="model-options">
              {suggestions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </datalist>
            <button type="button" className="btn btn-outline shrink-0" onClick={listModels} disabled={listing || (provider.requiresKey && !apiKey.trim())} title="Fetch the models your key can access">
              {listing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} List models
            </button>
          </span>
        </label>
        {models && models.length > 0 && (
          <div className="mt-2 flex max-h-28 flex-wrap gap-1 overflow-y-auto">
            {models.slice(0, 60).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setModel(m.id)}
                className={cn(
                  "rounded-md border px-2 py-0.5 font-mono text-[11px]",
                  model === m.id ? "border-brass-400/60 bg-brass-400/10 text-brass-300" : "border-paper-50/12 text-paper-300 hover:bg-paper-50/5",
                )}
              >
                {m.id}
              </button>
            ))}
          </div>
        )}

        {result && (
          <div
            role={result.ok ? "status" : "alert"}
            className={cn(
              "mt-4 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm",
              result.ok ? "border-tide-400/40 bg-tide-500/10" : "border-ember-500/40 bg-ember-500/10",
            )}
          >
            {result.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-tide-300" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0 text-ember-400" />}
            <div className="min-w-0">
              <p className="font-medium text-paper-50">{result.title}</p>
              <p className="break-words text-paper-200">{result.detail}</p>
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-outline" onClick={test} disabled={testing || (provider.requiresKey && !apiKey.trim()) || !model.trim()}>
            {testing ? <Loader2 size={14} className="animate-spin" /> : null} Test connection
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={!dirty && !!saved}>
            {saved && !dirty ? "Saved" : "Save configuration"}
          </button>
          {saved && (
            <button
              type="button"
              className="btn btn-ghost ml-auto text-ember-400"
              onClick={async () => {
                await clearProvider();
                setApiKey("");
                setResult(null);
                toast({ tone: "info", title: "Provider configuration removed" });
              }}
            >
              <Trash2 size={14} /> Remove
            </button>
          )}
        </div>

        <details className="mt-5 rounded-lg border border-paper-50/10 p-3 text-xs text-paper-300">
          <summary className="cursor-pointer font-medium text-paper-200">How your key is handled</summary>
          <ul className="mt-2 list-disc space-y-1 pl-4 leading-relaxed">
            <li>The key is stored in this browser&apos;s IndexedDB and sent only to the provider endpoint above, directly from your browser.</li>
            <li>It is never sent to us, to analytics, or included in exports.</li>
            <li>
              A browser cannot protect secrets like a server can: anyone with access to this device profile, or a malicious extension, could read it. Use
              a key with a spending limit and rotate it if the device is shared.
            </li>
          </ul>
        </details>
      </div>
    </div>
  );
}

/* ---------- Behaviour ---------- */

function BehaviourSettings() {
  const prefs = useWorkspace((s) => s.prefs);
  const updatePrefs = useWorkspace((s) => s.updatePrefs);
  return (
    <div className="space-y-5 text-sm">
      <label className="block">
        <span className="text-xs font-medium text-paper-300">Context budget per request</span>
        <span className="mt-1 flex items-center gap-3">
          <input
            type="range"
            min={20_000}
            max={400_000}
            step={10_000}
            value={prefs.contextChars}
            onChange={(e) => updatePrefs({ contextChars: Number(e.target.value) })}
            className="flex-1 accent-brass-400"
            aria-label="Context budget in characters"
          />
          <span className="w-24 text-right font-mono text-xs text-paper-200">{Math.round(prefs.contextChars / 1000)}k chars</span>
        </span>
        <span className="mt-1 block text-xs text-paper-500">
          ≈ {Math.round(prefs.contextChars / 4 / 1000)}k tokens. If your sources exceed this, the most relevant excerpts are selected per question.
        </span>
      </label>

      <label className="block">
        <span className="text-xs font-medium text-paper-300">Temperature</span>
        <span className="mt-1 flex items-center gap-3">
          <input type="range" min={0} max={1} step={0.05} value={prefs.temperature} onChange={(e) => updatePrefs({ temperature: Number(e.target.value) })} className="flex-1 accent-brass-400" aria-label="Temperature" />
          <span className="w-24 text-right font-mono text-xs text-paper-200">{prefs.temperature.toFixed(2)}</span>
        </span>
        <span className="mt-1 block text-xs text-paper-500">Lower is more literal to the sources; higher is more creative.</span>
      </label>

      <label className="flex items-start gap-3 rounded-lg border border-paper-50/10 p-3">
        <input type="checkbox" className="mt-1 accent-brass-400" checked={prefs.allowReaderProxy} onChange={(e) => updatePrefs({ allowReaderProxy: e.target.checked })} />
        <span>
          <span className="block font-medium text-paper-100">Fall back to a public reader proxy for web pages</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-paper-400">
            Off by default. When a site blocks browser requests (CORS), retry through r.jina.ai. The page URL — never your API key — is sent to that
            third-party service.
          </span>
        </span>
      </label>

      <label className="flex items-start gap-3 rounded-lg border border-paper-50/10 p-3">
        <input type="checkbox" className="mt-1 accent-brass-400" checked={prefs.effects === "off"} onChange={(e) => updatePrefs({ effects: e.target.checked ? "off" : "auto" })} />
        <span>
          <span className="block font-medium text-paper-100">Disable WebGL glass effects</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-paper-400">
            Uses a static CSS theme instead. Reduced-motion system settings are always respected automatically.
          </span>
        </span>
      </label>
    </div>
  );
}

/* ---------- Data ---------- */

function DataSettings() {
  const exportAll = useWorkspace((s) => s.exportAll);
  const importAll = useWorkspace((s) => s.importAll);
  const notebooks = useWorkspace((s) => s.notebooks);
  const fileRef = useRef<HTMLInputElement>(null);
  const [estimate, setEstimate] = useState<string | null>(null);

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      navigator.storage.estimate().then((e) => {
        if (e.usage !== undefined) setEstimate(`${(e.usage / 1024 / 1024).toFixed(1)} MB used${e.quota ? ` of ~${Math.round(e.quota / 1024 / 1024 / 1024)} GB available` : ""}`);
      });
    }
  }, []);

  return (
    <div className="space-y-4 text-sm">
      <div className="rounded-lg border border-paper-50/10 p-3">
        <p className="font-medium text-paper-100">Local storage</p>
        <p className="mt-1 text-xs leading-relaxed text-paper-400">
          {notebooks.length} notebook{notebooks.length === 1 ? "" : "s"} stored in IndexedDB on this device{estimate ? ` · ${estimate}` : ""}. There is no
          cloud sync; clearing site data in your browser deletes everything. Export regularly if the material matters.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-outline" onClick={() => exportAll()}>
          <Download size={14} /> Export all notebooks (JSON)
        </button>
        <button type="button" className="btn btn-outline" onClick={() => fileRef.current?.click()}>
          <Upload size={14} /> Import export file
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) await importAll(f);
            e.target.value = "";
          }}
        />
      </div>
      <p className="text-xs text-paper-500">Exports contain notebooks, extracted source text, chats, notes and artifacts. Your API key is deliberately excluded.</p>
    </div>
  );
}

function AppearanceSettings() {
  const prefs = useWorkspace(s => s.prefs);
  const update = useWorkspace(s => s.updatePrefs);
  const { engine } = useGlass();
  return <div className="space-y-5">
    <div><h3 className="font-display text-lg">Clear, not cloudy.</h3><p className="mt-2 text-sm text-paper-300">Curved glass refracts the shared light field. Text stays on a separate, sharp layer. Reduced motion is respected.</p></div>
    <div className="appearance-options">
      <button type="button" className="appearance-option" aria-pressed={prefs.glassScene !== "amber"} onClick={() => update({glassScene:"ink",effects:"auto"})}><strong>Midnight & gold</strong><span>The research workspace</span></button>
      <button type="button" className="appearance-option" aria-pressed={prefs.glassScene === "amber"} onClick={() => update({glassScene:"amber",effects:"auto"})}><strong>Amber light</strong><span>High-contrast refraction</span></button>
    </div>
    <GlassSurface preset="pill" className="mx-auto flex h-24 max-w-sm items-center justify-center"><span className="font-display text-2xl">A different kind of clarity.</span></GlassSurface>
    <p role="status" className="text-xs text-paper-300">{engine ? "WebGL2 optical material active · one shared GPU context" : "CSS fallback active · optical refraction unavailable"}</p>
    <button type="button" className="btn btn-outline" onClick={() => update({effects:prefs.effects === "off" ? "auto" : "off"})}>{prefs.effects === "off" ? "Enable optical effects" : "Disable effects to save power"}</button>
  </div>;
}

function SkillsSettings() {
  const skills = useWorkspace((s) => s.skills);
  const save = useWorkspace((s) => s.saveSkill);
  const del = useWorkspace((s) => s.deleteSkill);
  const restore = useWorkspace((s) => s.restoreDefaultSkills);
  const [edit, setEdit] = useState<Skill | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const blank = (): Skill => ({ id: uid("sk"), name: "", description: "", instructions: "" });
  return (
    <div className="space-y-3 text-sm">
      <GithubSkillImport />
      <p className="text-paper-300">Type <span className="kbd">/name</span> at the start of a chat message (or in a build space) to apply a skill. Skills add instructions; citation rules still apply.</p>
      {edit ? (
        <form
          className="space-y-2 rounded-xl border border-paper-50/12 p-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!edit.name.trim() || !edit.instructions.trim()) { setErr("Name and instructions are required."); return; }
            if (skills.some((s) => s.name === edit.name.trim().toLowerCase() && s.id !== edit.id)) { setErr(`/${edit.name} already exists.`); return; }
            await save(edit);
            setEdit(null);
            setErr(null);
          }}
        >
          <label className="block text-xs text-paper-300">Name (used as /name)
            <input className="field mt-1 font-mono" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. flashcard-coach" autoFocus />
          </label>
          <label className="block text-xs text-paper-300">Short description
            <input className="field mt-1" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
          </label>
          <label className="block text-xs text-paper-300">Instructions for the AI
            <textarea className="field mt-1 min-h-[110px]" value={edit.instructions} onChange={(e) => setEdit({ ...edit, instructions: e.target.value })} placeholder="How should the AI behave when this skill is used?" />
          </label>
          {err && <p role="alert" className="text-xs text-ember-400">{err}</p>}
          <div className="flex justify-end gap-2"><button type="button" className="btn btn-ghost" onClick={() => { setEdit(null); setErr(null); }}>Cancel</button><button type="submit" className="btn btn-primary">Save skill</button></div>
        </form>
      ) : (
        <div className="flex gap-2">
          <button type="button" className="btn btn-primary" onClick={() => setEdit(blank())}>New skill</button>
          <button type="button" className="btn btn-ghost" onClick={() => restore()}>Restore built-in skills</button>
        </div>
      )}
      <ul className="divide-y divide-paper-50/8 rounded-xl border border-paper-50/10">
        {skills.map((s) => (
          <li key={s.id} className="flex items-start gap-3 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p><span className="font-mono text-brass-300">/{s.name}</span> {s.builtIn && <span className="text-[10px] uppercase text-paper-500">built-in</span>}</p>
              <p className="text-xs text-paper-400">{s.description}</p>
              {s.source && <a href={s.source} target="_blank" rel="noreferrer noopener" className="text-[11px] text-tide-300 hover:underline">{s.source.replace(/^https:\/\/github\.com\//, "")}</a>}
            </div>
            <button type="button" className="btn btn-ghost h-8 px-2 text-xs" onClick={() => setEdit(s)}>Edit</button>
            <button type="button" className="btn btn-ghost h-8 px-2 text-xs text-ember-400" onClick={() => del(s.id)} aria-label={`Delete /${s.name}`}>Delete</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
