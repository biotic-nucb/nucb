import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { setDarkMode, useDarkMode } from "../../lib/theme.js";
import { useAuth } from "../auth/AuthContext.js";
import { EmailPreferencesSection } from "../auth/email-preferences.js";
import { GroupManagement } from "../groups/pages.js";
import "./settings.css";

export function SettingsPage() {
  const darkMode = useDarkMode();
  const { user } = useAuth();
  const { hash, key } = useLocation();

  useEffect(() => {
    if (hash === "#emails" || hash === "#groups") {
      document.getElementById(hash.slice(1))?.scrollIntoView();
    } else if (!hash) {
      window.scrollTo(0, 0);
    }
  }, [hash, key]);

  return (
    <main id="main-content" className="narrow settings-page">
      <h1>Settings</h1>
      <section className="form-card" aria-labelledby="appearance-heading">
        <h2 id="appearance-heading">Appearance</h2>
        <div className="settings-option">
          <span id="dark-mode-label">Dark mode</span>
          <button
            type="button"
            className="theme-switch"
            role="switch"
            aria-checked={darkMode}
            aria-labelledby="dark-mode-label"
            onClick={() => setDarkMode(!darkMode)}
          >
            <span className="theme-switch-thumb" />
          </button>
        </div>
      </section>
      <EmailPreferencesSection />
      <section
        id="groups"
        className="settings-section"
        aria-labelledby="groups-heading"
      >
        <h2 id="groups-heading">Groups</h2>
        {user?.emailVerified ? (
          <GroupManagement />
        ) : (
          <div className="form-card">
            <p>
              <Link to="/verify-email">Verify your email</Link> to manage
              groups.
            </p>
          </div>
        )}
      </section>
    </main>
  );
}
