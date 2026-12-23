import {
  blankCanvas,
  defaultLayout,
  toFullHD,
  type CanvasCard,
  type CanvasDraft,
} from '../../../../../shared/types/canvas.ts';
import { SwuAspect } from '../../../../../types/enums.ts';

function card(
  cardId: string,
  printing: string,
  x: number,
  y: number,
  width: number,
  rotation = 0,
  landscape = false,
): CanvasCard {
  const height = Math.round((width * 259) / 186);
  return {
    id: crypto.randomUUID(),
    kind: 'card',
    cardId,
    variantId: cardId + '-' + printing,
    face: 'front',
    x,
    y,
    rotation,
    w: landscape ? height : width,
    h: landscape ? width : height,
    amount: 1,
    showAmount: false,
  };
}

export function openingHand(): CanvasDraft {
  const draft = blankCanvas();
  draft.title = 'Sabine’s opening hand';
  const page = draft.document.pages[0];
  page.background.aspects = [SwuAspect.AGGRESSION, SwuAspect.HEROISM, SwuAspect.COMMAND];
  const keep = [
    card('green-squadron-a-wing', '404-spark-of-rebellion', 529, 433, 215, -13),
    card('battlefield-marine', '359-spark-of-rebellion', 692, 403, 215, -4),
    card('wing-leader', '499-spark-of-rebellion', 855, 403, 215, 4),
    card('fleet-lieutenant', '498-spark-of-rebellion', 1018, 433, 215, 13),
  ];
  const resources = [
    card('battlefield-marine', '95-spark-of-rebellion', 1263, 365, 184),
    card('poe-dameron--quick-to-improvise', '422-shadows-of-the-galaxy', 1469, 365, 184),
  ];
  page.groups = [
    {
      ...defaultLayout,
      id: crypto.randomUUID(),
      members: keep.map(c => c.id),
      layout: 'fan',
      header: 'Keep',
      showTotal: true,
    },
    {
      ...defaultLayout,
      id: crypto.randomUUID(),
      members: resources.map(c => c.id),
      layout: 'row',
      header: 'Resources',
      showTotal: true,
    },
  ];
  page.objects.push(
    {
      id: crypto.randomUUID(),
      kind: 'title',
      text: 'Leader & base',
      x: 216,
      y: 207,
      w: 365,
      h: 60,
      rotation: 0,
      color: '#ffffff',
      fontSize: 36,
    },
    card('sabine-wren--galvanized-revolutionary', '264-spark-of-rebellion', 216, 368, 230, 0, true),
    card('energy-conversion-lab', '288-spark-of-rebellion', 216, 645, 230, 0, true),
    {
      id: crypto.randomUUID(),
      kind: 'note',
      text: 'Play the A-wing first.\nGive it 2 XP with Wing Leader.',
      x: 835,
      y: 746,
      w: 538,
      h: 150,
      rotation: -2,
      color: '#ffdf9c',
      fontSize: 32,
    },
    {
      id: crypto.randomUUID(),
      kind: 'arrow',
      color: '#ffdf9c',
      stroke: 10,
      start: { x: 538, y: 731 },
      end: { targetId: keep[0].id, x: -0.23, y: 0.5 },
    },
    {
      id: crypto.randomUUID(),
      kind: 'text',
      text: 'One Marine is enough.\nPoe can wait.',
      x: 1366,
      y: 620,
      w: 400,
      h: 170,
      rotation: 0,
      color: '#ffffff',
      fontSize: 32,
    },
    ...keep,
    ...resources,
  );
  page.objects = page.objects.map(o => (o.kind === 'headline' ? o : toFullHD(o)));
  return draft;
}
