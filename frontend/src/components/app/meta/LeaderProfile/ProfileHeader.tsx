import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, ArrowUpRight, CalendarDays, X } from 'lucide-react';
import type { CardListResponse } from '@/api/lists/useCardList';
import { getCardImageUrl } from '@/components/app/global/cardImageLib';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { selectDefaultVariant } from '../../../../../../server/lib/cards/selectDefaultVariant';
import { aspectLib, getAspectGradient } from '../../../../../../shared/lib/aspectLib';
import MetaSharePieChart from '../../daily-snapshots/sections/MetaShareTwoWeeks/MetaSharePieChart';
import type { MetaPart } from '../../tournaments/TournamentMeta/MetaPartSelector';
import { basicBaseForAspect } from '../../../../../../shared/lib/basicBases';
import { profileBaseLabel, pct, type LeaderProfileData } from './leaderProfileData';

const cutLabels = {
  all: '',
  top8: 'Top 8',
  day2: 'Day 2',
  top64: 'Top 64',
  champions: 'Champions',
};

type Props = {
  profile: LeaderProfileData;
  catalog: CardListResponse;
  baseId?: string;
  dates: string;
  part: MetaPart;
  onBase: (id: string) => void;
};
export default function ProfileHeader({ profile, catalog, baseId, dates, part, onBase }: Props) {
  const [showAll, setShowAll] = useState(false);
  const leader = catalog.cards[profile.leaderId]!;
  const variant = leader.variants[selectDefaultVariant(leader, 'Showcase') ?? ''];
  const standard = leader.variants[selectDefaultVariant(leader) ?? ''];
  const portrait = getCardImageUrl(variant?.image?.back ?? variant?.image?.front);
  const baseCard = baseId ? catalog.cards[basicBaseForAspect[baseId] || baseId] : undefined;
  const baseVariant = baseCard && baseCard.variants[selectDefaultVariant(baseCard) ?? ''];
  const baseArt = getCardImageUrl(baseVariant?.image?.front);
  const label = (key: string) => profileBaseLabel(key, catalog);
  const groups = [...profile.bases];
  if (baseId && !groups.some(([key]) => key === baseId)) groups.push([baseId, 0]);
  const top = groups.slice(0, 4);
  const selected = groups.find(([key]) => key === baseId);
  if (selected && !top.includes(selected)) top[3] = selected;
  const chartData = profile.bases.map(([key, count]) => ({
    key,
    total: count,
    sortValue: count,
    top8: 0,
    winners: 0,
  }));
  function baseTable(list: typeof groups) {
    return (
      <table className="profile-base-table">
        <thead>
          <tr>
            <th>Base</th>
            <th>Decks</th>
            <th>Share</th>
          </tr>
        </thead>
        <tbody>
          {list.map(([key, count]) => (
            <tr key={key} data-selected={baseId === key}>
              <td>
                <Link
                  to="/meta"
                  search={prev => ({
                    ...prev,
                    page: 'meta',
                    maProfileBase: key,
                    maProfileDeckId: undefined,
                  })}
                  onClick={() => setShowAll(false)}
                  aria-current={key === baseId ? 'page' : undefined}
                >
                  <i
                    aria-hidden
                    style={{
                      background:
                        getAspectGradient(catalog.cards[basicBaseForAspect[key] || key]?.aspects) ??
                        aspectLib.Heroism,
                    }}
                  />
                  {label(key)}
                </Link>
              </td>
              <td>{count.toLocaleString()}</td>
              <td>{pct(count, profile.entries.length)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return (
    <header
      id="profile-overview"
      className="profile-hero"
      data-base-art={!!baseArt}
      style={{ background: getAspectGradient(leader.aspects) }}
    >
      <div className="profile-art">
        {baseId && baseArt && (
          <div className="profile-base-card">
            <img className="profile-base-art" src={baseArt} alt={label(baseId) + ' base'} />
            <Link
              className="profile-remove-base"
              to="/meta"
              search={prev => ({ ...prev, maProfileBase: undefined, maProfileDeckId: undefined })}
              aria-label={'Deselect ' + label(baseId) + ' base'}
              title="Deselect base"
            >
              <X size={16} aria-hidden />
            </Link>
          </div>
        )}
        {portrait && (
          <img className="profile-leader-art" src={portrait} alt={leader.title + ' showcase'} />
        )}
      </div>
      <div className="profile-identity">
        <div className="profile-kicker">
          {baseId ? 'Leader + base' : 'Leader profile'}
          {!baseId &&
            standard &&
            ' · ' + standard.set.toUpperCase() + ' ' + String(standard.cardNo).padStart(3, '0')}
          {part !== 'all' && ' · ' + cutLabels[part]}
        </div>
        <h1>{leader.title}</h1>
        <p>{leader.subtitle}</p>
        {dates && (
          <small>
            <CalendarDays size={14} />
            {dates}
          </small>
        )}
        {baseId && (
          <Link
            className="profile-all-bases"
            to="/meta"
            search={prev => ({ ...prev, maProfileBase: undefined, maProfileDeckId: undefined })}
          >
            <ArrowLeft size={13} aria-hidden /> All bases
          </Link>
        )}
      </div>
      <section className="profile-distribution">
        <div className="profile-section-title">
          <h2>Base distribution</h2>
          <span>
            {profile.entries.length.toLocaleString()} {leader.title} decks
          </span>
        </div>
        {chartData.length ? (
          <div className="profile-chart-layout">
            <div>
              <MetaSharePieChart
                processedData={chartData}
                metaView="bases"
                baseLabel={label}
                onClick={onBase}
              />
            </div>
            <div>
              {baseTable(top)}
              {groups.length > top.length && (
                <Button
                  variant="link"
                  size="xs"
                  className="ml-auto flex"
                  onClick={() => setShowAll(true)}
                >
                  View all {groups.length} bases <ArrowUpRight size={13} aria-hidden />
                </Button>
              )}
            </div>
          </div>
        ) : (
          <p className="p-3 text-sm">No deck entries in this scope.</p>
        )}
      </section>
      <Dialog open={showAll} onOpenChange={setShowAll}>
        <DialogContent className="max-h-[80vh] overflow-auto">
          <DialogHeader>
            <DialogTitle>Base distribution</DialogTitle>
            <DialogDescription>
              {profile.entries.length.toLocaleString()} {leader.title} decks in this scope
            </DialogDescription>
          </DialogHeader>
          {baseTable(groups)}
        </DialogContent>
      </Dialog>
    </header>
  );
}
