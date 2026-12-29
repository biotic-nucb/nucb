import { useEffect, useMemo, useRef, useState } from "react";

const pageSize = 10;

export function useCommentPages<T extends { id: string; disposition: string }>(
  comments: T[] | undefined,
  commentFocus: { id: string } | null,
) {
  const [includeClosed, setIncludeClosed] = useState(false);
  const [selectedPage, setPage] = useState(0);
  const details = useRef<HTMLDetailsElement>(null);
  const revealedComment = useRef<typeof commentFocus>(null);
  const openComments = useMemo(
    () => comments?.filter((comment) => comment.disposition === "open") ?? [],
    [comments],
  );
  const visibleComments = includeClosed && comments ? comments : openComments;
  const lastPage = Math.max(
    0,
    Math.ceil(visibleComments.length / pageSize) - 1,
  );
  const page = Math.min(selectedPage, lastPage);
  if (selectedPage !== page) setPage(page);

  useEffect(() => {
    if (!commentFocus || revealedComment.current === commentFocus) return;
    const index = visibleComments.findIndex(({ id }) => id === commentFocus.id);
    if (index < 0) {
      if (
        !includeClosed &&
        comments?.some(({ id }) => id === commentFocus.id)
      ) {
        setIncludeClosed(true);
      }
      return;
    }
    const targetPage = Math.floor(index / pageSize);
    if (targetPage !== page) {
      setPage(targetPage);
      return;
    }
    if (details.current) details.current.open = true;
    const card = document.getElementById(`comment-${commentFocus.id}`);
    if (card?.getClientRects().length) {
      // Follow each focus request once so paging afterward stays where the reader left it.
      revealedComment.current = commentFocus;
      card.scrollIntoView({ block: "nearest" });
    }
  }, [commentFocus, comments, includeClosed, page, visibleComments]);

  return {
    details,
    includeClosed,
    changeIncludeClosed: (checked: boolean) => {
      revealedComment.current = commentFocus;
      setIncludeClosed(checked);
      setPage(0);
    },
    openCount: openComments.length,
    items: visibleComments.slice(page * pageSize, (page + 1) * pageSize),
    pagination: {
      page: page + 1,
      canGoNext: page < lastPage,
      previousPage: () => setPage(page - 1),
      nextPage: () => setPage(page + 1),
    },
  };
}
