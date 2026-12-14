import type { Prisma } from "@nucb/database";
import { fail } from "../../auth/principal.js";

export const savedEditsChanged = () =>
  fail(
    "SAVED_EDITS_CHANGED",
    "Your saved edits changed in another session. Your text is still here; reopen the editor in another tab to see the saved copy before continuing.",
    409,
  );

export async function consumeSavedEdits(
  tx: Prisma.TransactionClient,
  documentId: string,
  userId: string,
  savedEditId: string,
  rowVersion: number,
) {
  const removed = await tx.documentSavedEdit.deleteMany({
    where: { id: savedEditId, documentId, userId, rowVersion },
  });
  if (removed.count !== 1) throw savedEditsChanged();
}
