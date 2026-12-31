import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  DOCUMENT_TYPE_LABELS,
  type DocumentPublicationDetails,
  type DocumentTypeData,
  type PublicationSummary,
} from "@nucb/contracts";
import {
  type RecordTableEntry,
  RecordTable,
  useRecordRowNavigation,
} from "../../components/RecordTable.js";
import { RecordTime } from "../../components/RecordMetadata.js";
import "./document-table.css";

export function DocumentTableFrame({
  label,
  activity = false,
  alignWithWork = false,
  rows,
}: {
  label: string;
  activity?: boolean;
  alignWithWork?: boolean;
  rows: RecordTableEntry[];
}) {
  const columns = [
    "Name",
    "Type",
    "Owners",
    "Last publish",
    "Proposals",
    "Public?",
  ];
  if (activity || alignWithWork) columns.push(activity ? "Activity" : "");
  return (
    <RecordTable
      label={label}
      className={
        activity || alignWithWork
          ? "document-table with-activity-space"
          : "document-table"
      }
      columns={columns}
      rows={rows}
    />
  );
}

type DocumentTableFields = {
  title: string;
  type?: DocumentTypeData | null;
  publication?: DocumentPublicationDetails;
};

export function documentSortValues(
  { title, type, publication }: DocumentTableFields,
  activityAt?: string,
) {
  return {
    Name: title,
    Type: type ? DOCUMENT_TYPE_LABELS[type] : undefined,
    Owners: publication?.ownerNames.join(", "),
    "Last publish": publication?.publishedAt
      ? Date.parse(publication.publishedAt)
      : undefined,
    "Proposals": publication
      ? (publication.pendingRevisionCount ?? 0)
      : undefined,
    "Public?": publication?.isPublic ? "Y" : "N",
    Activity: activityAt ? Date.parse(activityAt) : undefined,
  };
}

export function DocumentTableRow({
  title,
  href,
  type,
  publication,
  badge,
  activity,
  titleDetail,
  publishDetail,
  nested = false,
}: DocumentTableFields & {
  href: string;
  badge?: string;
  activity?: ReactNode;
  titleDetail?: string;
  publishDetail?: string;
  nested?: boolean;
}) {
  const onClick = useRecordRowNavigation(href);
  const typeLabel = type ? DOCUMENT_TYPE_LABELS[type] : undefined;
  const ownerNames = publication?.ownerNames ?? [];
  const visibleOwners = ownerNames.slice(0, 2).join(", ");
  return (
    <tr
      className="record-table-row document-table-row"
      data-clickable
      data-nested={nested || undefined}
      onClick={onClick}
    >
      <th scope="row">
        <div className="record-table-title document-table-name">
          <Link
            to={href}
            title={titleDetail ? `${title}\n${titleDetail}` : title}
          >
            {title}
          </Link>
          {badge ? (
            <span className="record-badge" data-tone="draft" title={badge}>
              {badge}
            </span>
          ) : null}
        </div>
      </th>
      <td title={typeLabel}>{typeLabel ?? "—"}</td>
      <td title={ownerNames.join(", ") || undefined}>
        {visibleOwners || "—"}
        {ownerNames.length > 2 ? ", ..." : null}
      </td>
      <td>
        {publication?.publishedAt ? (
          <RecordTime value={publication.publishedAt} detail={publishDetail} />
        ) : (
          "—"
        )}
      </td>
      <td>{publication ? (publication.pendingRevisionCount ?? 0) : "—"}</td>
      <td>{publication?.isPublic ? "Y" : "N"}</td>
      {activity !== undefined ? (
        <td
          className="document-table-activity"
          aria-hidden={activity === null || undefined}
        >
          {activity}
        </td>
      ) : null}
    </tr>
  );
}

export function DocumentTable({
  items,
  alignWithWork = false,
}: {
  items: PublicationSummary[];
  alignWithWork?: boolean;
}) {
  if (!items.length) return null;
  const rows = items.map((item) => {
    const document = {
      title: item.title,
      type: item.documentType,
      publication: {
        ...item,
        ownerNames: item.ownerNames ?? (item.owner ? [item.owner] : []),
      },
    };
    return {
      key: item.id,
      values: documentSortValues(document),
      content: (
        <DocumentTableRow
          {...document}
          href={`/documents/${item.id}`}
          badge={item.hasSavedEdits ? "Saved edits" : undefined}
          publishDetail={
            alignWithWork
              ? [
                  item.publishedVersion === 1
                    ? "New document"
                    : "Published revision",
                  item.actor,
                  item.contributor
                    ? `Contribution by ${item.contributor}`
                    : null,
                  item.changeSummary,
                ]
                  .filter(Boolean)
                  .join("\n")
              : undefined
          }
          activity={alignWithWork ? null : undefined}
        />
      ),
    };
  });
  return (
    <DocumentTableFrame
      label="Documents"
      alignWithWork={alignWithWork}
      rows={rows}
    />
  );
}
