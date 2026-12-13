import type { ReviewCandidate } from '../suggestions/review';
import type { SuggestionCandidate } from '../suggestions/model';
import { Icon } from '../ui/icons';

/** Words around an edit, so adding a comma or removing a word makes sense on its own. */
function Change({
  suggestion,
  action,
  activate,
}: {
  suggestion: SuggestionCandidate;
  action: 'Accept' | 'Copy';
  activate: () => void;
}) {
  const { original, replacement, leftContext, rightContext } = suggestion;
  const swap = original.trim() && replacement.trim();
  const before = swap ? '' : (leftContext.match(/\S*\s*$/u)?.[0] ?? '');
  const after = swap ? '' : (rightContext.match(/^\s*\S*/u)?.[0] ?? '');
  return (
    <button
      class="diff suggestion-change"
      type="button"
      aria-label={`${action}: ${replacement.trim() || `Remove “${original.trim()}”`}`}
      title={action === 'Copy' ? 'Copy suggestion' : 'Apply suggestion'}
      onPointerDown={(event) => {
        if (event.button === 0) event.preventDefault();
      }}
      onClick={activate}
    >
      {before && <span class="context">{before}</span>}
      {original && <del dir="auto">{original}</del>}
      {swap && (
        <span class="arrow" aria-hidden="true">
          →
        </span>
      )}
      {replacement && <ins dir="auto">{replacement}</ins>}
      {after && <span class="context">{after}</span>}
      <span class="change-icon">
        <Icon name={action === 'Copy' ? 'copy' : 'check'} size={16} />
      </span>
    </button>
  );
}

export function ReviewCard({
  suggestion,
  position,
  total,
  move,
  close,
  dismiss,
  action,
  activate,
  alternatives,
  addToDictionary,
}: {
  suggestion: ReviewCandidate;
  position: number;
  total: number;
  move: (step: 1 | -1) => void;
  close: () => void;
  dismiss: () => void;
  action: 'Accept' | 'Copy';
  activate: () => void;
  alternatives?: (SuggestionCandidate & {
    action: 'Accept' | 'Copy';
    activate: () => void;
  })[];
  addToDictionary?: () => void;
}) {
  const { category, reason } = suggestion;
  return (
    <section
      class={`card ${category}`}
      role="dialog"
      aria-labelledby="oq-category"
      aria-describedby="oq-reason"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (
          event.target === event.currentTarget &&
          !event.isComposing &&
          !event.repeat &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          event.key === 'Enter'
        ) {
          event.preventDefault();
          event.stopPropagation();
          activate();
        }
      }}
    >
      <header>
        <h2 id="oq-category" class="category">
          {category[0]?.toUpperCase()}
          {category.slice(1)}
        </h2>
        {total > 1 && (
          <>
            <button
              class="icon"
              type="button"
              aria-label="Previous suggestion"
              onClick={() => move(-1)}
            >
              <Icon name="previous" size={16} />
            </button>
            <span class="position">
              {position} of {total}
            </span>
            <button
              class="icon"
              type="button"
              aria-label="Next suggestion"
              onClick={() => move(1)}
            >
              <Icon name="next" size={16} />
            </button>
          </>
        )}
        <button
          class="icon close"
          type="button"
          aria-label="Close suggestion"
          onClick={close}
        >
          <Icon name="close" size={16} />
        </button>
      </header>
      <Change suggestion={suggestion} action={action} activate={activate} />
      <p id="oq-reason" class="reason">
        {reason}
      </p>
      <div class="actions">
        <button class="action" type="button" onClick={dismiss}>
          Dismiss
        </button>
        {addToDictionary && (
          <button class="action" type="button" onClick={addToDictionary}>
            Add to dictionary
          </button>
        )}
      </div>
      {alternatives?.map((alternative) => (
        <div key={alternative.replacement} class="alternative">
          <Change
            suggestion={alternative}
            action={alternative.action}
            activate={alternative.activate}
          />
          <p class="reason">{alternative.reason}</p>
        </div>
      ))}
    </section>
  );
}
