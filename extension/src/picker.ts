import { watchDeckForms } from './decks/host.ts';
import { watchGamePanels } from './gameHost.ts';
import { watchTeam } from './team/controller.ts';

// Start the account check before Karabast opens its game connection. The
// native deck and chat adapters still wait for the page to be mounted.
let findDeck: ReturnType<typeof watchDeckForms> | undefined;
watchTeam(owner => findDeck?.(owner));
function mount() {
  findDeck = watchDeckForms();
  watchGamePanels();
}
if (document.readyState === 'loading')
  document.addEventListener('DOMContentLoaded', mount, { once: true });
else mount();
