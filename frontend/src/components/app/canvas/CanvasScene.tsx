import { memo, useId, type ReactNode, type Ref } from 'react';
import { aspectLib } from '../../../../../shared/lib/aspectLib.ts';
import { boundsOf, endpoint, visible } from '../../../../../shared/canvas/geometry.ts';
import { headerBox } from '../../../../../shared/canvas/editing.ts';
import type { ViewArea } from '../../../../../shared/canvas/view.ts';
import { slideGap, slideStep } from '../../../../../shared/canvas/slides.ts';
import type {
  CanvasBox,
  CanvasCard,
  CanvasImages,
  CanvasObject,
  CanvasPage,
} from '../../../../../shared/types/canvas.ts';
import type { CardList } from '../../../../../lib/swu-resources/types.ts';
import { getCardImageUrl } from '../global/cardImageLib';
import {
  DECK_IMAGE_BACKGROUND_URL,
  DECK_IMAGE_FALLBACK,
  DECK_IMAGE_TINT,
} from '../../../lib/deckImageStyle';

type TextBox = Extract<CanvasBox, { text: string }>;
let measure: CanvasRenderingContext2D | null;
function linesFor(text: string, width: number, font: string) {
  measure ??= document.createElement('canvas').getContext('2d');
  if (!measure) return [text];
  measure.font = font;
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? line + ' ' + word : word;
      if (line && measure.measureText(candidate).width > width) {
        lines.push(line);
        line = word;
      } else line = candidate;
    }
    lines.push(line);
  }
  return lines;
}
function Lettering({ box, title }: { box: TextBox; title: string }) {
  const value = box.kind === 'headline' && box.mode === 'linked' ? title : box.text;
  const weight = box.kind === 'text' || box.kind === 'note' ? 500 : 700;
  const note = box.kind === 'note';
  const fold = Math.min(box.w, box.h) * 0.145;
  const w = box.w * (note ? 0.85 : 0.98),
    h = box.h * (note ? 0.83 : 1);
  const fontSize = box.fontSize;
  const lines = linesFor(value, w, `${weight} ${fontSize}px Arial`);
  const size = Math.min(fontSize, h / (1.2 * lines.length));
  return (
    <>
      {note && (
        <>
          <rect
            x={-box.w / 2}
            y={-box.h / 2}
            width={box.w}
            height={box.h}
            rx={box.h * 0.055}
            fill={box.color}
          />
          <path
            d={`M${box.w / 2 - fold} ${box.h / 2} l${fold} -${fold} v${fold}z`}
            fill="#000"
            opacity=".14"
          />
        </>
      )}
      <text
        textAnchor="middle"
        fill={note ? '#282219' : box.color}
        fontFamily="Arial, sans-serif"
        fontSize={size}
        fontWeight={weight}
      >
        {lines.map((line, i) => (
          <tspan
            key={i}
            x="0"
            y={(i - (lines.length - 1) / 2) * size * 1.2 + size * 0.33}
            textLength={line.length * size * 0.55 > w ? w : undefined}
            lengthAdjust="spacingAndGlyphs"
          >
            {line}
          </tspan>
        ))}
      </text>
    </>
  );
}

function CardArt({ o, catalog }: { o: CanvasCard; catalog: CardList }) {
  const card = catalog[o.cardId],
    variant = card?.variants?.[o.variantId];
  const href = getCardImageUrl(variant?.image?.[o.face]);
  const r = Math.min(o.w, o.h) * 0.12;
  return (
    <>
      <rect
        x={-o.w / 2}
        y={-o.h / 2}
        width={o.w}
        height={o.h}
        rx={r * 0.6}
        fill="#161c22"
        stroke="#525762"
      />
      <text
        fill="#fff"
        fontSize={r * 0.7}
        textAnchor="middle"
        textLength={o.w * 0.85}
        lengthAdjust="spacingAndGlyphs"
      >
        {href ? card?.name : 'Missing printing'}
      </text>
      {href && (
        <image
          key={href}
          onError={ev => {
            ev.currentTarget.style.display = 'none';
          }}
          href={href}
          x={-o.w / 2}
          y={-o.h / 2}
          width={o.w}
          height={o.h}
          preserveAspectRatio="none"
        />
      )}
      {o.showAmount && (
        <g transform={`translate(0 ${o.h / 2 - r * 0.75})`}>
          <circle r={r} fill="black" stroke="white" strokeWidth={r * 0.08} />
          <text
            textAnchor="middle"
            y={r * 0.45}
            fontSize={r * (o.amount > 99 ? 0.86 : o.amount > 9 ? 1.12 : 1.42)}
            fontWeight="bold"
            fill="#fff"
          >
            {o.amount}
          </text>
        </g>
      )}
    </>
  );
}

