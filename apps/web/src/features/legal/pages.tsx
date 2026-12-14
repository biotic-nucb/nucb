import { Link } from "react-router-dom";

const OPERATOR =
  import.meta.env.VITE_NUCB_LEGAL_OPERATOR?.trim() || "this site's operator";
const CONTACT_EMAIL = import.meta.env.VITE_NUCB_LEGAL_CONTACT_EMAIL?.trim();
const CONTACT_METHOD = CONTACT_EMAIL
  ? `emailing ${CONTACT_EMAIL}`
  : "using Report a problem";
const CONTENT_LICENSE = {
  name: "Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)",
  url: "https://creativecommons.org/licenses/by-sa/4.0/",
};
const EFFECTIVE_DATE = "September 21, 2026";

export function PrivacyPage() {
  return (
    <main id="main-content" className="narrow legal-page">
      <p className="eyebrow">Effective {EFFECTIVE_DATE}</p>
      <h1>Privacy Policy</h1>

      <h2>The short version</h2>
      <ul>
        <li>
          NucleusB is an open, community-written knowledge base.{" "}
          <strong>
            Everything you publish is public, permanently, and belongs to the
            commons.
          </strong>{" "}
          Do not publish anything you want to keep private.
        </li>
        <li>
          What we do keep private: your password, your email address, your
          sign-in sessions, and drafts you have not yet published.
        </li>
        <li>
          We do not sell your data, show ads, or use tracking or advertising
          cookies.
        </li>
        <li>
          When you connect an AI assistant such as Claude or ChatGPT, we only
          see what the assistant sends to NucleusB. We never see your
          conversation with it.
        </li>
      </ul>

      <h2>Who we are</h2>
      <p>
        NucleusB is an open-source community documentation project operated by{" "}
        {OPERATOR}. In this policy, “we” means the people who run this site.
        Contact us by {CONTACT_METHOD}.
      </p>

      <h2>What is public</h2>
      <p>
        NucleusB exists so that knowledge can be shared openly. Everything you
        contribute is public, including:
      </p>
      <ul>
        <li>documents you publish, and every version of them;</li>
        <li>the complete edit history, including who changed what and when;</li>
        <li>comments, change proposals, and review decisions;</li>
        <li>images and other files you attach to a document;</li>
        <li>the display name shown next to each of these.</li>
      </ul>
      <p>
        <strong>You should expect no privacy for anything you publish.</strong>{" "}
        Anyone may read, copy, quote, archive, and redistribute it under the
        project’s{" "}
        <a href={CONTENT_LICENSE.url} rel="license">
          content license
        </a>
        . Search engines, archives, mirrors, and other people’s tools, including
        AI systems, may collect it. If a contribution is later changed or
        removed on NucleusB, copies made by others may still exist, and we
        cannot recall them.
      </p>
      <p>
        Choose a display name you are comfortable having attached to your work
        in public. Do not publish personal information about yourself or anyone
        else, such as home addresses, phone numbers, or private health details,
        unless you intend it to be public forever.
      </p>

      <h2>What stays private</h2>
      <ul>
        <li>
          <strong>Your password.</strong> We store only a one-way cryptographic
          hash. No one at NucleusB can read your password.
        </li>
        <li>
          <strong>Your email address.</strong> It is used for your account and
          is not shown publicly.
        </li>
        <li>
          <strong>Sign-in sessions and access tokens,</strong> including those
          issued to AI assistants you connect.
        </li>
        <li>
          <strong>Unpublished drafts</strong> and comments on their preview
          pages. They are visible to you and to any AI assistant you authorize
          for that draft. When you publish a draft, or propose it to the owner
          of a document, it becomes part of the public record described above.
        </li>
      </ul>
      <p>
        People who operate the service can technically access private data when
        needed to run, secure, back up, or repair it, or to respond to abuse.
        They do so only for those purposes.
      </p>

      <h2>Information we collect</h2>
      <ul>
        <li>
          <strong>Account information:</strong> your display name, your email
          address, a hash of your password, and whether your email address has
          been verified.
        </li>
        <li>
          <strong>Your contributions:</strong> documents, drafts, comments,
          proposals, and files, together with who created or changed them and
          when.
        </li>
        <li>
          <strong>Technical information:</strong> IP addresses and request
          details, such as the time, address requested, and outcome. These are
          recorded in server logs and are used to limit sign-in attempts, keep
          the service secure, and fix problems.
        </li>
        <li>
          <strong>AI assistant connections:</strong> when you authorize an AI
          assistant, we record the name it gives, the permissions you granted,
          when you granted them, and the NucleusB actions it performs for you
          (for example, which draft it opened or submitted, and whether that
          succeeded). We receive only the information the assistant sends to
          NucleusB’s tools and upload addresses. We do not receive your
          conversation with the assistant, its memory, or files it has not sent
          to us. The assistant’s provider, for example Anthropic or OpenAI,
          handles your conversation under its own privacy policy.
        </li>
      </ul>

      <h2>Cookies</h2>
      <p>
        We use one essential cookie that keeps you signed in. Your browser also
        remembers small display preferences, such as which document list you
        last viewed; these stay on your device. We do not use analytics,
        advertising, or cross-site tracking cookies.
      </p>

      <h2>How we use information</h2>
      <p>We use the information described above to:</p>
      <ul>
        <li>provide the service and show who contributed what;</li>
        <li>
          send account email, such as verification and password-reset messages;
        </li>
        <li>prevent abuse, spam, and unauthorized access;</li>
        <li>diagnose and fix problems, and improve NucleusB.</li>
      </ul>
      <p>
        We do not sell or rent personal information, and we do not use it for
        advertising.
      </p>

      <h2>Who we share information with</h2>
      <ul>
        <li>
          <strong>Everyone,</strong> for anything you publish, as described
          above.
        </li>
        <li>
          <strong>Service providers</strong> that run the infrastructure for us:
          Amazon Web Services hosts our servers, database, file storage,
          backups, and content delivery, and an email delivery provider sends
          account email. They process data only to provide those services.
        </li>
        <li>
          <strong>AI assistants you authorize,</strong> which receive the draft
          documents, style guides, and comments needed for the task you gave
          them.
        </li>
        <li>
          <strong>Authorities,</strong> when the law requires it, or when
          disclosure is needed to protect people’s safety or the integrity of
          the service.
        </li>
      </ul>

      <h2>How long we keep information</h2>
      <ul>
        <li>
          Published contributions and their history are kept indefinitely as
          part of the public record.
        </li>
        <li>Account information is kept while your account exists.</li>
        <li>
          Unpublished drafts are kept until you publish, propose, or discard
          them.
        </li>
        <li>
          An AI assistant’s access expires after 30 days, or earlier if you
          revoke it on the draft page. After that, it must ask for your
          permission again.
        </li>
        <li>
          Database backups are kept for about 14 days. Server logs are kept only
          as long as needed for security and troubleshooting.
        </li>
      </ul>

      <h2>Your choices</h2>
      <ul>
        <li>
          You can revoke an AI assistant’s access at any time from the draft
          page.
        </li>
        <li>You can discard unpublished drafts at any time.</li>
        <li>
          You can ask us to close your account by {CONTACT_METHOD}. We will
          delete your email address and password hash. Your published
          contributions remain part of the public record under the content
          license, but on request we will replace your display name on them with
          an anonymous label.
        </li>
        <li>
          If you accidentally published private information about yourself or
          someone else, contact us and we will remove it from the current
          version and, where we can, from the stored history.
        </li>
      </ul>
      <p>
        Depending on where you live, you may have legal rights to access,
        correct, or delete your personal information. Contact us to exercise
        them.
      </p>

      <h2>Security</h2>
      <p>
        Connections to NucleusB use HTTPS, passwords are stored only as hashes,
        and access tokens are stored only as hashes. No system is perfectly
        secure, so please use a unique password.
      </p>

      <h2>Children</h2>
      <p>
        NucleusB is not intended for children under 13, and we do not knowingly
        collect personal information from them. Where local law sets a higher
        age for consent, you must meet it.
      </p>

      <h2>International users</h2>
      <p>
        NucleusB is hosted in the United States. If you use it from elsewhere,
        your information will be processed in the United States.
      </p>

      <h2>Changes to this policy</h2>
      <p>
        We will post any changes on this page and update the date above. If a
        change significantly affects how private information is handled, we will
        give notice on the site or by email.
      </p>

      <p>
        See also the <Link to="/terms">Terms of Use and Community Rules</Link>.
      </p>
    </main>
  );
}

