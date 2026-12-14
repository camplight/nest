import { useEffect, useRef, useState } from "react";
import { ThemeToggle } from "../../../nest-brand/Brand";
import { apiJson } from "../api";
import "./workspace-topbar.css";

/** Today's Workspace settings dialog: theme, a link to the agents and, for administrators, the admin app. */
export function WorkspaceSettings({
  onClose,
  onAgents,
}: {
  onClose: () => void;
  onAgents: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [access, setAccess] = useState<boolean | null>(null),
    [error, setError] = useState(false),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  function close() {
    dialog.current?.close();
    onClose();
  }
  useEffect(() => {
    const controller = new AbortController();
    setAccess(null);
    setError(false);
    void apiJson<{ canManage: boolean }>("/api/branding/access", {
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) setAccess(result.canManage === true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [attempt]);
  return (
    <dialog
      className="workspace-settings"
      ref={dialog}
      aria-label="Workspace settings"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClose={onClose}
    >
      <header>
        <h2>Workspace settings</h2>
        <button aria-label="Close workspace settings" onClick={close}>
          ×
        </button>
      </header>
      <div className="workspace-settings-body">
        <section>
          <h3>Appearance</h3>
          <p>Choose a theme for this browser.</p>
          <ThemeToggle />
        </section>
        <section>
          <h3>Agents and connections</h3>
          <p>Configure your agents, models, skills and connected apps.</p>
          <button
            className="dashboard-action"
            onClick={() => {
              dialog.current?.close();
              onAgents();
            }}
          >
            Manage your agents →
          </button>
        </section>
        <section>
          <h3>Administration</h3>
          {error ? (
            <p role="alert">
              Could not check administrator access.{" "}
              <button onClick={() => setAttempt((value) => value + 1)}>
                Retry access check
              </button>
            </p>
          ) : access === null ? (
            <p role="status">Checking administrator access…</p>
          ) : access ? (
            <>
              <p>Manage instance branding, sign-in and runtime settings.</p>
              <a className="dashboard-action" href="/admin/">
                Open administration →
              </a>
            </>
          ) : (
            <p>Instance settings are managed by your administrator.</p>
          )}
        </section>
      </div>
    </dialog>
  );
}