function ObjectArt({
  page,
  o,
  catalog,
  title,
}: {
  page: CanvasPage;
  o: CanvasObject;
  catalog: CardList;
  title: string;
}) {
  if (o.kind === 'arrow') {
    const a = endpoint(page, o.start),
      b = endpoint(page, o.end);
    const length = Math.hypot(b.x - a.x, b.y - a.y),
      tip = Math.min(length, o.stroke * 3.4);
    return (
      <g
        transform={`translate(${a.x} ${a.y}) rotate(${(Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI})`}
      >
        <line x2={length} stroke="transparent" strokeWidth={Math.max(30, o.stroke)} />
        <line
          x2={length - tip * 0.75}
          stroke={o.color}
          strokeWidth={o.stroke}
          strokeLinecap="round"
        />
        <path d={`M${length} 0 l-${tip} -${tip * 0.57} v${tip * 1.14}z`} fill={o.color} />
      </g>
    );
  }
  return (
    <g transform={`translate(${o.x} ${o.y}) rotate(${o.rotation})`}>
      {o.kind !== 'highlight' && (
        <rect width={o.w} height={o.h} x={-o.w / 2} y={-o.h / 2} fill="transparent" />
      )}
      {o.kind === 'card' ? (
        <CardArt o={o} catalog={catalog} />
      ) : o.kind === 'highlight' ? (
        <rect
          x={-o.w / 2}
          y={-o.h / 2}
          width={o.w}
          height={o.h}
          rx={10}
          fill="none"
          stroke={o.color}
          strokeWidth={Math.max(3, o.w * 0.026)}
        />
      ) : (
        <Lettering box={o} title={title} />
      )}
    </g>
  );
}

// Repeat a 2×2 mirror of the cropped texture so opposite edges meet.
// The tint follows the document diagonal even when the viewport extends past it.
const Background = memo(function Background({
  page,
  image,
  viewport,
}: {
  page: CanvasPage;
  image?: string;
  viewport?: { x: number; y: number; width: number; height: number };
}) {
  const key = useId().replace(/:/g, '');
  const {
    width,
    height,
    background: { aspects, grain, color },
  } = page;
  const area = viewport ?? { x: 0, y: 0, width, height };
  const texture = (
    <g id={key + '-surface'}>
      {image && (
        <image
          id={key + '-photo'}
          data-background-id={page.background.imageId}
          href={image}
          width={width}
          height={height}
          preserveAspectRatio="xMidYMid slice"
        />
      )}
      {grain && (
        <image
          id={key + '-grain'}
          onError={ev => {
            ev.currentTarget.style.display = 'none';
          }}
          href={DECK_IMAGE_BACKGROUND_URL}
          opacity={color || image ? 0.24 : 1}
          width={width}
          height={height}
          preserveAspectRatio="xMidYMid slice"
        />
      )}
    </g>
  );
  return (
    <g pointerEvents="none" aria-hidden="true">
      <defs>
        <linearGradient
          id={key}
          gradientUnits="userSpaceOnUse"
          gradientTransform={`scale(${width} ${height})`}
          x2="1"
          y2="1"
          spreadMethod="reflect"
        >
          {aspects.map((a, i) => (
            <stop key={a} offset={i / Math.max(1, aspects.length - 1)} stopColor={aspectLib[a]} />
          ))}
        </linearGradient>
        {viewport && (grain || image) && (
          <pattern
            id={key + '-tile'}
            patternUnits="userSpaceOnUse"
            width={2 * width}
            height={2 * height}
          >
            {texture}
            <use
              href={'#' + key + '-surface'}
              transform={`translate(${2 * width} 0) scale(-1 1)`}
            />
            <use
              href={'#' + key + '-surface'}
              transform={`translate(0 ${2 * height}) scale(1 -1)`}
            />
            <use
              href={'#' + key + '-surface'}
              transform={`translate(${2 * width} ${2 * height}) scale(-1 -1)`}
            />
          </pattern>
        )}
      </defs>
      <rect {...area} fill={color ?? DECK_IMAGE_FALLBACK} />
      {(grain || image) && (viewport ? <rect {...area} fill={`url(#${key}-tile)`} /> : texture)}
      {aspects.length > 0 && (
        <rect
          {...area}
          fill={aspects.length === 1 ? aspectLib[aspects[0]] : `url(#${key})`}
          opacity={DECK_IMAGE_TINT}
        />
      )}
    </g>
  );
});