export function TermsPage() {
  return (
    <main id="main-content" className="narrow legal-page">
      <p className="eyebrow">Effective {EFFECTIVE_DATE}</p>
      <h1>Terms of Use and Community Rules</h1>
      <p>
        By creating an account or contributing to NucleusB, you agree to these
        terms. Please also read the <Link to="/privacy">Privacy Policy</Link>.
      </p>

      <h2>1. NucleusB is an open commons</h2>
      <p>
        NucleusB is a shared, open-source body of knowledge that the community
        writes and maintains together. Its purpose is accurate, respectful,
        on-topic documentation that anyone can use.
      </p>

      <h2>2. Your contributions are public and openly licensed</h2>
      <ul>
        <li>
          Everything you publish or propose is public, as described in the
          Privacy Policy.
        </li>
        <li>
          You keep the copyright in what you write, but you license it to
          everyone under the{" "}
          <a href={CONTENT_LICENSE.url} rel="license">
            {CONTENT_LICENSE.name}
          </a>
          . Anyone may copy, adapt, and redistribute it, including commercially,
          as long as they give credit and share their adaptations under the same
          license. This license cannot be withdrawn.
        </li>
        <li>
          You may contribute only material you have the right to license this
          way. Material copied from other sources must be compatible with this
          license and properly attributed.
        </li>
      </ul>

      <h2>3. The community can and will change your work</h2>
      <p>
        No document on NucleusB belongs to one person. Being a document’s owner
        makes you its steward: you review proposed changes, but the document is
        not exclusively yours.
      </p>
      <p>
        By contributing, you accept that other contributors, document owners,
        and moderators, and AI assistants working on their behalf, may edit,
        rewrite, reorganize, merge, move, hide, or remove any part of your
        contribution. Content may be changed or removed without notice when the
        community judges it to be:
      </p>
      <ul>
        <li>disrespectful, harassing, hateful, or abusive;</li>
        <li>
          unsupported by facts, evidence, or reliable sources, or contradicted
          by them;
        </li>
        <li>off-topic for the document or its document type;</li>
        <li>inconsistent with the style guide for that type of document;</li>
        <li>promotional, spam, duplicated, or misleading;</li>
        <li>
          infringing someone else’s rights, invading someone’s privacy, or
          unlawful.
        </li>
      </ul>
      <p>
        These decisions are made through the project’s review processes, which
        may change over time. Previous versions stay in the document’s history,
        so changes are traceable. If you disagree with a change, discuss it
        respectfully or propose a better-supported revision.
      </p>

      <h2>4. Community rules</h2>
      <ul>
        <li>Treat other people with respect, especially when you disagree.</li>
        <li>
          Support factual claims with evidence, and cite reliable sources.
        </li>
        <li>Stay on topic and follow the style guide.</li>
        <li>
          Do not post other people’s personal information, or anything illegal,
          malicious, or sexually explicit.
        </li>
        <li>Do not impersonate others or misrepresent who you are.</li>
        <li>
          Do not attempt to disrupt the service, get around its security, or
          access other people’s accounts or private drafts.
        </li>
      </ul>

      <h2>5. AI-assisted contributions</h2>
      <p>
        You may use AI assistants to draft and revise documents. You are
        responsible for anything you publish or propose, including text, images,
        and citations produced by an assistant, so check them before you accept
        them.
      </p>

      <h2>6. Your account</h2>
      <p>
        Keep your password secure; you are responsible for activity on your
        account. We may limit, suspend, or close accounts that break these rules
        or put the service or its community at risk.
      </p>

      <h2>7. No warranty</h2>
      <p>
        NucleusB is written by volunteers and may be incomplete, out of date, or
        wrong. It is provided “as is”, without warranties of any kind.{" "}
        <strong>
          Nothing on NucleusB is medical, legal, financial, or other
          professional advice.
        </strong>{" "}
        Consult a qualified professional before acting on it.
      </p>

      <h2>8. Limitation of liability</h2>
      <p>
        To the fullest extent permitted by law, {OPERATOR} and NucleusB’s
        contributors are not liable for any indirect, incidental, or
        consequential damages arising from your use of NucleusB or its content.
      </p>

      <h2>9. Changes</h2>
      <p>
        We may update these terms. We will post changes on this page and update
        the date above. Continuing to use NucleusB after a change means you
        accept the updated terms.
      </p>

      <h2>10. Contact</h2>
      <p>Send questions or reports by {CONTACT_METHOD}.</p>
    </main>
  );
}
