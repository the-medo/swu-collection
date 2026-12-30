import type { Page } from 'playwright';

// Measure rendered boxes. A control can be "visible" yet outside a clipped toolbar.
export async function checkLayout(
  page: Page,
  mode: 'player' | 'spectator' | 'history',
  expectUnits = false,
) {
  await page.locator('.cf-match').waitFor();
  // On resize, the portrait fan transitions between the desktop and phone offsets.
  await page.locator('.cf-table').evaluate(async table => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(
      [...table.querySelectorAll('.cf-hand-slot')].flatMap(slot =>
        slot
          .getAnimations({ subtree: true })
          .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
          .map(animation => animation.finished),
      ),
    );
  });
  const issues = await page.evaluate(
    ({ mode, expectUnits }) => {
      const issues: string[] = [];
      const element = document.querySelector<HTMLElement>('.cf-table')!;
      const table = element.getBoundingClientRect();
      const narrow = matchMedia(
        '(max-width: 900px), (max-width: 1000px) and (max-height: 500px)',
      ).matches;
      if (document.querySelector('.cf-table-help, .cf-empty-arena, .cf-log-footer'))
        issues.push('retired table chrome');
      if (document.documentElement.scrollWidth > innerWidth || table.bottom > innerHeight + 1)
        issues.push('viewport overflow');
      for (const child of element.querySelectorAll(
        '.cf-command-slot > .cf-card, .cf-pile, .cf-rail-label, .cf-hand-slot > .cf-card, .cf-hidden-card',
      )) {
        const box = child.getBoundingClientRect();
        if (
          box.left < table.left - 2 ||
          box.right > table.right + 2 ||
          box.top < table.top - 2 ||
          box.bottom > table.bottom + 2
        )
          issues.push(
            `${child.classList[0]} outside table at ${Math.round(box.left)},${Math.round(box.top)}–${Math.round(box.right)},${Math.round(box.bottom)}`,
          );
      }
      for (const rail of element.querySelectorAll('.cf-player-rail')) {
        const label = rail.querySelector('.cf-rail-label')!.getBoundingClientRect();
        const supplies = rail.querySelector('.cf-supplies')!.getBoundingClientRect();
        const resources = rail.querySelector('.cf-resource-row')!.getBoundingClientRect();
        for (const back of rail.querySelectorAll<HTMLElement>('.cf-hidden-card')) {
          const box = back.getBoundingClientRect();
          if (box.left < Math.max(supplies.right, resources.right) || box.right > label.left)
            issues.push('hidden hand overlaps player controls');
          if (Math.abs(back.offsetWidth / back.offsetHeight - 5 / 7) > 0.03)
            issues.push('hidden card lost its portrait shape');
        }
      }
      for (const arena of document.querySelectorAll('.cf-arena')) {
        if (getComputedStyle(arena).borderWidth !== '0px') issues.push('arena border');
        const flag = arena.querySelector('.cf-initiative')?.getBoundingClientRect();
        if (!flag) continue;
        for (const token of arena.querySelectorAll('.cf-unit-tokens .cf-card')) {
          const box = token.getBoundingClientRect();
          if (box.right > flag.left && box.top < flag.bottom && box.bottom > flag.top)
            issues.push('initiative covers a unit token');
        }
      }
      for (const card of element.querySelectorAll<HTMLElement>(
        '.cf-command-slot .cf-card-landscape',
      )) {
        const slot = card.closest('.cf-command-slot')!;
        if (
          !card.offsetHeight ||
          card.offsetWidth > slot.clientWidth + 1 ||
          Math.abs(card.offsetWidth - (card.offsetHeight * 7) / 5) > 1.25
        )
          issues.push(
            `leader or base lost landscape shape at ${card.offsetWidth}×${card.offsetHeight}`,
          );
      }
      for (const slot of document.querySelectorAll('.cf-base-slot')) {
        const token = slot.querySelector('.cf-force-over-base .cf-card')?.getBoundingClientRect();
        const damage = slot.querySelector('.cf-damage')?.getBoundingClientRect();
        if (token && damage && token.left < damage.right && token.bottom > damage.top)
          issues.push('Force token covers base damage');
      }
      const header = document.querySelector<HTMLElement>('.cf-log-rail > .cf-live-header');
      if (mode === 'history') {
        const panel = document.querySelector('.cf-review-panel');
        if (!panel) return [...issues, 'missing replay or report controls'];
        if (
          header ||
          !panel.querySelector('.cf-review-header') ||
          document.querySelectorAll('.cf-game .cf-header').length !== 1
        )
          issues.push('read-only controls outside the rail');
        const sidebar = narrow ? panel : panel.querySelector('.cf-review-sidebar')!;
        const box = sidebar.getBoundingClientRect();
        const playback = panel.querySelector('.cf-replay-controls');
        const bar = playback && (narrow ? panel : playback).getBoundingClientRect();
        if (bar) {
          if (
            bar.top !== 0 ||
            bar.left !== 0 ||
            Math.abs(bar.right - innerWidth) > 1 ||
            Math.abs(table.top - bar.bottom) > 1 ||
            bar.height > 82
          )
            issues.push('replay toolbar above table');
        } else if (table.top !== 0) issues.push('bar above saved position');
        if (sidebar.scrollWidth > sidebar.clientWidth) issues.push('review controls too wide');
        if (narrow) {
          if (
            !bar &&
            (Math.abs(box.top - table.bottom) > 1 ||
              Math.abs(box.bottom - innerHeight) > 1 ||
              box.height > 82)
          )
            issues.push('mobile review strip');
        } else {
          const activity = document.querySelector('.cf-log-body')!.getBoundingClientRect();
          if (box.left < table.right - 1 || box.bottom > activity.top + 1 || activity.height < 150)
            issues.push('review controls outside the activity column');
          if (Math.abs(table.bottom - innerHeight) > 1 || Math.abs(box.top - table.top) > 1)
            issues.push('review table height');
        }
        const back = narrow && playback ? ':scope > .cf-leave' : '.cf-review-header a';
        if (
          narrow &&
          playback &&
          !panel.querySelector(back)?.nextElementSibling?.isSameNode(playback)
        )
          issues.push('back link must precede playback');
        for (const control of panel.querySelectorAll(
          back +
            ', .cf-replay-transport button, .cf-replay-scrubber' +
            (narrow ? ', .cf-review-toggle, .cf-log-toggle' : ''),
        )) {
          const rect = control.getBoundingClientRect();
          const bounds = bar && playback?.contains(control) ? bar : box;
          if (
            rect.width < 24 ||
            rect.height < (control.matches('input') ? 15 : 24) ||
            rect.left < bounds.left - 1 ||
            rect.right > bounds.right + 1 ||
            rect.top < bounds.top - 1 ||
            rect.bottom > bounds.bottom + 1
          )
            issues.push(`${control.getAttribute('aria-label')} clipped`);
        }
      } else if (!header) issues.push('missing live header');
      else {
        const box = header.getBoundingClientRect();
        const activity = document.querySelector('.cf-log-body')!;
        if (!(element.compareDocumentPosition(activity) & Node.DOCUMENT_POSITION_FOLLOWING))
          issues.push('activity precedes cards in tab order');
        if (narrow) {
          if (!(header.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING))
            issues.push('toolbar follows cards in tab order');
          if (box.bottom > table.top + 1 || box.width < table.width - 1)
            issues.push('mobile header');
        } else {
          const heading = document.querySelector('.cf-log-heading')!.getBoundingClientRect();
          if (box.left < table.right - 1 || box.bottom > heading.top + 1)
            issues.push('sidebar order');
          if (table.top !== 0 || Math.abs(table.height - innerHeight) > 1)
            issues.push('table height');
        }
        const labels = [
          'Open replay',
          'Bookmark',
          'Resync',
          'Report a problem',
          'Back to Crossfire',
        ];
        if (mode === 'player') labels.push('Undo', 'Leave game');
        if (narrow) labels.push('Toggle game log');
        const minimum = narrow ? (innerWidth >= 380 ? 36 : 30) : 24;
        const rows = new Set<number>();
        for (const label of labels) {
          const controls = document.querySelectorAll(`[aria-label="${label}"]`);
          if (controls.length !== 1 || !header.contains(controls[0]!)) {
            issues.push(`${label} count or placement`);
            continue;
          }
          const rect = controls[0]!.getBoundingClientRect();
          rows.add(Math.round(rect.top + rect.height / 2));
          if (
            rect.width < minimum ||
            rect.height < minimum ||
            rect.left < box.left - 1 ||
            rect.right > box.right + 1 ||
            rect.top < box.top - 1 ||
            rect.bottom > box.bottom + 1
          )
            issues.push(`${label} clipped`);
        }
        if (rows.size > 1) issues.push('toolbar actions wrapped');
        for (const selector of [
          '.cf-header-logo',
          '.cf-wordmark',
          '.cf-header-phase',
          '.cf-connection',
        ])
          if (!header.querySelector(selector)?.getClientRects().length) issues.push(selector);
      }
      const units = element.querySelectorAll<HTMLElement>('.cf-arena .cf-host-card > .cf-card');
      if (expectUnits && !units.length) issues.push('no in-play units');
      for (const unit of units) {
        const ratio = unit.offsetWidth / unit.offsetHeight;
        if (ratio < 0.92 || ratio > 1.02) issues.push('unit shape');
        const art = unit.querySelector('.cf-card-art img');
        if (
          art &&
          (getComputedStyle(art).objectFit !== 'cover' ||
            getComputedStyle(art).objectPosition !== '50% 0%')
        )
          issues.push('art crop');
        if (!unit.querySelector('.cf-power') || !unit.querySelector('.cf-hp'))
          issues.push('unit stats');
        const arena = unit.closest<HTMLElement>('.cf-arena-cards')!;
        const stack = unit.closest<HTMLElement>('.cf-attached-stack')!;
        const top =
          stack.getBoundingClientRect().top - arena.getBoundingClientRect().top + arena.scrollTop;
        if (
          top < -1 ||
          top + stack.offsetHeight > arena.scrollHeight + 1 ||
          (top + stack.offsetHeight > arena.clientHeight + 1 &&
            !['auto', 'scroll'].includes(getComputedStyle(arena).overflowY))
        )
          issues.push('unreachable attachments or tokens');
        if (unit.offsetHeight > arena.clientHeight) issues.push('unit taller than arena');
      }
      for (const card of document.querySelectorAll<HTMLElement>('.cf-hand-slot > .cf-card')) {
        if (Math.abs(card.offsetWidth / card.offsetHeight - 5 / 7) > 0.025)
          issues.push('hand shape');
      }
      return issues;
    },
    { mode, expectUnits },
  );
  if (issues.length)
    throw new Error(`Board layout (${mode}, ${page.viewportSize()?.width}): ${issues.join(', ')}`);
}