// Keep artwork independent of the camera so panning, zooming and dragging
// on another slide do not remeasure every label or rebuild every card.
const SlideObjects = memo(function SlideObjects({
  page,
  index,
  count,
  inactive,
  movable,
  title,
  catalog,
}: {
  page: CanvasPage;
  index: number;
  count: number;
  inactive: boolean;
  movable: boolean;
  title: string;
  catalog: CardList;
}) {
  // An existing object can be parked where a later slide is added. Show
  // that it belongs elsewhere without hiding it from Everything exports.
  function overlapsAnotherFrame(o: CanvasObject) {
    if (!inactive) return false;
    const b = boundsOf(page, o);
    if (b.right <= 0 || b.left >= page.width || (b.top >= 0 && b.bottom <= page.height))
      return false;
    for (let i = 0; i < count; i++) {
      if (i === index) continue;
      const top = (i - index) * slideStep;
      if (b.bottom > top && b.top < top + page.height) return true;
    }
    return false;
  }
  function art(o: CanvasObject, group?: CanvasPage['groups'][number]) {
    const dim = overlapsAnotherFrame(o);
    return (
      <g
        key={group?.id ?? o.id}
        data-object={group ? group.members[0] : o.id}
        data-kind={group ? undefined : o.kind}
        data-group={group?.id}
        opacity={dim ? 0.25 : undefined}
        pointerEvents={dim ? 'none' : undefined}
        className={movable ? (o.locked ? 'cursor-default' : 'cursor-move') : ''}
        data-locked={o.locked || undefined}
      >
        <ObjectArt o={o} page={page} title={title} catalog={catalog} />
      </g>
    );
  }
  return (
    <>
      {page.objects.filter(visible).map(o => art(o))}
      {page.groups.filter(g => g.header || g.showTotal).map(g => art(headerBox(page, g), g))}
    </>
  );
});

export function CanvasScene({
  page,
  images,
  slides = [page],
  title,
  catalog,
  thumbnail = false,
  movable = false,
  viewport,
  area,
  children,
  ref,
}: {
  page: CanvasPage;
  slides?: CanvasPage[];
  images?: CanvasImages;
  title: string;
  catalog: CardList;
  thumbnail?: boolean;
  movable?: boolean;
  viewport?: ViewArea;
  area?: ViewArea;
  children?: ReactNode;
  ref?: Ref<SVGSVGElement>;
}) {
  const active = slides.findIndex(p => p.id === page.id);
  const layers = slides.map((slide, i) => ({
    slide: i === active ? page : slide,
    index: i,
    y: (i - active) * slideStep,
  }));
  return (
    <svg
      ref={ref}
      viewBox={
        area
          ? `${area.x} ${area.y} ${area.width} ${area.height}`
          : `0 0 ${page.width} ${page.height}`
      }
      role={thumbnail ? 'img' : 'group'}
      aria-label={title}
      fontFamily="Arial, sans-serif"
      className="block h-full w-full select-none"
      style={{ overflow: viewport ? 'visible' : 'hidden' }}
    >
      <Background
        page={page}
        image={images?.[page.background.imageId ?? '']}
        viewport={viewport ?? area}
      />
      {layers.map(({ slide, index, y }) => (
        <g key={slide.id} transform={`translate(0 ${y})`} pointerEvents="none">
          {index !== active && (
            <Background page={slide} image={images?.[slide.background.imageId ?? '']} />
          )}
          {index > 0 && <rect y={-slideGap} width={slide.width} height={slideGap} fill="#151819" />}
          {viewport && (
            <>
              <rect
                data-frame={slide.id}
                width={slide.width}
                height={slide.height}
                fill="none"
                stroke={slides.length > 1 && index === active ? '#8ce9c0' : 'white'}
                strokeWidth={slides.length > 1 && index === active ? 2 : 1}
                strokeOpacity={index === active && slides.length > 1 ? 1 : 0.58}
                vectorEffect="non-scaling-stroke"
              />
              {slides.length > 1 && (
                <text
                  x={14}
                  y={-19}
                  fontSize={30}
                  fontWeight="bold"
                  fill={index === active ? '#aaf4cf' : 'white'}
                >
                  Slide {index + 1}
                </text>
              )}
            </>
          )}
        </g>
      ))}
      {layers.map(({ slide: page, index, y }) => (
        <g key={page.id} data-slide={index} transform={`translate(0 ${y})`}>
          <SlideObjects
            page={page}
            index={index}
            count={slides.length}
            inactive={!!viewport && index !== active}
            movable={movable}
            title={title}
            catalog={catalog}
          />
        </g>
      ))}
      {children}
    </svg>
  );
}
