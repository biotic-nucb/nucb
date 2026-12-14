import namedEnzymes from "./enzymes.json" with { type: "json" };

type Range = {
  start: number;
  end: number;
  name?: string;
  direction?: number;
  color?: string;
  id?: string;
};
type RecordData = {
  id: string;
  name: string;
  sequence: string;
  seqType?: string;
  annotations?: Range[];
};
type Enzyme = {
  name: string;
  rseq: string;
  fcut: number;
  rcut: number;
  color?: string;
  range?: { start: number; end: number };
};
const nucleotide = /^[ACGTURYSWKMBDHVN]+$/;
const color =
  /^(?:#[0-9A-Fa-f]{3,4}|#[0-9A-Fa-f]{6}|#[0-9A-Fa-f]{8}|[A-Za-z]{1,32}|(?:rgb|hsl)a?\([0-9.,%\s]+\))$/;
const alphabet: Record<string, string> = {
  A: "A",
  C: "C",
  G: "G",
  T: "T",
  U: "U",
  R: "AG",
  Y: "CTU",
  S: "GC",
  W: "ATU",
  K: "GTU",
  M: "AC",
  B: "CGTU",
  D: "AGTU",
  H: "ACTU",
  V: "ACG",
  N: "ACGTU",
};

function fasta(text: string): RecordData[] {
  const records: RecordData[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith(">")) {
      const name = line.slice(1).trim();
      records.push({
        id: name.split(/\s+/)[0],
        name: name.slice(0, 200),
        sequence: "",
      });
      if (records.length > 100)
        throw new Error("Sequence input exceeds the 100-record limit.");
    } else {
      const record = records.at(-1);
      const sequence = line.replace(/\s/g, "");
      if (!record || !/^[A-Za-z]+$/.test(sequence))
        throw new Error(
          "Expected FASTA headers and ungapped ASCII sequence letters.",
        );
      record.sequence += sequence.toUpperCase();
    }
  }
  return records;
}

