import type { LocalPreferences } from '../settings/local';
import { writingStyles, type WritingStyle } from '../settings/style';

const styles = Object.entries(writingStyles) as [
  WritingStyle,
  (typeof writingStyles)[WritingStyle],
][];

export function WritingStylePicker({
  value,
  disabled,
  detailed = false,
  onPick,
}: {
  value?: LocalPreferences['style'];
  disabled?: boolean;
  /** Show every description, where there is room for them. */
  detailed?: boolean;
  onPick: (style: WritingStyle) => void;
}) {
  return (
    <fieldset
      class={`style-picker ${detailed ? 'detailed' : ''}`}
      disabled={disabled}
    >
      <legend>Writing style</legend>
      <div class="style-options">
        {styles.map(([id, { label, description }]) => (
          <label key={id} class={value === id ? 'picked' : ''}>
            <input
              type="radio"
              name="writing-style"
              class="hidden-label"
              aria-label={label}
              checked={value === id}
              onChange={() => onPick(id)}
            />
            <span class="style-name">{label}</span>
            {detailed && <span class="muted">{description}</span>}
          </label>
        ))}
      </div>
      {!detailed && value && (
        <p class="muted">{writingStyles[value].description}</p>
      )}
    </fieldset>
  );
}
