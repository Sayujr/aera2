import { useState } from 'react';
import { onClaudeAi } from '../ai/claude';
import { set } from '../store/kv';
import { useLibrary } from '../sync/libraryController';
import { isTauri } from '../sync/tauriAdapter';
import { closeDialog, openDialog } from './dialogs';
import { LibraryFolderPanel } from './LibraryFolder';

export const WELCOMED_KEY = 'escritoire:welcomed';

/** First-run setup: where you are, keeping versions in step, and a first project. */
export function Welcome() {
  const [step, setStep] = useState(0);
  const lib = useLibrary();
  const here = isTauri()
    ? 'the Mac app'
    : onClaudeAi()
      ? lib.where === 'claude-app'
        ? 'Escritoire on claude.ai, installed as a desktop app'
        : 'Escritoire on claude.ai'
      : /Android|iPhone|iPad/.test(navigator.userAgent)
        ? 'Escritoire on your phone'
        : 'Escritoire in your browser';
  const done = () => {
    void set(WELCOMED_KEY, true);
    closeDialog();
  };
  const steps = ['Welcome', 'Your versions', 'Start writing'];

  return (
    <div className="welcome">
      <ol className="wsteps">
        {steps.map((s, i) => (
          <li key={s} className={i === step ? 'on' : i < step ? 'past' : ''}>
            {s}
          </li>
        ))}
      </ol>
      {step === 0 && (
        <div className="wbody">
          <h2>Welcome to Escritoire</h2>
          <p>
            You are in <b>{here}</b>. Escritoire is built around writing over a draft: a source lies faded in the page and you take it a word (<kbd>Tab</kbd>), a sentence (<kbd>Tab</kbd> <kbd>Tab</kbd>) or a paragraph (<kbd>Tab</kbd> <kbd>Tab</kbd> <kbd>Tab</kbd>) at a time, typing over it until the words are yours.
          </p>
          <p>The sample project open behind this window shows how: the left pane holds a source, the right pane is where you write. Two minutes of setup, then you can start.</p>
        </div>
      )}
      {step === 1 && (
        <div className="wbody">
          <h2>Keep your versions in step</h2>
          <p>
            Escritoire runs as the Mac app, in Chrome, on your phone and on claude.ai. Each keeps its own copy of your writing. A <b>shared library folder</b> in Google Drive keeps them the same by itself.
          </p>
          {lib.where === 'none' ? (
            <p className="hint">
              This version can’t reach a folder on your computer, so it doesn’t use the library folder. To bring a project here from another version, or take one back, use <b>Projects → Sync between versions → Copy project</b>. You can skip this step.
            </p>
          ) : (
            <>
              <p className="hint">Do this in each version you use, with the same folder. If you use only this version, you can skip it.</p>
              <LibraryFolderPanel />
            </>
          )}
        </div>
      )}
      {step === 2 && (
        <div className="wbody">
          <h2>Start writing</h2>
          <div className="wcards">
            <button
              className="wcard"
              onClick={() => {
                void set(WELCOMED_KEY, true);
                openDialog({ kind: 'library', tab: 'new' });
              }}
            >
              <b>Start a project</b>
              <small>A book review, paper, dissertation chapter, book or anything else, from a template that suits it.</small>
            </button>
            <button
              className="wcard"
              onClick={() => {
                void set(WELCOMED_KEY, true);
                openDialog({ kind: 'library', tab: 'ledger' });
              }}
            >
              <b>Bring in your Goodreads books</b>
              <small>Import the CSV from Goodreads; each review you wrote can become a project.</small>
            </button>
            <button className="wcard" onClick={done}>
              <b>Try the sample first</b>
              <small>Put the cursor in the right-hand pane and press Tab.</small>
            </button>
          </div>
          <p className="hint">
            The guide is always one key away: <kbd>F1</kbd>, or <b>?</b> at the top right. This window is there too, under <b>Setup</b>.
          </p>
        </div>
      )}
      <div className="acts">
        <button className="btn" onClick={done}>
          Skip setup
        </button>
        <span className="grow" />
        {step > 0 && (
          <button className="btn" onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        {step < 2 ? (
          <button className="btn pri" onClick={() => setStep(step + 1)}>
            {step === 1 && lib.where !== 'none' && lib.state !== 'ok' ? 'Later' : 'Next'}
          </button>
        ) : (
          <button className="btn pri" onClick={done}>
            Done
          </button>
        )}
      </div>
    </div>
  );
}
