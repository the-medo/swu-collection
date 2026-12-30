import { ChevronDown, UserRound } from 'lucide-react';
import { Player, Share } from './PreviewIdentity';
import { history, sampleClaim } from './sample';
import { TournamentHistory } from './TournamentHistory';

export default function Preview({
  claimed,
  onClaimChange,
}: {
  claimed: boolean;
  onClaimChange: (value: boolean) => void;
}) {
  const account = claimed ? sampleClaim : null;
  return (
    <div className="mp-root">
      <div className="mp-preview">
        <UserRound size={17} /> Melee profile
        <label className="mp-select mp-sample">
          <select
            aria-label="Sample profile state"
            value={claimed ? 'claimed' : 'unclaimed'}
            onChange={e => onClaimChange(e.target.value === 'claimed')}
          >
            <option value="unclaimed">Sample · Unclaimed</option>
            <option value="claimed">Sample · Claimed</option>
          </select>
          <ChevronDown size={13} />
        </label>
      </div>
      <TournamentHistory
        rows={history}
        identity={<Player account={account} />}
        share={<Share />}
        shareNames={account?.shareNames}
      />
    </div>
  );
}
