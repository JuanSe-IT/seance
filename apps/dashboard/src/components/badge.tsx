export type BadgeStyle = 'filled' | 'outlined' | 'dashed';

export interface BadgeProps {
  /** The status word. Status is always conveyed by this word and the style, never by color alone. */
  label: string;
  style: BadgeStyle;
}

export function Badge({ label, style }: BadgeProps) {
  return <span className={`badge badge--${style}`}>{label}</span>;
}
