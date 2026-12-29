import {
  DocumentRevisionView,
  DocumentRevert,
} from "../features/documents/revisions.js";
import { isWorkspaceSurface } from "../lib/workspace.js";
import { WorkspaceEntry } from "../features/editorial/WorkspaceEntry.js";
import { ViewersPage } from "../features/viewers/pages.js";
import { HomePage, DocumentList } from "../features/home/pages.js";
import { UnsubscribePage } from "../features/auth/email-preferences.js";
import { GroupPage } from "../features/groups/pages.js";
import { SettingsPage } from "../features/settings/SettingsPage.js";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router-dom";
import {
  ChangeProposalReview,
  DocumentEdit,
  DocumentHistory,
  DocumentView,
  NewDocument,
} from "../features/documents/pages.js";
import {
  EditDocumentViaAI,
  NewDocumentViaAI,
} from "../features/documents/AiDocumentPage.js";
import {
  EditorialGuidePage,
  EditorialDraftLandingPage,
  EditorialDraftPreviewPage,
  FakeEmailPage,
  ManualAgentSyncPage,
} from "../features/editorial/pages.js";
import { ManualAgentSetupPage } from "../features/editorial/AgentSetupInstructions.js";
import { AuthProvider, useAuth } from "../features/auth/AuthContext.js";
import {
  AcceptInvitationPage,
  ForgotPasswordPage,
  LoginPage,
  RequireAccount,
  ResetPasswordPage,
  SignupPage,
  VerifyEmailPage,
} from "../features/auth/pages.js";
import { PrivacyPage, TermsPage } from "../features/legal/pages.js";
import { AgentPolicyPage } from "../features/legal/AgentPolicyPage.js";
import { SettingsLink } from "../features/settings/SettingsLink.js";
import { ProblemReport } from "../features/problems/ProblemReport.js";
import { lazy, Suspense } from "react";

// Vite removes the component and its import from production bundles.
const DevUserSwitcher = import.meta.env.DEV
  ? lazy(() => import("../features/auth/DevUserSwitcher.js"))
  : null;

function NotFound() {
  return (
    <main id="main-content" className="narrow empty-state">
      <p className="eyebrow">404</p>
      <h1>Page not found</h1>
      <p>The page may have moved or the document may have been removed.</p>
      <Link className="button" to="/documents">
        Back to documents
      </Link>
    </main>
  );
}

function Application() {
  const { user, logout } = useAuth();
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="site-header">
        <div className="header-content">
          <Link className="brand" to="/" aria-label="NucleusB home">
            <span className="brand-mark" aria-hidden="true">
              NucB
            </span>
            <span className="brand-copy">
              <strong>NucleusB</strong>
              <small>Knowledge base</small>
            </span>
          </Link>
          {DevUserSwitcher && (
            <Suspense fallback={null}>
              <DevUserSwitcher />
            </Suspense>
          )}
          {user ? (
            <div className="account-summary">
              <ProblemReport key={user.id} />
              <span>{user.displayName}</span>
              <SettingsLink />
              <button
                className="button secondary compact"
                onClick={() => void logout()}
              >
                Sign out
              </button>
            </div>
          ) : (
            <Link className="header-sign-in" to="/login">
              Sign in
            </Link>
          )}
        </div>
      </header>
      <Routes key={user?.id ?? "signed-out"}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
        <Route path="/unsubscribe" element={<UnsubscribePage />} />
        <Route
          path="/settings"
          element={
            <RequireAccount allowUnverified>
              <SettingsPage />
            </RequireAccount>
          }
        />
        <Route
          path="/manage-emails"
          element={<Navigate to="/settings#emails" replace />}
        />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/viewers" element={<ViewersPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/agent-policy" element={<AgentPolicyPage />} />
        <Route
          path="/"
          element={
            <RequireAccount>
              <HomePage />
            </RequireAccount>
          }
        />
        <Route path="/work" element={<Navigate replace to="/" />} />
        <Route
          path="/groups"
          element={<Navigate to="/settings#groups" replace />}
        />
        <Route
          path="/groups/:id"
          element={
            <RequireAccount>
              <GroupPage />
            </RequireAccount>
          }
        />
        <Route
          path="/documents"
          element={
            <RequireAccount>
              <DocumentList />
            </RequireAccount>
          }
        />
        <Route
          path="/documents/new"
          element={
            <RequireAccount>
              <NewDocument />
            </RequireAccount>
          }
        />
        <Route
          path="/documents/new/ai"
          element={
            <RequireAccount>
              <NewDocumentViaAI />
            </RequireAccount>
          }
        />
        <Route
          path="/fake-email"
          element={
            <RequireAccount>
              <FakeEmailPage />
            </RequireAccount>
          }
        />
        <Route
          path="/agent-setup"
          element={
            <RequireAccount>
              <ManualAgentSetupPage />
            </RequireAccount>
          }
        />
        <Route
          path="/editorial-drafts/open/:token"
          element={
            <RequireAccount>
              <EditorialDraftLandingPage />
            </RequireAccount>
          }
        />
        <Route
          path="/editorial-drafts/:id/preview"
          element={
            <RequireAccount>
              <EditorialDraftPreviewPage />
            </RequireAccount>
          }
        />
        <Route
          path="/editorial-drafts/:id/manual-agent-sync"
          element={
            <RequireAccount>
              <ManualAgentSyncPage />
            </RequireAccount>
          }
        />
        <Route
          path="/editorial-guides/:id/versions/:version"
          element={
            <RequireAccount>
              <EditorialGuidePage />
            </RequireAccount>
          }
        />
        <Route
          path="/documents/:id"
          element={
            <RequireAccount>
              <DocumentView />
            </RequireAccount>
          }
        />
        <Route
          path="/documents/:id/ai"
          element={
            <RequireAccount>
              <EditDocumentViaAI />
            </RequireAccount>
          }
        />
        <Route
          path="/documents/:id/edit"
          element={
            <RequireAccount>
              <DocumentEdit />
            </RequireAccount>
          }
        />
        <Route
          path="/documents/:id/revisions/:revision"
          element={
            <RequireAccount>
              <DocumentRevisionView />
            </RequireAccount>
          }
        />
        <Route
          path="/documents/:id/revisions/:revision/revert"
          element={
            <RequireAccount>
              <DocumentRevert />
            </RequireAccount>
          }
        />
        <Route
          path="/documents/:id/history"
          element={
            <RequireAccount>
              <DocumentHistory />
            </RequireAccount>
          }
        />
        <Route
          path="/documents/:id/proposals/:proposalId/review"
          element={
            <RequireAccount>
              <ChangeProposalReview />
            </RequireAccount>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Routes>
      <footer className="site-footer">
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms &amp; community rules</Link>
        <Link to="/agent-policy">Agentic policy</Link>
      </footer>
    </>
  );
}

export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      {isWorkspaceSurface() ? (
        <AuthProvider workspace>
          <Routes>
            <Route
              path="/workspace/agent-policy"
              element={<AgentPolicyPage />}
            />
            <Route path="/workspace/:id" element={<WorkspaceEntry />} />
            <Route
              path="*"
              element={
                <main>
                  <h1>Workspace page unavailable</h1>
                </main>
              }
            />
          </Routes>
        </AuthProvider>
      ) : (
        <AuthProvider>
          <Application />
        </AuthProvider>
      )}
    </BrowserRouter>
  );
}
