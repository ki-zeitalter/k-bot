/**
 * Removes what a human reading a ticket on GitHub does not see: HTML comments and invisible
 * characters. Comments are also removed from code blocks, where GitHub does show them, because
 * finding the blocks takes a full Markdown parser and a mistake would let hidden text through.
 */
export function visibleText(text: string): string {
  return (
    text
      .replaceAll(/\r\n?/g, "\n")
      // Before the invisible characters: "<!--" with one inside is no comment, but visible.
      .replaceAll(/<!--(?:-?>|[\s\S]*?-->)/g, "")
      // At the start of a line, also in a quote or list, an unclosed comment hides all that follows.
      .replace(/^(?:[ \t>*+-]|\d+[.)])*<!--[\s\S]*/m, "")
      .replaceAll(
        /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\p{Zl}\p{Zp}\u2800]|(?![\n\t])\p{Cc}/gu,
        "",
      )
  );
}
