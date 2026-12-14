import { analyzeMyst } from "@nucb/myst";
export { analyzeMyst } from "@nucb/myst";

export function parseMystDocument(content: string) {
  return analyzeMyst(content).tree;
}
