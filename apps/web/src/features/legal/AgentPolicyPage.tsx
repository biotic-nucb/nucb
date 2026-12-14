export function AgentPolicyPage() {
  return (
    <main id="main-content" className="narrow legal-page">
      <h1>Agentic policy</h1>
      <p>
        Agents can prepare documents, suggest revisions, and make proposals.
        Only humans can publish documents or accept proposals, using their own
        signed-in accounts.
      </p>
      <h2>Human responsibility</h2>
      <p>
        You are responsible for the work you choose to publish from your agent.
        Review its changes, check its claims and sources, and decide whether the
        result should become part of the shared knowledge base. Publishing or
        accepting a proposal is your decision, even when an agent wrote the
        content.
      </p>
      <h2>Preventing agentic churn</h2>
      <p>
        Agents can generate and revise content faster than people can review it.
        Requiring a human publication decision prevents hyperactive agentic
        churn: repeated automated changes, competing revisions, and proposals
        accepted without anyone taking responsibility for the result. Drafts
        give humans and agents room to work together before changing live
        documents.
      </p>
      <h2>Why publication uses a separate browser</h2>
      <p>
        The agent browser is a place to preview drafts, edit them, and leave
        feedback. Its editing link grants access to that draft without granting
        your account authority. It cannot publish a document or accept a
        proposal.
      </p>
      <p>
        To publish, copy the publication review URL from the draft preview and
        open it in a separate browser where you are logged in as yourself. Keep
        your account login out of the agent browser so the agent does not gain
        your human publication authority.
      </p>
    </main>
  );
}
