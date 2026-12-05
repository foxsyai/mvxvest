// What reads as a double quote; also single quotes, which do when two stand
// side by side. Inside a label they would close the site's own quotation.
const DOUBLE = '"“”„‟″‴⁗‶‷❝❞〃〝〞〟＂ʺ˝';
const SINGLE = "'‘’‚‛′‵ʹʻʼ`´＇❛❜";
const QUOTE = `${DOUBLE}${SINGLE}`;
// A run of quote marks, also with invisible or combining characters between.
const RUN = new RegExp(`[${QUOTE}](?:[\\p{Cf}\\p{Mn}]*[${QUOTE}])*`, 'gu');
const HAS_DOUBLE = new RegExp(`[${DOUBLE}]`, 'u');
const ONE_QUOTE = new RegExp(`[${QUOTE}]`, 'gu');

/**
 * A label as shown: whatever reads as a double quote becomes one plain single
 * quote, as do two or more single quotes side by side. Nothing in the label
 * then looks like the end of the site's quotation (sixth audit, A6-KEY-07). A
 * lone apostrophe stays as written.
 */
const shownLabel = (text: string) =>
  text.replace(RUN, (run) =>
    HAS_DOUBLE.test(run) || (run.match(ONE_QUOTE) ?? []).length > 1 ? "'" : run
  );

/**
 * A vesting's label: whoever created the vesting wrote it (up to 64 bytes),
 * so it is quoted and marked as theirs and never reads as the site's own
 * words (fourth audit, WEB-9). The quotes alone can be imitated by the label
 * itself, so the label also stands in a box of its own, which no character
 * can end or draw (sixth audit, A6-WEB-04). It may break anywhere: a label
 * with no space never widens its line past a phone's screen (A6-WEB-05). The
 * box also clips a stack of combining marks. bdi keeps right-to-left text
 * from reordering what follows it.
 */
export const CreatorLabel = ({ text }: { text: string }) => (
  <span
    title="The creator's label: their words, not mvxvest's"
    className='inline-block max-w-full overflow-hidden rounded-md bg-ink/10 px-1.5 align-bottom wrap-anywhere'
  >
    “<bdi>{shownLabel(text)}</bdi>”
  </span>
);
