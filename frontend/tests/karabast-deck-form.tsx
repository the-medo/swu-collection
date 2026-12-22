// Controlled React inputs mirroring Karabast's shared home tabs and lobby card.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';

const params = new URLSearchParams(location.search);
export function Form() {
  const [tab, setTab] = useState('Saved Deck');
  const [value, setValue] = useState('');
  const [sent, setSent] = useState('');
  const [create, setCreate] = useState(false);
  const [privacy, setPrivacy] = useState('Public');
  const [mode, setMode] = useState('bestOfOne');
  const [ready, setReady] = useState(false);
  const [count, setCount] = useState(0);
  const send = (content: string) => {
    setSent(content);
    setCount(n => n + 1);
  };
  const output = <output data-count={count}>{sent}</output>;
  const source = (
    <>
      <fieldset>
        <div role="radiogroup" aria-label="Deck source">
          {['SWU Stats Deck', 'Saved Deck', 'New Deck'].map(key => (
            <label key={key}>
              <input
                type="radio"
                name="deckSource"
                value={key}
                checked={tab === key}
                onChange={() => {
                  setTab(key);
                  if (params.has('prefill')) setValue('Native selection');
                }}
              />
              {key}
            </label>
          ))}
        </div>
      </fieldset>
      {tab !== 'New Deck' ? (
        <div>
          <select>
            <option>Saved</option>
          </select>
          Manage Decks
        </div>
      ) : (
        <>
          <div>
            Deck link (supported deckbuilders) OR paste deck JSON directly
            <input
              type="text"
              disabled={ready}
              value={value}
              onChange={event => setValue(event.target.value)}
            />
          </div>
          <label>
            <input type="checkbox" disabled={!!value} />
            {value ? 'JSON format cannot be saved.' : 'Save Deck List'}
          </label>
        </>
      )}
    </>
  );
  if (location.pathname === '/lobby')
    return (
      <div>
        <button type="button" onClick={() => setReady(v => !v)}>
          {ready ? 'Unready' : 'Ready'}
        </button>
        <button type="button">Copy Invite Link</button>
        {source}
        <button type="button" disabled={ready} onClick={() => send(value || tab)}>
          {tab === 'New Deck' ? 'Import Deck' : 'Load Deck'}
        </button>
        {output}
      </div>
    );
  const quick = (
    <form
      onSubmit={e => {
        e.preventDefault();
        send(value || tab);
      }}
    >
      {source}
      <button type="submit">Join queue</button>
    </form>
  );
  if (!params.has('tabs'))
    return (
      <>
        {quick}
        {output}
      </>
    );
  return (
    <div>
      <div role="tablist">
        <button type="button" role="tab" onClick={() => setCreate(false)}>
          Quick Match
        </button>
        <button type="button" role="tab" onClick={() => setCreate(true)}>
          Create Lobby
        </button>
      </div>
      <div role="tabpanel" hidden={create}>
        {quick}
      </div>
      <div role="tabpanel" hidden={!create}>
        <form
          onSubmit={e => {
            e.preventDefault();
            send(JSON.stringify({ privacy, mode, value }));
          }}
        >
          {source}
          <input type="hidden" name="format" value="premier" />
          {['bestOfOne', 'bestOfThree'].map(key => (
            <input
              key={key}
              type="radio"
              name="gamesToWinMode"
              disabled={params.has('guest') && key === 'bestOfThree'}
              value={key}
              checked={mode === key}
              onChange={() => setMode(key)}
            />
          ))}
          {['Public', 'Private'].map(key => (
            <input
              key={key}
              type="radio"
              name="lobbyVisibility"
              value={key}
              checked={privacy === key}
              onChange={() => {
                if (!params.has('stuck')) setPrivacy(key);
              }}
            />
          ))}
          <button type="submit" disabled={!value}>
            Create Game
          </button>
        </form>
      </div>
      {output}
    </div>
  );
}
createRoot(document.querySelector('main')!).render(<Form />);
