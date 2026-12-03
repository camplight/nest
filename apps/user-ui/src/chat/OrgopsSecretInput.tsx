import { type FormEvent, useState } from "react";
import { LockIcon } from "lucide-react";
import { apiFetch, getApiHeaders } from "../api";
import type { SecretInputSpec } from "./secret-input-markdown";
import { Button } from "./ui/button";
import { cn } from "./ui/lib/utils";

type OrgopsSecretInputProps = {
  spec: SecretInputSpec;
  agentName?: string;
};

type SubmitTone = "success" | "error";

function errorText(error: unknown): string {
  const detail = error instanceof Error ? error.message : "Unable to save secret";
  try {
    const parsed = JSON.parse(detail) as { error?: unknown };
    if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error;
  } catch {
    // Response body is already plain text.
  }
  return detail || "Unable to save secret";
}

export function OrgopsSecretInput({ spec, agentName = "" }: OrgopsSecretInputProps): JSX.Element {
  const [value, setValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<{ tone: SubmitTone; text: string } | null>(null);

  const agent = agentName.trim();
  const explicitScope = spec.scopeType.trim().length > 0 && spec.scopeType !== "package";
  const canSubmit = spec.key.trim().length > 0 && (explicitScope || agent.length > 0);
  const label = spec.label || `Set secret ${spec.key}`;
  const submitLabel = spec.submitLabel || "Save secret";
  const scopeLabel = explicitScope
    ? `${spec.scopeType}${spec.scopeId ? `/${spec.scopeId}` : ""}/${spec.key}`
    : `only ${agent || "this agent"} · ${spec.key}`;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit || submitting) return;
    if (!value) {
      setStatus({ tone: "error", text: "Enter a value before saving." });
      return;
    }
    setSubmitting(true);
    setStatus(null);
    try {
      const body: Record<string, string> = {
        key: spec.key,
        value,
      };
      if (explicitScope) {
        body.scopeType = spec.scopeType;
        if (spec.scopeId) body.scopeId = spec.scopeId;
        else if (spec.scopeType === "private" && agent) body.scopeId = agent;
      } else {
        body.scopeType = "private";
        body.scopeId = agent;
      }
      await apiFetch("/api/secrets", {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify(body),
      });
      setValue("");
      setStatus({ tone: "success", text: `Saved ${spec.key}.` });
    } catch (error) {
      setStatus({ tone: "error", text: errorText(error) });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      data-slot="orgops-secret-input"
      data-aui-quote-selectable="false"
      className="orgops-secret-input my-3 grid max-w-lg gap-2.5 rounded-xl border border-border bg-card p-3.5 text-sm text-card-foreground"
      onSubmit={(event) => void handleSubmit(event)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <LockIcon className="size-3.5 text-(--nest-accent)" aria-hidden="true" />
          {label}
        </strong>
        <code className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
          {scopeLabel}
        </code>
      </div>
      {spec.description ? <p className="m-0 text-xs leading-relaxed text-muted-foreground">{spec.description}</p> : null}
      <label className="grid gap-1 text-xs font-medium text-muted-foreground">
        <span>Value</span>
        <input
          type="password"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="Enter secret value"
          autoComplete="off"
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </label>
      <div className="flex items-center gap-2.5">
        <Button size="sm" disabled={!canSubmit || submitting || !value} type="submit">
          {submitting ? "Saving..." : submitLabel}
        </Button>
        {status ? (
          <p
            role={status.tone === "error" ? "alert" : "status"}
            className={cn(
              "m-0 text-xs font-medium",
              status.tone === "error" ? "text-destructive" : "text-(--nest-accent)",
            )}
          >
            {status.text}
          </p>
        ) : null}
      </div>
    </form>
  );
}