/** Exact local GenBank locations become independent display segments; no splicing is inferred. */
function location(source: string, length: number): Range[] {
  const input = source.replace(/\s/g, "");
  if (input.length > 4096)
    throw new Error("GenBank feature location is too long.");
  let at = 0;
  function parse(direction: number, depth: number): Range[] {
    if (depth > 16)
      throw new Error("GenBank feature location nesting exceeds 16.");
    const operator = /^(complement|join|order)\(/.exec(input.slice(at));
    if (operator) {
      at += operator[0].length;
      const segments: Range[] = [];
      do {
        if (segments.length) at++;
        segments.push(
          ...parse(
            operator[1] === "complement" ? -direction : direction,
            depth + 1,
          ),
        );
        if (segments.length > 128)
          throw new Error("GenBank feature has more than 128 segments.");
      } while (input[at] === ",");
      if (input[at++] !== ")")
        throw new Error("Invalid GenBank feature location.");
      return segments;
    }
    const match = /^(\d+)(?:\.\.(\d+))?/.exec(input.slice(at));
    if (!match)
      throw new Error(
        "Unsupported GenBank feature location. Use exact local ranges, or supply options.annotations explicitly to replace imported features.",
      );
    at += match[0].length;
    const start = Number(match[1]) - 1,
      end = Number(match[2] ?? match[1]);
    if (start < 0 || start >= end || end > length)
      throw new Error("GenBank feature location is outside its sequence.");
    return [{ start, end, direction }];
  }
  const result = parse(1, 0);
  if (at !== input.length)
    throw new Error(
      "Unsupported GenBank feature location. Fuzzy, remote, and between-base locations require explicit annotations.",
    );
  return result;
}

function genbank(text: string, importFeatures: boolean): RecordData[] {
  const chunks = text.split(/^\/\/\s*$/m).filter((part) => part.trim());
  if (chunks.length > 100)
    throw new Error("Sequence input exceeds the 100-record limit.");
  return chunks.map((chunk) => {
    const header = /^LOCUS\s+(\S+)\s+(\d+)\s+(bp|aa)\b([^\n]*)/m.exec(chunk);
    const origin = /^ORIGIN\b[^\n]*\n([\s\S]*)$/m.exec(chunk);
    if (!header || !origin)
      throw new Error("Expected a GenBank LOCUS header and ORIGIN sequence.");
    let sequence = "";
    for (const line of origin[1].split("\n")) {
      if (!line.trim()) continue;
      const letters = line.replace(/^\s*\d+\s*/, "").replace(/\s/g, "");
      if (!/^[A-Za-z]+$/.test(letters))
        throw new Error(
          "GenBank ORIGIN must contain ungapped ASCII sequence letters.",
        );
      sequence += letters.toUpperCase();
    }
    if (sequence.length !== Number(header[2]))
      throw new Error("GenBank LOCUS length does not match ORIGIN.");
    const record: RecordData = {
      id: header[1],
      name: header[1],
      sequence,
      seqType:
        header[3] === "aa" ? "aa" : /RNA/i.test(header[4]) ? "rna" : "dna",
      annotations: [],
    };
    if (!importFeatures) return record;
    const features =
      /^FEATURES\b[^\n]*\n([\s\S]*?)^ORIGIN\b/m.exec(chunk)?.[1] ?? "";
    let feature:
      | {
          type: string;
          location: string;
          qualifiers: Record<string, string>;
          qualifier?: string;
        }
      | undefined;
    const finish = () => {
      if (!feature || feature.type === "source") return;
      const q = feature.qualifiers;
      const name = (
        q.label ||
        q.gene ||
        q.locus_tag ||
        q.product ||
        q.note ||
        feature.type
      )
        .replace(/^"|"$/g, "")
        .slice(0, 200);
      for (const segment of location(feature.location, sequence.length)) {
        const value =
          q[
            segment.direction === -1 ? "ApEinfo_revcolor" : "ApEinfo_fwdcolor"
          ] || q.color;
        const featureColor = value?.replace(/^"|"$/g, "");
        if (featureColor && !color.test(featureColor))
          throw new Error("Unsupported GenBank feature color.");
        record.annotations!.push({
          ...segment,
          name,
          ...(featureColor ? { color: featureColor } : {}),
        });
        if (record.annotations!.length > 1000)
          throw new Error("GenBank record exceeds 1,000 feature segments.");
      }
    };
    for (const line of features.split("\n")) {
      const next = /^ {5}(\S+)\s+(.+)$/.exec(line);
      if (next) {
        finish();
        feature = { type: next[1], location: next[2].trim(), qualifiers: {} };
        continue;
      }
      if (!feature || !line.trim()) continue;
      const qualifier = /^\s+\/(\w+)(?:=(.*))?$/.exec(line);
      if (qualifier) {
        feature.qualifier = qualifier[1];
        feature.qualifiers[qualifier[1]] = qualifier[2] ?? "";
      } else if (feature.qualifier)
        feature.qualifiers[feature.qualifier] += " " + line.trim();
      else feature.location += line.trim();
    }
    finish();
    return record;
  });
}

function prepareRange(range: Range, length: number, field: string): Range {
  const end = range.end < range.start ? range.end + length : range.end;
  if (
    range.start < 0 ||
    range.start >= length ||
    end <= range.start ||
    end > range.start + length
  )
    throw new Error(
      `${field} range is outside the selected sequence or has zero length.`,
    );
  return { ...range, end };
}
function reverseComplement(sequence: string, type: string) {
  const pairs: Record<string, string> = {
    A: type === "rna" ? "U" : "T",
    T: "A",
    U: "A",
    C: "G",
    G: "C",
    R: "Y",
    Y: "R",
    S: "S",
    W: "W",
    K: "M",
    M: "K",
    B: "V",
    V: "B",
    D: "H",
    H: "D",
    N: "N",
  };
  return sequence
    .split("")
    .reverse()
    .map((c) => pairs[c] ?? c)
    .join("");
}
function guardMatches(
  query: string,
  sequence: string,
  type: string,
  mismatch: number,
  budget: { count: number },
) {
  const map =
    type === "aa"
      ? { B: "DN", Z: "EQ", J: "IL", X: "ABCDEFGHIJKLMNOPQRSTUVWXYZ" }
      : alphabet;
  const strands =
    type === "aa" ? [sequence] : [sequence, reverseComplement(sequence, type)];
  for (const subject of strands) {
    if (!mismatch) {
      const pattern = new RegExp(
        query
          .split("")
          .map((c) => `[${map[c as keyof typeof map] ?? c}]`)
          .join(""),
        "g",
      );
      while (pattern.exec(subject))
        if (++budget.count > 4000)
          throw new Error(
            "Search/restriction query produces more than 4,000 candidate matches. Narrow its query, range, or enzyme list.",
          );
    } else {
      for (let i = 0; i + query.length <= subject.length; i++) {
        let missed = 0;
        for (let j = 0; j < query.length && missed <= mismatch; j++)
          if (
            !(map[query[j] as keyof typeof map] ?? query[j]).includes(
              subject[i + j],
            )
          )
            missed++;
        if (missed <= mismatch && ++budget.count > 4000)
          throw new Error(
            "Search produces more than 4,000 candidate matches. Narrow the query.",
          );
      }
    }
  }
}

export function validate(
  inputs: Record<string, string>,
  options: Record<string, unknown>,
): Record<string, unknown> {
  const raw = inputs.sequence;
  if (typeof raw !== "string" || new TextEncoder().encode(raw).length > 1048576)
    throw new Error("Sequence input must be at most 1 MiB.");
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const records = /^\s*LOCUS\s/m.test(text)
    ? genbank(text, options.annotations === undefined)
    : fasta(text);
  const ids = new Set<string>();
  for (const record of records) {
    if (!record.id || record.id.length > 200 || ids.has(record.id))
      throw new Error(
        "Sequence records need unique identifiers of at most 200 characters.",
      );
    if (!record.sequence)
      throw new Error("Sequence records must contain a nonempty sequence.");
    ids.add(record.id);
  }
  if (!records.length) throw new Error("Sequence input contains no records.");
  if (records.length > 1 && !options.record)
    throw new Error(
      "Set options.record to an exact sequence identifier for a multi-record file.",
    );
  const record = options.record
    ? records.find((r) => r.id === options.record)
    : records[0];
  if (!record)
    throw new Error("options.record does not match a sequence identifier.");
  const length = record.sequence.length;
  if (length > 50000)
    throw new Error("The selected sequence exceeds 50,000 residues.");
  const type = String(
    options.seqType ??
      record.seqType ??
      (nucleotide.test(record.sequence)
        ? record.sequence.includes("U")
          ? "rna"
          : "dna"
        : "aa"),
  );
  if (
    type !== "aa" &&
    (!nucleotide.test(record.sequence) ||
      (type === "dna" && record.sequence.includes("U")) ||
      (type === "rna" && record.sequence.includes("T")))
  )
    throw new Error(
      "Sequence letters do not match options.seqType or the GenBank molecule type.",
    );
  const { record: _record, layout, ...props } = options;
  void _record;
  const prepared: Record<string, unknown> = {
    ...props,
    seq: record.sequence,
    seqType: type,
    name: options.name ?? record.name,
    viewer: options.viewer ?? layout ?? "linear",
  };
  const fields = ["annotations", "primers", "translations", "highlights"];
  let total = 0;
  for (const field of fields) {
    const ranges = (options[field] ??
      (field === "annotations" ? record.annotations : []) ??
      []) as Range[];
    total += ranges.length;
    prepared[field] = ranges.map((range) => {
      const value = prepareRange(range, length, field);
      if (field === "primers" && type === "aa")
        throw new Error("Primers require a nucleotide sequence.");
      if (
        field === "translations" &&
        (type === "aa" || (value.end - value.start) % 3 !== 0)
      )
        throw new Error(
          "Translations require a nucleotide sequence and a range containing whole codons.",
        );
      return value;
    });
  }
  if (total > 1000)
    throw new Error("The combined feature range limit is 1,000.");
  if (options.compSeq !== undefined) {
    const complement = String(options.compSeq).toUpperCase();
    if (
      type === "aa" ||
      complement.length !== length ||
      !nucleotide.test(complement)
    )
      throw new Error(
        "compSeq requires one nucleotide for every position of a nucleotide sequence.",
      );
    prepared.compSeq = complement;
  }
  if (options.selection) {
    const selection = options.selection as { start: number; end: number };
    if (selection.start >= length || selection.end > length)
      throw new Error(
        "Selection endpoints must be within the selected sequence.",
      );
  }
  for (const key of Object.keys(options.bpColors ?? {}))
    if (/^\d+$/.test(key) && Number(key) >= length)
      throw new Error("bpColors index is outside the selected sequence.");
  const enzymes = (options.enzymes ?? []) as (string | Enzyme)[];
  if (enzymes.length && type === "aa")
    throw new Error("Restriction enzymes require a nucleotide sequence.");
  const budget = { count: 0 };
  for (const enzyme of enzymes) {
    const value =
      typeof enzyme === "string"
        ? (namedEnzymes as Record<string, Enzyme>)[enzyme.toLowerCase()]
        : enzyme;
    if (!value) throw new Error(`Unknown installed enzyme '${enzyme}'.`);
    if (
      value.range &&
      (value.range.start >= value.range.end || value.range.end > length)
    )
      throw new Error(
        "Enzyme range must be a nonempty interval within the selected sequence.",
      );
    const subject = value.range
      ? record.sequence.slice(value.range.start, value.range.end)
      : record.sequence + record.sequence.slice(0, value.rseq.length - 1);
    guardMatches(value.rseq.toUpperCase(), subject, type, 0, budget);
  }
  if (options.search) {
    const search = options.search as { query: string; mismatch?: number };
    const query = search.query.toUpperCase(),
      mismatch = search.mismatch ?? 0;
    if (
      query.length - mismatch < 2 ||
      (type !== "aa" && !nucleotide.test(query))
    )
      throw new Error(
        "Search requires valid sequence letters and at least two constrained positions.",
      );
    guardMatches(query, record.sequence, type, mismatch, { count: 0 });
    prepared.search = { query, mismatch };
  }
  return prepared;
}
