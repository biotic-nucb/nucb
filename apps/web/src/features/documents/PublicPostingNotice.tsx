export function PublicPostingNotice() {
  return (
    <section
      className="notice warning public-posting-notice"
      aria-label="Public posting reminder"
    >
      <p>
        <strong>Remember: Nucleus B files are public.</strong>{" "}
        Do not post information that is private or violates any sort of IP or
        confidentiality agreement.
      </p>
    </section>
  );
}
