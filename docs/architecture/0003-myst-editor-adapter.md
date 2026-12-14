# ADR 0003: MyST editor adapter

All document editing flows use `MystDocumentEditor`, backed by CodeMirror through
`MarkdownEditor` and the shared `MystPreview`. The editor supplies source editing,
asset uploads, source-to-preview scrolling and debounced diagnostics. Keep this
boundary and its props stable when changing editor internals. Biotic does not
currently use the Antmicro editor.
