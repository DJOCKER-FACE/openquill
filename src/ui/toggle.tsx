/** An on/off control. The label names the action, so it stays clear without seeing the switch. */
export function Toggle({
  on,
  label,
  disabled,
  onClick,
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      class={`switch ${on ? 'on' : ''}`}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <span class="hidden-label">{label}</span>
    </button>
  );
}
