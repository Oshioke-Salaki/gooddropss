// The words of a Wrapped post on X: the card's line, then the accounts it tags.

export const WRAPPED_TAGS = ["@gooddropss", "@Celo", "@gooddollarorg"] as const;

/** X counts every link as 23 characters, whatever its length. */
const X_LIMIT = 280;
const X_LINK = 23;

/** The post text, tags included, trimmed so the post and its link fit on X. */
export function wrappedPost(text: string): string {
  const tags = WRAPPED_TAGS.join(" ");
  const room = X_LIMIT - X_LINK - 2 - tags.length - 1; // link on its own line, a space before the tags
  const line = text.length > room ? `${text.slice(0, room - 1).trimEnd()}…` : text;
  return `${line} ${tags}`;
}
