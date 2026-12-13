import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  groupPanelItems,
  isCorrectness,
  panelPort,
  type PanelAction,
  type PanelField,
  type PanelRequest,
  type PanelUpdate,
} from '../../src/panel/messages';
import { closeReviewPanel } from '../../src/panel/open';
import { PastedReview } from './pasted-review';
import './review.css';

export function ReviewPanel() {
  const [field, setField] = useState<PanelField>();
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [highlighted, setHighlighted] = useState<string>();
  const [confirmation, setConfirmation] = useState<PanelAction>();
  const connection = useRef<chrome.runtime.Port>();
  const sequence = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    function connect() {
      const port = chrome.runtime.connect({ name: panelPort });
      connection.current = port;
      port.onMessage.addListener((update: PanelUpdate) => {
        if (update.type === 'review-field') {
          setField(update.field);
          if (!update.field) {
            setPending(false);
            setHighlighted(undefined);
            setConfirmation(undefined);
            setMessage('');
            sequence.current++;
          }
        } else if (
          update.type === 'review-result' &&
          update.requestId === sequence.current
        ) {
          setMessage(update.message);
          setPending(false);
        }
      });
      port.onDisconnect.addListener(() => {
        if (stopped) return;
        void chrome.runtime.lastError;
        connection.current = undefined;
        setField(undefined);
        setPending(false);
        setHighlighted(undefined);
        setConfirmation(undefined);
        setMessage('');
        retry = setTimeout(connect, 500);
      });
      void chrome.windows
        .getCurrent()
        .then(({ id: windowId }) => {
          if (connection.current === port && windowId !== undefined)
            port.postMessage({ type: 'review-subscribe', windowId });
        })
        .catch(() => {});
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      connection.current?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!restoreFocus.current || pending) return;
    restoreFocus.current = false;
    if (document.activeElement === document.body)
      (
        list.current?.querySelector<HTMLButtonElement>('button') ??
        heading.current
      )?.focus();
  }, [pending, field]);

  function send(action: PanelAction) {
    if (!connection.current || pending) return;
    restoreFocus.current =
      list.current?.contains(document.activeElement) ?? false;
    setPending(true);
    setMessage('');
    if (action.kind === 'navigate') setHighlighted(action.id);
    try {
      connection.current.postMessage({
        type: 'review-action',
        requestId: ++sequence.current,
        action,
      } satisfies PanelRequest);
    } catch {
      setPending(false);
      setMessage('Review is reconnecting. Try again.');
    }
  }

  const items = field?.items ?? [];
  const count = items.length;
  const target = field && { fieldId: field.fieldId, revision: field.revision };
  const tone = field?.tone;
  const toneProvider = tone?.provider;
  const toneResult = tone?.result;
  const confirmTone =
    confirmation?.kind === 'tone-summary' &&
    confirmation.fieldId === target?.fieldId &&
    confirmation.revision === target?.revision &&
    confirmation.token === toneProvider?.token;
  return (
    <main>
      <header class="masthead">
        <div class="brand">
          <img src="/icon/48.png" alt="" />
          <h1 ref={heading} tabIndex={-1}>
            Draft review
          </h1>
        </div>
        <span class="count" role="status">
          {count} {count === 1 ? 'suggestion' : 'suggestions'}
        </span>
      </header>
      {target && tone && (
        <section class="tone-summary" aria-labelledby="tone-heading">
          <div class="group-heading">
            <h2 id="tone-heading">Draft tone</h2>
            {toneProvider &&
              !confirmTone &&
              toneResult?.status !== 'pending' && (
                <button
                  type="button"
                  onClick={() =>
                    setConfirmation({
                      ...target,
                      kind: 'tone-summary',
                      token: toneProvider.token,
                    })
                  }
                >
                  {toneResult ? 'Summarize again' : 'Summarize tone'}
                </button>
              )}
          </div>
          {tone.note && <p>{tone.note}</p>}
          {confirmTone && (
            <div class="permission">
              <p>
                Send this draft to <code>{toneProvider?.destination}</code> for
                a tone summary?
              </p>
              <div class="actions">
                <button
                  type="button"
                  onClick={() => setConfirmation(undefined)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  class="primary"
                  aria-disabled={pending}
                  onClick={() => {
                    if (!pending) {
                      setConfirmation(undefined);
                      send(confirmation);
                    }
                  }}
                >
                  Send draft
                </button>
              </div>
            </div>
          )}
          <div role="status">
            {toneResult?.status === 'pending' && <p>Reading draft tone…</p>}
            {toneResult?.status === 'summary' && (
              <p>
                <strong class="tone-label">{toneResult.label}</strong>{' '}
                {toneResult.explanation}
              </p>
            )}
            {toneResult?.status === 'mixed' && (
              <p>No single tone stands out in this draft.</p>
            )}
            {toneResult?.status === 'insufficient' && (
              <p>There’s too little context to identify a tone.</p>
            )}
            {toneResult?.status === 'error' && <p>{toneResult.message}</p>}
          </div>
        </section>
      )}
      <div class="review-list" ref={list}>
        {!field && (
          <div class="empty">
            <img src="/icon/128.png" alt="" />
            <h2>Select an editor</h2>
            <p>
              Place your cursor in a field on an enabled site to review its
              suggestions here.
            </p>
          </div>
        )}
        {field && !count && (
          <div class="empty">
            <img src="/icon/128.png" alt="" />
            <h2>Looking good</h2>
            <p>Suggestions will appear here as you edit your draft.</p>
          </div>
        )}
        {target &&
          groupPanelItems(items).map(({ category, items: group }) => {
            const ids = group
              .filter((item) => item.applicable)
              .map((item) => item.id);
            return (
              <section
                class={`group ${category}`}
                key={category}
                aria-label={category}
              >
                <div class="group-heading">
                  <h2>
                    <span class="dot" aria-hidden="true" />
                    {category}
                  </h2>
                  {isCorrectness(category) &&
                    group.length > 1 &&
                    ids.length === group.length && (
                      <button
                        type="button"
                        aria-disabled={pending}
                        onClick={() =>
                          send({
                            ...target,
                            kind: 'accept-group',
                            category,
                            ids,
                          })
                        }
                      >
                        Accept all
                      </button>
                    )}
                </div>
                <ol>
                  {group.map((item) => (
                    <li class="suggestion" key={`${target.fieldId}:${item.id}`}>
                      <button
                        class="change"
                        type="button"
                        aria-label={`Find ${item.original || item.replacement} in draft`}
                        aria-disabled={pending}
                        aria-pressed={highlighted === item.id}
                        onClick={() =>
                          send({ ...target, kind: 'navigate', id: item.id })
                        }
                      >
                        {item.original && <del>{item.original}</del>}
                        {item.original && (
                          <span aria-hidden="true" class="arrow">
                            →
                          </span>
                        )}
                        <ins>{item.replacement || 'Remove'}</ins>
                      </button>
                      <p>{item.reason}</p>
                      <div class="actions">
                        {item.applicable && (
                          <button
                            type="button"
                            class="primary"
                            aria-disabled={pending}
                            onClick={() =>
                              send({ ...target, kind: 'accept', id: item.id })
                            }
                          >
                            Accept
                          </button>
                        )}
                        <button
                          type="button"
                          class="quiet"
                          aria-disabled={pending}
                          onClick={() =>
                            send({ ...target, kind: 'dismiss', id: item.id })
                          }
                        >
                          Dismiss
                        </button>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            );
          })}
      </div>
      <PastedReview />
      <p class="feedback" role="status">
        {message}
      </p>
    </main>
  );
}

document.addEventListener('keydown', (event) => {
  // Escape in the paste box must not throw away what is in it.
  if (event.key !== 'Escape' || event.target instanceof HTMLTextAreaElement)
    return;
  event.preventDefault();
  closeReviewPanel();
});
render(<ReviewPanel />, document.getElementById('app')!);
