import { type ReactNode, useMemo, useState } from "react";
import { CheckIcon, LockIcon } from "lucide-react";
import { apiFetch, getApiHeaders } from "../api";
import { Button } from "./ui/button";
import { cn } from "./ui/lib/utils";

type JsonRenderSpec = {
  root?: unknown;
  elements?: Record<string, JsonRenderElement>;
};

type JsonRenderElement = {
  type?: string;
  props?: Record<string, unknown>;
  children?: unknown;
  slots?: Record<string, unknown>;
};

type JsonRenderAction = {
  name?: string;
  type?: string;
  params?: Record<string, unknown>;
  payload?: Record<string, unknown>;
};

type SecretSetRequest = {
  key: string;
  value: string;
  scopeType?: string;
  scopeId?: string;
};

type ChartPoint = {
  label: string;
  value: number;
};

export type JsonRenderBlockProps = {
  specText: string;
  channelId: string | null;
  username: string;
  canPost: boolean;
  agentName?: string;
};

function parseSpec(specText: string): JsonRenderSpec {
  const parsed = JSON.parse(specText) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("json-render spec must be an object");
  }
  return parsed as JsonRenderSpec;
}

function textProp(props: Record<string, unknown> | undefined, ...names: string[]): string {
  for (const name of names) {
    const value = props?.[name];
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

function stringArrayProp(props: Record<string, unknown> | undefined, ...names: string[]): string[] {
  for (const name of names) {
    const value = props?.[name];
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  }
  return [];
}

function recordArrayProp(props: Record<string, unknown> | undefined, ...names: string[]): Record<string, unknown>[] {
  for (const name of names) {
    const value = props?.[name];
    if (Array.isArray(value)) {
      return value.filter(
        (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item),
      );
    }
  }
  return [];
}

function actionProp(props: Record<string, unknown> | undefined): JsonRenderAction | null {
  const value = props?.action ?? props?.onClick ?? props?.submitAction;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as JsonRenderAction;
}

function mergedElementProps(element: JsonRenderElement): Record<string, unknown> {
  const flatEntries = Object.entries(element).filter(
    ([key]) => key !== "type" && key !== "props" && key !== "children" && key !== "slots",
  );
  const flatProps = Object.fromEntries(flatEntries);
  const nestedProps =
    element.props && typeof element.props === "object" && !Array.isArray(element.props)
      ? element.props
      : {};
  return { ...flatProps, ...nestedProps };
}

function stableJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function nonEmptyString(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

function actionName(action: JsonRenderAction | null, fallbackLabel: string): string {
  return action?.name || action?.type || fallbackLabel || "json_render_action";
}

function isSecretSetAction(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return (
    normalized === "secret.set" ||
    normalized === "secrets.set" ||
    normalized === "orgops.secret.set"
  );
}

function secretDestination(
  scopeType: string,
  scopeId: string,
  agentName: string,
): Pick<SecretSetRequest, "scopeType" | "scopeId"> | { error: string } {
  if (scopeType && scopeType !== "package") {
    return {
      scopeType,
      ...(scopeId ? { scopeId } : scopeType === "private" && agentName ? { scopeId: agentName } : {}),
    };
  }
  if (!agentName) return { error: "This secret form is not attached to an agent." };
  return { scopeType: "private", scopeId: agentName };
}

function readableApiError(error: unknown, fallback: string): string {
  const detail = error instanceof Error ? error.message : fallback;
  try {
    const parsed = JSON.parse(detail) as { error?: unknown };
    if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error;
  } catch {
    // Response body is already plain text.
  }
  return detail || fallback;
}

function savedSecretLabel(request: SecretSetRequest): string {
  if (request.scopeId) return `${request.scopeId}/${request.key}`;
  return request.key;
}

function resolveSecretSetRequest(
  params: Record<string, unknown>,
  values: Record<string, string | string[]>,
  agentName: string,
): SecretSetRequest | { error: string } {
  const key = nonEmptyString(params.key ?? params.name);
  if (!key) return { error: "Missing secret key in action params." };
  const destination = secretDestination(
    nonEmptyString(params.scopeType),
    nonEmptyString(params.scopeId),
    agentName,
  );
  if ("error" in destination) return destination;

  const valueField = nonEmptyString(params.valueField ?? params.valueFrom ?? params.secretField);
  const directValue = nonEmptyString(params.value);
  let value = directValue;

  if (!value && valueField) {
    const picked = values[valueField];
    if (typeof picked === "string") value = picked;
  }

  if (!value && !valueField) {
    const scalarValues = Object.values(values).filter(
      (entry): entry is string => typeof entry === "string" && entry.length > 0,
    );
    if (scalarValues.length === 1) {
      value = scalarValues[0];
    }
  }

  if (!value) {
    return {
      error: "Missing secret value. Provide action.params.valueField (or valueFrom) that points to a Question field.",
    };
  }

  return { key, value, ...destination };
}

function resolveSecretInputRequest(
  elementId: string,
  props: Record<string, unknown>,
  values: Record<string, string | string[]>,
  agentName: string,
): SecretSetRequest | { error: string } {
  const key = nonEmptyString(props.key ?? props.name);
  if (!key) return { error: "Missing secret key in SecretInput props." };
  const destination = secretDestination(
    nonEmptyString(props.scopeType),
    nonEmptyString(props.scopeId),
    agentName,
  );
  if ("error" in destination) return destination;

  const valueField = nonEmptyString(props.valueField ?? props.valueFrom ?? props.secretField);
  let value = "";
  if (valueField) {
    const picked = values[valueField];
    if (typeof picked === "string") value = picked;
  } else {
    const direct = values[elementId];
    if (typeof direct === "string") value = direct;
  }
  if (!value) return { error: "Enter a secret value before saving." };

  return { key, value, ...destination };
}

function childIds(element: JsonRenderElement): string[] {
  const ids: string[] = [];
  const collect = (value: unknown) => {
    if (typeof value === "string") ids.push(value);
    if (Array.isArray(value)) value.forEach(collect);
  };
  collect(element.children);
  if (element.slots) {
    for (const slotValue of Object.values(element.slots)) collect(slotValue);
  }
  return ids;
}

function optionValue(option: unknown) {
  if (typeof option === "string") return { label: option, value: option, description: "" };
  if (!option || typeof option !== "object" || Array.isArray(option)) return null;
  const record = option as Record<string, unknown>;
  const label = textProp(record, "label", "title", "name", "text");
  const value = textProp(record, "value", "id", "key", "label", "title", "name") || label;
  const description = textProp(record, "description", "hint", "subtitle");
  if (!label && !value) return null;
  return { label: label || value, value, description };
}

function optionList(props: Record<string, unknown> | undefined) {
  const source = props?.options ?? props?.choices ?? props?.items ?? [];
  if (!Array.isArray(source)) return [];
  return source
    .map(optionValue)
    .filter((item): item is { label: string; value: string; description: string } => Boolean(item));
}

function finiteNumber(value: unknown): number | null {
  if (typeof value !== "number") return null;
  return Number.isFinite(value) ? value : null;
}

function chartPoint(entry: unknown, index: number): ChartPoint | null {
  const ordinalLabel = String(index + 1);
  if (typeof entry === "number") {
    const value = finiteNumber(entry);
    if (value === null) return null;
    return { label: ordinalLabel, value };
  }
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const record = entry as Record<string, unknown>;
  const label =
    nonEmptyString(record.label) ||
    nonEmptyString(record.x) ||
    nonEmptyString(record.name) ||
    nonEmptyString(record.title) ||
    nonEmptyString(record.day) ||
    ordinalLabel;
  const value =
    finiteNumber(record.value) ??
    finiteNumber(record.y) ??
    finiteNumber(record.amount) ??
    finiteNumber(record.count);
  if (value === null) return null;
  return { label, value };
}

function chartPoints(props: Record<string, unknown>): ChartPoint[] {
  const source = props.data ?? props.values ?? props.series;
  if (!Array.isArray(source)) return [];
  return source
    .map((entry, index) => chartPoint(entry, index))
    .filter((entry): entry is ChartPoint => Boolean(entry));
}

function SvgChart({ kind, points, label }: { kind: "bar" | "line"; points: ChartPoint[]; label: string }): JSX.Element {
  const width = 460;
  const height = 200;
  const pad = { top: 16, right: 16, bottom: 32, left: 44 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const values = points.map((p) => p.value);
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(0, ...values);
  const span = maxVal - minVal || 1;
  const yOf = (val: number) => pad.top + plotH - ((val - minVal) / span) * plotH;
  const zeroY = yOf(0);
  const ticks = [minVal, minVal + span / 2, maxVal];
  const step = plotW / Math.max(points.length, 1);

  return (
    <div className="w-full overflow-x-auto" role="img" aria-label={label}>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-52 w-full min-w-[280px]">
        {ticks.map((tick, idx) => {
          const y = yOf(tick);
          return (
            <g key={idx}>
              <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} stroke="var(--nest-border)" strokeDasharray="3 3" />
              <text x={pad.left - 6} y={y + 4} textAnchor="end" fontSize="10" fill="var(--nest-muted)">
                {Number.isInteger(tick) ? tick : tick.toFixed(1)}
              </text>
            </g>
          );
        })}
        {kind === "bar" ? (
          points.map((point, idx) => {
            const barW = Math.max(8, Math.min(36, step * 0.62));
            const x = pad.left + idx * step + (step - barW) / 2;
            const y = Math.min(yOf(point.value), zeroY);
            const h = Math.max(2, Math.abs(yOf(point.value) - zeroY));
            return (
              <g key={`${point.label}-${idx}`}>
                <rect x={x} y={y} width={barW} height={h} rx="4" fill="var(--nest-accent)">
                  <title>{`${point.label}: ${point.value}`}</title>
                </rect>
                <text x={x + barW / 2} y={height - 10} textAnchor="middle" fontSize="10" fill="var(--nest-muted)">
                  {point.label.slice(0, 10)}
                </text>
              </g>
            );
          })
        ) : (
          <>
            <polyline
              fill="none"
              stroke="var(--nest-accent)"
              strokeWidth="2.5"
              points={points
                .map((point, idx) => {
                  const x = points.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (points.length - 1)) * plotW;
                  return `${x},${yOf(point.value)}`;
                })
                .join(" ")}
            />
            {points.map((point, idx) => {
              const x = points.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (points.length - 1)) * plotW;
              const y = yOf(point.value);
              return (
                <g key={`${point.label}-${idx}`}>
                  <circle cx={x} cy={y} r="3.5" fill="var(--nest-accent)">
                    <title>{`${point.label}: ${point.value}`}</title>
                  </circle>
                  <text x={x} y={height - 10} textAnchor="middle" fontSize="10" fill="var(--nest-muted)">
                    {point.label.slice(0, 10)}
                  </text>
                </g>
              );
            })}
          </>
        )}
      </svg>
    </div>
  );
}

export function JsonRenderBlock({
  specText,
  channelId,
  username,
  canPost,
  agentName = "",
}: JsonRenderBlockProps): JSX.Element {
  const [values, setValues] = useState<Record<string, string | string[]>>({});
  const [submittingAction, setSubmittingAction] = useState<string | null>(null);
  const [status, setStatus] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  const parsed = useMemo(() => {
    try {
      return { spec: parseSpec(specText), error: null as string | null };
    } catch (error) {
      return {
        spec: null,
        error: error instanceof Error ? error.message : "Invalid json-render spec",
      };
    }
  }, [specText]);

  if (parsed.error || !parsed.spec) {
    return (
      <div
        data-slot="json-render-error"
        data-aui-quote-selectable="false"
        className="my-3 grid gap-2 rounded-xl border border-destructive/40 bg-card p-3.5 text-sm text-card-foreground"
      >
        <strong className="text-destructive">json-render preview failed</strong>
        <p className="m-0 text-xs text-muted-foreground">{parsed.error}</p>
        <pre className="max-w-full overflow-x-auto rounded-lg bg-muted p-2.5 font-mono text-xs">{specText}</pre>
      </div>
    );
  }

  const elements = parsed.spec.elements ?? {};
  const rootId = typeof parsed.spec.root === "string" ? parsed.spec.root : Object.keys(elements)[0];

  async function submitAction(action: JsonRenderAction | null, fallbackLabel: string, elementId: string) {
    const name = actionName(action, fallbackLabel);
    const secretAction = isSecretSetAction(name);
    if (!secretAction && (!channelId || !canPost)) return;
    const params = action?.params ?? action?.payload ?? {};
    setSubmittingAction(elementId);
    setStatus(null);
    try {
      if (secretAction) {
        const secretRequest = resolveSecretSetRequest(params, values, agentName.trim());
        if ("error" in secretRequest) {
          setStatus({ tone: "error", text: secretRequest.error });
          return;
        }
        await apiFetch("/api/secrets", {
          method: "POST",
          headers: getApiHeaders(),
          body: JSON.stringify(secretRequest),
        });
        const valueField = nonEmptyString(params.valueField ?? params.valueFrom ?? params.secretField);
        if (valueField) setValues((current) => ({ ...current, [valueField]: "" }));
        setStatus({ tone: "info", text: `Saved secret: ${savedSecretLabel(secretRequest)}` });
        return;
      }

      await apiFetch("/api/events", {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify({
          type: "message.created",
          source: `human:${username || "user"}`,
          channelId,
          payload: {
            eventType: "ui.json-render.action",
            text: [
              `json-render action: ${name}`,
              `element: ${elementId}`,
              `params: ${stableJson(params)}`,
              `formState: ${stableJson(values)}`,
            ].join("\n"),
          },
        }),
      });
      setStatus({ tone: "info", text: `Sent action: ${name}` });
    } catch (error) {
      setStatus({ tone: "error", text: readableApiError(error, "Unable to send action") });
    } finally {
      setSubmittingAction(null);
    }
  }

  async function submitSecretInput(elementId: string, props: Record<string, unknown>) {
    const request = resolveSecretInputRequest(elementId, props, values, agentName.trim());
    if ("error" in request) {
      setStatus({ tone: "error", text: request.error });
      return;
    }
    setSubmittingAction(elementId);
    setStatus(null);
    try {
      await apiFetch("/api/secrets", {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify(request),
      });
      setValues((current) => ({ ...current, [elementId]: "" }));
      setStatus({ tone: "info", text: `Saved secret: ${savedSecretLabel(request)}` });
    } catch (error) {
      setStatus({ tone: "error", text: readableApiError(error, "Unable to save secret") });
    } finally {
      setSubmittingAction(null);
    }
  }

  const renderChildren = (element: JsonRenderElement, seen: Set<string>): ReactNode => {
    const ids = childIds(element);
    if (ids.length === 0) return null;
    return <>{ids.map((id) => renderElement(id, seen))}</>;
  };

  const renderElement = (id: string, seen: Set<string>): ReactNode => {
    if (seen.has(id)) return null;
    const element = elements[id];
    if (!element) return null;
    const nextSeen = new Set(seen);
    nextSeen.add(id);

    const props = mergedElementProps(element);
    const type = element.type || "Card";
    const title = textProp(props, "title", "label", "heading", "question");
    const description = textProp(props, "description", "subtitle", "body", "text", "helpText");
    const options = optionList(props);

    if (type === "Page") {
      return (
        <section className="grid gap-3" key={id}>
          {title ? <h2 className="m-0 text-base font-semibold text-foreground">{title}</h2> : null}
          {description ? <p className="m-0 text-xs text-muted-foreground">{description}</p> : null}
          {renderChildren(element, nextSeen)}
        </section>
      );
    }

    if (type === "Section") {
      return (
        <section className="grid gap-2.5 rounded-lg border border-border bg-background/60 p-3" key={id}>
          {title ? <h3 className="m-0 text-sm font-semibold text-foreground">{title}</h3> : null}
          {description ? <p className="m-0 text-xs text-muted-foreground">{description}</p> : null}
          {renderChildren(element, nextSeen)}
        </section>
      );
    }

    if (type === "Question") {
      return (
        <label className="grid gap-1 text-xs font-medium text-foreground" key={id}>
          <span>{title || "Question"}</span>
          {description ? <em className="not-italic font-normal text-muted-foreground">{description}</em> : null}
          <textarea
            value={typeof values[id] === "string" ? values[id] : ""}
            onChange={(event) => setValues((current) => ({ ...current, [id]: event.target.value }))}
            placeholder={textProp(props, "placeholder") || "Type your answer..."}
            rows={3}
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm font-normal text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
      );
    }

    if (type === "ChoiceList" || type === "IntegrationPicker") {
      const multiple = type === "IntegrationPicker" || props.multiple === true;
      const selectedValues = values[id];
      const selected = new Set(
        Array.isArray(selectedValues) ? selectedValues : typeof selectedValues === "string" ? [selectedValues] : [],
      );
      return (
        <fieldset className="grid gap-2 rounded-lg border border-border p-3" key={id}>
          <legend className="px-1 text-xs font-semibold text-foreground">
            {title || (type === "IntegrationPicker" ? "Integrations" : "Choose an option")}
          </legend>
          {description ? <p className="m-0 text-xs text-muted-foreground">{description}</p> : null}
          <div className="grid gap-1.5">
            {options.map((option) => (
              <label
                key={option.value}
                className="flex cursor-pointer items-start gap-2 rounded-md border border-border/70 bg-background px-2.5 py-2 text-sm hover:bg-muted/60"
              >
                <input
                  type={multiple ? "checkbox" : "radio"}
                  name={`json-render-${id}`}
                  checked={selected.has(option.value)}
                  className="mt-0.5 accent-(--nest-accent)"
                  onChange={(event) => {
                    setValues((current) => {
                      if (!multiple) return { ...current, [id]: option.value };
                      const next = new Set(selected);
                      if (event.target.checked) next.add(option.value);
                      else next.delete(option.value);
                      return { ...current, [id]: [...next] };
                    });
                  }}
                />
                <span className="grid gap-0.5">
                  <strong className="font-medium text-foreground">{option.label}</strong>
                  {option.description ? (
                    <em className="not-italic text-xs text-muted-foreground">{option.description}</em>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      );
    }

    if (type === "Checklist") {
      const items = recordArrayProp(props, "items", "steps");
      const labels =
        items.length > 0
          ? items.map((item) => textProp(item, "label", "title", "text"))
          : stringArrayProp(props, "items", "steps");
      return (
        <section className="grid gap-2 rounded-lg border border-border bg-background/60 p-3" key={id}>
          {title ? <h3 className="m-0 text-sm font-semibold text-foreground">{title}</h3> : null}
          {description ? <p className="m-0 text-xs text-muted-foreground">{description}</p> : null}
          <ul className="m-0 grid gap-1.5 p-0 text-sm">
            {labels.filter(Boolean).map((label) => (
              <li key={label} className="flex items-start gap-2">
                <CheckIcon className="mt-0.5 size-4 shrink-0 text-(--nest-accent)" aria-hidden="true" />
                <span>{label}</span>
              </li>
            ))}
          </ul>
          {renderChildren(element, nextSeen)}
        </section>
      );
    }

    if (type === "Recommendation") {
      const confidence = textProp(props, "confidence", "score");
      return (
        <section className="grid gap-1.5 rounded-lg border border-(--nest-accent)/40 bg-muted/50 p-3" key={id}>
          <span className="text-xs font-semibold uppercase tracking-wide text-(--nest-accent)">
            Recommendation{confidence ? ` · ${confidence}` : ""}
          </span>
          {title ? <h3 className="m-0 text-sm font-semibold text-foreground">{title}</h3> : null}
          {description ? <p className="m-0 text-xs text-muted-foreground">{description}</p> : null}
          {renderChildren(element, nextSeen)}
        </section>
      );
    }

    if (type === "BarGraph" || type === "LineGraph") {
      const points = chartPoints(props);
      return (
        <section className="grid gap-2 rounded-lg border border-border bg-background/60 p-3" key={id}>
          {title ? <h3 className="m-0 text-sm font-semibold text-foreground">{title}</h3> : null}
          {description ? <p className="m-0 text-xs text-muted-foreground">{description}</p> : null}
          {points.length === 0 ? (
            <p className="m-0 text-xs text-muted-foreground">No chart data.</p>
          ) : (
            <SvgChart
              kind={type === "BarGraph" ? "bar" : "line"}
              points={points}
              label={title || (type === "BarGraph" ? "Bar chart" : "Line chart")}
            />
          )}
          {renderChildren(element, nextSeen)}
        </section>
      );
    }

    if (type === "ActionButton") {
      const action = actionProp(props);
      const name = actionName(action, title);
      const secretAction = isSecretSetAction(name);
      return (
        <Button
          size="sm"
          className="w-fit"
          disabled={(!secretAction && (!channelId || !canPost)) || submittingAction === id}
          key={id}
          onClick={() => void submitAction(action, title, id)}
          type="button"
        >
          {submittingAction === id
            ? secretAction
              ? "Saving..."
              : "Sending..."
            : title || action?.name || "Run action"}
        </Button>
      );
    }

    if (type === "SecretInput") {
      const key = textProp(props, "key", "name");
      const scopeType = textProp(props, "scopeType", "scope-type");
      const scopeId = textProp(props, "scopeId", "scope-id");
      const explicitScope = scopeType.length > 0 && scopeType !== "package";
      const scopeLabel = explicitScope
        ? `${scopeType}${scopeId ? `/${scopeId}` : ""}/${key || "key"}`
        : `only ${agentName.trim() || "this agent"} · ${key || "key"}`;
      const submitLabel = textProp(props, "submitLabel", "submit-label") || "Save secret";
      const placeholder = textProp(props, "placeholder") || "Enter secret value";
      const valueField = textProp(props, "valueField", "valueFrom", "secretField");
      const currentValue = valueField
        ? (typeof values[valueField] === "string" ? values[valueField] : "")
        : (typeof values[id] === "string" ? values[id] : "");
      return (
        <section className="grid gap-2.5 rounded-lg border border-border bg-background/60 p-3" key={id}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <LockIcon className="size-3.5 text-(--nest-accent)" aria-hidden="true" />
              {title || `Set secret ${key || "value"}`}
            </strong>
            <code className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
              {scopeLabel}
            </code>
          </div>
          {description ? <p className="m-0 text-xs text-muted-foreground">{description}</p> : null}
          {!valueField ? (
            <label className="grid gap-1 text-xs font-medium text-muted-foreground">
              <span>Value</span>
              <input
                type="password"
                value={typeof values[id] === "string" ? values[id] : ""}
                onChange={(event) => setValues((current) => ({ ...current, [id]: event.target.value }))}
                placeholder={placeholder}
                autoComplete="off"
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>
          ) : null}
          <Button
            size="sm"
            className="w-fit"
            type="button"
            disabled={submittingAction === id || !currentValue}
            onClick={() => void submitSecretInput(id, props)}
          >
            {submittingAction === id ? "Saving..." : submitLabel}
          </Button>
          {renderChildren(element, nextSeen)}
        </section>
      );
    }

    return (
      <section className="grid gap-2 rounded-lg border border-border bg-background/60 p-3" key={id}>
        {title ? <h3 className="m-0 text-sm font-semibold text-foreground">{title}</h3> : null}
        {description ? <p className="m-0 text-xs text-muted-foreground">{description}</p> : null}
        {renderChildren(element, nextSeen)}
      </section>
    );
  };

  return (
    <div
      data-slot="json-render-block"
      data-aui-quote-selectable="false"
      className="json-render-shell my-3 grid max-w-xl gap-3 rounded-xl border border-border bg-card p-3.5 text-sm text-card-foreground"
    >
      <div className="w-fit rounded-md bg-muted px-2 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
        json-render
      </div>
      {rootId ? renderElement(rootId, new Set()) : <p className="m-0 text-xs text-muted-foreground">No root element in spec.</p>}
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
  );
}
