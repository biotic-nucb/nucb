import { useEffect, useState } from "react";
import { api } from "../../lib/api.js";
import { useAuth, type AuthUser } from "./AuthContext.js";

type DevUser = { name: string; id: string | null };

export default function DevUserSwitcher() {
  const { user, acceptUser, loading } = useAuth();
  const [users, setUsers] = useState<DevUser[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void api<{ users: DevUser[] }>("/auth/dev/users")
      .then((result) => {
        if (active) setUsers(result.users ?? []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  if (!users.length) return null;

  const switchUser = async (name: string) => {
    if (!name) return;
    // Reuse the editors' unsaved-work guards before changing the session.
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    if (
      leaving.defaultPrevented &&
      !window.confirm("Switch users and discard unsaved changes on this page?")
    )
      return;
    setPending(true);
    setError("");
    try {
      const next = await api<AuthUser>("/auth/dev/switch", {
        method: "POST",
        body: JSON.stringify({ user: name }),
      });
      acceptUser(next);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not switch users",
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="dev-user-switcher">
      <label>
        Dev user
        <select
          value={users.find((option) => option.id === user?.id)?.name ?? ""}
          disabled={loading || pending}
          onChange={(event) => void switchUser(event.currentTarget.value)}
        >
          <option value="" disabled>
            Switch user…
          </option>
          {users.map((option) => (
            <option key={option.name} value={option.name} disabled={!option.id}>
              {option.name}
              {!option.id ? " (unavailable)" : ""}
            </option>
          ))}
        </select>
      </label>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
