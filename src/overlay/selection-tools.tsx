import { useState } from 'preact/hooks';
import { selectionDiff } from '../selection/diff';
import type { SelectionView } from '../selection/review';
import { Icon } from '../ui/icons';
import { toneLimit } from '../providers/provider';

const tones = ['Formal', 'Friendly', 'Confident', 'Concise', 'Custom'];

export function SelectionTools({ view }: { view: SelectionView }) {
  const [tone, setTone] = useState(tones[0]!);
  const [custom, setCustom] = useState('');
  const toolbar = view.mode === 'toolbar';
  return (
    <section
      class={`selection-tools ${toolbar ? 'selection-bar' : 'selection-panel'}`}
      role={toolbar ? 'toolbar' : 'dialog'}
      aria-label={toolbar ? 'OpenQuill selection tools' : 'OpenQuill rewrite'}
      aria-keyshortcuts={toolbar ? 'Alt+ArrowUp' : undefined}
      tabIndex={-1}
      onPointerDown={(event) => {
        // Keep the native or rich editor selection intact for mouse actions.
        if (
          event.button === 0 &&
          event.target instanceof Element &&
          event.target.closest('button')
        )
          event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          view.cancel();
        } else if (
          toolbar &&
          (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
        ) {
          const buttons = Array.from(
            event.currentTarget.querySelectorAll('button'),
          );
          const index = buttons.findIndex((button) => button === event.target);
          if (index < 0) return;
          event.preventDefault();
          const step = event.key === 'ArrowRight' ? 1 : -1;
          buttons[(index + step + buttons.length) % buttons.length]?.focus({
            preventScroll: true,
          });
        }
      }}
    >
      {view.mode === 'toolbar' ? (
        <>
          {view.pick && (
            <div class="selection-actions">
              <button type="button" onClick={() => view.pick?.('improve')}>
                Improve
              </button>
              <button type="button" onClick={() => view.pick?.('shorten')}>
                Shorten
              </button>
              <button type="button" onClick={() => view.pick?.('expand')}>
                Expand
              </button>
              <button
                type="button"
                onClick={() => view.pick?.('change-tone')}
                aria-haspopup="dialog"
              >
                Change tone
              </button>
            </div>
          )}
          {view.destination && (
            <p class="selection-destination">
              Send selection to {view.destination}
            </p>
          )}
          {view.polish && (
            <div class="selection-actions">
              <button type="button" onClick={view.polish}>
                Polish on device
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <header>
            <h2>
              {view.mode === 'tone' ? 'Change tone' : 'Rewrite selection'}
            </h2>
            <button
              type="button"
              class="icon close"
              aria-label="Close rewrite"
              onClick={view.cancel}
            >
              <Icon name="close" size={16} />
            </button>
          </header>
          {view.mode === 'tone' && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const instruction =
                  tone === 'Custom' ? custom.trim() : tone.toLowerCase();
                if (instruction) view.submit(instruction);
              }}
            >
              <div class="selection-actions" role="group" aria-label="Tone">
                {tones.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={tone === option}
                    onClick={() => setTone(option)}
                  >
                    {option}
                  </button>
                ))}
              </div>
              {tone === 'Custom' && (
                <label class="tone-custom">
                  Custom instruction
                  <input
                    value={custom}
                    maxLength={toneLimit}
                    onInput={(event) => setCustom(event.currentTarget.value)}
                  />
                </label>
              )}
              <p class="selection-destination">
                Send selection to {view.destination}
              </p>
              <div class="actions">
                <button
                  class="action primary"
                  type="submit"
                  disabled={tone === 'Custom' && !custom.trim()}
                >
                  Preview
                </button>
                <button class="action" type="button" onClick={view.cancel}>
                  Cancel
                </button>
              </div>
            </form>
          )}
          {view.mode === 'pending' && (
            <>
              <p role="status">Waiting for the provider…</p>
              <div class="actions">
                <button class="action" type="button" onClick={view.cancel}>
                  Cancel
                </button>
              </div>
            </>
          )}
          {view.mode === 'error' && (
            <>
              <p role="status">{view.message}</p>
              <div class="actions">
                <button
                  class="action primary"
                  type="button"
                  onClick={view.retry}
                >
                  Retry
                </button>
                <button class="action" type="button" onClick={view.cancel}>
                  Cancel
                </button>
              </div>
            </>
          )}
          {view.mode === 'preview' && <Preview view={view} />}
        </>
      )}
    </section>
  );
}

function Preview({
  view,
}: {
  view: Extract<SelectionView, { mode: 'preview' }>;
}) {
  const { prefix, removed, added, suffix } = selectionDiff(
    view.original,
    view.replacement,
  );
  const change = (
    <>
      {prefix}
      {removed && <del>{removed}</del>}
      {added && <ins>{added}</ins>}
      {suffix}
    </>
  );
  return (
    <>
      {view.apply ? (
        <button
          class="selection-diff suggestion-change"
          type="button"
          aria-label={`Apply: ${view.replacement}`}
          title="Apply rewrite"
          dir="auto"
          disabled={view.busy}
          onClick={view.apply}
        >
          {change}
        </button>
      ) : (
        <p class="selection-diff" dir="auto">
          {change}
        </p>
      )}
      {!view.apply && (
        <p class="selection-note">
          This editor requires a manual paste for this rewrite.
        </p>
      )}
      {view.message && <p role="status">{view.message}</p>}
      <div class="actions">
        {view.retry && (
          <button
            class="action"
            type="button"
            disabled={view.busy}
            onClick={view.retry}
          >
            Retry
          </button>
        )}
        <button
          class="action"
          type="button"
          disabled={view.busy}
          onClick={view.copy}
        >
          Copy
        </button>
        <button class="action" type="button" onClick={view.cancel}>
          Cancel
        </button>
      </div>
    </>
  );
}
