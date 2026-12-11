import type { SuggestionCandidate } from '../suggestions/model';

export function ReviewCard({
  suggestion,
  close,
  dismiss,
  action,
  activate,
  alternatives,
  addToDictionary,
}: {
  suggestion: SuggestionCandidate;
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
  const { category, original, replacement, reason } = suggestion;
  return (
    <section
      class={`card ${category}`}
      role="dialog"
      aria-labelledby="oq-category"
      aria-describedby="oq-reason"
      tabIndex={-1}
    >
      <header>
        <h2 id="oq-category" class="category">
          {category[0]?.toUpperCase()}
          {category.slice(1)}
        </h2>
        <button
          class="close"
          type="button"
          aria-label="Close suggestion"
          onClick={close}
        >
          ×
        </button>
      </header>
      <p id="oq-reason" class="reason">
        {reason}
      </p>
      <p
        class="diff"
        aria-label={`Replace ${original || 'nothing'} with ${replacement || 'nothing'}`}
      >
        <del dir="auto">{original || '∅'}</del>
        <span aria-hidden="true">→</span>
        <ins dir="auto">{replacement || '∅'}</ins>
      </p>
      <div class="actions">
        <button class="action" type="button" onClick={dismiss}>
          Dismiss
        </button>
        <button class="action primary" type="button" onClick={activate}>
          {action}
        </button>
        {addToDictionary && (
          <button class="action" type="button" onClick={addToDictionary}>
            Add to dictionary
          </button>
        )}
      </div>
      {alternatives?.map((alternative) => (
        <div key={alternative.replacement} class="alternative">
          <p class="reason">{alternative.reason}</p>
          <p class="diff">
            <ins dir="auto">{alternative.replacement || '∅'}</ins>
          </p>
          <button class="action" type="button" onClick={alternative.activate}>
            {alternative.action} alternative
          </button>
        </div>
      ))}
    </section>
  );
}
