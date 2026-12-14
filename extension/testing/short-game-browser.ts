import { expect, type Page, type Request } from 'playwright/test';
import { observer, type Observation } from '../src/capture.ts';
import { gamePackets } from './game.ts';

// Use the same markup as Karabast's optional Deck Stats block, including its
// fixed height. Providers can finish in any order after the dialog is open.
export async function testShortGame(page: Page, popup: Page, api: string) {
  const panel = page.locator('[role=tabpanel]');
  const summary = panel.frameLocator('iframe[title="SWUBASE game summary"]');
  const chat = page.frameLocator('iframe[title="SWUBASE recording"]');
  const uploads: Request[] = [];
  const watch = (r: Request) => {
    if (r.url() === api && r.method() === 'POST') uploads.push(r);
  };
  page.context().on('request', watch);
  // Supply card dimensions locally so the crop check works offline.
  const backs = 'https://images.swubase.com/cards/*-back.webp';
  const landscape = 'https://images.swubase.com/cards/landscape-back.webp';
  await page.route(backs, route => {
    const [width, height] = route.request().url() === landscape ? [419, 300] : [300, 419];
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`,
    });
  });
  const lobbyId = crypto.randomUUID();
  const events: Observation[] = [];
  const gameId = crypto.randomUUID();
  observer(e => events.push(e))(gamePackets(gameId, lobbyId).join('\x1e'));
  await expect(chat.locator('.status')).toHaveText('Waiting');
  await page.evaluate(events => {
    for (const event of events)
      window.dispatchEvent(new CustomEvent('swubase:board', { detail: JSON.stringify(event) }));
  }, events);
  await expect(chat.locator('.status')).toHaveText('Not saved');
  await panel.evaluate(node => {
    node.querySelector('button')!.textContent = 'Requeue';
    node.removeAttribute('hidden');
  });
  await expect(panel.locator('.swb-result')).toHaveText('Victory!');
  await expect(summary.locator('.status')).toHaveText('Not saved');
  await expect(summary.locator('.tracker .tally strong')).toHaveText(['No games', 'No games']);
  await expect(summary.locator('.note-status')).toHaveText('This tab only');
  await expect(summary.locator('.skipped')).toContainText('round 2');
  await expect(summary.getByRole('link')).toHaveCount(0);
  await expect(chat.getByRole('link')).toHaveCount(0);
  // At Full HD the dialog leaves about 1122px for the banner. Both seats
  // must retain the faces near x=100 (Luke) and x=190 (Vane) as it shrinks.
  const images = panel.locator('.swb-portrait img');
  await expect(images).toHaveCount(2);
  async function checkCrops(first: number[]) {
    for (const width of [1122, 600]) {
      await panel.evaluate((node, w) => {
        (node as HTMLElement).style.width = w + 'px';
      }, width);
      const windows = await images.evaluateAll(async nodes =>
        Promise.all(
          nodes.map(async node => {
            const image = node as HTMLImageElement;
            await image.decode();
            const art = image.getBoundingClientRect();
            const crop = image.parentElement!.getBoundingClientRect();
            const scale = image.naturalWidth / art.width;
            return [
              crop.left - art.left,
              crop.right - art.left,
              crop.top - art.top,
              crop.bottom - art.top,
            ].map(n => Math.round(n * scale));
          }),
        ),
      );
      expect(windows).toEqual([first, [52, 251, 63, 235]]);
    }
  }
  await checkCrops([52, 251, 63, 235]);
  // The horizontal Palpatine Showcase has artwork to the right of the rules.
  await images.first().evaluate((node, url) => {
    (node as HTMLImageElement).src = url;
  }, landscape);
  await expect(images.first()).toHaveClass(/swb-landscape/);
  await checkCrops([214, 359, 54, 179]);
  const providers = [
    ['Karabast', 'stats not updated for games ending before round 2', 'orange'],
    ['SWUBase', 'Deck stats updated', 'lightgreen'],
    ['SWUStats', 'Failed to sync. Please reconnect your account and try again.', 'tomato'],
  ];
  // All non-empty subsets and a delayed replacement with an unbroken error.
  const combinations = Array.from({ length: 7 }, (_, index) =>
    providers.filter((_, i) => (index + 1) & (1 << i)),
  );
  combinations.push([['SWUStats', 'Error ' + 'x'.repeat(240), 'tomato'], providers[1]]);
  for (const messages of combinations) {
    await panel.evaluate((node, messages) => {
      node.querySelector('#stats')?.remove();
      const section = document.createElement('div');
      section.id = 'stats';
      section.style.height = '7rem';
      section.innerHTML = '<h3>Deck Stats</h3><hr>';
      for (const [service, message, color] of messages) {
        const p = document.createElement('p');
        p.style.color = color;
        const strong = document.createElement('strong');
        strong.textContent = service + ':';
        p.append(strong, ' ' + message);
        section.append(p);
      }
      node.append(section);
    }, messages);
    await expect(panel.locator('#stats')).toHaveClass(/swb-deck-stats/);
    for (const width of [820, 600]) {
      const fits = await panel.evaluate((node, width) => {
        (node as HTMLElement).style.width = width + 'px';
        const stats = node.querySelector<HTMLElement>('#stats')!;
        const box = stats.getBoundingClientRect();
        const header = stats.querySelector('h3')!;
        return (
          box.width >= width - 10 &&
          header.clientHeight < 30 &&
          stats.scrollHeight <= stats.clientHeight &&
          stats.scrollWidth <= stats.clientWidth &&
          [...node.querySelectorAll('button, iframe')].every(e => {
            const rect = e.getBoundingClientRect();
            return rect.bottom <= box.top || rect.top >= box.bottom;
          })
        );
      }, width);
      expect(fits).toBe(true);
    }
    await expect(panel.locator('#stats p')).toHaveText(
      messages.map(([service, text]) => service + ': ' + text),
    );
  }
  await panel.evaluate(node => {
    node.querySelector('#stats')?.remove();
    (node as HTMLElement).style.removeProperty('width');
  });
  // Conversion to best of three changes the game number, never its round.
  await page.evaluate(lobbyId => {
    const score = {
      kind: 'score',
      lobbyId,
      gameNumber: 2,
      match: {
        bestOf: 3,
        wins: 1,
        losses: 0,
        status: 'in-progress',
        outcome: null,
        reason: null,
      },
    };
    window.dispatchEvent(new CustomEvent('swubase:board', { detail: JSON.stringify(score) }));
  }, lobbyId);
  await expect(panel.locator('.swb-score b')).toHaveText(['1', '0']);
  await popup.reload();
  await expect(popup.locator('#state')).toContainText('Game not saved');
  await expect(popup.locator('#retry')).toBeHidden();
  await expect(popup.locator('#tracker')).toContainText('No games');
  // A previously queued first-round game must also be discarded on retry.
  await popup.evaluate(async gameId => {
    const session = Object.values(await chrome.storage.session.get(null)).find(
      value => (value as { draft?: { gameId: string } })?.draft?.gameId === gameId,
    );
    if (!session) throw Error('Missing short game');
    await chrome.storage.session.set({ ['queued:' + gameId]: { ...session, pending: true } });
  }, gameId);
  await popup.reload();
  await popup.locator('#retry').click();
  await expect(popup.locator('#retry')).toBeHidden();
  expect(uploads).toHaveLength(0);
  page.context().off('request', watch);
  await panel.evaluate(node => {
    node.setAttribute('hidden', '');
    node.querySelector('button')!.textContent = 'Concede Game';
  });
  await expect(panel.locator('.swb-face')).toHaveCount(0);
  await page.unroute(backs);
  return { gameId, lobbyId };
}
