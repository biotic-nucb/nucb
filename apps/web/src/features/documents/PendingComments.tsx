import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type DocumentCommentData,
  type DocumentTypeData,
} from "@nucb/contracts";
import { api } from "../../lib/api.js";
import { CommentCard } from "../../components/CommentCard.js";
import { RecordActionIcon } from "../../components/RecordActionIcon.js";
import { useAuth } from "../auth/AuthContext.js";

export type PendingComment = DocumentCommentData & {
  document: { id: string; title: string; documentType: DocumentTypeData };
  canClose: boolean;
};

export function usePendingComments(enabled = true) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const comments = useInfiniteQuery({
    queryKey: ["pending-comments", user?.id, "mine"],
    enabled,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      api<{ items: PendingComment[]; nextCursor: string | null }>(
        `/comments/pending?scope=mine${pageParam ? `&cursor=${pageParam}` : ""}`,
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 5000,
  });
  const close = useMutation({
    mutationFn: (comment: PendingComment) =>
      api(`/documents/${comment.documentId}/comments/${comment.id}/close`, {
        method: "POST",
        body: JSON.stringify({ rowVersion: comment.rowVersion }),
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["pending-comments"] }),
        queryClient.invalidateQueries({ queryKey: ["comments"] }),
        queryClient.invalidateQueries({ queryKey: ["documents"] }),
        queryClient.invalidateQueries({ queryKey: ["home", "discussions"] }),
      ]);
    },
  });
  const items = comments.data?.pages.flatMap((page) => page.items) ?? [];
  return { query: comments, close, items };
}

export function PendingCommentRow({
  comment,
  pending,
  onClose,
}: {
  comment: PendingComment;
  pending: boolean;
  onClose: (comment: PendingComment) => void;
}) {
  const { user } = useAuth();
  return (
    <CommentCard
      {...comment}
      feedback={Boolean(
        user && comment.canClose && comment.authorId !== user.id,
      )}
      quote={comment.safeExcerpt}
      document={{
        title: comment.document.title,
        documentType: comment.document.documentType,
        href: `/documents/${comment.documentId}#comment-${comment.id}`,
      }}
      actions={
        comment.canClose ? (
          <button
            className="text-button record-action"
            disabled={pending}
            onClick={() => onClose(comment)}
          >
            <RecordActionIcon name="close" />
            Close
          </button>
        ) : null
      }
    />
  );
}
