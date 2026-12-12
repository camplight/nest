import type {ReactNode} from "react";
import "./workspace-topbar.css";

// Global controls (search, tour, theme, notifications, settings, account) live in the sidebar. The top bar keeps the phone Menu
// button plus whatever the page puts in `leading` (title, back link) and `actions` (page search, tools).
export function WorkspaceTopbar({
  onMenu,
  leading,
  actions,
}: {
  onMenu: () => void;
  leading?: ReactNode;
  actions?: ReactNode;
}) {
  const bare = !leading && !actions;
  return (
    <header className={`dashboard-topbar workspace-topbar${bare ? " workspace-topbar-bare" : ""}`}>
      <div className="workspace-topbar-leading">
        <button className="sidebar-mobile-toggle" onClick={onMenu}>
          Menu
        </button>
        {leading}
      </div>
      {actions && <div className="workspace-topbar-actions">{actions}</div>}
    </header>
  );
}
