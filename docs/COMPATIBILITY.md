# Site compatibility

| Surface                                                    | Coverage                                                                                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ordinary textareas and eligible text inputs                | Automated tests cover inline suggestions, corrections, focus, and undo.                                                                          |
| Rich-text and block editors                                | Automated fixtures cover inline formatting, mentions, embeds, and mapped editable blocks.                                                        |
| Webmail and chat composers                                 | Automated fixtures cover multiple drafts, excluded recipient and subject fields, protected quotes and signatures, and editor keyboard shortcuts. |
| Frames and shadow roots                                    | Automated fixtures cover permitted frames and open shadow roots. Each origin needs its own permission for live model checks.                     |
| Canvas-based editors                                       | Copy text into **Review pasted text**, review it, then copy the result back.                                                                     |
| Browser settings, password fields, and closed shadow roots | Inline review is unavailable.                                                                                                                    |

Fixture coverage exercises controlled versions of editor behavior. Live sites can change their markup, editor transactions, and keyboard handling.

## Manual checklist

1. Enable OpenQuill on the site. Open a draft and type `teh`. Check the field button, underline, and review card with both mouse and keyboard.
2. Apply the correction, undo once, and confirm the site restores the original. Repeat with inline formatting and a selection that includes punctuation.
3. Switch between two drafts. Check that suggestions stay with the focused draft and exclude subjects, recipients, signatures, quotes, mentions, and embeds.
4. With a test endpoint, try an explicit rewrite and preview the result. Enable live checks, switch drafts or revoke permission during a request, and verify stale results cannot be applied.
5. Close and reopen the composer, reload the page, and disable OpenQuill for the site. Confirm the controls appear only on supported, enabled fields.

Run `bun run test:e2e` after building Chromium to exercise the automated fixtures.
