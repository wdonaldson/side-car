import './shell.css';

/** The empty app frame (F18 fills it in). */
export function Shell() {
  return (
    <div className="shell">
      <header className="shell-top">
        <span className="shell-brand">PR Review Dash</span>
      </header>
      <main className="shell-main">
        <p className="shell-empty">Nothing to review yet. Connect a source to get started.</p>
      </main>
    </div>
  );
}
