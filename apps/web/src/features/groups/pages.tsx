import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  USER_GROUP_DAILY_LIMIT,
  USER_GROUP_NAME_MAX_LENGTH,
  type UserGroupDetailsData,
  type UserGroupSummaryData,
} from "@nucb/contracts";
import { api, ApiError } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.js";
import { AccountInvitationDialog } from "../auth/AccountInvitationDialog.js";
import "./groups.css";

const inviteDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const requiresInvitation = (error: unknown) =>
  error instanceof ApiError && error.body?.code === "GROUP_INVITE_REQUIRED";
const invitationDeliveryFailed = (error: unknown) =>
  error instanceof ApiError && error.body?.code === "GROUP_INVITE_EMAIL_FAILED";
const invitationErrorMessage = (error: Error) =>
  invitationDeliveryFailed(error)
    ? "The invitation email could not be sent. Try again."
    : error.message;

export function GroupManagement() {
  const [name, setName] = useState("");
  const { user } = useAuth();
  const client = useQueryClient();
  const navigate = useNavigate();
  const groupList = ["user-groups", user?.id] as const;
  const groups = useQuery({
    queryKey: groupList,
    queryFn: ({ signal }) =>
      api<{ items: UserGroupSummaryData[] }>("/groups", { signal }),
  });
  const create = useMutation({
    mutationFn: (name: string) =>
      api<UserGroupSummaryData>("/groups", {
        method: "POST",
        body: JSON.stringify({ name }),
      }),
    onSuccess: (group) => {
      void client.invalidateQueries({ queryKey: groupList });
      navigate(`/groups/${group.id}`);
    },
  });
  return (
    <>
      <section className="form-card" aria-labelledby="my-groups">
        <h3 id="my-groups">My groups</h3>
        {groups.isPending && <p role="status">Loading groups…</p>}
        {groups.isError && (
          <p className="notice error" role="alert">
            {groups.error.message}
          </p>
        )}
        {groups.data?.items.length === 0 && (
          <p>You aren’t a member of any groups yet.</p>
        )}
        {groups.data && groups.data.items.length > 0 && (
          <ul className="group-rows">
            {groups.data.items.map((group) => (
              <li key={group.id}>
                <Link to={`/groups/${group.id}`}>{group.name}</Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <form
        className="form-card"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(name.trim());
        }}
      >
        <h3>Create a group</h3>
        <label htmlFor="group-name">Group name</label>
        <div className="group-form-row">
          <input
            id="group-name"
            required
            maxLength={USER_GROUP_NAME_MAX_LENGTH}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button disabled={create.isPending || !name.trim()}>
            {create.isPending ? "Creating…" : "Create group"}
          </button>
        </div>
        <small>
          You can create up to {USER_GROUP_DAILY_LIMIT} groups per day. The
          limit resets at midnight UTC.
        </small>
        {create.isError && (
          <p className="notice error" role="alert">
            {create.error.message}
          </p>
        )}
      </form>
    </>
  );
}

export function GroupPage() {
  const { id } = useParams<"id">();
  return id ? <GroupDetails key={id} id={id} /> : null;
}

function GroupDetails({ id }: { id: string }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState("");
  const [inviteEmail, setInviteEmail] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const path = `/groups/${encodeURIComponent(id)}`;
  const groupKey = ["user-groups", user?.id, id] as const;
  const group = useQuery({
    queryKey: groupKey,
    queryFn: ({ signal }) => api<UserGroupDetailsData>(path, { signal }),
  });
  const membership = useMutation({
    mutationFn: (change: { identifier: string } | { userId: string }) =>
      "identifier" in change
        ? api<void>(`${path}/members`, {
            method: "POST",
            body: JSON.stringify(change),
          })
        : api<void>(`${path}/members/${change.userId}`, { method: "DELETE" }),
    async onSuccess(_data, change) {
      if ("identifier" in change) setIdentifier("");
      if ("userId" in change && change.userId === user?.id) {
        navigate("/settings#groups", { replace: true });
      }
      await client.invalidateQueries({ queryKey: ["user-groups", user?.id] });
    },
    onError(error, change) {
      if ("identifier" in change && requiresInvitation(error))
        setInviteEmail(change.identifier);
    },
  });
  const invitation = useMutation({
    mutationFn: (email: string) =>
      api<{ sent: boolean }>(`${path}/invitations`, {
        method: "POST",
        body: JSON.stringify({ email }),
      }),
    async onSuccess({ sent }) {
      setIdentifier("");
      setNotice(sent ? "Invitation sent." : "Member added.");
      setInviteEmail(null);
      await client.invalidateQueries({ queryKey: groupKey });
    },
    onError(error) {
      if (invitationDeliveryFailed(error))
        void client.invalidateQueries({ queryKey: groupKey });
    },
  });
  const resend = useMutation({
    mutationFn: (userId: string) =>
      api<void>(`${path}/members/${userId}/resend-invite`, { method: "POST" }),
    onMutate() {
      setNotice("");
      membership.reset();
    },
    async onSuccess() {
      setNotice("Invitation resent.");
      await client.invalidateQueries({ queryKey: groupKey });
    },
    onError(error) {
      if (error instanceof ApiError && error.status === 404)
        void client.invalidateQueries({ queryKey: groupKey });
    },
  });
  const details = group.data;
  return (
    <main id="main-content" className="narrow group-page">
      <nav aria-label="Group navigation">
        <Link to="/settings#groups">All groups</Link>
      </nav>
      <h1>{details?.name ?? "Group"}</h1>
      {group.isPending && <p role="status">Loading group…</p>}
      {group.isError && (
        <p className="notice error" role="alert">
          {group.error.message}
        </p>
      )}
      {details && (
        <section className="form-card" aria-labelledby="group-members">
          <h2 id="group-members">Members</h2>
          {details.canManage && (
            <form
              className="group-add-form"
              onSubmit={(event) => {
                event.preventDefault();
                setNotice("");
                resend.reset();
                membership.mutate({ identifier: identifier.trim() });
              }}
            >
              <label htmlFor="group-member">Email address or username</label>
              <div className="group-form-row">
                <input
                  id="group-member"
                  required
                  maxLength={254}
                  value={identifier}
                  onChange={(event) => setIdentifier(event.target.value)}
                />
                <button
                  disabled={
                    membership.isPending ||
                    resend.isPending ||
                    !identifier.trim()
                  }
                >
                  Add member
                </button>
              </div>
            </form>
          )}
          {notice && (
            <p className="notice success" role="status">
              {notice}
            </p>
          )}
          {membership.isError && !requiresInvitation(membership.error) && (
            <p className="notice error" role="alert">
              {membership.error.message}
            </p>
          )}
          {resend.isError && (
            <p className="notice error" role="alert">
              {invitationErrorMessage(resend.error)}
            </p>
          )}
          {!details.users.length && !details.children.length && (
            <p>This group has no members.</p>
          )}
          {(details.users.length > 0 || details.children.length > 0) && (
            <ul className="group-rows">
              {details.users.map((member) => (
                <li key={member.id}>
                  <span className="group-member-name">
                    {member.displayName}
                    <small>
                      {member.emailVerified ? "Verified" : "Unverified"}
                      {member.inviteSentAt && (
                        <>
                          {" · Invite sent "}
                          <time dateTime={member.inviteSentAt}>
                            {inviteDate.format(new Date(member.inviteSentAt))}
                          </time>
                        </>
                      )}
                    </small>
                    {member.canResendInvite && (
                      <button
                        className="text-button group-resend-invite"
                        type="button"
                        disabled={resend.isPending || membership.isPending}
                        aria-label={`Resend invite to ${member.displayName}`}
                        onClick={() => resend.mutate(member.id)}
                      >
                        {resend.isPending && resend.variables === member.id
                          ? "Resending…"
                          : "Resend invite"}
                      </button>
                    )}
                  </span>
                  {member.id === details.creatorId ? (
                    <small>Creator</small>
                  ) : (
                    details.canManage && (
                      <button
                        className="button secondary compact"
                        type="button"
                        disabled={membership.isPending || resend.isPending}
                        aria-label={`Remove ${member.displayName}`}
                        onClick={() => {
                          resend.reset();
                          membership.mutate({ userId: member.id });
                        }}
                      >
                        Remove
                      </button>
                    )
                  )}
                </li>
              ))}
              {details.children.map((child) => (
                <li key={child.id}>
                  <Link to={`/groups/${child.id}`}>{child.name}</Link>
                  <small>Group</small>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <AccountInvitationDialog
        email={inviteEmail}
        sending={invitation.isPending}
        error={
          invitation.error
            ? invitationErrorMessage(invitation.error)
            : undefined
        }
        onConfirm={(email) => invitation.mutate(email)}
        onClose={() => {
          setInviteEmail(null);
          invitation.reset();
        }}
      >
        and join this group.
      </AccountInvitationDialog>
    </main>
  );
}
