const draft = document.querySelector('#draft');
function ControlledDraft() {
  const [value, setValue] = React.useState('teh controlled draft');
  const [changes, setChanges] = React.useState(0);
  return React.createElement(
    'label',
    null,
    'Controlled draft',
    React.createElement('textarea', {
      id: 'react-draft',
      value,
      onChange(event) {
        setChanges((count) => count + 1);
        if (!document.querySelector('#reject-controlled').checked)
          setValue(event.target.value);
      },
    }),
    React.createElement('output', { id: 'react-changes' }, changes),
  );
}
ReactDOM.createRoot(document.querySelector('#controlled')).render(
  React.createElement(ControlledDraft),
);
const shadow = document.querySelector('#shadow').attachShadow({ mode: 'open' });
const shadowField = document.createElement('textarea');
shadowField.setAttribute('aria-label', 'Shadow draft');
shadowField.value = 'Open shadow draft';
const nested = document.createElement('div');
const innerRoot = nested.attachShadow({ mode: 'open' });
const innerScroller = document.createElement('div');
innerScroller.id = 'shadow-scroller';
innerScroller.style.cssText = 'height:90px;overflow:auto;';
const innerField = document.createElement('textarea');
innerField.setAttribute('aria-label', 'Nested shadow draft');
innerField.style.cssText = 'margin-top:12px;';
innerField.value = 'Nested shadow draft';
const innerRich = document.createElement('div');
innerRich.setAttribute('aria-label', 'Nested shadow rich draft');
innerRich.contentEditable = 'true';
innerRich.innerHTML = '<b>teh</b> shadow';
const spacer = document.createElement('div');
spacer.style.height = '160px';
innerScroller.append(innerField, innerRich, spacer);
innerRoot.append(innerScroller);
shadow.append(shadowField, nested);

const secondOrigin = new URLSearchParams(location.search).get('crossOrigin');
if (secondOrigin)
  document.querySelector('#cross-origin').src = secondOrigin + '/frame.html';
document.querySelector('#change').addEventListener('click', () => {
  draft.value = 'Programmatically changed 🙂';
});
document.querySelector('#remount').addEventListener('click', () => {
  const subject = document.querySelector('#subject');
  const replacement = subject.cloneNode();
  replacement.value = 'Remounted subject';
  subject.replaceWith(replacement);
  replacement.focus();
});
