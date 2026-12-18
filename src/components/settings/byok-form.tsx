"use client";

import { useEffect, useState } from "react";
import { KeyRoundIcon, LoaderCircleIcon, ShieldCheckIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorMessage } from "@/lib/client/api";

type Provider = "anthropic" | "openai";

const PROVIDERS: { value: Provider; label: string; placeholder: string; consoleHint: string }[] = [
  { value: "anthropic", label: "Anthropic (Claude)", placeholder: "sk-ant-…", consoleHint: "Create a key in the Anthropic Console under API keys." },
  { value: "openai", label: "OpenAI", placeholder: "sk-…", consoleHint: "Create a key in the OpenAI platform dashboard under API keys." },
];

interface ByokState {
  provider: Provider | null;
  masked: string | null;
}

export function ByokForm() {
  const [state, setState] = useState<ByokState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [provider, setProvider] = useState<Provider>("anthropic");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<ByokState>("/api/settings/byok")
      .then((s) => {
        if (cancelled) return;
        setState(s);
        if (s.provider) setProvider(s.provider);
      })
      .catch((err) => !cancelled && setLoadError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const key = apiKey.trim();
    if (key.length < 20) {
      toast.error("That key looks too short");
      return;
    }
    setSaving(true);
    try {
      const s = await api<ByokState>("/api/settings/byok", { method: "PUT", body: { provider, apiKey: key } });
      setState(s);
      setApiKey("");
      setEditing(false);
      toast.success("API key saved", { description: "AI actions now use your key and don’t use credits." });
    } catch (err) {
      toast.error("Could not save the key", { description: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setRemoving(true);
    try {
      await api("/api/settings/byok", { method: "DELETE" });
      setState({ provider: null, masked: null });
      toast.success("API key removed", { description: "AI actions use your plan’s credits again." });
    } catch (err) {
      toast.error("Could not remove the key", { description: errorMessage(err) });
    } finally {
      setRemoving(false);
    }
  }

  if (loadError) return <p className="text-sm text-destructive">Could not load your key settings: {loadError}</p>;
  if (!state) return <Skeleton className="h-24 w-full" />;

  const meta = PROVIDERS.find((p) => p.value === provider)!;

  if (state.provider && !editing) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3">
          <KeyRoundIcon className="size-4 text-primary" aria-hidden />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium">{PROVIDERS.find((p) => p.value === state.provider)?.label}</span>
            <span className="truncate font-mono text-xs text-muted-foreground">{state.masked}</span>
          </div>
          <Badge variant="secondary">Active</Badge>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setEditing(true)}>
            Replace key
          </Button>
          <Button variant="destructive" onClick={remove} disabled={removing}>
            {removing ? <LoaderCircleIcon className="animate-spin" /> : null}
            Remove key
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-[14rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="byok-provider">Provider</Label>
          <Select items={PROVIDERS.map((p) => ({ value: p.value, label: p.label }))} value={provider} onValueChange={(v) => v && setProvider(v as Provider)}>
            <SelectTrigger id="byok-provider" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROVIDERS.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="byok-key">API key</Label>
          <Input
            id="byok-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={meta.placeholder}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            className="font-mono"
          />
          <p className="text-xs text-muted-foreground">{meta.consoleHint}</p>
        </div>
      </div>
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden />
        Stored encrypted (AES-256-GCM), never shown again in full, and used only for AI requests you make. Requests sent with your key don’t use
        credits.
      </p>
      <div className="flex gap-2">
        <Button type="submit" disabled={saving || apiKey.trim().length === 0}>
          {saving ? <LoaderCircleIcon className="animate-spin" /> : null}
          Save key
        </Button>
        {editing ? (
          <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
