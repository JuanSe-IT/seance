export type BadgeStyle = 'filled' | 'outlined' | 'dashed';
export type BadgeTone = 'ok' | 'bad' | 'neutral' | 'accent';

export interface BadgeProps {
  /** The status word. Status is always conveyed by this word and the style, never by color alone. */
  label: string;
  style: BadgeStyle;
  /** Color family; `ok` and `bad` also prefix the word with a check or cross mark. */
  tone?: BadgeTone;
}

const MARK: Partial<Record<BadgeTone, string>> = { ok: '✓', bad: '✗' };

export function Badge({ label, style, tone = 'neutral' }: BadgeProps) {
  const mark = MARK[tone];
  return (
    <span className={`badge badge--${style} badge--${tone}`}>
      {mark === undefined ? null : <span aria-hidden="true">{mark} </span>}
      {label}
    </span>
  );
}