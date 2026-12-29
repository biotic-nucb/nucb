import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { RecordTime } from "./RecordMetadata.js";
import {
  type RecordTableEntry,
  RecordTable,
  useRecordRowNavigation,
} from "./RecordTable.js";
import "./record-cards.css";
import "./comment-table.css";

export function CommentTable({
  label,
  rows,
}: {
  label: string;
  rows: RecordTableEntry[];
}) {
  return (
    <RecordTable
      label={label}
      className="comment-table"
      columns={["Document", "Comment", "Who", "Posted"]}
      rows={rows}
    />
  );
}

export function commentSortValues({
  documentTitle,
  body,
  author,
  createdAt,
}: {
  documentTitle: string;
  body: string;
  author: string;
  createdAt: string;
}) {
  return {
    Document: documentTitle,
    Comment: body,
    Who: author,
    Posted: Date.parse(createdAt),
  };
}

export function CommentRow({
  id,
  body,
  author,
  document,
  createdAt,
  actions,
}: {
  id: string;
  body: string;
  author: string;
  document: { title: string; href: string };
  createdAt: string;
  actions?: ReactNode;
}) {
  const onClick = useRecordRowNavigation(document.href);
  return (
    <tr
      id={`comment-${id}`}
      className="record-table-row comment-table-row"
      data-clickable
      onClick={onClick}
    >
      <th scope="row" className="record-table-title">
        <Link to={document.href} title={document.title}>
          {document.title}
        </Link>
      </th>
      <td>
        <p className="comment-body" title={body}>
          {body}
        </p>
      </td>
      <td>
        <span
          className="comment-author"
          aria-label={`Comment author: ${author}`}
          title={author}
        >
          {author}
        </span>
      </td>
      <td>
        <div className="comment-table-controls">
          <RecordTime value={createdAt} />
          {actions}
        </div>
      </td>
    </tr>
  );
}
