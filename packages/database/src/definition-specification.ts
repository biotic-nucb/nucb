export const DEFINITION_DOCUMENT_SPECIFICATION = {
  slug: "document-type-definition",
  title: "Definition style guide",
  contentMyst: `# Definition documents

A **Definition** document explains the meaning of a term or concept used in NucleusB. It provides a concise reference that other documents can link to, helping people use terminology consistently.

## Content

- Use the term or concept as the document's first heading, and give its definition near the top in plain language.
- State the scope and context in which the definition applies. Include units, notation, or formal criteria when these are needed to interpret the term precisely.
- Add a brief example when it helps clarify the meaning, and distinguish related terms that could be confused with it.
- Record relevant synonyms or abbreviations, and link to related definitions, components, protocols, or guides.
- Cite authoritative sources for established definitions. Label proposed or project-specific terminology clearly and retain qualifications or differing usages when relevant.

## Definition of done

The document makes the term's meaning and scope clear, supports factual claims with sources where available, and can be understood without reading the documents that reference it. Keep it focused on defining the concept; link to longer explanations or procedures when needed.
`,
} as const;
