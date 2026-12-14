-- Ending or transferring a draft permanently revokes its editing delegations.
-- This runs under the draft update's row lock, matching workspace write ordering.
CREATE FUNCTION revoke_ended_draft_workspace_grants() RETURNS trigger AS $$
BEGIN
  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
     OR NEW.status NOT IN ('ready', 'in_progress') THEN
    UPDATE draft_workspace_grants
      SET revoked_at = CURRENT_TIMESTAMP
      WHERE draft_id = NEW.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER revoke_ended_draft_workspace_grants
AFTER UPDATE OF assigned_to, status ON drafts
FOR EACH ROW EXECUTE FUNCTION revoke_ended_draft_workspace_grants();

-- Re-enabling an account must not resurrect links issued before it was disabled.
CREATE FUNCTION revoke_disabled_user_workspace_grants() RETURNS trigger AS $$
BEGIN
  IF NEW.disabled_at IS NOT NULL AND OLD.disabled_at IS NULL THEN
    UPDATE draft_workspace_grants
      SET revoked_at = CURRENT_TIMESTAMP
      WHERE assigned_to = NEW.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER revoke_disabled_user_workspace_grants
AFTER UPDATE OF disabled_at ON users
FOR EACH ROW EXECUTE FUNCTION revoke_disabled_user_workspace_grants();
