import { useEffect, useRef, useState } from 'preact/hooks';
import { copyPlainText } from '../../src/fields/clipboard';
import { planFieldEdit } from '../../src/fields/field-edit';
import { localChunkLimit } from '../../src/local/messages';
import { requestLocal } from '../../src/local/review';
import { pastedReviewKey } from '../../src/settings/local';
import {
  mergeReview,
  type ReviewCandidate,
} from '../../src/suggestions/review';

export function PastedReview() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    function listener(
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) {
      if (area === 'local' && Object.hasOwn(changes, pastedReviewKey))
        setEnabled(changes[pastedReviewKey]?.newValue === true);
    }
    chrome.storage.onChanged.addListener(listener);
    void chrome.storage.local.get(pastedReviewKey).then(
      (stored) => {
        if (active) setEnabled(stored[pastedReviewKey] === true);
      },
      () => {},
    );
    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(listener);
    };
  }, []);
  return enabled ? <PastedText /> : null;
}

function PastedText() {
  const [text, setText] = useState('');
  const [suggestions, setSuggestions] = useState<ReviewCandidate[]>([]);
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState(false);
  const revision = useRef(0);
  const snapshot = {
    fieldId: 'pasted-text',
    revision: revision.current,
    text,
    segments: [],
    protectedSpans: [],
    selection: null,
  };

  useEffect(
    () => () => {
      revision.current++;
    },
    [],
  );

  function change(next: string, message = '') {
    revision.current++;
    setText(next);
    setSuggestions([]);
    setPending(false);
    setStatus(message);
  }

  async function check() {
    const current = ++revision.current;
    setPending(true);
    setSuggestions([]);
    setStatus('Checking pasted text…');
    try {
      const response = await requestLocal({
        version: 1,
        type: 'pasted-check',
        payload: { text },
      });
      if (current !== revision.current) return;
      if (response?.type !== 'local-result') {
        setStatus(
          'Checking is unavailable. Check whether OpenQuill is paused.',
        );
        return;
      }
      const found = mergeReview(snapshot, response.payload, []);
      setSuggestions(found);
      setStatus(found.length ? '' : 'No suggestions for this text.');
    } catch {
      if (current === revision.current)
        setStatus('Checking failed. Try again.');
    } finally {
      if (current === revision.current) setPending(false);
    }
  }

  return (
    <section class="pasted-review" aria-labelledby="pasted-heading">
      <h2 id="pasted-heading">Review pasted text</h2>
      <label for="pasted-text">
        Paste an excerpt of up to {localChunkLimit.toLocaleString()} characters.
      </label>
      <textarea
        id="pasted-text"
        value={text}
        rows={4}
        onInput={(event) => change(event.currentTarget.value)}
      />
      <div class="actions">
        <button
          type="button"
          class="primary"
          disabled={!text.trim() || text.length > localChunkLimit || pending}
          onClick={() => void check()}
        >
          Check text offline
        </button>
        <button
          type="button"
          disabled={!text}
          onClick={async () => {
            const current = revision.current;
            const copied = await copyPlainText(document, text);
            if (current === revision.current)
              setStatus(
                copied
                  ? 'Text copied. Paste it back into your document.'
                  : 'Select the text above and copy it manually.',
              );
          }}
        >
          Copy text
        </button>
      </div>
      <p role="status">
        {text.length > localChunkLimit
          ? 'Use a shorter excerpt to check it.'
          : status}
      </p>
      <ol>
        {suggestions.map((suggestion) => (
          <li class="suggestion" key={`${suggestion.start}:${suggestion.end}`}>
            <p>
              {suggestion.original && <del>{suggestion.original}</del>}
              <span class="arrow" aria-hidden="true">
                →
              </span>
              <ins>{suggestion.replacement || 'Remove'}</ins>
            </p>
            <p>{suggestion.reason}</p>
            <button
              type="button"
              onClick={() => {
                const edit = planFieldEdit(snapshot, {
                  ...suggestion,
                  fieldId: snapshot.fieldId,
                  revision: snapshot.revision,
                });
                if (edit)
                  change(edit.text, 'Suggestion applied to pasted text.');
              }}
            >
              Use suggestion
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
